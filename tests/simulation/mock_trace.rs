// 실제 HTTP 객체를 받지 않는다. 모의 화면에서 이미 계산한 값만 복원한다.
use super::{Failure, Result, Storage, UNAVAILABLE};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Seed,
    Append,
    Read,
    Clear,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Sample {
    sequence: u32,
    started_at: u64,
    time: String,
    data: Data,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Data {
    Buyable {
        usd: bool,
        amount: f64,
    },
    Sellable {
        symbol: String,
        market: String,
        quantity: f64,
    },
    Order {
        id: String,
        key: String,
        symbol: String,
        market: String,
        buy: bool,
        limit: bool,
        usd: bool,
        price: f64,
        quantity: f64,
        total: f64,
    },
    Cancel {
        id: String,
        original: String,
        run: Option<String>,
    },
}

fn order_id(value: &str) -> bool {
    let mut parts = value.split('-');
    matches!(parts.next(), Some("KR" | "US"))
        && [8, 3, 10].into_iter().all(|size| {
            parts
                .next()
                .is_some_and(|v| v.len() == size && v.bytes().all(|b| b.is_ascii_digit()))
        })
        && parts.next().is_none()
}

impl Sample {
    fn valid(&self) -> bool {
        let t = self.time.as_bytes();
        if t.len() != 8
            || t.iter().enumerate().any(|(i, b)| {
                if i == 2 || i == 5 {
                    *b != b':'
                } else {
                    !b.is_ascii_digit()
                }
            })
            || self.started_at > 8_640_000_000_000_000
        {
            return false;
        }
        use crate::domain::simulation::known_instrument;
        match &self.data {
            Data::Order {
                symbol,
                market,
                id,
                key,
                ..
            } => {
                known_instrument(market, symbol)
                    && order_id(id)
                    && uuid::Uuid::try_parse(key).is_ok()
            }
            Data::Sellable { symbol, market, .. } => known_instrument(market, symbol),
            Data::Cancel { id, original, run } => {
                order_id(id)
                    && order_id(original)
                    && run
                        .as_ref()
                        .is_none_or(|s| uuid::Uuid::try_parse(s).is_ok())
            }
            Data::Buyable { .. } => true,
        }
    }
}

impl Storage {
    pub fn mock_traces(&mut self, action: Action, samples: Vec<Sample>) -> Result<Vec<Sample>> {
        let tx = self
            .0
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        // 표가 비어 있더라도 사용자가 비운 기록을 다음 실행에서 다시 넣지 않는다.
        if matches!(action, Action::Seed) && tx.table_exists(None, "mock_traces")? {
            return Ok(vec![]);
        }
        match action {
            Action::Seed | Action::Append => {
                if samples.len() > 1000 || !samples.iter().all(Sample::valid) {
                    return Err(Failure::invalid("MOCK_TRACE"));
                }
                if matches!(action, Action::Seed) {
                    tx.execute_batch(
                        "CREATE TABLE mock_traces(id INTEGER PRIMARY KEY, sample TEXT NOT NULL)",
                    )?;
                }
                for sample in samples {
                    let data = serde_json::to_string(&sample).map_err(|_| UNAVAILABLE)?;
                    tx.execute("INSERT INTO mock_traces(sample) VALUES (?1)", [data])?;
                }
                tx.execute("DELETE FROM mock_traces WHERE id <= (SELECT id FROM mock_traces ORDER BY id DESC LIMIT 1 OFFSET 1000)",[])?;
            }
            Action::Clear => {
                tx.execute("DELETE FROM mock_traces", [])?;
            }
            Action::Read => {
                let mut stmt =
                    tx.prepare("SELECT sample FROM mock_traces ORDER BY id DESC LIMIT 1000")?;
                let mut rows = stmt.query([])?;
                let mut list = vec![];
                while let Some(r) = rows.next()? {
                    let sample: Sample =
                        serde_json::from_str(&r.get::<_, String>(0)?).map_err(|_| UNAVAILABLE)?;
                    if !sample.valid() {
                        return Err(UNAVAILABLE);
                    }
                    list.push(sample);
                }
                return Ok(list);
            }
        }
        tx.commit()?;
        Ok(vec![])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mock_trace_restart_does_not_duplicate_fixtures_or_undo_clear() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let sample = |i| Sample {
            sequence: 1,
            started_at: i,
            time: "08:33:00".to_owned(),
            data: Data::Buyable {
                usd: true,
                amount: 20.0,
            },
        };
        let mut storage = Storage::open(&dir).unwrap();
        storage.mock_traces(Action::Seed, vec![sample(0)]).unwrap();
        storage
            .mock_traces(Action::Append, (1..=1000).map(sample).collect())
            .unwrap();
        drop(storage);
        let mut storage = Storage::open(&dir).unwrap();
        storage.mock_traces(Action::Seed, vec![sample(0)]).unwrap();
        let rows = storage.mock_traces(Action::Read, vec![]).unwrap();
        assert_eq!(rows.len(), 1000);
        assert_eq!((rows[0].started_at, rows[999].started_at), (1000, 1));
        let mut invalid = serde_json::to_value(sample(0)).unwrap();
        invalid["data"]["headers"] = serde_json::json!({});
        assert!(serde_json::from_value::<Sample>(invalid).is_err());
        storage.mock_traces(Action::Clear, vec![]).unwrap();
        drop(storage);
        let mut storage = Storage::open(&dir).unwrap();
        storage.mock_traces(Action::Seed, vec![sample(0)]).unwrap();
        assert!(storage
            .mock_traces(Action::Read, vec![])
            .unwrap()
            .is_empty());
        drop(storage);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
