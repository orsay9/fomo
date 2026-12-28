use crate::{check_app_page, Failure, Result};
use std::{
    collections::HashSet,
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{Emitter, EventTarget, Manager, WebviewWindow};

const UNSAVED: Failure = Failure::new("STORAGE_UNAVAILABLE", "UNSAVED_SETTINGS");
static PENDING: Mutex<Option<Check>> = Mutex::new(None);

// 설정은 창마다 쓰기 큐가 있다. 탭을 저장하지 않는 보조 창도 설정 저장을 마쳐야 한다.
struct Check {
    id: String,
    waiting: HashSet<String>,
    result: mpsc::Sender<bool>,
}

impl Check {
    fn answer(&mut self, id: &str, label: &str, ok: bool) {
        if id == self.id && self.waiting.remove(label) && (!ok || self.waiting.is_empty()) {
            let _ = self.result.send(ok);
        }
    }
}

#[tauri::command]
pub async fn settings_flushed(window: WebviewWindow, id: String, ok: bool) -> Result<()> {
    check_app_page(&window)?;
    if let Some(check) = PENDING.lock().map_err(|_| UNSAVED)?.as_mut() {
        check.answer(&id, window.label(), ok);
    }
    Ok(())
}

#[tauri::command]
pub async fn settings_prepare_backup(window: WebviewWindow) -> Result<()> {
    check_app_page(&window)?;
    let mut peers = window.webview_windows();
    peers.remove(window.label());
    if peers.is_empty() {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = mpsc::channel();
        {
            let mut pending = PENDING.lock().map_err(|_| UNSAVED)?;
            if pending.is_some() {
                return Err(UNSAVED);
            }
            *pending = Some(Check {
                id: id.clone(),
                waiting: peers.keys().cloned().collect(),
                result: tx,
            });
        }
        // 응답을 기다리는 동안 잠금을 풀고, 닫히거나 응답하지 않는 창은 실패로 처리한다.
        let sent = peers.keys().all(|label| {
            window
                .emit_to(EventTarget::webview_window(label), "settings-flush", &id)
                .is_ok()
        });
        let saved = sent && rx.recv_timeout(Duration::from_secs(5)) == Ok(true);
        *PENDING.lock().map_err(|_| UNSAVED)? = None;
        saved.then_some(()).ok_or(UNSAVED)
    })
    .await
    .map_err(|_| UNSAVED)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_for_each_window_once_and_rejects_failed_writes() {
        for ok in [true, false] {
            let (result, replies) = mpsc::channel();
            let mut check = Check {
                id: "current".into(),
                waiting: HashSet::from(["main".into(), "workspace-1".into()]),
                result,
            };
            check.answer("previous", "main", true);
            check.answer("current", "workspace-1", true);
            check.answer("current", "workspace-1", false);
            assert!(replies.try_recv().is_err());
            check.answer("current", "main", ok);
            assert_eq!(replies.try_recv(), Ok(ok));
        }
    }
}
