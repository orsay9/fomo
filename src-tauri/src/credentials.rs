use crate::broker::accounts::{erase_traces, TraceKey};
use crate::broker::{self, orders, ConnectRequest, Session, SessionInfo};
use crate::domain::{Failure, Result};
use core_foundation::data::CFData;
use security_framework::{
    base::Error,
    item::{
        update_item, ItemAddOptions, ItemAddValue, ItemClass, ItemSearchOptions, ItemUpdateOptions,
        ItemUpdateValue, Location, SearchResult,
    },
    os::macos::keychain::SecKeychain,
};
use security_framework_sys::base::{errSecAuthFailed, errSecDuplicateItem, errSecItemNotFound};
use serde::Serialize;
use std::sync::{LazyLock, Mutex};
use tauri::{Emitter, Manager, WebviewWindow};
use zeroize::Zeroizing;

const SERVICE: &str = "local.fomo.macos.kakaopaysec.openapi";
const ACCOUNT: &str = "default";
const LABEL: &str = "fomo_kakaopaysec_credentials";
const UNAVAILABLE: Failure = Failure::new("UNAVAILABLE", "KEYCHAIN");
const CHANGED: Failure = Failure::new("CONFLICT", "KEYCHAIN_CHANGED");

#[derive(Serialize, serde::Deserialize)]
struct StoredPair<'a> {
    fomo_kakaopaysec_client_id: &'a str,
    fomo_kakaopaysec_client_secret: &'a str,
}

fn failure(error: Error) -> Failure {
    let code = error.code();
    if code == errSecItemNotFound || code == errSecDuplicateItem {
        CHANGED
    } else if code == errSecAuthFailed || matches!(code, -128 | -25308) {
        // errSecUserCanceled, errSecInteractionNotAllowed
        Failure::new("FORBIDDEN", "KEYCHAIN_ACCESS")
    } else {
        UNAVAILABLE
    }
}

trait Store {
    fn registered(&self) -> Result<bool>;
    fn save(&mut self, pair: &[u8], replace: bool) -> Result<()>;
    fn delete(&mut self) -> Result<()>;
}

fn query(keychain: &SecKeychain) -> ItemSearchOptions {
    let mut query = ItemSearchOptions::new();
    query
        .keychains(std::slice::from_ref(keychain))
        .class(ItemClass::generic_password())
        .service(SERVICE)
        .account(ACCOUNT);
    query
}

impl Store for SecKeychain {
    fn registered(&self) -> Result<bool> {
        // 속성만 조회한다. 두 키 모두 항목의 암호 데이터에만 들어 있다.
        match query(self).load_attributes(true).search() {
            Ok(items) => Ok(!items.is_empty()),
            Err(error) if error.code() == errSecItemNotFound => Ok(false),
            Err(error) => Err(failure(error)),
        }
    }

    fn save(&mut self, pair: &[u8], replace: bool) -> Result<()> {
        let data = CFData::from_buffer(pair);
        if replace {
            update_item(
                &query(self),
                ItemUpdateOptions::new()
                    .set_label(LABEL)
                    .set_value(ItemUpdateValue::Data(data)),
            )
        } else {
            ItemAddOptions::new(ItemAddValue::Data {
                class: ItemClass::generic_password(),
                data,
            })
            .set_location(Location::FileKeychain(self.clone()))
            .set_service(SERVICE)
            .set_account_name(ACCOUNT)
            .set_label(LABEL)
            .add()
        }
        .map_err(failure)
    }

    fn delete(&mut self) -> Result<()> {
        query(self).delete().map_err(failure)
    }
}

#[derive(Serialize)]
pub struct Status {
    #[serde(
        rename = "traceCleanupFailed",
        skip_serializing_if = "std::ops::Not::not"
    )]
    trace_cleanup_failed: bool,
    registered: bool,
    revision: u64,
}

enum Request {
    Status,
    Set {
        id: Zeroizing<String>,
        secret: Zeroizing<String>,
        replace: bool,
        revision: u64,
    },
    Delete {
        revision: u64,
    },
}

