use crate::domain::{Failure, Result};
use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSString, NSURL};
use tauri::WebviewWindow;

// 웹뷰에서 전달한 주소를 그대로 시스템에 넘기지 않는다.
const TRADING_VIEW: &str = "https://www.tradingview.com/";

fn open(url: &str, launch: impl FnOnce(&NSURL) -> bool) -> Result<()> {
    let allowed = match url {
        TRADING_VIEW => TRADING_VIEW,
        _ => return Err(Failure::new("FORBIDDEN", "INVALID_LINK")),
    };
    let target = NSURL::URLWithString(&NSString::from_str(allowed))
        .ok_or(Failure::invalid("INVALID_LINK"))?;
    if !launch(&target) {
        return Err(Failure::new("UNAVAILABLE", "OPEN_FAILED"));
    }
    Ok(())
}

#[tauri::command]
pub fn open_external_link(window: WebviewWindow, url: String) -> Result<()> {
    crate::check_app_page(&window)?;
    open(&url, |target| {
        NSWorkspace::sharedWorkspace().openURL(target)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_exact_official_address_reaches_macos() {
        for url in [
            "file:///tmp/example",
            "http://www.tradingview.com/",
            "https://www.tradingview.com.example.org/",
            "https://www.tradingview.com/?next=example",
            "https://www.tradingview.com/other",
        ] {
            assert!(open(url, |_| unreachable!()).is_err());
        }
        assert!(open(TRADING_VIEW, |_| false).is_err());
        open(TRADING_VIEW, |url| {
            url.absoluteString()
                .is_some_and(|s| s.to_string() == TRADING_VIEW)
        })
        .unwrap();
    }

    #[test]
    #[ignore = "Mac 기본 브라우저에 TradingView 공식 홈페이지를 연다"]
    fn open_tradingview_in_default_browser() {
        open(TRADING_VIEW, |url| {
            NSWorkspace::sharedWorkspace().openURL(url)
        })
        .unwrap();
    }
}
