// 앱 명령·데이터·인증을 등록하지 않고 macOS의 실제 창 이벤트를 확인한다.
#[path = "../../src-tauri/src/windows.rs"]
mod windows;

use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, WebviewUrl};

fn wait_until(done: impl Fn() -> bool) {
    for _ in 0..100 {
        if done() {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
    panic!("창 상태가 바뀌지 않았습니다.");
}

fn exercise(app: &AppHandle) {
    let first = app.get_webview_window("main").unwrap();
    wait_until(|| first.is_visible().unwrap());
    windows::open(app, false).unwrap();
    let second = app.get_webview_window("workspace-1").unwrap();
    second.close().unwrap();
    wait_until(|| app.webview_windows().len() == 1);
    assert!(first.is_visible().unwrap());

    for from_dock in [true, false] {
        first.close().unwrap();
        wait_until(|| !first.is_visible().unwrap());
        assert!(app.get_webview_window("main").is_some());
        windows::open(app, from_dock).unwrap();
        wait_until(|| first.is_visible().unwrap());
        assert_eq!(app.webview_windows().len(), 1);
    }
    first.close().unwrap();
    wait_until(|| !first.is_visible().unwrap());
}

fn main() {
    static FINISHED: AtomicBool = AtomicBool::new(false);
    let mut context = tauri::generate_context!();
    let config = context.config_mut();
    config.identifier = "local.fomo.tests.windows".into();
    let window = &mut config.app.windows[0];
    window.title = "창 수명 테스트".into();
    window.url = WebviewUrl::External("about:blank".parse().unwrap());
    window.min_width = None;
    window.min_height = None;
    window.width = 320.;
    window.height = 180.;
    tauri::Builder::default()
        .on_window_event(windows::on_event)
        .build(context)
        .unwrap()
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) && !FINISHED.load(Ordering::Acquire) {
                eprintln!("마지막 창을 닫자 앱이 종료됐습니다.");
                std::process::exit(1);
            }
            if matches!(event, tauri::RunEvent::Ready) {
                let app = app.clone();
                thread::spawn(move || {
                    let result =
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| exercise(&app)));
                    if result.is_err() {
                        std::process::exit(1);
                    }
                    println!("창 닫기와 복귀 확인 완료");
                    FINISHED.store(true, Ordering::Release);
                    app.exit(0);
                });
            }
        });
}