fn execute(store: &mut impl Store, current: &mut u64, request: Request) -> Result<Status> {
    let registered = match request {
        Request::Status => {
            return Ok(Status {
                trace_cleanup_failed: false,
                registered: store.registered()?,
                revision: *current,
            })
        }
        Request::Set { revision, .. } | Request::Delete { revision } if revision != *current => {
            return Err(CHANGED);
        }
        Request::Set {
            id,
            secret,
            replace,
            ..
        } => {
            if [&id, &secret]
                .iter()
                .any(|s| s.is_empty() || s.chars().any(|c| c.is_whitespace() || c.is_control()))
            {
                return Err(Failure::invalid("CREDENTIALS"));
            }
            let pair = StoredPair {
                fomo_kakaopaysec_client_id: &id,
                fomo_kakaopaysec_client_secret: &secret,
            };
            let value = Zeroizing::new(serde_json::to_vec(&pair).map_err(|_| UNAVAILABLE)?);
            store.save(&value, replace)?;
            true
        }
        Request::Delete { .. } => {
            store.delete()?;
            false
        }
    };
    *current += 1;
    Ok(Status {
        trace_cleanup_failed: false,
        registered,
        revision: *current,
    })
}

// 로컬 개발 스크립트에서만 추가 암호 확인을 생략한다. 배포 프로필은 항상 인증한다.
const LOCAL_DEVELOPMENT: bool = cfg!(all(
    fomo_debug_profile,
    debug_assertions,
    feature = "local-development"
));

fn valid_development_signature() -> bool {
    unsafe extern "C" {
        fn fomo_valid_development_signature() -> bool;
    }
    // SAFETY: 현재 프로세스의 코드 서명만 검사하며 포인터를 전달하지 않는다.
    LOCAL_DEVELOPMENT && unsafe { fomo_valid_development_signature() }
}

fn confirm_password() -> bool {
    unsafe extern "C" {
        fn fomo_confirm_token_password() -> bool;
    }
    // SAFETY: 인자와 포인터가 없는 macOS 동기 함수이며 auth_task의 작업 스레드에서 호출한다.
    unsafe { fomo_confirm_token_password() }
}

fn authorize_issuance(
    development: bool,
    confirm: impl FnOnce() -> bool,
    read: impl FnOnce() -> Result<String>,
) -> Result<String> {
    if !development && !confirm() {
        return Err(Failure::new("FORBIDDEN", "PASSWORD_REQUIRED"));
    }
    read()
}

fn token_form(keychain: &SecKeychain, trace_key: &mut Option<TraceKey>) -> Result<String> {
    let mut items = query(keychain).load_data(true).search().map_err(failure)?;
    let Some(SearchResult::Data(data)) = items.pop() else {
        return Err(UNAVAILABLE);
    };
    let bytes = Zeroizing::new(data);
    let pair: StoredPair = serde_json::from_slice(&bytes)
        .map_err(|_| Failure::new("INVALID_ARGUMENT", "KEY_FORMAT"))?;
    *trace_key = TraceKey::derive(
        pair.fomo_kakaopaysec_client_id,
        pair.fomo_kakaopaysec_client_secret,
    );
    Ok(broker::token_form(
        pair.fomo_kakaopaysec_client_id,
        pair.fomo_kakaopaysec_client_secret,
    ))
}

#[derive(Default)]
struct Auth {
    revision: u64,
    started: bool,
    registered: Option<bool>,
    session: Session,
    directory: Option<std::path::PathBuf>,
}

#[derive(Serialize, PartialEq)]
pub struct Connection {
    registered: Option<bool>,
    session: Option<SessionInfo>,
    error: Option<Failure>,
}

impl Auth {
    // 포커스 복귀 시 외부에서 삭제한 키도 감지한다. 암호 데이터는 읽지 않는다.
    fn check_registration(&mut self, store: &impl Store) -> Result<()> {
        if self.registered == Some(true) && !store.registered()? {
            self.registered = Some(false);
            self.revision += 1;
            self.session = Session::default();
            self.session.failure = Some(CHANGED);
        }
        Ok(())
    }

    fn state(&mut self) -> Connection {
        Connection {
            registered: self.registered,
            session: self.session.info(),
            error: self.session.failure,
        }
    }

    // 모든 창이 같은 잠금을 쓴다. 암호 취소나 키체인 실패도 시작 시도 한 번으로 센다.
    fn startup(&mut self, main: bool, connect: impl FnOnce(&mut Self) -> Result<()>) {
        if main && !self.started && self.revision == 0 {
            self.started = true;
            self.session.failure = connect(self).err();
        }
    }

