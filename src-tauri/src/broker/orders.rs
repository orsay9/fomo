// 고정 경로만 허용한다. POST는 검증 하나뿐이며 주문 데이터는 트레이스에 전달하지 않는다.
use super::{
    accounts::{decode, Decimal},
    market, now_ms, send_observed, RetryAfter, INVALID_RESPONSE as INVALID, LIMITED,
};
use crate::domain::{scaled, valid_symbol, whole_number, Failure, Result};
use reqwest::{
    blocking::{Client, RequestBuilder},
    header::{ACCEPT, CONTENT_TYPE},
    Url,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, value::RawValue, Value};
use std::{
    sync::{Mutex, Weak},
    time::{Duration, Instant},
};
use time::{format_description::well_known::Rfc3339, Date, OffsetDateTime};
use zeroize::Zeroizing;

const BASE: &str = "https://openapi.kakaopaysec.com/api/v1/orders";
const WARN: &str = "https://openapi.kakaopaysec.com/api/v1/instruments/warnings";
const BAD: Failure = Failure::invalid("ORDER_INPUT");
const EXPIRED: Failure = Failure::new("BROKER", "EXPIRED_TOKEN");
const WARNING: Failure = Failure::new("BROKER", "ORDER_WARNINGS");

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Instrument {
    market: String,
    symbol: String,
}
impl Instrument {
    fn validate(&self) -> Result<()> {
        if !valid_symbol(&self.market, &self.symbol)
            || (self.currency() == "KRW"
                && (self.symbol.len() != 6 || !self.symbol.bytes().all(|b| b.is_ascii_digit())))
        {
            return Err(BAD);
        }
        Ok(())
    }
    fn currency(&self) -> &'static str {
        if self.market.starts_with("KOS") {
            "KRW"
        } else {
            "USD"
        }
    }
    fn matches(&self, market: &str, symbol: &str) -> bool {
        self.market == market && self.symbol == symbol
    }
    fn append(&self, url: &mut Url) -> Result<()> {
        self.validate()?;
        url.query_pairs_mut()
            .append_pair("market", &self.market)
            .append_pair("symbol", &self.symbol);
        Ok(())
    }
}
#[derive(Deserialize, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum Side {
    Buy,
    Sell,
}
#[derive(Deserialize, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
enum OrderType {
    Limit,
    Market,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Input {
    market: String,
    symbol: String,
    side: Side,
    order_type: OrderType,
    quantity: String,
    price: String,
    security_type: Option<String>,
}
#[derive(Serialize)]
struct CheckBody<'a> {
    market: &'a str,
    symbol: &'a str,
    side: Side,
    order_type: OrderType,
    quantity: i128,
    price: Box<RawValue>,
}

fn tick(price: i128, kind: Option<&str>) -> i128 {
    match kind {
        Some("ETF" | "ETN") => {
            if price < 2000 {
                1
            } else {
                5
            }
        }
        Some("STOCK") => match price {
            0..=1999 => 1,
            2000..=4999 => 5,
            5000..=19999 => 10,
            20000..=49999 => 50,
            50000..=199999 => 100,
            200000..=499999 => 500,
            _ => 1000,
        },
        _ => 1, // 정보가 없는 경우 증감은 제공하지 않고 브로커가 직접 검증한다.
    }
}
// 달러 지정가와 합계는 모두 1/10,000달러 단위다. 합계에 단가의 자릿수 제한을 적용하지 않는다.
const USD_SCALE: i128 = 10_000;
fn usd_limit(text: &str) -> Option<i128> {
    let price = scaled(text, 4)?;
    if price == 0 || (price >= USD_SCALE && text.split_once('.').is_some_and(|(_, f)| f.len() > 2))
    {
        return None;
    }
    Some(price)
}

