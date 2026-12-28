#[cfg(target_os = "macos")]
mod broker;
#[cfg(target_os = "macos")]
mod credentials;
mod domain;
mod flush;
#[cfg(target_os = "macos")]
mod links;
mod storage;

mod windows;
use domain::{Failure, Result};
use storage::{Storage, Tab};

use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    AppHandle, Emitter, EventTarget, Manager, WebviewWindow,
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
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || !matches!(url.path(), "/" | "/index.html")
    {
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

fn check_app_page(window: &WebviewWindow) -> Result<()> {
    check_window(window)?;
    #[cfg(target_os = "macos")]
    let dev_url = window.config().build.dev_url.as_ref();
    #[cfg(target_os = "macos")]
    if !window.url().is_ok_and(|url| trusted_page(&url, dev_url)) {
        return Err(Failure::new("FORBIDDEN", "INVALID_WINDOW"));
    }
    Ok(())
}

#[tauri::command]
async fn close_workspace_window(window: WebviewWindow) -> Result<()> {
    check_app_page(&window)?;
    window
        .close()
        .map_err(|_| Failure::new("UNAVAILABLE", "WINDOW_CLOSE"))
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
    check_app_page(&window)?;
    if window.label() != "main" {
        return Ok(vec![]);
    }
    storage_task(window, |storage| storage.load()).await
}

#[tauri::command]
async fn workspace_save(window: WebviewWindow, tabs: Vec<Tab>) -> Result<()> {
    check_app_page(&window)?;
    if window.label() != "main" {
        return Ok(());
    }
    storage_task(window, move |mut storage| storage.save(&tabs)).await
}

#[tauri::command]
async fn settings_read(window: WebviewWindow) -> Result<storage::settings::Settings> {
    check_app_page(&window)?;
    storage_task(window, |storage| storage.settings()).await
}

#[tauri::command]
async fn settings_save(
    window: WebviewWindow,
    setting: storage::settings::Setting,
    revision: u64,
) -> Result<u64> {
    check_app_page(&window)?;
    let next = storage_task(window.clone(), move |mut storage| {
        storage.save_setting(setting, revision)
    })
    .await?;
    let _ = window.emit("settings-changed", ());
    Ok(next)
}

#[tauri::command]
async fn settings_backup(window: WebviewWindow) -> Result<String> {
    check_app_page(&window)?;
    storage_task(window, |storage| storage.backup()).await
}

#[tauri::command]
fn initial_display_mode(window: WebviewWindow) -> Result<String> {
    check_app_page(&window)?;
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

fn main() {
    tauri::Builder::default()
        .on_window_event(windows::on_event)
        .menu(menu)
        .on_menu_event(|app, event| {
            let action = event.id().as_ref();
            if action == "new-window" {
                if windows::open(app, false).is_err() {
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
            close_workspace_window,
            workspace_restore,
            workspace_save,
            settings_read,
            settings_save,
            settings_backup,
            flush::settings_prepare_backup,
            flush::settings_flushed,
            initial_display_mode
        ])
        .build(tauri::generate_context!())
        .expect("앱을 시작할 수 없습니다.")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = _event
            {
                if windows::open(_app, true).is_err() {
                    eprintln!("창을 다시 열 수 없습니다.");
                }
            }
        });
}