    fn connect(&mut self, request: ConnectRequest, automatic: bool) -> Result<()> {
        let keychain = SecKeychain::default().map_err(failure)?;
        let registered = keychain.registered()?;
        self.registered = Some(registered);
        if !registered {
            self.session = Session::default();
            return if automatic { Ok(()) } else { Err(CHANGED) };
        }
        let mut trace_key = None;
        let result = self.session.connect(request, || {
            authorize_issuance(valid_development_signature(), confirm_password, || {
                token_form(&keychain, &mut trace_key)
            })
        });
        if let (Some(directory), Some(key)) = (&self.directory, trace_key) {
            self.session.attach_traces(directory, key);
        }
        result
    }
}

fn with_auth<T>(window: &WebviewWindow, task: impl FnOnce(&mut Auth) -> Result<T>) -> Result<T> {
    static AUTH: LazyLock<Mutex<Auth>> = LazyLock::new(Default::default);
    let mut auth = AUTH.lock().map_err(|_| UNAVAILABLE)?;
    auth.directory = window.path().app_data_dir().ok();
    let revision = auth.revision;
    let previous = auth.state();
    let trace_version = auth.session.trace_version();
    let result = task(&mut auth);
    let changed = revision != auth.revision || previous != auth.state();
    let traces_changed = trace_version != auth.session.trace_version();
    drop(auth);
    if traces_changed {
        let _ = window.emit("account-traces-changed", ());
    }
    if changed {
        let _ = window.emit("credential-changed", ());
    }
    result
}

async fn auth_task<T: Send + 'static>(
    window: WebviewWindow,
    task: impl FnOnce(&mut Auth) -> Result<T> + Send + 'static,
) -> Result<T> {
    crate::check_app_page(&window)?;
    tauri::async_runtime::spawn_blocking(move || with_auth(&window, task))
        .await
        .map_err(|_| UNAVAILABLE)?
}

// 계좌 목록을 갱신하는 인증과 잔고·환율 조회만 순서대로 실행한다.
// 인증 잠금을 얻기 전에 기다려 시세·키 삭제·세션 만료 처리를 막지 않는다.
async fn account_task<T: Send + 'static>(
    window: WebviewWindow,
    task: impl FnOnce(&WebviewWindow) -> Result<T> + Send + 'static,
) -> Result<T> {
    crate::check_app_page(&window)?;
    static ACCOUNTS: Mutex<()> = Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = ACCOUNTS.lock().map_err(|_| UNAVAILABLE)?;
        task(&window)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

async fn account_read<T: Send + 'static>(
    window: WebviewWindow,
    issued_at: u64,
    task: impl FnOnce(&mut broker::accounts::AccountRead) -> Result<T> + Send + 'static,
) -> Result<T> {
    account_task(window, move |window| {
        let mut read = with_auth(window, |auth| auth.session.start_accounts(issued_at))?;
        let result = task(&mut read);
        with_auth(window, |auth| auth.session.finish_accounts(read, result))
    })
    .await
}

