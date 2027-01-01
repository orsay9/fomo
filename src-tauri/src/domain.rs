#[cfg(not(feature = "demo"))]
pub mod exchange;

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Failure {
    pub code: &'static str,
    pub reason: &'static str,
}

impl Failure {
    pub const fn new(code: &'static str, reason: &'static str) -> Self {
        Self { code, reason }
    }
    pub const fn invalid(reason: &'static str) -> Self {
        Self::new("INVALID_ARGUMENT", reason)
    }
}

pub type Result<T> = std::result::Result<T, Failure>;

#[cfg(not(feature = "demo"))]
pub(crate) fn whole_number(text: &str) -> Option<i128> {
    if text.is_empty() || text.len() > 12 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

#[cfg(not(feature = "demo"))]
pub(crate) fn scaled(text: &str, digits: usize) -> Option<i128> {
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if fraction.len() > digits
        || text.ends_with('.')
        || !fraction.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    Some(
        whole_number(whole)? * 10i128.pow(digits as u32)
            + format!("{fraction:0<digits$}").parse::<i128>().ok()?,
    )
}

#[cfg(not(feature = "demo"))]
pub(crate) fn hundredths(text: &str) -> Option<i128> {
    scaled(text, 2)
}

pub fn valid_symbol(market: &str, symbol: &str) -> bool {
    let valid = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit();
    match market {
        "KOSPI" | "KOSDAQ" => matches!(symbol.len(), 6 | 9) && symbol.bytes().all(valid),
        "NASDAQ" | "NYSE" | "AMEX" => {
            !symbol.is_empty()
                && symbol.len() <= 32
                && symbol
                    .bytes()
                    .all(|b| valid(b) || matches!(b, b'.' | b'-' | b'/'))
        }
        _ => false,
    }
}
