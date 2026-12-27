pub mod exchange;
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
    as_of: String,
    base_rate: String,
    instruments: Vec<Instrument>,
    portfolios: Vec<Portfolio>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Instrument {
    market: String,
    symbol: String,
    name: String,
    alias: String,
    security_type: String,
    currency: String,
    price: String,
    change: String,
    tick: String,
    upper_limit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    book: Option<Vec<Level>>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExchangeRates {
    account_sequence: u32,
    is_openapi_orderable: bool,
    buy_rate: Option<String>,
    sell_rate: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Portfolio {
    name: String,
    #[serde(flatten)]
    rates: ExchangeRates,
    deposits: [[String; 2]; 3],
    power: [String; 2],
    holdings: Vec<Holding>,
    orders: Vec<PastOrder>,
}
#[derive(Clone, Deserialize, Serialize)]
struct Holding {
    symbol: String,
    quantity: String,
    average: String,
    sellable: String,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PastOrder {
    id: String,
    symbol: String,
    side: String,
    time: String,
    action: String,
    status: String,
    #[serde(rename = "type")]
    kind: String,
    original: Option<String>,
    quantity: String,
    remaining: String,
    filled: String,
    price: Option<String>,
    expected_amount: Option<String>,
    reserved: Option<[String; 2]>,
    fills: Vec<Fill>,
}
#[derive(Clone, Deserialize, Serialize)]
struct Fill {
    time: String,
    quantity: String,
    price: String,
    venue: Option<String>,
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

fn whole_number(text: &str) -> Option<i128> {
    if text.is_empty() || text.len() > 12 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn scaled(text: &str, digits: usize) -> Option<i128> {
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

fn hundredths(text: &str) -> Option<i128> {
    scaled(text, 2)
}

// 예수금에는 음수와 센트 미만의 달러 금액이 올 수 있다.
fn deposit_won(pair: &[String; 2], fx: i128) -> Option<i128> {
    let signed = |s: &str, n: i128| if s.starts_with('-') { -n } else { n };
    let [local, dollars] = pair;
    let krw = whole_number(local.strip_prefix('-').unwrap_or(local))?;
    let usd = scaled(dollars.strip_prefix('-').unwrap_or(dollars), 4)?;
    let amount = usd.checked_mul(fx)?.checked_add(500_000)? / 1_000_000;
    signed(local, krw).checked_add(signed(dollars, amount))
}

fn units(text: &str, currency: &str) -> Option<i128> {
    match currency {
        "KRW" => whole_number(text),
        "USD" => hundredths(text),
        _ => None,
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Level {
    side: String,
    price: String,
    quantity: String,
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

pub fn known_instrument(market: &str, symbol: &str) -> bool {
    static CATALOG: std::sync::OnceLock<Vec<Instrument>> = std::sync::OnceLock::new();
    CATALOG
        .get_or_init(|| {
            serde_json::from_str::<Account>(DEMO)
                .map(|d| d.instruments)
                .unwrap_or_default()
        })
        .iter()
        .any(|s| s.market == market && s.symbol == symbol)
}

pub fn snapshot(data: &str) -> Option<Snapshot> {
    evaluate(serde_json::from_str(data).ok()?)
}

fn evaluate(account: Account) -> Option<Snapshot> {
    if account.source != "synthetic" || account.instruments.is_empty() {
        return None;
    }
    let rate = hundredths(&account.base_rate)?;
    if rate == 0 || account.portfolios.is_empty() {
        return None;
    }
    let mut seen = HashSet::new();
    for i in &account.instruments {
        let price = units(&i.price, &i.currency)?;
        let tick = units(&i.tick, &i.currency)?;
        let change = units(i.change.strip_prefix('-').unwrap_or(&i.change), &i.currency)?;
        if !seen.insert(&i.symbol)
            || price == 0
            || tick == 0
            || price % tick != 0
            || (!i.change.starts_with('-') && price <= change)
        {
            return None;
        }
        if i.currency == "KRW" && units(i.upper_limit.as_ref()?, "KRW")? < price {
            return None;
        }
    }
    let find = |symbol: &str| account.instruments.iter().find(|s| s.symbol == symbol);
    let convert = |cents: i128, fx: i128| Some(cents.checked_mul(fx)?.checked_add(5000)? / 10000);
    let cash_pair = |pair: &[String; 2], fx| {
        Some(units(&pair[0], "KRW")? + convert(units(&pair[1], "USD")?, fx)?)
    };
    let mut stocks = 0i128;
    let mut cash = 0i128;
    let mut sequences = HashSet::new();
    for a in &account.portfolios {
        let rates = &a.rates;
        if rates.account_sequence == 0 || !sequences.insert(rates.account_sequence) {
            return None;
        }
        let fx = match (&rates.buy_rate, &rates.sell_rate) {
            (Some(buy), Some(sell)) if rates.is_openapi_orderable => {
                let sell = hundredths(sell)?;
                if sell == 0 || hundredths(buy)? < sell {
                    return None;
                }
                sell
            }
            (None, None) => rate,
            _ => return None,
        };
        cash = cash.checked_add(deposit_won(&a.deposits[0], fx)?)?;
        for pair in &a.deposits[1..] {
            deposit_won(pair, rate)?;
        }
        cash_pair(&a.power, rate)?;
        let mut held = HashSet::new();
        for h in &a.holdings {
            let i = find(&h.symbol)?;
            let qty = whole_number(&h.quantity)?;
            if !held.insert(&h.symbol)
                || whole_number(&h.sellable)? > qty
                || units(&h.average, &i.currency)? == 0
            {
                return None;
            }
            let value = units(&i.price, &i.currency)?.checked_mul(qty)?;
            stocks = stocks.checked_add(if i.currency == "USD" {
                convert(value, fx)?
            } else {
                value
            })?;
        }
        for o in &a.orders {
            let i = find(&o.symbol)?;
            for price in [&o.price, &o.expected_amount].into_iter().flatten() {
                units(price, &i.currency)?;
            }
            if let Some(pair) = &o.reserved {
                cash_pair(pair, rate)?;
            }
            let filled = whole_number(&o.filled)?;
            if filled + whole_number(&o.remaining)? > whole_number(&o.quantity)? {
                return None;
            }
            let mut count = 0i128;
            for f in &o.fills {
                count = count.checked_add(whole_number(&f.quantity)?)?;
                units(&f.price, &i.currency)?;
            }
            if filled != count {
                return None;
            }
        }
    }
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
            serde_json::json!({"stocks":"25261048","cash":"6687095","total":"31948143"})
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
            ("1405.15", "1405.151"),
            ("1405.15", "1399.99"),
            ("1398.70", "0"),
            (r#""accountSequence": 1"#, r#""accountSequence": 2"#),
            (r#""accountSequence": 2"#, r#""accountSequence": 0"#),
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
        let result = snapshot(DEMO).unwrap();
        assert_eq!(result.account.base_rate, "1400.50");
        assert_eq!(result.summary.stocks, "25261048");
        let whole = snapshot(&DEMO.replace("1402.35", "1402.00")).unwrap();
        assert_eq!(whole.summary.stocks, "25258846");
        assert_eq!(result.summary.total, "31948143");
    }

    #[test]
    fn cash_uses_each_accounts_sell_rate_before_summing() {
        let data = snapshot(DEMO).unwrap();
        assert_eq!(data.summary.cash, (4738400 + 1191998 + 756697).to_string());
        for rate in ["1400.50", "1405.15"] {
            let changed = snapshot(&DEMO.replace(rate, "1420.00")).unwrap();
            assert_eq!(changed.summary.cash, data.summary.cash);
            assert_eq!(changed.summary.stocks, data.summary.stocks);
        }
        let changed = snapshot(&DEMO.replace("1398.70", "1399.70")).unwrap();
        assert_eq!(changed.summary.cash, "6687636");
    }

    #[test]
    fn signed_deposits_keep_subcent_precision_until_conversion() {
        let mut account: Account = serde_json::from_str(DEMO).unwrap();
        account.portfolios[0].deposits[0] = ["0".into(), "74.9134".into()];
        account.portfolios[0].deposits[1] = ["-100".into(), "-283.3072".into()];
        account.portfolios[1].deposits[0] = ["0".into(), "-0.0034".into()];
        assert_eq!(
            deposit_won(&account.portfolios[0].deposits[1], 140050),
            Some(-396872)
        );
        assert_eq!(evaluate(account).unwrap().summary.cash, "105050");
        assert_eq!(
            deposit_won(&["0".into(), "-0.0100".into()], 145050),
            Some(-15)
        );
        for bad in ["--1", "1.23456", "1e2", ""] {
            assert!(deposit_won(&["0".into(), bad.into()], 140050).is_none());
        }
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
            "31948283"
        );
    }
}