impl Input {
    fn body(&self) -> Result<(Instrument, String, i128, i128)> {
        let id = Instrument {
            market: self.market.clone(),
            symbol: self.symbol.clone(),
        };
        id.validate()?;
        let usd = id.currency() == "USD";
        let quantity = whole_number(&self.quantity).filter(|n| *n > 0).ok_or(BAD)?;
        let price = match self.order_type {
            OrderType::Market if self.price == "0" => 0,
            OrderType::Market => return Err(BAD),
            OrderType::Limit if usd => usd_limit(&self.price).ok_or(BAD)?,
            OrderType::Limit => whole_number(&self.price)
                .filter(|n| *n > 0 && n % tick(*n, self.security_type.as_deref()) == 0)
                .ok_or(BAD)?,
        };
        let total = price.checked_mul(quantity).ok_or(BAD)?;
        if total
            > if usd {
                100_000 * USD_SCALE
            } else {
                100_000_000
            }
        {
            return Err(BAD);
        }
        let number = if !usd || price == 0 {
            price.to_string()
        } else if price % 100 == 0 {
            format!("{}.{:02}", price / USD_SCALE, price % USD_SCALE / 100)
        } else {
            format!("0.{price:04}")
        };
        let body = serde_json::to_string(&CheckBody {
            market: &self.market,
            symbol: &self.symbol,
            side: self.side,
            order_type: self.order_type,
            quantity,
            price: RawValue::from_string(number).map_err(|_| BAD)?,
        })
        .map_err(|_| BAD)?;
        Ok((id, body, price, total))
    }
}

#[derive(Deserialize)]
#[serde(tag = "scope", rename_all = "UPPERCASE", deny_unknown_fields)]
pub enum Query {
    Open {
        instrument: Option<Instrument>,
    },
    Closed {
        instrument: Option<Instrument>,
        from: String,
        to: String,
        cursor: Option<String>,
    },
}
fn date(day: &str) -> Result<Date> {
    let fmt =
        time::format_description::parse_borrowed::<2>("[year]-[month]-[day]").map_err(|_| BAD)?;
    Date::parse(day, &fmt).map_err(|_| BAD)
}
fn timestamp(value: &str) -> Result<()> {
    OffsetDateTime::parse(value, &Rfc3339)
        .map(|_| ())
        .map_err(|_| INVALID)
}
impl Query {
    fn url(&self) -> Result<Url> {
        let mut url = Url::parse(BASE).map_err(|_| BAD)?;
        let instrument = match self {
            Self::Open { instrument } => {
                url.query_pairs_mut().append_pair("scope", "OPEN");
                instrument
            }
            Self::Closed {
                instrument,
                from,
                to,
                cursor,
            } => {
                if !(0..90).contains(&(date(to)? - date(from)?).whole_days()) {
                    return Err(BAD);
                }
                let mut params = url.query_pairs_mut();
                params
                    .append_pair("scope", "CLOSED")
                    .append_pair("from", from)
                    .append_pair("to", to)
                    .append_pair("limit", "20");
                if let Some(key) = cursor {
                    if key.is_empty() || key.len() > 4096 || key.contains(char::is_control) {
                        return Err(BAD);
                    }
                    params.append_pair("cursor", key);
                }
                instrument
            }
        };
        if let Some(id) = instrument {
            id.append(&mut url)?
        }
        Ok(url)
    }
}
fn valid_order_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

