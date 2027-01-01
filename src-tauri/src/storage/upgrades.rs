use super::*;
use serde_json::{json, Value};
use std::fs;

#[test]
fn sqlite_includes_wal_page_size_fix() {
    assert!(rusqlite::version_number() >= 3_054_000);
}

struct Profile(PathBuf);

impl Profile {
    fn new() -> Self {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn backups(&self) -> Vec<PathBuf> {
        let mut files = fs::read_dir(self.0.join("backups"))
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|p| p.extension().is_some_and(|s| s == "sqlite3"))
            .collect::<Vec<_>>();
        files.sort();
        files
    }

    fn legacy(&self) -> PathBuf {
        let path = self.0.join("mock.sqlite3");
        let db = Connection::open(&path).unwrap();
        db.execute_batch("CREATE TABLE tabs (position INTEGER PRIMARY KEY, module_id TEXT, title TEXT UNIQUE);
            CREATE TABLE workspace_views(position INTEGER PRIMARY KEY REFERENCES tabs(position) ON DELETE CASCADE,page TEXT,selected TEXT);
            CREATE TABLE stock_tabs(position INTEGER REFERENCES tabs(position) ON DELETE CASCADE, slot INTEGER,market TEXT,symbol TEXT,range TEXT, PRIMARY KEY(position,slot));
            INSERT INTO tabs VALUES(0,'trading','주식 거래');
            INSERT INTO workspace_views VALUES(0,'stock','NASDAQ:QQQ');
            INSERT INTO stock_tabs VALUES(0,0,'KOSPI','005930','1m'), (0,1,'NASDAQ','QQQ','6m');
            CREATE TABLE mock_traces(id INTEGER PRIMARY KEY,sample TEXT);
            PRAGMA user_version=3;").unwrap();
        path
    }
}

impl Drop for Profile {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}

fn watch() -> Value {
    json!({"kind":"watch","value":{
        "favorites":["NASDAQ:QQQ","KOSPI:005930","NYSE:BRK.B"],
        "groups":[{"id":"g1","name":"첫 그룹","members":["NASDAQ:QQQ","KOSPI:005930"]},
                  {"id":"g2","name":"두 번째","members":["NASDAQ:QQQ"]}],
        "sort":{"key":"rate","dir":-1}
    }})
}

fn setting(v: Value) -> settings::Setting {
    serde_json::from_value(v).unwrap()
}

fn state(db: &Storage) -> Value {
    json!({"tabs": db.load().unwrap(), "settings":db.settings().unwrap()})
}

#[cfg(unix)]
#[test]
fn new_storage_is_private_and_rejects_symlinks() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let root = Profile::new();
    let dir = root.0.join("profile");
    let db = Storage::open(&dir).unwrap();
    db.backup().unwrap();
    for path in [&dir, &dir.join("backups")] {
        assert_eq!(fs::metadata(path).unwrap().permissions().mode() & 0o077, 0);
    }
    assert!(!db
        .0
        .pragma_query_value(None, "trusted_schema", |r| r.get::<_, bool>(0))
        .unwrap());
    drop(db);
    symlink(&dir, root.0.join("alias")).unwrap();
    assert!(Storage::open(&root.0.join("alias")).is_err());
    symlink(dir.join(DATABASE), root.0.join(DATABASE)).unwrap();
    assert!(Storage::open(&root.0).is_err());
    assert!(Storage::open(&dir).is_ok());
}

