pub mod market;

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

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

pub const DEMO: &str = include_str!("../../fixtures/workspace.json");

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    source: String,
    account_ref: String,
    account_label: String,
    as_of: String,
    base_rate: String,
    #[serde(rename = "cashKRW")]
    cash_krw: String,
    #[serde(rename = "cashUSD")]
    cash_usd: String,
    instruments: Vec<Instrument>,
    orders: Vec<PastOrder>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Instrument {
    market: String,
    symbol: String,
    name: String,
    currency: String,
    price: String,
    change: String,
    tick: String,
    quantity: String,
    average: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    book: Option<Vec<Level>>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PastOrder {
    order_id: String,
    market: String,
    symbol: String,
    currency: String,
    quantity: String,
    limit_price: String,
    filled: String,
    open: String,
    side: String,
    status: String,
    scope: String,
    local_time: String,
}

#[derive(Clone, Serialize)]
pub struct Snapshot {
    #[serde(flatten)]
    account: Account,
    summary: Summary,
}

#[derive(Clone, Serialize)]
struct Summary {
    stocks: String,
    cash: String,
    total: String,
}

// 합성 자료의 금액은 원 또는 센트로 읽는다. 환산 후 마지막에 한 번만 원 단위 반올림한다.
fn units(text: &str, currency: &str) -> Option<i128> {
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if whole.is_empty() || whole.len() > 12 || !whole.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let integer: i128 = whole.parse().ok()?;
    match currency {
        "KRW" if !text.contains('.') => Some(integer),
        "USD"
            if fraction.len() <= 2
                && !text.ends_with('.')
                && fraction.bytes().all(|b| b.is_ascii_digit()) =>
        {
            Some(integer * 100 + format!("{fraction:0<2}").parse::<i128>().ok()?)
        }
        _ => None,
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Level {
    side: String,
    price: String,
    quantity: String,
}

pub fn snapshot(data: &str) -> Option<Snapshot> {
    evaluate(serde_json::from_str(data).ok()?)
}

fn evaluate(account: Account) -> Option<Snapshot> {
    if account.source != "synthetic" || account.instruments.is_empty() {
        return None;
    }
    let rate = units(&account.base_rate, "USD")?;
    let mut seen = HashSet::new();
    let mut value = 0i128;
    for i in &account.instruments {
        let price = units(&i.price, &i.currency)?;
        let change = units(i.change.strip_prefix('-').unwrap_or(&i.change), &i.currency)?;
        if !seen.insert((&i.market, &i.symbol))
            || price == 0
            || units(&i.tick, &i.currency)? == 0
            || (!i.change.starts_with('-') && price <= change)
        {
            return None;
        }
        if let Some(average) = &i.average {
            units(average, &i.currency)?;
        }
        let factor = if i.currency == "USD" { rate } else { 10_000 };
        value = value.checked_add((price * units(&i.quantity, "KRW")?).checked_mul(factor)?)?;
    }
    for o in &account.orders {
        units(&o.limit_price, &o.currency)?;
        for quantity in [&o.quantity, &o.filled, &o.open] {
            units(quantity, "KRW")?;
        }
    }
    let stocks = value.checked_add(5000)? / 10_000;
    let cash = units(&account.cash_krw, "KRW")?
        + (units(&account.cash_usd, "USD")? * rate + 5000) / 10_000;
    Some(Snapshot {
        account,
        summary: Summary {
            stocks: stocks.to_string(),
            cash: cash.to_string(),
            total: (stocks + cash).to_string(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_preserves_fixture_and_values() {
        let mut actual = serde_json::to_value(snapshot(DEMO).unwrap()).unwrap();
        let summary = actual.as_object_mut().unwrap().remove("summary").unwrap();
        assert_eq!(
            summary,
            serde_json::json!({"stocks":"17909600","cash":"3090400","total":"21000000"})
        );
        assert_eq!(
            actual,
            serde_json::from_str::<serde_json::Value>(DEMO).unwrap()
        );
    }

    #[test]
    fn rejects_invalid_data() {
        for (from, to) in [
            ("synthetic", "live"),
            ("069500", "005930"),
            ("0.01", "0"),
            ("540.00", "1e2"),
            ("880", "72480"),
            ("-3.40", "--3.40"),
        ] {
            assert!(snapshot(&DEMO.replace(from, to)).is_none());
        }
    }

    #[test]
    fn fractional_rate_is_preserved_and_applied_to_holdings() {
        let result = snapshot(&DEMO.replace("1400.00", "1400.50")).unwrap();
        assert_eq!(result.account.base_rate, "1400.50");
        assert_eq!(result.summary.stocks, "17912300");
        assert_eq!(result.summary.total, "21002700");
    }

    #[test]
    fn converts_cents_exactly() {
        assert_eq!(units("7.1", "USD"), Some(710));
        assert_eq!(units("7.011", "USD"), None);
        assert_eq!(
            snapshot(&DEMO.replace("540.00", "540.01"))
                .unwrap()
                .summary
                .total,
            "21000140"
        );
    }
}
