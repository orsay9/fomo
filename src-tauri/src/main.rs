#[cfg(target_os = "macos")]
mod broker;
#[cfg(target_os = "macos")]
mod credentials;
mod domain;
#[cfg(target_os = "macos")]
mod links;
mod storage;

use domain::market::{Chart, InstrumentId, Market, Subscription, Workspace};
use domain::{Failure, Result};
use std::sync::{mpsc, Mutex};
use std::time::Instant;
use storage::{Storage, Tab};

use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    AppHandle, Emitter, EventTarget, Manager, WebviewWindow, WebviewWindowBuilder,
};

fn check_window(window: &WebviewWindow) -> Result<()> {
    let label = window.label();
    if label == "main"
        || label
            .strip_prefix("workspace-")
            .is_some_and(|n| n.parse::<usize>().is_ok())
    {
        Ok(())
    } else {
        Err(Failure::new("FORBIDDEN", "INVALID_WINDOW"))
    }
}

#[cfg(target_os = "macos")]
fn trusted_page(url: &tauri::Url, dev_url: Option<&tauri::Url>) -> bool {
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

#[cfg(target_os = "macos")]
fn check_app_page(window: &WebviewWindow) -> Result<()> {
    check_window(window)?;
    let dev_url = window.config().build.dev_url.as_ref();
    if !window.url().is_ok_and(|url| trusted_page(&url, dev_url)) {
        return Err(Failure::new("FORBIDDEN", "INVALID_WINDOW"));
    }
    Ok(())
}

struct Core(Mutex<Result<Market>>);

impl Core {
    fn access<T>(&self, read: impl FnOnce(&mut Market) -> Result<T>) -> Result<T> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| Failure::new("UNAVAILABLE", "CORE"))?;
        read(state.as_mut().map_err(|e| *e)?)
    }

    fn remove_window(&self, label: &str) {
        let _ = self.access(|market| {
            market.remove_window(label);
            Ok(())
        });
    }
}

#[tauri::command]
fn workspace_snapshot(
    window: WebviewWindow,
    workspace_id: String,
    account_ref: String,
) -> Result<Workspace> {
    check_window(&window)?;
    window
        .state::<Core>()
        .access(|market| market.snapshot(workspace_id, &account_ref, Instant::now()))
}

#[tauri::command]
fn market_watch(
    window: WebviewWindow,
    workspace_id: String,
    instruments: Vec<InstrumentId>,
    active_book: Option<InstrumentId>,
) -> Result<Subscription> {
    check_window(&window)?;
    window
        .state::<Core>()
        .access(|market| market.watch(window.label(), workspace_id, instruments, active_book))
}

#[tauri::command]
fn market_unwatch(window: WebviewWindow, workspace_id: String) -> Result<Subscription> {
    check_window(&window)?;
    window
        .state::<Core>()
        .access(|market| market.unwatch(window.label(), workspace_id))
}

#[tauri::command]
fn market_chart(
    window: WebviewWindow,
    market: String,
    symbol: String,
    interval: String,
    range: String,
    next_key: Option<String>,
) -> Result<Chart> {
    check_window(&window)?;
    window
        .state::<Core>()
        .access(|core| core.chart(InstrumentId { market, symbol }, &interval, &range, next_key))
}

async fn storage_task<T: Send + 'static>(
    window: WebviewWindow,
    task: impl FnOnce(Storage) -> Result<T> + Send + 'static,
) -> Result<T> {
    let failure = Failure::new("STORAGE_UNAVAILABLE", "WORKSPACE");
    tauri::async_runtime::spawn_blocking(move || {
        let directory = window.path().app_data_dir().map_err(|_| failure)?;
        task(Storage::open_version(
            &directory,
            &window.package_info().version.to_string(),
        )?)
    })
    .await
    .map_err(|_| failure)?
}

#[tauri::command]
async fn workspace_restore(window: WebviewWindow) -> Result<Vec<Tab>> {
    check_window(&window)?;
    if window.label() != "main" {
        return Ok(vec![]);
    }
    storage_task(window, |storage| storage.load()).await
}

#[tauri::command]
async fn workspace_save(window: WebviewWindow, tabs: Vec<Tab>) -> Result<()> {
    check_window(&window)?;
    if window.label() != "main" {
        return Ok(());
    }
    storage_task(window, move |mut storage| storage.save(&tabs)).await
}

#[tauri::command]
async fn settings_read(window: WebviewWindow) -> Result<storage::settings::Settings> {
    check_window(&window)?;
    storage_task(window, |storage| storage.settings()).await
}

#[tauri::command]
async fn settings_save(
    window: WebviewWindow,
    setting: storage::settings::Setting,
    revision: u64,
) -> Result<u64> {
    check_window(&window)?;
    let next = storage_task(window.clone(), move |mut storage| {
        storage.save_setting(setting, revision)
    })
    .await?;
    let _ = window.emit("settings-changed", ());
    Ok(next)
}

#[tauri::command]
async fn settings_backup(window: WebviewWindow) -> Result<String> {
    check_window(&window)?;
    storage_task(window, |storage| storage.backup()).await
}

#[tauri::command]
async fn mock_traces(
    window: WebviewWindow,
    action: storage::mock_trace::Action,
    samples: Vec<storage::mock_trace::Sample>,
) -> Result<Vec<storage::mock_trace::Sample>> {
    check_window(&window)?;
    storage_task(window, move |mut storage| {
        storage.mock_traces(action, samples)
    })
    .await
}