#[test]
fn app_replacement_migrates_v3_then_backs_up_once_and_restores_all_preferences() {
    let root = Profile::new();
    let old = root.legacy();
    let before = fs::read(&old).unwrap();
    let mut db = Storage::open_version(&root.0, "0.1.0").unwrap();
    assert_eq!(before, fs::read(&old).unwrap());
    assert_eq!(root.backups().len(), 1);
    let first = Connection::open(&root.backups()[0]).unwrap();
    assert_eq!(
        first
            .query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        3
    );
    assert!(db.0.table_exists(None, "mock_traces").unwrap());
    db.save_setting(setting(watch()), 0).unwrap();
    db.save_setting(setting(json!({"kind":"mode","value":"dark"})), 0)
        .unwrap();
    let expected = state(&db);
    assert_eq!(expected["tabs"][0]["view"]["selected"], "NASDAQ:QQQ");
    assert_eq!(expected["tabs"][0]["view"]["stocks"][0]["range"], "1m");
    assert_eq!(expected["settings"]["watch"]["value"], watch()["value"]);
    drop(db);

    let next = Storage::open_version(&root.0, "0.1.1").unwrap();
    assert_eq!(state(&next), expected);
    drop(next);
    assert_eq!(
        state(&Storage::open_version(&root.0, "0.1.1").unwrap()),
        expected
    );
    let files = root.backups();
    assert_eq!(files.len(), 2);
    let restored = Profile::new();
    fs::copy(&files[1], restored.0.join(DATABASE)).unwrap();
    let restored_db = Storage::open_version(&restored.0, "0.1.0").unwrap();
    assert_eq!(state(&restored_db), expected);
    assert!(!restored.0.join("backups").exists());
}

#[test]
fn blocked_backup_and_failed_migration_leave_original_unchanged() {
    let root = Profile::new();
    let legacy = root.legacy();
    let before = fs::read(&legacy).unwrap();
    let blocked = root.0.join("backups");
    fs::write(&blocked, b"").unwrap();
    assert!(matches!(
        Storage::open(&root.0),
        Err(Failure {
            reason: "BACKUP",
            ..
        })
    ));
    assert!(!root.0.join(DATABASE).exists());
    assert_eq!(fs::read(&legacy).unwrap(), before);
    fs::remove_file(blocked).unwrap();
    let current = root.0.join(DATABASE);
    fs::copy(legacy, &current).unwrap();
    // 이전 중 두 번째 CREATE TABLE을 실패시켜 첫 번째 변경까지 취소되는지 확인한다.
    Connection::open(&current)
        .unwrap()
        .execute_batch("CREATE TABLE preferences(id INTEGER)")
        .unwrap();
    assert!(Storage::open(&root.0).is_err());
    let db = Connection::open(current).unwrap();
    assert!(!db.table_exists(None, "installation").unwrap());
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        3
    );
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM stock_tabs", [], |r| r
            .get::<_, u32>(0))
            .unwrap(),
        2
    );
}

#[test]
fn repeated_failed_upgrade_does_not_replace_or_accumulate_backups() {
    let root = Profile::new();
    let mut db = Storage::open_version(&root.0, "previous").unwrap();
    db.save_setting(setting(watch()), 0).unwrap();
    for _ in 0..3 {
        db.backup().unwrap();
    }
    let backups = root.backups();
    let expected = state(&db);
    let pending = backup::snapshot(&root.0.join(DATABASE), &root.0).unwrap();
    assert_eq!(
        backup::publish(pending, SCHEMA, || Err(UNAVAILABLE)),
        Err(UNAVAILABLE)
    );
    assert_eq!(root.backups(), backups);
    db.0.execute("UPDATE preferences SET data='{}'", [])
        .unwrap();
    drop(db);
    let original = fs::read(root.0.join(DATABASE)).unwrap();
    for _ in 0..5 {
        assert!(Storage::open_version(&root.0, "next").is_err());
        assert_eq!(root.backups(), backups);
        assert_eq!(fs::read_dir(root.0.join("backups")).unwrap().count(), 3);
        assert_eq!(fs::read(root.0.join(DATABASE)).unwrap(), original);
    }
    for path in backups {
        let profile = Profile::new();
        fs::copy(path, profile.0.join(DATABASE)).unwrap();
        assert_eq!(
            state(&Storage::open_version(&profile.0, "previous").unwrap()),
            expected
        );
    }
    let conn = Connection::open(root.0.join(DATABASE)).unwrap();
    conn.execute(
        "UPDATE preferences SET data=?1",
        [watch()["value"].to_string()],
    )
    .unwrap();
    drop(conn);
    let next = Storage::open_version(&root.0, "next").unwrap();
    assert_eq!(state(&next), expected);
    assert_eq!(root.backups().len(), 3);
    next.backup().unwrap();
    assert_eq!(root.backups().len(), 3);
}

