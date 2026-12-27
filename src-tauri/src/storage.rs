pub mod mock_trace;
use crate::domain::{Failure, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;

const UNAVAILABLE: Failure = Failure::new("STORAGE_UNAVAILABLE", "WORKSPACE");
const NEWER: Failure = Failure::new("UNSUPPORTED_VERSION", "WORKSPACE");

impl From<rusqlite::Error> for Failure {
    fn from(_: rusqlite::Error) -> Self {
        UNAVAILABLE
    }
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tab {
    module_id: String,
    title: String,
    view: Option<View>,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct View {
    page: String,
    selected: Option<String>,
    stocks: Vec<StockTab>,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct StockTab {
    market: String,
    symbol: String,
    range: String,
}

impl Tab {
    fn valid(&self) -> bool {
        let title = self.title == "주식 거래"
            || self.title.strip_prefix("주식 거래 ").is_some_and(|n| {
                !n.is_empty() && n.len() <= 9 && n.bytes().all(|b| b.is_ascii_digit())
            });
        self.module_id == "trading"
            && title
            && self.view.as_ref().is_none_or(|v| {
                let mut keys = std::collections::HashSet::new();
                v.stocks.len() <= 12
                    && v.stocks.iter().all(|s| {
                        keys.insert((&s.market, &s.symbol))
                            && matches!(s.range.as_str(), "1m" | "3m" | "6m" | "1y")
                            && crate::domain::valid_symbol(&s.market, &s.symbol)
                    })
                    && match v.page.as_str() {
                        "stock" => v.selected.as_deref().is_some_and(|id| {
                            v.stocks
                                .iter()
                                .filter(|s| {
                                    id == s.symbol || id == format!("{}:{}", s.market, s.symbol)
                                })
                                .count()
                                == 1
                        }),
                        "home" | "watch" | "accounts" => v.selected.is_none(),
                        _ => false,
                    }
            })
    }
}

pub struct Storage(Connection);

impl Storage {
    pub fn open(directory: &Path) -> Result<Self> {
        std::fs::create_dir_all(directory).map_err(|_| UNAVAILABLE)?;
        let mut db = Connection::open(directory.join("mock.sqlite3"))?;
        db.execute_batch("PRAGMA foreign_keys = ON")?;
        let transaction = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        match transaction.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))? {
            0 => transaction.execute_batch(
                "
                CREATE TABLE tabs (
                    position INTEGER PRIMARY KEY,
                    module_id TEXT NOT NULL,
                    title TEXT NOT NULL UNIQUE
                );
                CREATE TABLE trading_views (
                    position INTEGER PRIMARY KEY REFERENCES tabs(position) ON DELETE CASCADE,
                    market TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    range TEXT NOT NULL,
                    page TEXT NOT NULL
                );
                PRAGMA user_version = 1;",
            )?,
            1..=3 => (),
            _ => return Err(NEWER),
        }
        if transaction.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))? == 1 {
            transaction.execute_batch("
            CREATE TABLE stock_tabs (
                position INTEGER NOT NULL REFERENCES tabs(position) ON DELETE CASCADE,
                slot INTEGER NOT NULL,market TEXT NOT NULL,symbol TEXT NOT NULL,range TEXT NOT NULL,
                PRIMARY KEY(position,slot), UNIQUE(position,symbol)
            );
            INSERT INTO stock_tabs SELECT position,0,market,symbol,range FROM trading_views;
            CREATE TABLE workspace_views (
                position INTEGER PRIMARY KEY REFERENCES tabs(position) ON DELETE CASCADE,
                page TEXT NOT NULL,selected TEXT
            );
            INSERT INTO workspace_views SELECT position,CASE WHEN page='balance' THEN 'accounts' ELSE 'stock' END,
               CASE WHEN page='balance' THEN NULL ELSE symbol END FROM trading_views;
            DROP TABLE trading_views;
            PRAGMA user_version=2;")?;
        }
        if transaction.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))? == 2 {
            transaction.execute_batch("
            ALTER TABLE stock_tabs RENAME TO old_stocks;
            CREATE TABLE stock_tabs (
                position INTEGER NOT NULL REFERENCES tabs(position) ON DELETE CASCADE,
                slot INTEGER NOT NULL, market TEXT NOT NULL, symbol TEXT NOT NULL, range TEXT NOT NULL,
                PRIMARY KEY(position,slot), UNIQUE(position,market,symbol)
            );
            INSERT INTO stock_tabs SELECT * FROM old_stocks;
            DROP TABLE old_stocks;
            PRAGMA user_version=3;")?;
        }
        transaction.commit()?;
        Ok(Self(db))
    }

    pub fn load(&self) -> Result<Vec<Tab>> {
        let mut query = self.0.prepare(
            "
            SELECT module_id, title, page, selected, position
            FROM tabs LEFT JOIN workspace_views USING(position) ORDER BY position",
        )?;
        let mut children = self.0.prepare(
            "SELECT market,symbol,range FROM stock_tabs WHERE position=?1 ORDER BY slot",
        )?;
        let mut rows = query.query([])?;
        let mut tabs = Vec::new();
        while let Some(row) = rows.next()? {
            let view = match row.get::<_, Option<String>>(2)? {
                Some(page) => Some(View {
                    page,
                    selected: row.get(3)?,
                    stocks: children
                        .query_map([row.get::<_, i64>(4)?], |r| {
                            Ok(StockTab {
                                market: r.get(0)?,
                                symbol: r.get(1)?,
                                range: r.get(2)?,
                            })
                        })?
                        .collect::<rusqlite::Result<_>>()?,
                }),
                None => None,
            };
            let tab = Tab {
                module_id: row.get(0)?,
                title: row.get(1)?,
                view,
            };
            if !tab.valid() {
                return Err(UNAVAILABLE);
            }
            tabs.push(tab);
        }
        Ok(tabs)
    }

    pub fn save(&mut self, tabs: &[Tab]) -> Result<()> {
        if !tabs.iter().all(Tab::valid) {
            return Err(Failure::invalid("WORKSPACE"));
        }
        let transaction = self.0.transaction()?;
        transaction.execute("DELETE FROM tabs", [])?;
        for (position, tab) in tabs.iter().enumerate() {
            transaction.execute(
                "INSERT INTO tabs VALUES (?1,?2,?3)",
                params![position, tab.module_id, tab.title],
            )?;
            if let Some(v) = &tab.view {
                transaction.execute(
                    "INSERT INTO workspace_views VALUES (?1,?2,?3)",
                    params![position, v.page, v.selected],
                )?;
                for (slot, stock) in v.stocks.iter().enumerate() {
                    transaction.execute(
                        "INSERT INTO stock_tabs VALUES (?1,?2,?3,?4,?5)",
                        params![position, slot, stock.market, stock.symbol, stock.range],
                    )?;
                }
            }
        }
        transaction.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tab() -> Tab {
        serde_json::from_value(json!({"moduleId":"trading","title":"주식 거래",
            "view":{"stocks":[{"market":"NASDAQ","symbol":"QQQ","range":"1y"}],"page":"stock","selected":"QQQ"}}))
        .unwrap()
    }

    #[test]
    fn allowlist_excludes_orders_and_unexpected_fields() {
        let mut row = serde_json::to_value(tab()).unwrap();
        row["view"]["page"] = json!("order");
        assert!(!serde_json::from_value::<Tab>(row.clone()).unwrap().valid());
        row["view"]["draft"] = json!({});
        assert!(serde_json::from_value::<Tab>(row).is_err());
    }

    #[test]
    fn migrate_saved_chart_and_validate_stock_tabs() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).unwrap();
        Connection::open(root.join("mock.sqlite3")).unwrap().execute_batch("
        CREATE TABLE tabs(position INTEGER PRIMARY KEY,module_id TEXT,title TEXT UNIQUE);
        CREATE TABLE trading_views(position INTEGER PRIMARY KEY,market TEXT,symbol TEXT,range TEXT,page TEXT);
        INSERT INTO tabs VALUES (0,'trading','주식 거래');
        INSERT INTO trading_views VALUES (0,'NASDAQ','QQQ','1y','chart');
        PRAGMA user_version=1;").unwrap();
        let mut storage = Storage::open(&root).unwrap();
        assert_eq!(storage.load().unwrap(), vec![tab()]);
        let mut row = tab();
        let view = row.view.as_mut().unwrap();
        view.stocks.push(StockTab {
            market: "KOSPI".into(),
            symbol: "005930".into(),
            range: "3m".into(),
        });
        storage.save(&[row]).unwrap();
        let mut rows = storage.load().unwrap();
        assert_eq!(rows[0].view.as_ref().unwrap().stocks.len(), 2);
        rows[0].view.as_mut().unwrap().stocks[1].symbol = "QQQ".into();
        assert!(storage.save(&rows).is_err());
        drop(storage);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn same_symbol_different_markets_and_extended_code_survive_restart() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut row = tab();
        let view = row.view.as_mut().unwrap();
        view.stocks = [
            ("NASDAQ", "SAMPLE"),
            ("AMEX", "SAMPLE"),
            ("KOSPI", "AA1234567"),
        ]
        .map(|(m, s)| StockTab {
            market: m.into(),
            symbol: s.into(),
            range: "3m".into(),
        })
        .into();
        view.selected = Some("NASDAQ:SAMPLE".into());
        Storage::open(&root)
            .unwrap()
            .save(std::slice::from_ref(&row))
            .unwrap();
        assert_eq!(Storage::open(&root).unwrap().load().unwrap(), vec![row]);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn migration_mode_isolation_rollback_and_newer_version() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Storage::open(&root).unwrap();
        let other = Connection::open(root.join("live.sqlite3")).unwrap();
        other.execute_batch("PRAGMA user_version=99").unwrap();
        assert!(store.load().unwrap().is_empty());
        store.save(&[tab()]).unwrap();
        assert_eq!(store.save(&[tab(), tab()]), Err(UNAVAILABLE));
        assert!(store
            .0
            .execute(
                "INSERT INTO stock_tabs SELECT 123,slot,market,symbol,range FROM stock_tabs",
                []
            )
            .is_err());
        drop(store);
        let store = Storage::open(&root).unwrap();
        assert_eq!(store.load().unwrap(), vec![tab()]);
        assert_eq!(
            other
                .query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
                .unwrap(),
            99
        );
        store.0.execute_batch("PRAGMA user_version=4").unwrap();
        assert!(matches!(Storage::open(&root), Err(NEWER)));
        assert_eq!(store.load().unwrap(), vec![tab()]);
        drop((store, other));
        std::fs::remove_dir_all(root).unwrap();
    }
}
