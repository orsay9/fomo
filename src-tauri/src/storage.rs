mod backup;
#[cfg(test)]
#[path = "../../tests/simulation/mock_trace.rs"]
mod mock_trace;
pub mod settings;
#[cfg(test)]
mod upgrades;
use crate::domain::{Failure, Result};
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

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

const DATABASE: &str = "fomo.sqlite3";
const SCHEMA: i64 = 4;
pub struct Storage(Connection, PathBuf);

pub(crate) fn ensure_directory(path: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(path)?;
    if !path.symlink_metadata()?.is_dir() {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    Ok(())
}

pub(crate) fn open_database(path: &Path, flags: OpenFlags) -> Result<Connection> {
    // macOS의 /var 같은 상위 경로는 실제 위치로 풀고 DB 파일 자체에는 링크를 허용하지 않는다.
    let directory = path.parent().ok_or(UNAVAILABLE)?;
    if !directory.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(UNAVAILABLE);
    }
    let path = directory
        .canonicalize()
        .map_err(|_| UNAVAILABLE)?
        .join(path.file_name().ok_or(UNAVAILABLE)?);
    let db = Connection::open_with_flags(path, flags | OpenFlags::SQLITE_OPEN_NOFOLLOW)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON")?;
    Ok(db)
}

impl Storage {
    #[cfg(test)]
    pub fn open(directory: &Path) -> Result<Self> {
        Self::open_version(directory, env!("CARGO_PKG_VERSION"))
    }

    pub fn open_version(directory: &Path, release: &str) -> Result<Self> {
        ensure_directory(directory).map_err(|_| UNAVAILABLE)?;
        let path = directory.join(DATABASE);
        if !path.try_exists().map_err(|_| UNAVAILABLE)? {
            backup::initialize(directory, &path, |staging| {
                Self::prepare(directory, staging, release, true).map(drop)
            })?;
        }
        let db = Self::prepare(directory, &path, release, false)?;
        Ok(Self(db, directory.to_owned()))
    }

    fn prepare(directory: &Path, path: &Path, release: &str, fresh: bool) -> Result<Connection> {
        let mut db = open_database(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        // 다른 창이 먼저 이전했다면 잠금 획득 후 현재 버전을 그대로 사용한다.
        let transaction = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let version =
            transaction.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
        if !(0..=SCHEMA).contains(&version) {
            return Err(NEWER);
        }
        if version == SCHEMA
            && transaction.query_row("SELECT release FROM installation WHERE id=1", [], |row| {
                row.get::<_, String>(0)
            })? == release
        {
            transaction.commit()?;
            return Ok(db);
        }
        let before = if version == 0 {
            let tables: i64 =
                transaction
                    .query_row("SELECT count(*) FROM sqlite_master", [], |row| row.get(0))?;
            if !fresh || tables != 0 {
                return Err(UNAVAILABLE);
            }
            None
        } else {
            // BEGIN IMMEDIATE로 쓰기를 막은 동안 별도 읽기 연결에서 이전 상태를 복사한다.
            Some(backup::snapshot(path, directory)?)
        };
        Self::migrate(&transaction, version)?;
        transaction.execute(
            "INSERT INTO installation(id,release) VALUES(1,?1)
            ON CONFLICT(id) DO UPDATE SET release=excluded.release",
            [release],
        )?;
        Self::read_tabs(&transaction)?;
        settings::read(&transaction)?;
        backup::check(&transaction)?;
        if let Some(tmp) = before {
            backup::publish(tmp, version, || Ok(transaction.commit()?))?;
            backup::prune(directory);
        } else {
            transaction.commit()?;
        }
        Ok(db)
    }

    fn migrate(transaction: &Connection, version: i64) -> Result<()> {
        if version == 0 {
            transaction.execute_batch(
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
            )?;
        }
        if version <= 1 {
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
        if version <= 2 {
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
        if version < 4 {
            transaction.execute_batch("
                CREATE TABLE installation (id INTEGER PRIMARY KEY CHECK(id=1), release TEXT NOT NULL);
                CREATE TABLE preferences (
                    name TEXT PRIMARY KEY CHECK(name IN ('mode','watch')),
                    revision INTEGER NOT NULL CHECK(revision>0),
                    data TEXT NOT NULL
                );
                PRAGMA user_version=4;")?;
        }
        Ok(())
    }

    pub fn load(&self) -> Result<Vec<Tab>> {
        Self::read_tabs(&self.0)
    }

    fn read_tabs(db: &Connection) -> Result<Vec<Tab>> {
        let mut query = db.prepare(
            "
            SELECT module_id, title, page, selected, position
            FROM tabs LEFT JOIN workspace_views USING(position) ORDER BY position",
        )?;
        let mut children = db.prepare(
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
        store.0.execute_batch("PRAGMA user_version=5").unwrap();
        assert!(matches!(Storage::open(&root), Err(NEWER)));
        assert_eq!(store.load().unwrap(), vec![tab()]);
        drop((store, other));
        std::fs::remove_dir_all(root).unwrap();
    }
}