#[test]
fn backup_includes_committed_wal_and_rotates_only_owned_files() {
    let root = Profile::new();
    let mut db = Storage::open(&root.0).unwrap();
    db.0.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0")
        .unwrap();
    db.save_setting(setting(watch()), 0).unwrap();
    let first = db.backup().unwrap();
    let folder = root.0.join("backups");
    let other = folder.join("fomo-personal.sqlite3");
    fs::write(&other, b"keep").unwrap();
    for i in 0..4 {
        db.save_setting(setting(json!({"kind":"mode","value":"light"})), i)
            .unwrap();
        let name = db.backup().unwrap();
        let check = Connection::open(folder.join(name)).unwrap();
        assert_eq!(
            json!(settings::read(&check).unwrap())["mode"]["revision"],
            i + 1
        );
        assert_eq!(
            json!(settings::read(&check).unwrap())["watch"]["value"],
            watch()["value"]
        );
    }
    assert!(!folder.join(first).exists());
    assert_eq!(fs::read(other).unwrap(), b"keep");
    assert_eq!(root.backups().len(), 4);
}

#[test]
fn independent_revisions_and_explicit_empty_list_survive_multiple_windows() {
    let root = Profile::new();
    let mut a = Storage::open(&root.0).unwrap();
    let mut b = Storage::open(&root.0).unwrap();
    a.save_setting(setting(watch()), 0).unwrap();
    b.save_setting(setting(json!({"kind":"mode","value":"system"})), 0)
        .unwrap();
    let mut empty = watch();
    empty["value"]["favorites"] = json!([]);
    empty["value"]["groups"] = json!([]);
    assert_eq!(a.save_setting(setting(empty.clone()), 1).unwrap(), 2);
    assert_eq!(b.save_setting(setting(watch()), 1), Err(settings::CONFLICT));
    assert_eq!(b.save_setting(setting(watch()), 0), Err(settings::CONFLICT));
    let saved = state(&Storage::open(&root.0).unwrap());
    assert_eq!(saved["settings"]["watch"]["value"], empty["value"]);
    assert_eq!(saved["settings"]["mode"]["value"], "system");
}

#[test]
fn invalid_items_and_unknown_fields_are_rejected_without_overwriting() {
    let root = Profile::new();
    let mut db = Storage::open(&root.0).unwrap();
    db.save_setting(setting(watch()), 0).unwrap();
    for (field, bad) in [
        ("favorites", json!(["NASDAQ:QQQ", "NASDAQ:QQQ"])),
        (
            "groups",
            json!([{"name":"그룹","id":"x","members":["NASDAQ:NVDA"]}]),
        ),
        ("sort", json!({"key":"side","dir":1})),
    ] {
        let mut v = watch();
        v["value"][field] = bad;
        assert!(db.save_setting(setting(v), 1).is_err());
    }
    let mut v = watch();
    v["value"]["account"] = json!({});
    assert!(serde_json::from_value::<settings::Setting>(v).is_err());
    assert_eq!(state(&db)["settings"]["watch"]["revision"], 1);
}

#[test]
fn unknown_or_damaged_user_database_never_falls_back_to_old_tabs() {
    for data in [b"".as_slice(), b"not-sqlite"] {
        let root = Profile::new();
        root.legacy();
        let path = root.0.join(DATABASE);
        fs::write(&path, data).unwrap();
        assert!(Storage::open(&root.0).is_err());
        assert_eq!(fs::read(path).unwrap(), data);
    }
}