#[derive(Deserialize)]
struct WarningList {
    data_at: String,
    market: String,
    symbol: String,
    items: Vec<Warning>,
}
#[derive(Deserialize)]
struct Warning {
    warning_type: String,
    exchange: Option<String>,
    end_date: Option<String>,
}
fn warning_text(w: Warning) -> String {
    let warrant = matches!(
        w.warning_type.as_str(),
        "STOCK_WARRANTS" | "SUBSCRIPTION_WARRANT"
    );
    let end = w.end_date.map(|value| {
        if warrant {
            format!("마지막 거래 가능일 {value}")
        } else {
            value
        }
    });
    let label = match w.warning_type.as_str() {
        "LIQUIDATION_TRADING" => "정리매매",
        "OVERHEATED" => "단기과열",
        "INVESTMENT_WARNING" => "투자경고",
        "INVESTMENT_RISK" => "투자위험",
        "VI_STATIC" => "정적 변동성 완화장치 발동",
        "VI_DYNAMIC" => "동적 변동성 완화장치 발동",
        "VI_STATIC_AND_DYNAMIC" => "정적·동적 변동성 완화장치 발동",
        _ if warrant => "신주인수권증서",
        _ => "추가 매수 유의사항 · 증권사 앱에서 확인하세요",
    };
    [Some(label.to_owned()), w.exchange, end]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ")
}
#[derive(Deserialize)]
struct Available {
    data_at: String,
    currency: Option<String>,
    market: Option<String>,
    symbol: Option<String>,
    buying_power: Option<Decimal>,
    sellable_quantity: Option<Decimal>,
}
#[derive(Deserialize, Serialize)]
struct Estimate {
    data_at: String,
    order_date: String,
    currency: String,
    expected_order_price: Decimal,
    expected_order_amount: Decimal,
    expected_fee: Decimal,
    expected_tax: Decimal,
    #[serde(skip_serializing)]
    order_id: Option<String>,
}
#[derive(Deserialize, Serialize)]
struct Fill {
    filled_at: String,
    filled_quantity: Decimal,
    filled_price: Decimal,
    filled_amount: Option<Decimal>,
    fee: Option<Decimal>,
    tax: Option<Decimal>,
    destination: Option<String>,
}
#[derive(Deserialize, Serialize)]
struct Record {
    order_id: String,
    original_order_id: Option<String>,
    ordered_at: String,
    order_date: Option<String>,
    market: String,
    symbol: String,
    side: Side,
    order_action: String,
    order_type: String,
    status: String,
    order_quantity: Decimal,
    open_quantity: Option<Decimal>,
    order_price: Option<Decimal>,
    rejection_reason: Option<String>,
    execution: Option<Fill>,
    executions: Option<Vec<Fill>>,
    #[serde(skip_serializing)]
    data_at: Option<String>,
    #[serde(skip_deserializing)]
    uncertain: bool,
}
impl Record {
    fn check_status(&mut self, open: Option<bool>) {
        let remaining = self
            .open_quantity
            .as_ref()
            .is_some_and(|n| normalized(&n.0) != "0");
        let filled = self
            .execution
            .as_ref()
            .is_some_and(|f| normalized(&f.filled_quantity.0) != "0");
        self.uncertain = (open == Some(false) && remaining)
            || (self.order_action == "CANCEL" && filled)
            || match self.status.as_str() {
                "FILLED" => {
                    open == Some(true)
                        || remaining
                        || !filled
                        || self.execution.as_ref().is_none_or(|f| {
                            normalized(&f.filled_quantity.0) != normalized(&self.order_quantity.0)
                        })
                }
                "PARTIAL_FILLED" => {
                    !filled || self.open_quantity.is_none() || open.is_some_and(|v| v != remaining)
                }
                "NEW" => open == Some(false) || !remaining || filled,
                "PENDING" => open == Some(false) || filled,
                "CANCELED" | "REJECTED" | "EXPIRED" | "REPLACED" => {
                    open == Some(true) || remaining || filled
                }
                _ => true,
            };
    }
    fn validate(&self) -> Result<()> {
        timestamp(&self.ordered_at)?;
        if !valid_order_id(&self.order_id)
            || self
                .original_order_id
                .as_ref()
                .is_some_and(|v| !valid_order_id(v))
            || !valid_symbol(&self.market, &self.symbol)
            || self.order_quantity.0.starts_with('-')
            || self
                .open_quantity
                .as_ref()
                .is_some_and(|v| v.0.starts_with('-'))
            || self.order_date.as_deref().is_some_and(|d| date(d).is_err())
            || self
                .execution
                .as_ref()
                .is_some_and(|v| v.filled_amount.is_none())
        {
            return Err(INVALID);
        }
        for f in self
            .execution
            .iter()
            .chain(self.executions.iter().flatten())
        {
            timestamp(&f.filled_at)?;
            if f.filled_quantity.0.starts_with('-') || f.filled_price.0.starts_with('-') {
                return Err(INVALID);
            }
        }
        Ok(())
    }
}
#[derive(Deserialize, Serialize)]
struct Page {
    data_at: String,
    orders: Vec<Record>,
    has_next: bool,
    next_cursor: Option<String>,
}

