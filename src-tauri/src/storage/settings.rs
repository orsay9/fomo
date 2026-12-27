use super::{Failure, Result, Storage, UNAVAILABLE};
use crate::domain::valid_symbol;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const CONFLICT: Failure = Failure::new("SETTINGS_CONFLICT", "REVISION");

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    System,
    Light,
    Dark,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Group {
    id: String,
    name: String,
    members: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Sort {
    key: String,
    dir: i8,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Watch {
    favorites: Vec<String>,
    groups: Vec<Group>,
    sort: Sort,
}

impl Watch {
    fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        let mut names = HashSet::new();
        let mut favorites = HashSet::new();
        matches!(
            self.sort.key.as_str(),
            "" | "name" | "market" | "id" | "price" | "change" | "rate"
        ) && matches!(self.sort.dir, 1 | -1)
            && self.favorites.iter().all(|id| {
                favorites.insert(id)
                    && id
                        .split_once(':')
                        .is_some_and(|(market, symbol)| valid_symbol(market, symbol))
            })
            && self.groups.iter().all(|g| {
                let mut members = HashSet::new();
                !g.id.is_empty()
                    && g.id.len() <= 64
                    && !matches!(g.id.as_str(), "all" | "none")
                    && ids.insert(&g.id)
                    && names.insert(g.name.trim())
                    && !matches!(g.name.trim(), "" | "미분류" | "모든 종목")
                    && g.name.chars().count() <= 24
                    && g.members
                        .iter()
                        .all(|id| favorites.contains(id) && members.insert(id))
            })
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    content = "value",
    rename_all = "lowercase",
    deny_unknown_fields
)]
pub enum Setting {
    Mode(Mode),
    Watch(Watch),
}

#[derive(Serialize)]
struct Saved<T> {
    revision: u64,
    value: T,
}

#[derive(Serialize)]
pub struct Settings {
    mode: Option<Saved<Mode>>,
    watch: Option<Saved<Watch>>,
}

pub(super) fn read(db: &Connection) -> Result<Settings> {
    let mut settings = Settings {
        mode: None,
        watch: None,
    };
    let mut query = db.prepare("SELECT name, revision, data FROM preferences")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let revision = row.get(1)?;
        let data = row.get::<_, String>(2)?;
        match row.get::<_, String>(0)?.as_str() {
            "mode" => {
                settings.mode = Some(Saved {
                    revision,
                    value: serde_json::from_str(&data).map_err(|_| UNAVAILABLE)?,
                })
            }
            "watch" => {
                let value: Watch = serde_json::from_str(&data).map_err(|_| UNAVAILABLE)?;
                if !value.valid() {
                    return Err(UNAVAILABLE);
                }
                settings.watch = Some(Saved { revision, value })
            }
            _ => return Err(UNAVAILABLE),
        }
    }
    Ok(settings)
}

impl Storage {
    pub fn settings(&self) -> Result<Settings> {
        read(&self.0)
    }

    pub fn save_setting(&mut self, setting: Setting, revision: u64) -> Result<u64> {
        let (name, data) = match setting {
            Setting::Mode(mode) => ("mode", serde_json::to_string(&mode)),
            Setting::Watch(watch) if watch.valid() => ("watch", serde_json::to_string(&watch)),
            _ => return Err(Failure::invalid("PREFERENCES")),
        };
        let data = data.map_err(|_| UNAVAILABLE)?;
        // 한 항목의 이전 값을 확인하고 바꾸는 동안 다른 창에서 끼어들 수 없게 한다.
        let tx = self
            .0
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let current = tx
            .query_row(
                "SELECT revision FROM preferences WHERE name=?1",
                [name],
                |r| r.get::<_, u64>(0),
            )
            .optional()?
            .unwrap_or(0);
        if current != revision {
            return Err(CONFLICT);
        }
        let next = current + 1;
        tx.execute(
            "INSERT INTO preferences(name,revision,data) VALUES (?1,?2,?3)
            ON CONFLICT(name) DO UPDATE SET revision=excluded.revision, data=excluded.data",
            params![name, next, data],
        )?;
        tx.commit()?;
        Ok(next)
    }
}