// 앱에서 만든 실제 백업 형식을 임시 홈에서 복구한다. 실행 여부만 모의한다.
#[cfg(target_os = "macos")]
mod restore_command {
    use super::*;
    use std::process::Command;

    fn run(home: &Profile, action: &str, input: &str, process: u8, success: bool) -> String {
        let output = Command::new("/bin/zsh")
            .args([
                "-fc",
                r#"
                source ../scripts/restore.command
                pgrep() { return "$PROCESS_STATUS"; }
                restore ${ACTION:+"$ACTION"} <<< "$REPLY_TEXT"
            "#,
            ])
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .env_clear()
            .env("HOME", &home.0)
            .env("ACTION", action)
            .env("REPLY_TEXT", input)
            .env("PROCESS_STATUS", process.to_string())
            .output()
            .unwrap();
        let log = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(output.status.success(), success, "{log}");
        log
    }

    fn profile(home: &Profile) -> PathBuf {
        home.0.join("Library/Application Support/local.fomo.macos")
    }

    #[test]
    fn fresh_install_and_upgrade_restore_the_entire_workspace() {
        let current = env!("CARGO_PKG_VERSION");
        for initial in [current, "0.1.0", "0.1.1", "0.1.2", "0.1.3", "0.2.0"] {
            let home = Profile::new();
            let dir = profile(&home);
            let mut db = Storage::open_version(&dir, initial).unwrap();
            let empty = state(&db);
            assert_eq!(empty["tabs"], json!([]));
            assert!(empty["settings"]["watch"].is_null());
            assert!(empty["settings"]["mode"].is_null());
            let backups = dir.join("backups");
            assert!(!backups.exists());
            db.save_setting(setting(watch()), 0).unwrap();
            db.save_setting(setting(json!({"kind":"mode","value":"dark"})), 0)
                .unwrap();
            let tab = serde_json::from_value(json!({
                "moduleId":"trading", "title":"주식 거래",
                "view":{"page":"stock", "selected":"NASDAQ:QQQ", "stocks":[
                    {"market":"KOSPI","symbol":"005930","range":"1m"},
                    {"market":"NASDAQ","symbol":"QQQ","range":"6m"}
                ]}
            }))
            .unwrap();
            db.save(&[tab]).unwrap();
            let expected = state(&db);
            db.backup().unwrap();
            drop(db);

            let mut db = Storage::open(&dir).unwrap();
            assert_eq!(state(&db), expected);
            assert_eq!(
                fs::read_dir(&backups).unwrap().count(),
                if initial == current { 1 } else { 2 }
            );
            db.save(&[]).unwrap();
            db.save_setting(setting(json!({"kind":"mode","value":"light"})), 1)
                .unwrap();
            let modified = state(&db);
            drop(db);

            run(&home, "--latest", "", 1, true);
            assert_eq!(state(&Storage::open(&dir).unwrap()), expected);
            run(&home, "--undo", "", 1, true);
            assert_eq!(state(&Storage::open(&dir).unwrap()), modified);
        }
    }