// 대기 중 인증 잠금을 보유하지 않는다. 429는 모든 창에 적용한다.
#[derive(Default)]
struct Budget {
    last: Option<Instant>,
    last_page: Option<Instant>,
    waiting: usize,
    retry: RetryAfter,
}
static READ: Mutex<Budget> = Mutex::new(Budget {
    last: None,
    last_page: None,
    waiting: 0,
    retry: None,
});
// 과거 탐색끼리만 직렬화한다. 응답 대기 중 검증·가용값·상세는 진행할 수 있다.
static PAGES: Mutex<()> = Mutex::new(());
impl Budget {
    fn reserve(&mut self, page: bool) -> Result<Duration> {
        if self
            .retry
            .is_some_and(|(at, duration)| at.elapsed() < duration)
        {
            return Err(LIMITED);
        }
        let remaining = |last: Option<Instant>, ms| {
            last.map_or(Duration::ZERO, |t| {
                Duration::from_millis(ms).saturating_sub(t.elapsed())
            })
        };
        let mut wait = remaining(self.last, 105);
        if page {
            wait = wait.max(remaining(self.last_page, 510));
            if self.waiting > 0 {
                wait = wait.max(Duration::from_millis(10));
            }
        }
        if wait.is_zero() {
            self.last = Some(Instant::now());
            if page {
                self.last_page = self.last
            }
        }
        Ok(wait)
    }
    fn defer(&mut self, at: Instant, delay: Duration) {
        if self
            .retry
            .is_none_or(|(start, d)| d.saturating_sub(start.elapsed()) < delay)
        {
            self.retry = Some((at, delay))
        }
    }
}

