mod domain;

use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    AppHandle, Emitter, EventTarget, Manager, WebviewWindow, WebviewWindowBuilder,
};

fn check_window(window: &WebviewWindow) -> Result<(), &'static str> {
    let label = window.label();
    if label == "main" || label.starts_with("workspace-") {
        Ok(())
    } else {
        Err("INVALID_WINDOW")
    }
}

#[tauri::command]
fn workspace_snapshot(window: WebviewWindow) -> Result<domain::Snapshot, &'static str> {
    check_window(&window)?;
    domain::snapshot(domain::DEMO).ok_or("INVALID_SNAPSHOT")
}

#[tauri::command]
fn initial_display_mode(window: WebviewWindow) -> Result<String, &'static str> {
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
        .item(&item("close-tab", "작업 공간 닫기", "CmdOrCtrl+W")?)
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
    tauri::Builder::default()
        .menu(menu)
        .on_menu_event(|app, event| {
            let action = event.id().as_ref();
            if action == "new-window" {
                if new_window(app).is_err() {
                    eprintln!("새 창을 열 수 없습니다.");
                }
            } else if matches!(action, "new-tab" | "close-tab" | "about" | "settings") {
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
            workspace_snapshot,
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
                if _app.webview_windows().is_empty() {
                    let _ = new_window(_app);
                }
            }
        });
}