    #[test]
    fn latest_selection_and_undo_restore_settings_without_changing_backups() {
        let home = Profile::new();
        let dir = profile(&home);
        let mut db = Storage::open(&dir).unwrap();
        db.save_setting(setting(watch()), 0).unwrap();
        let first = state(&db);
        let original = dir.join("backups").join(db.backup().unwrap());
        let bytes = fs::read(&original).unwrap();
        db.save_setting(setting(json!({"kind":"mode","value":"dark"})), 0)
            .unwrap();
        let second = state(&db);
        db.backup().unwrap();
        db.save_setting(setting(json!({"kind":"mode","value":"light"})), 1)
            .unwrap();
        let current = state(&db);
        drop(db);
        let other = dir.join("instruments.sqlite3");
        fs::write(&other, b"keep").unwrap();

        run(&home, "--latest", "", 1, true);
        assert_eq!(state(&Storage::open(&dir).unwrap()), second);
        run(&home, "--undo", "", 1, true);
        assert_eq!(state(&Storage::open(&dir).unwrap()), current);
        let menu = run(&home, "", "2", 1, true);
        assert!(menu.contains("KST"));
        assert_eq!(state(&Storage::open(&dir).unwrap()), first);
        assert_eq!(fs::read(&original).unwrap(), bytes);
        assert_eq!(fs::read(&other).unwrap(), b"keep");
        fs::remove_file(dir.join(DATABASE)).unwrap();
        run(&home, "--latest", "", 1, true);
        run(&home, "--undo", "", 1, false);
        assert_eq!(state(&Storage::open(&dir).unwrap()), second);
    }

    #[test]
    fn undo_includes_committed_changes_from_a_leftover_wal() {
        let home = Profile::new();
        let dir = profile(&home);
        let db = Storage::open(&dir).unwrap();
        let original = state(&db);
        db.backup().unwrap();
        drop(db);

        // 다른 임시 DB의 본체와 WAL을 복사해 비정상 종료 직후를 재현한다.
        let source = Profile::new();
        let mut db = Storage::open(&source.0).unwrap();
        db.0.execute_batch("PRAGMA journal_mode=WAL").unwrap();
        db.save_setting(setting(watch()), 0).unwrap();
        let with_watch = state(&db);
        for name in [DATABASE, "fomo.sqlite3-wal"] {
            fs::copy(source.0.join(name), dir.join(name)).unwrap();
        }
        drop(db);

        run(&home, "--latest", "", 1, true);
        assert_eq!(state(&Storage::open(&dir).unwrap()), original);
        run(&home, "--undo", "", 1, true);
        assert_eq!(state(&Storage::open(&dir).unwrap()), with_watch);
    }

    #[test]
    fn tab_only_backup_requires_explicit_consent() {
        let home = Profile::new();
        let dir = profile(&home);
        fs::create_dir_all(&dir).unwrap();
        let source = Profile::new();
        fs::copy(source.legacy(), dir.join("mock.sqlite3")).unwrap();
        let mut db = Storage::open(&dir).unwrap();
        db.save_setting(setting(watch()), 0).unwrap();
        let current = state(&db);
        drop(db);
        run(&home, "--latest", "", 1, false);
        run(&home, "", "1\n", 1, true);
        assert_eq!(state(&Storage::open(&dir).unwrap()), current);
        run(&home, "", "1\n복구", 1, true);
        let restored = state(&Storage::open(&dir).unwrap());
        assert_eq!(restored["tabs"], current["tabs"]);
        assert!(restored["settings"]["watch"].is_null());
        run(&home, "--undo", "", 1, true);
        assert_eq!(state(&Storage::open(&dir).unwrap()), current);
    }

    #[test]
    fn latest_never_falls_back_to_an_older_backup_if_the_newest_is_a_link() {
        let home = Profile::new();
        let dir = profile(&home);
        let mut db = Storage::open(&dir).unwrap();
        db.backup().unwrap();
        let newest = dir.join("backups").join(db.backup().unwrap());
        db.save_setting(setting(watch()), 0).unwrap();
        drop(db);
        let live = dir.join(DATABASE);
        let bytes = fs::read(&live).unwrap();
        let outside = home.0.join("untouched");
        fs::rename(&newest, &outside).unwrap();
        std::os::unix::fs::symlink(&outside, newest).unwrap();
        run(&home, "--latest", "", 1, false);
        assert_eq!(fs::read(live).unwrap(), bytes);
        assert!(!dir.join("before-restore").exists());
    }

