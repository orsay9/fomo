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
    market: String,
    symbol: String,
    range: String,
    page: String,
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
                matches!(v.range.as_str(), "1m" | "3m" | "6m" | "1y")
                    && matches!(
                        v.page.as_str(),
                        "dashboard" | "chart" | "balance" | "orders"
                    )
                    && matches!(
                        (v.market.as_str(), v.symbol.as_str()),
                        ("KOSPI", "069500" | "005930") | ("NASDAQ", "QQQ" | "AAPL")
                    )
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
            1 => (),
            _ => return Err(NEWER),
        }
        transaction.commit()?;
        Ok(Self(db))
    }

    pub fn load(&self) -> Result<Vec<Tab>> {
        let mut query = self.0.prepare(
            "
            SELECT module_id, title, market, symbol, range, page
            FROM tabs LEFT JOIN trading_views USING(position) ORDER BY position",
        )?;
        let mut rows = query.query([])?;
        let mut tabs = Vec::new();
        while let Some(row) = rows.next()? {
            let view = match row.get::<_, Option<String>>(2)? {
                Some(market) => Some(View {
                    market,
                    symbol: row.get(3)?,
                    range: row.get(4)?,
                    page: row.get(5)?,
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
                    "INSERT INTO trading_views VALUES (?1,?2,?3,?4,?5)",
                    params![position, v.market, v.symbol, v.range, v.page],
                )?;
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
            "view":{"market":"NASDAQ","symbol":"QQQ","range":"1y","page":"chart"}}))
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
                "INSERT INTO trading_views SELECT 123,market,symbol,range,page FROM trading_views",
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
        store.0.execute_batch("PRAGMA user_version=2").unwrap();
        assert!(matches!(Storage::open(&root), Err(NEWER)));
        assert_eq!(store.load().unwrap(), vec![tab()]);
        drop((store, other));
        std::fs::remove_dir_all(root).unwrap();
    }
}
