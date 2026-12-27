// 모의 작업 공간 DB와 분리한다. 요청 목록을 열 때 보유 종목과 예수금 본문을 읽지 않는다.
use super::{Entry, Index, Result, Value, STORAGE};
use ring::{
    aead, hkdf,
    rand::{SecureRandom, SystemRandom},
};
use rusqlite::{params, Connection, TransactionBehavior};
use std::path::Path;
use zeroize::Zeroizing;

const FILE: &str = "account-traces.sqlite3";
const CAPACITY: usize = 1_000;
pub struct Key(aead::LessSafeKey);

impl Key {
    pub fn derive(id: &str, secret: &str) -> Option<Self> {
        let salt = hkdf::Salt::new(hkdf::HKDF_SHA256, id.as_bytes());
        let material = salt.extract(secret.as_bytes());
        let purpose = [b"local.fomo.macos.kakaopaysec.account-traces.v1".as_slice()];
        let key = material.expand(&purpose, &aead::AES_256_GCM).ok()?;
        Some(Self(aead::LessSafeKey::new(key.into())))
    }

    fn seal(&self, data: &impl serde::Serialize, context: &str) -> Result<Vec<u8>> {
        let mut nonce = [0; aead::NONCE_LEN];
        SystemRandom::new().fill(&mut nonce).map_err(|_| STORAGE)?;
        let mut bytes = serde_json::to_vec(data).map_err(|_| STORAGE)?;
        self.0
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::from(context),
                &mut bytes,
            )
            .map_err(|_| STORAGE)?;
        bytes.extend_from_slice(&nonce);
        Ok(bytes)
    }

    fn open<T: serde::de::DeserializeOwned>(&self, bytes: Vec<u8>, context: &str) -> Result<T> {
        let mut bytes = Zeroizing::new(bytes);
        let end = bytes.len().checked_sub(aead::NONCE_LEN).ok_or(STORAGE)?;
        let (data, nonce) = bytes.split_at_mut(end);
        let nonce = aead::Nonce::try_assume_unique_for_key(nonce).map_err(|_| STORAGE)?;
        let plain = self
            .0
            .open_in_place(nonce, aead::Aad::from(context), data)
            .map_err(|_| STORAGE)?;
        serde_json::from_slice(plain).map_err(|_| STORAGE)
    }
}

pub(super) struct Archive {
    db: Connection,
    key: Key,
}

pub fn erase(directory: &Path) -> Result<()> {
    let path = directory.join(FILE);
    if path.try_exists().map_err(|_| STORAGE)? {
        let db = crate::storage::open_database(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        if db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))? != 1 {
            return Err(STORAGE);
        }
        db.execute("DELETE FROM traces", [])?;
    }
    Ok(())
}

impl Archive {
    pub(super) fn new(directory: &Path, key: Key) -> Result<Self> {
        crate::storage::ensure_directory(directory).map_err(|_| STORAGE)?;
        let mut db = crate::storage::open_database(&directory.join(FILE), Default::default())?;
        db.busy_timeout(std::time::Duration::from_millis(100))?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        match tx.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))? {
            0 => tx.execute_batch(
                "CREATE TABLE traces (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    summary BLOB NOT NULL,
                    response BLOB NOT NULL
                );
                PRAGMA user_version = 1;",
            )?,
            1 => (),
            _ => return Err(STORAGE),
        }
        tx.commit()?;
        Ok(Self { db, key })
    }

    pub(super) fn append(&mut self, entry: &mut Entry, response: &Value) -> Result<()> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT INTO traces (summary, response) VALUES (X'', X'')",
            [],
        )?;
        let id = tx.last_insert_rowid();
        entry.id = id;
        let summary = self.key.seal(entry, &format!("summary/{id}"))?;
        let body = self.key.seal(response, &format!("response/{id}"))?;
        tx.execute(
            "UPDATE traces SET summary=?1, response=?2 WHERE id=?3",
            params![summary, body, id],
        )?;
        tx.execute(
            "DELETE FROM traces WHERE id <= (SELECT id FROM traces ORDER BY id DESC LIMIT 1 OFFSET ?1)",
            [CAPACITY],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub(super) fn list(&self) -> Result<Index> {
        let mut statement = self
            .db
            .prepare("SELECT id, summary FROM traces ORDER BY id DESC LIMIT ?1")?;
        let mut rows = statement.query([CAPACITY])?;
        let mut index = Index::default();
        while let Some(row) = rows.next()? {
            let id: i64 = row.get(0)?;
            match self
                .key
                .open::<Entry>(row.get(1)?, &format!("summary/{id}"))
            {
                Ok(entry) if entry.id == id => index.entries.push(entry),
                _ => index.failed = true,
            }
        }
        Ok(index)
    }

    pub(super) fn response(&self, id: i64) -> Result<Value> {
        let bytes = self
            .db
            .query_row("SELECT response FROM traces WHERE id=?1", [id], |r| {
                r.get(0)
            })?;
        self.key.open(bytes, &format!("response/{id}"))
    }

    pub(super) fn clear(&self) -> Result<()> {
        self.db.execute("DELETE FROM traces", [])?;
        Ok(())
    }
}
