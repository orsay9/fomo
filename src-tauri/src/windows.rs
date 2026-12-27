use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, WebviewWindow, WebviewWindowBuilder, Window,
    WindowEvent,
};

fn notify(app: &AppHandle, label: &str, hidden: bool) {
    let _ = app.emit_to(
        EventTarget::webview_window(label),
        "workspace-hidden",
        hidden,
    );
}

// 마지막 창만 유지한다. 종료 요청 자체를 가로채면 메뉴와 Dock의 종료도 막힌다.
pub fn on_event(window: &Window, event: &WindowEvent) {
    #[cfg(target_os = "macos")]
    if let WindowEvent::CloseRequested { api, .. } = event {
        if window.webview_windows().len() == 1 && window.hide().is_ok() {
            api.prevent_close();
            notify(window.app_handle(), window.label(), true);
        }
    }
}

fn restore(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    notify(window.app_handle(), window.label(), false);
    window.set_focus()
}

pub fn open(app: &AppHandle, reopen: bool) -> tauri::Result<()> {
    let windows = app.webview_windows();
    if let Some(window) = windows
        .values()
        .find(|w| reopen || (!w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(true)))
    {
        return restore(window);
    }
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let mut config = app.config().app.windows[0].clone();
    if !windows.is_empty() {
        config.label = format!("workspace-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    }
    WebviewWindowBuilder::from_config(app, &config)?.build()?;
    Ok(())
}
