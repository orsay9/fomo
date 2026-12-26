use crate::broker::{self, ConnectRequest, Session, SessionInfo};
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
use tauri::{Emitter, Manager, Url, WebviewWindow};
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
        registered,
        revision: *current,
    })
}

fn trusted_page(url: &Url, dev_url: Option<&Url>) -> bool {
    if !matches!(url.path(), "/" | "/index.html") {
        return false;
    }
    // 번들에도 devUrl 설정이 남는다. 화면을 실제로 제공하는 Tauri의 판정을 따른다.
    if tauri::is_dev() {
        url.host_str() == Some("127.0.0.1")
            && dev_url.is_some_and(|dev| url.origin() == dev.origin())
    } else {
        url.scheme() == "tauri" && url.host_str() == Some("localhost") && url.port().is_none()
    }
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

fn token_form(keychain: &SecKeychain) -> Result<String> {
    let mut items = query(keychain).load_data(true).search().map_err(failure)?;
    let Some(SearchResult::Data(data)) = items.pop() else {
        return Err(UNAVAILABLE);
    };
    let bytes = Zeroizing::new(data);
    let pair: StoredPair = serde_json::from_slice(&bytes)
        .map_err(|_| Failure::new("INVALID_ARGUMENT", "KEY_FORMAT"))?;
    Ok(broker::token_form(
        pair.fomo_kakaopaysec_client_id,
        pair.fomo_kakaopaysec_client_secret,
    ))
}

#[derive(Default)]
struct Auth {
    revision: u64,
    session: Session,
}

async fn auth_task<T: Send + 'static>(
    window: WebviewWindow,
    task: impl FnOnce(&mut Auth) -> Result<T> + Send + 'static,
) -> Result<T> {
    crate::check_window(&window)?;
    let dev_url = window.config().build.dev_url.as_ref();
    if !window.url().is_ok_and(|url| trusted_page(&url, dev_url)) {
        return Err(Failure::new("FORBIDDEN", "INVALID_WINDOW"));
    }
    // 키 교체와 발급·조회는 모든 창에서 한 번에 한 작업만 수행한다.
    static AUTH: LazyLock<Mutex<Auth>> = LazyLock::new(Default::default);
    tauri::async_runtime::spawn_blocking(move || {
        let mut auth = AUTH.lock().map_err(|_| UNAVAILABLE)?;
        let revision = auth.revision;
        let previous = auth.session.info();
        let result = task(&mut auth);
        let changed = revision != auth.revision || previous != auth.session.info();
        drop(auth);
        if changed {
            let _ = window.emit("credential-changed", ());
        }
        result
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

async fn keychain_task(window: WebviewWindow, request: Request) -> Result<Status> {
    auth_task(window, move |auth| {
        let mut keychain = SecKeychain::default().map_err(failure)?;
        let previous = auth.revision;
        let result = execute(&mut keychain, &mut auth.revision, request)?;
        if previous != auth.revision || !result.registered {
            auth.session = Session::default();
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn credential_session(window: WebviewWindow) -> Result<Option<SessionInfo>> {
    auth_task(window, |auth| Ok(auth.session.info())).await
}

#[tauri::command]
pub async fn credential_connect(
    window: WebviewWindow,
    revision: u64,
    allow_issue: bool,
) -> Result<Status> {
    let request = ConnectRequest::new(allow_issue);
    auth_task(window, move |auth| {
        if revision != auth.revision {
            return Err(CHANGED);
        }
        let keychain = SecKeychain::default().map_err(failure)?;
        if !keychain.registered()? {
            auth.session = Session::default();
            return Err(CHANGED);
        }
        auth.session.connect(request, || {
            authorize_issuance(valid_development_signature(), confirm_password, || {
                token_form(&keychain)
            })
        })?;
        Ok(Status {
            registered: true,
            revision,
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

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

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
                let form = Zeroizing::new(token_form(&keychain).unwrap());
                // 실패 메시지에 값이 들어가지 않도록 일치 여부만 검사한다.
                assert!(form_urlencoded::parse(form.as_bytes()).eq([
                    ("grant_type".into(), "client_credentials".into()),
                    ("client_id".into(), id.as_str().into()),
                    ("client_secret".into(), secret.as_str().into()),
                    ("scope".into(), "openapi:read".into()),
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