    #[test]
    fn rejects_settings_and_tabs_the_app_cannot_read_before_replacing_files() {
        let home = Profile::new();
        let dir = profile(&home);
        let mut db = Storage::open(&dir).unwrap();
        db.save_setting(setting(watch()), 0).unwrap();
        let file = dir.join("backups").join(db.backup().unwrap());
        drop(db);
        run(&home, "--latest", "", 1, true);
        let original = fs::read(dir.join(DATABASE)).unwrap();
        let previous = || {
            fs::read_dir(dir.join("before-restore"))
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .collect::<Vec<_>>()
        };
        let undo = previous();
        let rejected = || {
            let candidate = fs::read(&file).unwrap();
            run(&home, "--latest", "", 1, false);
            assert_eq!(fs::read(dir.join(DATABASE)).unwrap(), original);
            assert_eq!(fs::read(&file).unwrap(), candidate);
            assert_eq!(previous(), undo);
        };
        let conn = Connection::open(&file).unwrap();
        for (field, value) in [
            ("sort", json!({})),
            ("sort", json!({"key":"rate","dir":0})),
            ("sort", json!({"key":"side","dir":1})),
            (
                "groups",
                json!([{"id":"a","name":"그룹","members":[]},{"id":"b","name":" 그룹 ","members":[]}]),
            ),
            (
                "groups",
                json!([{"id":"a","name":"A","members":["NYSE:OTHER"]}]),
            ),
            ("favorites", json!(["NASDAQ:QQQ", "NASDAQ:QQQ"])),
            ("extra", json!(null)),
        ] {
            let mut invalid = watch()["value"].clone();
            invalid[field] = value;
            conn.execute("UPDATE preferences SET data=?1", [invalid.to_string()])
                .unwrap();
            assert!(settings::read(&conn).is_err());
            rejected();
        }
        conn.execute(
            "UPDATE preferences SET data=?1",
            [watch()["value"].to_string()],
        )
        .unwrap();
        conn.execute_batch(
            "INSERT INTO tabs VALUES(0,'trading','주식 거래');
            INSERT INTO workspace_views VALUES(0,'stock','NASDAQ:OTHER');
            INSERT INTO stock_tabs VALUES(0,0,'NASDAQ','QQQ','1y');",
        )
        .unwrap();
        assert!(Storage::read_tabs(&conn).is_err());
        rejected();
        conn.execute_batch("UPDATE workspace_views SET selected='NASDAQ:QQQ'")
            .unwrap();
        let expected = Storage::read_tabs(&conn).unwrap();
        drop(conn);
        run(&home, "--latest", "", 1, true);
        assert_eq!(Storage::open(&dir).unwrap().load().unwrap(), expected);
    }

    #[test]
    fn aborts_without_replacing_data_or_skipping_bad_backups() {
        let home = Profile::new();
        let dir = profile(&home);
        let mut db = Storage::open(&dir).unwrap();
        db.backup().unwrap();
        let file = dir.join("backups").join(db.backup().unwrap());
        db.save_setting(setting(watch()), 0).unwrap();
        drop(db);
        let live = dir.join(DATABASE);
        let bytes = fs::read(&live).unwrap();
        for process in [0, 3] {
            run(&home, "--latest", "", process, false);
        }
        run(&home, "", "", 1, true);
        run(&home, "", "0", 1, false);
        Connection::open(&file)
            .unwrap()
            .execute_batch("PRAGMA user_version=5")
            .unwrap();
        run(&home, "--latest", "", 1, false);
        fs::write(&file, b"damaged").unwrap();
        run(&home, "--latest", "", 1, false);
        assert_eq!(fs::read(file).unwrap(), b"damaged");
        assert_eq!(fs::read(live).unwrap(), bytes);
        assert!(!dir.join("before-restore").exists());
        assert!(!fs::read_dir(dir).unwrap().flatten().any(|entry| entry
            .file_type()
            .unwrap()
            .is_dir()
            && entry.file_name().to_string_lossy().starts_with(".restore.")));
    }
}
