use super::{Failure, Result, Storage, DATABASE, NEWER, SCHEMA, UNAVAILABLE};
use rusqlite::{
    backup::{Backup, StepResult},
    Connection, OpenFlags,
};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

const BACKUP: Failure = Failure::new("STORAGE_UNAVAILABLE", "BACKUP");
const KEEP: usize = 3;

pub(super) struct Staging(PathBuf);

impl Staging {
    fn new(dir: &Path) -> Result<Self> {
        let path = dir.join(format!(".fomo-{}.tmp", Uuid::new_v4()));
        let mut options = fs::OpenOptions::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options
            .create_new(true)
            .write(true)
            .open(&path)
            .map_err(|_| UNAVAILABLE)?;
        Ok(Self(path))
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub(super) fn check(db: &Connection) -> Result<()> {
    let integrity = db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?;
    if integrity != "ok" || db.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(UNAVAILABLE);
    }
    Ok(())
}

fn copy(db: &Connection, path: &Path) -> Result<()> {
    let mut out = super::open_database(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    if !matches!(Backup::new(db, &mut out)?.step(-1)?, StepResult::Done) {
        return Err(UNAVAILABLE);
    }
    // WAL에만 있던 커밋도 포함하며, 복구할 때 부속 파일이 필요 없는 단일 파일로 만든다.
    out.execute_batch("PRAGMA journal_mode=DELETE")?;
    check(&out)
}

pub(super) fn initialize(
    directory: &Path,
    path: &Path,
    prepare: impl FnOnce(&Path) -> Result<()>,
) -> Result<()> {
    static FIRST_OPEN: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = FIRST_OPEN.lock().map_err(|_| UNAVAILABLE)?;
    if path.try_exists().map_err(|_| UNAVAILABLE)? {
        return Ok(());
    }
    let stage = Staging::new(directory)?;
    let legacy = directory.join("mock.sqlite3");
    if legacy.try_exists().map_err(|_| UNAVAILABLE)? {
        let db = super::open_database(&legacy, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let version = db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))?;
        if version > 3 {
            return Err(NEWER);
        }
        copy(&db, &stage.0)?;
    }
    prepare(&stage.0)?;
    // 다른 프로세스가 먼저 설치한 DB를 덮어쓰지 않는다.
    match fs::hard_link(&stage.0, path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(_) => Err(UNAVAILABLE),
    }
}

pub(super) fn snapshot(path: &Path, directory: &Path) -> Result<Staging> {
    let backups = directory.join("backups");
    super::ensure_directory(&backups).map_err(|_| BACKUP)?;
    let tmp = Staging::new(&backups).map_err(|_| BACKUP)?;
    let db = super::open_database(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_| BACKUP)?;
    copy(&db, &tmp.0).map_err(|_| BACKUP)?;
    Ok(tmp)
}

// 검증이 끝난 뒤 커밋 직전에만 복구 목록에 게시한다. 게시 실패 시 DB도 커밋하지 않는다.
pub(super) fn publish(
    tmp: Staging,
    schema: i64,
    commit: impl FnOnce() -> Result<()>,
) -> Result<String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| BACKUP)?
        .as_micros();
    let name = format!("fomo-{stamp:020}-v{schema}-{}.sqlite3", Uuid::new_v4());
    let path = tmp.0.with_file_name(&name);
    fs::rename(&tmp.0, &path).map_err(|_| BACKUP)?;
    if let Err(error) = commit() {
        fs::remove_file(path).map_err(|_| BACKUP)?;
        return Err(error);
    }
    Ok(name)
}

fn is_backup(name: &str) -> bool {
    let Some(rest) = name
        .strip_prefix("fomo-")
        .and_then(|s| s.strip_suffix(".sqlite3"))
    else {
        return false;
    };
    let Some((time, rest)) = rest.split_once("-v") else {
        return false;
    };
    let Some((version, id)) = rest.split_once('-') else {
        return false;
    };
    time.len() == 20
        && time.parse::<u128>().is_ok()
        && version.parse::<u32>().is_ok()
        && Uuid::parse_str(id).is_ok()
}

pub(super) fn prune(directory: &Path) {
    let Ok(entries) = fs::read_dir(directory.join("backups")) else {
        return;
    };
    let mut files: Vec<_> = entries
        .flatten()
        .filter(|e| {
            e.file_type().is_ok_and(|t| t.is_file())
                && e.file_name().to_str().is_some_and(is_backup)
        })
        .map(|e| e.path())
        .collect();
    files.sort_unstable();
    for path in files.iter().rev().skip(KEEP) {
        let _ = fs::remove_file(path);
    }
}

impl Storage {
    pub fn backup(&self) -> Result<String> {
        let tmp = snapshot(&self.1.join(DATABASE), &self.1)?;
        let name = publish(tmp, SCHEMA, || Ok(()))?;
        prune(&self.1);
        Ok(name)
    }
}