async fn keychain_task(window: WebviewWindow, request: Request) -> Result<Status> {
    auth_task(window, move |auth| {
        let mut keychain = SecKeychain::default().map_err(failure)?;
        let previous = auth.revision;
        let mut result = execute(&mut keychain, &mut auth.revision, request)?;
        auth.registered = Some(result.registered);
        if previous != auth.revision {
            result.trace_cleanup_failed = auth
                .directory
                .as_ref()
                .is_none_or(|dir| erase_traces(dir).is_err());
        }
        if previous != auth.revision || !result.registered {
            auth.session = Session::default();
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn credential_startup(window: WebviewWindow) -> Result<()> {
    let main = window.label() == "main";
    let request = ConnectRequest::new(true);
    account_task(window, move |window| {
        with_auth(window, |auth| {
            auth.startup(main, |auth| auth.connect(request, true));
            Ok(())
        })
    })
    .await
}

#[tauri::command]
pub async fn credential_session(window: WebviewWindow) -> Result<Connection> {
    auth_task(window, |auth| {
        if auth.registered == Some(true) {
            auth.check_registration(&SecKeychain::default().map_err(failure)?)?;
        }
        Ok(auth.state())
    })
    .await
}

#[tauri::command]
pub async fn account_traces(
    window: WebviewWindow,
    issued_at: u64,
    clear: bool,
) -> Result<broker::accounts::TraceIndex> {
    auth_task(window, move |auth| {
        auth.session.account_traces(issued_at, clear)
    })
    .await
}

#[tauri::command]
pub async fn account_trace_response(
    window: WebviewWindow,
    issued_at: u64,
    id: i64,
) -> Result<serde_json::Value> {
    auth_task(window, move |auth| {
        auth.session.account_trace_response(issued_at, id)
    })
    .await
}

#[tauri::command]
pub async fn instrument_catalog(window: WebviewWindow) -> Result<Vec<broker::market::Listing>> {
    auth_task(window, |auth| {
        broker::market::catalog(auth.directory.as_deref().ok_or(UNAVAILABLE)?)
    })
    .await
}

#[tauri::command]
pub async fn market_rates(
    window: WebviewWindow,
    issued_at: u64,
) -> Result<broker::accounts::MarketRates> {
    let requested = std::time::Instant::now();
    account_read(window, issued_at, move |read| read.market_rates(requested)).await
}

#[tauri::command]
pub async fn market_read(
    window: WebviewWindow,
    issued_at: u64,
    query: broker::market::Query,
    watch: Option<bool>,
) -> Result<serde_json::Value> {
    let requested = std::time::Instant::now();
    let since = broker::now_ms();
    let (access, directory) = auth_task(window.clone(), move |auth| {
        Ok((
            auth.session.market_access(issued_at)?,
            auth.directory.clone().ok_or(UNAVAILABLE)?,
        ))
    })
    .await?;
    let (result, batch) = tauri::async_runtime::spawn_blocking(move || {
        let batch = broker::accounts::TraceBatch::market(
            watch == Some(true) && matches!(query, broker::market::Query::Prices { .. }),
        );
        let response = access.read(query, requested, since, &directory, &batch);
        (response, batch)
    })
    .await
    .map_err(|_| UNAVAILABLE)?;
    let rejected = result
        .as_ref()
        .err()
        .copied()
        .filter(|e| broker::connection_lost(*e));
    if !batch.is_empty() || rejected.is_some() {
        auth_task(window, move |auth| {
            auth.session.record_market(issued_at, batch);
            if let Some(error) = rejected {
                auth.session.market_rejected(issued_at, error);
            }
            Ok(())
        })
        .await?;
    }
    result
}

#[tauri::command]
pub async fn account_snapshot(
    window: WebviewWindow,
    issued_at: u64,
    reuse: bool,
    screen: broker::accounts::AccountScreen,
) -> Result<broker::accounts::Snapshot> {
    let requested = std::time::Instant::now();
    account_read(window, issued_at, move |read| {
        read.account_snapshot(requested, reuse, screen)
    })
    .await
}

#[tauri::command]
pub async fn credential_connect(
    window: WebviewWindow,
    revision: u64,
    allow_issue: bool,
) -> Result<Status> {
    let request = ConnectRequest::new(allow_issue);
    account_task(window, move |window| {
        with_auth(window, |auth| {
            if revision != auth.revision {
                return Err(CHANGED);
            }
            auth.started = true;
            let result = auth.connect(request, false);
            auth.session.failure = result.err();
            result?;
            Ok(Status {
                trace_cleanup_failed: false,
                registered: true,
                revision,
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn credential_status(window: WebviewWindow) -> Result<Status> {
    keychain_task(window, Request::Status).await
}

#[tauri::command]
pub async fn credential_set(
    window: WebviewWindow,
    client_id: String,
    client_secret: String,
    replace: bool,
    revision: u64,
) -> Result<Status> {
    keychain_task(
        window,
        Request::Set {
            id: Zeroizing::new(client_id),
            secret: Zeroizing::new(client_secret),
            replace,
            revision,
        },
    )
    .await
}

#[tauri::command]
pub async fn credential_delete(window: WebviewWindow, revision: u64) -> Result<Status> {
    keychain_task(window, Request::Delete { revision }).await
}

#[tauri::command]
pub async fn order_accounts(
    window: WebviewWindow,
    issued_at: u64,
) -> Result<Vec<broker::accounts::OrderAccount>> {
    account_read(window, issued_at, |read| read.order_accounts()).await
}

async fn order_task(
    window: WebviewWindow,
    issued_at: u64,
    account_ref: String,
    review: bool,
    run: impl FnOnce(orders::Access) -> Result<serde_json::Value> + Send + 'static,
) -> Result<serde_json::Value> {
    let access = account_read(window.clone(), issued_at, move |r| {
        r.order_access(&account_ref, review)
    })
    .await?;
    let owner = access.owner.clone();
    let result = tauri::async_runtime::spawn_blocking(move || run(access))
        .await
        .map_err(|_| Failure::new("BROKER", "INVALID_RESPONSE"))?;
    // 주문 HTTP 대기 중에는 계좌 잠금을 잡지 않는다. 목록이 다른 조회로 이동해 있을 수 있어
    // 제한 응답만 계좌 작업과 직렬화하고 원래 세션에서 캐시를 무효화한다.
    if matches!(result, Err(broker::accounts::UNAVAILABLE)) {
        return account_read(window, issued_at, move |read| read.reject_order(&owner)).await;
    }
    auth_task(window, move |auth| {
        if owner.strong_count() == 0 {
            return Err(Failure::new("BROKER", "EXPIRED_TOKEN"));
        }
        auth.session.market_access(issued_at)?;
        if let Err(e) = &result {
            if broker::connection_lost(*e) {
                auth.session.market_rejected(issued_at, *e)
            }
        }
        result
    })
    .await
}

#[tauri::command]
pub async fn order_capacity(
    window: WebviewWindow,
    issued_at: u64,
    account_ref: String,
    instrument: orders::Instrument,
    side: orders::Side,
) -> Result<serde_json::Value> {
    order_task(window, issued_at, account_ref, true, move |a| {
        a.capacity(instrument, side)
    })
    .await
}
#[tauri::command]
pub async fn order_check(
    window: WebviewWindow,
    issued_at: u64,
    account_ref: String,
    input: orders::Input,
) -> Result<serde_json::Value> {
    order_task(window, issued_at, account_ref, true, move |a| {
        a.check(input)
    })
    .await
}
#[tauri::command]
pub async fn order_list(
    window: WebviewWindow,
    issued_at: u64,
    account_ref: String,
    query: orders::Query,
) -> Result<serde_json::Value> {
    order_task(window, issued_at, account_ref, false, move |a| {
        a.list(query)
    })
    .await
}
#[tauri::command]
pub async fn order_detail(
    window: WebviewWindow,
    issued_at: u64,
    account_ref: String,
    order_id: String,
) -> Result<serde_json::Value> {
    order_task(window, issued_at, account_ref, false, move |a| {
        a.detail(order_id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trusted_page;
    use tauri::Url;
    use uuid::Uuid;

    #[test]
    fn startup_is_once_per_process_even_after_cancellation() {
        let mut auth = Auth::default();
        auth.startup(false, |_| unreachable!());
        let cancelled = Failure::new("FORBIDDEN", "PASSWORD_REQUIRED");
        auth.startup(true, |a| {
            a.registered = Some(true);
            Err(cancelled)
        });
        auth.startup(true, |_| unreachable!());
        assert_eq!(auth.state().error, Some(cancelled));
        assert_eq!(auth.state().registered, Some(true));
        assert!(auth.state().session.is_none());
    }

    #[test]
    fn startup_skips_changed_credentials_and_repeated_webviews() {
        let mut changed = Auth {
            revision: 1,
            ..Auth::default()
        };
        changed.startup(true, |_| unreachable!());
        let mut auth = Auth::default();
        auth.startup(true, |a| {
            a.registered = Some(false);
            Ok(())
        });
        auth.startup(true, |_| unreachable!());
        assert_eq!(
            serde_json::to_value(auth.state()).unwrap(),
            serde_json::json!({"registered":false,"session":null,"error":null})
        );
    }

    #[derive(Default)]
    struct Memory {
        value: Option<Zeroizing<Vec<u8>>>,
        locked: bool,
    }

    impl Store for Memory {
        fn registered(&self) -> Result<bool> {
            if self.locked {
                return Err(UNAVAILABLE);
            }
            Ok(self.value.is_some())
        }
        fn save(&mut self, pair: &[u8], replace: bool) -> Result<()> {
            if self.registered()? != replace {
                return Err(CHANGED);
            }
            self.value = Some(Zeroizing::new(pair.to_vec()));
            Ok(())
        }
        fn delete(&mut self) -> Result<()> {
            if !self.registered()? {
                return Err(CHANGED);
            }
            self.value = None;
            Ok(())
        }
    }

    #[test]
    fn external_removal_invalidates_the_revision_but_a_locked_store_does_not() {
        let mut auth = Auth {
            registered: Some(true),
            ..Auth::default()
        };
        let mut store = Memory {
            locked: true,
            ..Memory::default()
        };
        assert_eq!(auth.check_registration(&store), Err(UNAVAILABLE));
        assert_eq!(auth.revision, 0);
        store.locked = false;
        auth.check_registration(&store).unwrap();
        auth.check_registration(&store).unwrap();
        assert_eq!(auth.registered, Some(false));
        assert_eq!(auth.revision, 1);
        assert_eq!(auth.state().error, Some(CHANGED));
    }

    fn synthetic() -> Zeroizing<String> {
        Zeroizing::new(Uuid::new_v4().to_string())
    }

    fn set(revision: u64, replace: bool) -> Request {
        Request::Set {
            id: synthetic(),
            secret: synthetic(),
            replace,
            revision,
        }
    }

    fn lifecycle(store: &mut impl Store) {
        let mut revision = 0;
        assert!(
            !execute(store, &mut revision, Request::Status)
                .unwrap()
                .registered
        );
        assert!(execute(store, &mut revision, set(0, true)).err() == Some(CHANGED));
        let saved = execute(store, &mut revision, set(0, false)).unwrap();
        assert_eq!(
            serde_json::to_value(saved).unwrap(),
            serde_json::json!({"registered":true,"revision":1})
        );
        assert!(store.registered().unwrap());
        assert!(execute(store, &mut revision, set(1, false)).err() == Some(CHANGED));
        assert!(
            execute(store, &mut revision, set(1, true))
                .unwrap()
                .registered
        );
        assert!(
            execute(store, &mut revision, Request::Delete { revision: 1 }).err() == Some(CHANGED)
        );
        assert!(execute(store, &mut revision, set(1, true)).err() == Some(CHANGED));
        assert!(store.registered().unwrap());
        assert!(
            !execute(store, &mut revision, Request::Delete { revision: 2 })
                .unwrap()
                .registered
        );
        assert!(!store.registered().unwrap());
        assert_eq!(revision, 3);
    }

    #[test]
    fn only_status_is_returned_and_stale_changes_are_rejected() {
        lifecycle(&mut Memory::default());
    }

    #[test]
    fn invalid_input_or_denied_access_preserves_the_pair() {
        let mut store = Memory::default();
        let mut revision = 0;
        execute(&mut store, &mut revision, set(0, false)).unwrap();
        let original = store.value.clone();
        for invalid in ["", " ", "\n", "\0"] {
            let request = Request::Set {
                id: synthetic(),
                secret: Zeroizing::new(invalid.to_owned()),
                replace: true,
                revision: 1,
            };
            assert_eq!(
                execute(&mut store, &mut revision, request).err(),
                Some(Failure::invalid("CREDENTIALS"))
            );
        }
        store.locked = true;
        for request in [
            Request::Status,
            set(1, true),
            Request::Delete { revision: 1 },
        ] {
            assert_eq!(
                execute(&mut store, &mut revision, request).err(),
                Some(UNAVAILABLE)
            );
        }
        assert_eq!(revision, 1);
        assert!(original == store.value);
        store.locked = false;
        execute(&mut store, &mut revision, set(1, true)).unwrap();
        assert!(original != store.value);
    }

    #[test]
    fn keychain_commands_follow_tauris_page_source() {
        let app = Url::parse("tauri://localhost/").unwrap();
        let dev = Url::parse("http://127.0.0.1:1420/").unwrap();
        // 번들에도 설정 파일의 devUrl이 남아 있다.
        assert_eq!(trusted_page(&app, Some(&dev)), !tauri::is_dev());
        assert_eq!(trusted_page(&dev, Some(&dev)), tauri::is_dev());
        assert_eq!(trusted_page(&app, None), !tauri::is_dev());
        assert!(!trusted_page(&dev, None));
        for url in [
            "tauri://localhost/tests/",
            "tauri://localhost/?preview",
            "tauri://other@localhost/",
            "http://127.0.0.1:1420/?preview",
            "tauri://elsewhere/",
            "http://127.0.0.1:1420/tests/",
            "http://127.0.0.1:1421/",
            "https://example.org/",
        ] {
            let url = Url::parse(url).unwrap();
            assert!(!trusted_page(&url, None));
            assert!(!trusted_page(&url, Some(&dev)));
        }
    }

    #[test]
    fn both_fields_are_saved_in_one_named_item() {
        let mut store = Memory::default();
        let mut revision = 0;
        for replace in [false, true] {
            let request = set(revision, replace);
            execute(&mut store, &mut revision, request).unwrap();
            let value: serde_json::Value =
                serde_json::from_slice(store.value.as_ref().unwrap()).unwrap();
            assert_eq!(value.as_object().unwrap().len(), 2);
            for field in [
                "fomo_kakaopaysec_client_id",
                "fomo_kakaopaysec_client_secret",
            ] {
                assert!(value[field].as_str().is_some_and(|s| !s.is_empty()));
            }
        }
    }

    #[test]
    fn password_confirmation_precedes_every_protected_read() {
        let mut confirmations = 0;
        for _ in 0..2 {
            let value = authorize_issuance(
                false,
                || {
                    confirmations += 1;
                    true
                },
                || Ok(String::new()),
            );
            assert!(value.is_ok());
        }
        assert_eq!(confirmations, 2);
        assert_eq!(
            authorize_issuance(false, || false, || unreachable!()),
            Err(Failure::new("FORBIDDEN", "PASSWORD_REQUIRED"))
        );
        assert!(authorize_issuance(true, || unreachable!(), || Ok(String::new())).is_ok());
    }

    #[test]
    fn development_exception_requires_explicit_debug_build() {
        let result = authorize_issuance(LOCAL_DEVELOPMENT, || false, || Ok(String::new()));
        if cfg!(debug_assertions) && cfg!(feature = "local-development") {
            assert!(result.is_ok());
        } else {
            assert_eq!(result.unwrap_err().reason, "PASSWORD_REQUIRED");
        }
        // 서명되지 않은 테스트 실행 파일에서는 개발 기능을 켜도 예외가 적용되지 않는다.
        assert!(!valid_development_signature());
    }

    #[test]
    fn keychain_errors_never_expose_native_messages() {
        for code in [-128, -25308, errSecAuthFailed] {
            assert_eq!(failure(Error::from_code(code)).reason, "KEYCHAIN_ACCESS");
        }
        assert_eq!(failure(Error::from_code(-50)), UNAVAILABLE);
    }

    #[test]
    #[ignore = "macOS 임시 키체인에서만 별도로 실행"]
    fn isolated_keychain_lifecycle() {
        use security_framework::os::macos::keychain::CreateOptions;
        let path = std::env::temp_dir().join(format!("fomo-{}.keychain", Uuid::new_v4()));
        let mut keychain = CreateOptions::new()
            .password(&synthetic())
            .create(&path)
            .unwrap();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            lifecycle(&mut keychain);
            let mut revision = 0;
            for replace in [false, true] {
                let id = synthetic();
                let mut secret = synthetic();
                secret.push_str("+/=&");
                let request = Request::Set {
                    id: id.clone(),
                    secret: secret.clone(),
                    replace,
                    revision,
                };
                execute(&mut keychain, &mut revision, request).unwrap();
                let matches = query(&keychain)
                    .label("fomo_kakaopaysec_credentials")
                    .load_attributes(true)
                    .search()
                    .unwrap();
                assert_eq!(matches.len(), 1);
                let mut trace_key = None;
                let form = Zeroizing::new(token_form(&keychain, &mut trace_key).unwrap());
                assert!(trace_key.is_some());
                // 실패 메시지에 값이 들어가지 않도록 일치 여부만 검사한다.
                assert!(form_urlencoded::parse(form.as_bytes()).eq([
                    ("grant_type".into(), "client_credentials".into()),
                    ("client_id".into(), id.as_str().into()),
                    ("client_secret".into(), secret.as_str().into()),
                    ("scope".into(), "openapi:read openapi:trade".into()),
                ]));
            }
        }));
        drop(keychain);
        // 이 테스트에서 방금 생성한 키체인만 정리한다.
        assert!(std::process::Command::new("/usr/bin/security")
            .arg("delete-keychain")
            .arg(path)
            .status()
            .unwrap()
            .success());
        if let Err(error) = result {
            std::panic::resume_unwind(error);
        }
    }
}