pub struct Access {
    pub(super) sequence: u64,
    pub(super) client: Client,
    pub(super) bearer: Zeroizing<String>,
    pub(crate) owner: Weak<()>,
    pub(super) expires_at: u64,
}
impl Access {
    fn active(&self) -> Result<()> {
        if self.owner.strong_count() == 0 || now_ms() >= self.expires_at {
            Err(EXPIRED)
        } else {
            Ok(())
        }
    }
    fn request(&self, request: RequestBuilder) -> RequestBuilder {
        request
            .header(ACCEPT, "application/json")
            .bearer_auth(self.bearer.as_str())
            .header("account-sequence", self.sequence)
    }
    fn send(&self, request: RequestBuilder) -> Result<Zeroizing<Vec<u8>>> {
        self.send_limited(request, false)
    }
    fn send_limited(&self, request: RequestBuilder, page: bool) -> Result<Zeroizing<Vec<u8>>> {
        let _pages = if page {
            Some(PAGES.lock().map_err(|_| INVALID)?)
        } else {
            None
        };
        let budget = || READ.lock().map_err(|_| INVALID);
        if !page {
            budget()?.waiting += 1;
        }
        let slot = loop {
            if let Err(e) = self.active() {
                break Err(e);
            }
            let reservation = budget()?.reserve(page);
            match reservation {
                Ok(wait) if wait.is_zero() => break Ok(()),
                Ok(wait) => std::thread::sleep(wait),
                Err(e) => break Err(e),
            }
        };
        if !page {
            budget()?.waiting -= 1;
        }
        slot?;
        self.active()?;
        let mut retry = None;
        let data = send_observed(self.request(request), &mut retry, None);
        if let Some((at, delay)) = retry {
            budget()?.defer(at, delay);
        }
        self.active()?;
        data
    }
    pub fn capacity(&self, id: Instrument, side: Side) -> Result<Value> {
        id.validate()?;
        let url = if side == Side::Buy {
            format!("{BASE}/buyable-amount?currency={}", id.currency())
        } else {
            let mut url = Url::parse(&format!("{BASE}/sellable-quantity")).map_err(|_| BAD)?;
            id.append(&mut url)?;
            url.to_string()
        };
        let a: Available = decode(&self.send(self.client.get(url))?)?;
        timestamp(&a.data_at)?;
        if side == Side::Buy {
            let amount = a.buying_power.ok_or(INVALID)?;
            let buying = normalized(&amount.0);
            if a.currency.as_deref() != Some(id.currency())
                || buying.starts_with('-')
                || buying
                    .split_once('.')
                    .is_some_and(|(_, frac)| id.currency() == "KRW" || frac.len() > 4)
            {
                return Err(INVALID);
            }
            Ok(json!({"data_at":a.data_at,"buying_power":buying}))
        } else {
            let quantity = a.sellable_quantity.ok_or(INVALID)?;
            let sellable = normalized(&quantity.0);
            if a.market != Some(id.market)
                || a.symbol != Some(id.symbol)
                || whole_number(sellable).is_none()
            {
                return Err(INVALID);
            }
            Ok(json!({"data_at":a.data_at,"sellable_quantity":sellable}))
        }
    }
    fn warnings(&self, id: &Instrument) -> Result<Vec<String>> {
        let mut url = Url::parse(WARN).map_err(|_| BAD)?;
        id.append(&mut url)?;
        let request = self
            .client
            .get(url)
            .header(ACCEPT, "application/json")
            .bearer_auth(self.bearer.as_str());
        let data: WarningList = decode(&market::warnings(request, || self.active())?)?;
        timestamp(&data.data_at)?;
        if !id.matches(&data.market, &data.symbol) {
            return Err(INVALID);
        }
        Ok(data.items.into_iter().map(warning_text).collect())
    }
    pub fn check(&self, input: Input) -> Result<Value> {
        self.check_with(input, |id| self.warnings(id), |req| self.send(req))
    }
    fn check_with(
        &self,
        input: Input,
        warn: impl FnOnce(&Instrument) -> Result<Vec<String>>,
        send: impl FnOnce(RequestBuilder) -> Result<Zeroizing<Vec<u8>>>,
    ) -> Result<Value> {
        let (id, body, price, total) = input.body()?;
        let warnings = if input.side == Side::Buy {
            warn(&id).map_err(|e| {
                if super::connection_lost(e) || e == LIMITED {
                    e
                } else {
                    WARNING
                }
            })?
        } else {
            vec![]
        };
        let data = send(
            self.client
                .post(format!("{BASE}/check"))
                .header(CONTENT_TYPE, "application/json")
                .body(body),
        )?;
        estimate(&data, &id, price, total, warnings)
    }
    pub fn list(&self, query: Query) -> Result<Value> {
        let mut page: Page = decode(&self.send_limited(
            self.client.get(query.url()?),
            matches!(query, Query::Closed { .. }),
        )?)?;
        timestamp(&page.data_at)?;
        if matches!(query, Query::Open { .. }) && page.has_next {
            return Err(INVALID);
        }
        let open = matches!(query, Query::Open { .. });
        let (Query::Open { instrument } | Query::Closed { instrument, .. }) = query;
        for row in &mut page.orders {
            row.validate()?;
            row.check_status(Some(open));
            if instrument
                .as_ref()
                .is_some_and(|i| !i.matches(&row.market, &row.symbol))
            {
                return Err(INVALID);
            }
        }
        serde_json::to_value(page).map_err(|_| INVALID)
    }
    pub fn detail(&self, id: String) -> Result<Value> {
        if !valid_order_id(&id) {
            return Err(BAD);
        }
        let mut row: Record = decode(&self.send(self.client.get(format!("{BASE}/{id}")))?)?;
        timestamp(row.data_at.as_deref().ok_or(INVALID)?)?;
        row.validate()?;
        row.check_status(None);
        if row.order_id != id {
            return Err(INVALID);
        }
        serde_json::to_value(row).map_err(|_| INVALID)
    }
}
// 수신한 십진수의 자릿수만 정규화한다. 입력과 송신은 엄격한 단위를 유지한다.
fn normalized(value: &str) -> &str {
    if value.contains('.') {
        value.trim_end_matches('0').trim_end_matches('.')
    } else {
        value
    }
}

fn estimate(
    bytes: &[u8],
    id: &Instrument,
    price: i128,
    total: i128,
    warnings: Vec<String>,
) -> Result<Value> {
    let result: Estimate = decode(bytes)?;
    timestamp(&result.data_at)?;
    let parse = |v: &Decimal| {
        if id.currency() == "USD" {
            scaled(normalized(&v.0), 4)
        } else {
            whole_number(normalized(&v.0))
        }
    };
    if result.currency != id.currency()
        || date(&result.order_date).is_err()
        || result.order_id.is_some()
        || parse(&result.expected_order_price) != Some(price)
        || parse(&result.expected_order_amount).is_none_or(|n| price > 0 && n != total)
        || result.expected_fee.0.starts_with('-')
        || result.expected_tax.0.starts_with('-')
    {
        return Err(INVALID);
    }
    let mut value = serde_json::to_value(result).map_err(|_| INVALID)?;
    value["warnings"] = json!(warnings);
    Ok(value)
}

#[cfg(test)]
mod tests;