fn start_updates(app: AppHandle, stop: mpsc::Receiver<()>) {
    std::thread::spawn(move || {
        let remaining = || {
            app.state::<Core>()
                .access(|market| Ok(market.poll_remaining(Instant::now())))
                .unwrap_or(domain::market::POLL_INTERVAL)
        };
        while let Err(mpsc::RecvTimeoutError::Timeout) = stop.recv_timeout(remaining()) {
            let Ok(Some(updates)) = app.state::<Core>().access(Market::tick) else {
                continue;
            };
            // 창에 알리는 동안 공유 조회 잠금을 유지하지 않는다.
            for (quote, windows) in updates.markets {
                for label in windows {
                    let _ =
                        app.emit_to(EventTarget::webview_window(label), "market-updated", &quote);
                }
            }
            for label in updates.windows {
                let _ = app.emit_to(
                    EventTarget::webview_window(label),
                    "account-updated",
                    &updates.account,
                );
            }
        }
    });
}

#[tauri::command]
fn initial_display_mode(window: WebviewWindow) -> Result<String> {
    check_window(&window)?;
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSString, NSUserDefaults};
        if let Some(value) =
            NSUserDefaults::standardUserDefaults().stringForKey(&NSString::from_str("displayMode"))
        {
            let mode = value.to_string();
            if matches!(mode.as_str(), "dark" | "light") {
                return Ok(mode);
            }
        }
    }
    Ok("system".into())
}

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, title: &str, key: &str| {
        MenuItemBuilder::with_id(id, title)
            .accelerator(key)
            .build(app)
    };
    let application = SubmenuBuilder::new(app, "fomo")
        .text("about", "fomo 정보")
        .separator()
        .item(&item("settings", "설정…", "CmdOrCtrl+,")?)
        .separator()
        .hide_with_text("fomo 가리기")
        .hide_others_with_text("기타 가리기")
        .show_all_with_text("모두 보기")
        .separator()
        .quit_with_text("fomo 종료")
        .build()?;
    let file = SubmenuBuilder::new(app, "파일")
        .item(&item("new-window", "새 창", "CmdOrCtrl+N")?)
        .item(&item("new-tab", "새 작업 공간", "CmdOrCtrl+T")?)
        .item(&item("close-tab", "현재 탭 닫기…", "CmdOrCtrl+W")?)
        .separator()
        .item(&item("refresh", "현재 화면 새로고침", "CmdOrCtrl+R")?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "편집")
        .undo_with_text("실행 취소")
        .redo_with_text("실행 복귀")
        .separator()
        .cut_with_text("오려두기")
        .copy_with_text("복사")
        .paste_with_text("붙여넣기")
        .select_all_with_text("모두 선택")
        .build()?;
    let window = SubmenuBuilder::new(app, "윈도우")
        .minimize_with_text("최소화")
        .fullscreen_with_text("전체 화면 전환")
        .bring_all_to_front_with_text("모두 앞으로 가져오기")
        .build()?;
    MenuBuilder::new(app)
        .items(&[&application, &file, &edit, &window])
        .build()
}

fn new_window(app: &AppHandle) -> tauri::Result<()> {
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let mut config = app.config().app.windows[0].clone();
    config.label = format!("workspace-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    WebviewWindowBuilder::from_config(app, &config)?.build()?;
    Ok(())
}

fn main() {
    let (shutdown, stop) = mpsc::channel();
    tauri::Builder::default()
        .manage(Core(Mutex::new(Market::new(
            uuid::Uuid::new_v4().to_string(),
        ))))
        .setup(move |app| {
            start_updates(app.handle().clone(), stop);
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                webview.state::<Core>().remove_window(webview.label());
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<Core>().remove_window(window.label());
            }
        })
        .menu(menu)
        .on_menu_event(|app, event| {
            let action = event.id().as_ref();
            if action == "new-window" {
                if new_window(app).is_err() {
                    eprintln!("새 창을 열 수 없습니다.");
                }
            } else if matches!(
                action,
                "new-tab" | "close-tab" | "refresh" | "about" | "settings"
            ) {
                if let Some(window) = app
                    .webview_windows()
                    .values()
                    .find(|w| w.is_focused().unwrap_or(false))
                {
                    let _ = app.emit_to(
                        EventTarget::webview_window(window.label()),
                        "shell-action",
                        action,
                    );
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "macos")]
            links::open_external_link,
            #[cfg(target_os = "macos")]
            credentials::credential_status,
            #[cfg(target_os = "macos")]
            credentials::credential_startup,
            #[cfg(target_os = "macos")]
            credentials::credential_session,
            #[cfg(target_os = "macos")]
            credentials::account_snapshot,
            #[cfg(target_os = "macos")]
            credentials::instrument_catalog,
            #[cfg(target_os = "macos")]
            credentials::market_read,
            #[cfg(target_os = "macos")]
            credentials::market_rates,
            #[cfg(target_os = "macos")]
            credentials::account_traces,
            #[cfg(target_os = "macos")]
            credentials::account_trace_response,
            #[cfg(target_os = "macos")]
            credentials::credential_connect,
            #[cfg(target_os = "macos")]
            credentials::credential_set,
            #[cfg(target_os = "macos")]
            credentials::credential_delete,
            workspace_snapshot,
            workspace_restore,
            workspace_save,
            settings_read,
            settings_save,
            settings_backup,
            mock_traces,
            market_watch,
            market_unwatch,
            market_chart,
            initial_display_mode
        ])
        .build(tauri::generate_context!())
        .expect("앱을 시작할 수 없습니다.")
        .run(move |_app, _event| {
            if matches!(_event, tauri::RunEvent::Exit) {
                let _ = shutdown.send(());
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = _event
            {
                if _app.webview_windows().is_empty() {
                    let _ = new_window(_app);
                }
            }
        });
}
