// 계좌 순번을 쓰지 않는 조회 전용 API. 앱에는 검증한 필드만 반환한다.
use super::accounts::{trace::Receipt, TraceBatch};
use super::{now_ms, send_observed, RetryAfter, Session, INVALID_RESPONSE as INVALID, LIMITED};
use crate::domain::{valid_symbol, Failure, Result};
use reqwest::{
    blocking::{Client, RequestBuilder},
    header::{ACCEPT, CONTENT_TYPE},
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{Arc, LazyLock, Mutex, Weak},
    time::{Duration, Instant},
};
use time::{format_description::well_known::Rfc3339, Date, OffsetDateTime};
use zeroize::Zeroizing;

const URL: &str = "https://openapi.kakaopaysec.com/api/v1/instruments";
const EXPIRED: Failure = Failure::new("BROKER", "EXPIRED_TOKEN");
const BAD: Failure = Failure::invalid("MARKET_REQUEST");
const DAY: u64 = 86_400_000;
const MARKETS: [&str; 5] = ["KOSPI", "KOSDAQ", "NYSE", "NASDAQ", "AMEX"];

#[derive(Clone, Debug, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Id {
    market: String,
    symbol: String,
}
impl Id {
    fn check(&self) -> bool {
        valid_symbol(&self.market, &self.symbol)
    }
    fn matches(&self, row: &Value) -> bool {
        row["symbol"] == self.symbol && row["market"] == self.market
    }
    fn validate(&self, row: &Value) -> Result<()> {
        let currency = if matches!(self.market.as_str(), "KOSPI" | "KOSDAQ") {
            "KRW"
        } else {
            "USD"
        };
        if self.matches(row) && row["currency"] == currency {
            Ok(())
        } else {
            Err(INVALID)
        }
    }
}

#[derive(Debug, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Query {
    List {
        market: String,
        force: bool,
    },
    Prices {
        instruments: Vec<Id>,
    },
    Book {
        id: Id,
    },
    Detail {
        id: Id,
    },
    Chart {
        id: Id,
        #[serde(rename = "nextKey")]
        next_key: Option<String>,
    },
}

#[derive(Serialize, Deserialize)]
pub struct Stock {
    market: String,
    symbol: String,
    name: String,
    security_type: String,
}
#[derive(Serialize, Deserialize)]
pub struct Listing {
    market: String,
    list_date: String,
    fetched_at: u64,
    stocks: Vec<Stock>,
}

fn day(date: &str) -> bool {
    let Ok(format) = time::format_description::parse_borrowed::<2>("[year]-[month]-[day]") else {
        return false;
    };
    Date::parse(date, &format).is_ok()
}

impl Listing {
    fn valid(&self, market: &str) -> bool {
        let mut seen = HashSet::new();
        self.market == market
            && day(&self.list_date)
            && !self.stocks.is_empty()
            && self.stocks.iter().all(|s| {
                s.market == market
                    && valid_symbol(market, &s.symbol)
                    && seen.insert(&s.symbol)
                    && !s.name.trim().is_empty()
                    && s.name.len() <= 1024
                    && !s.name.contains(char::is_control)
                    && !s.security_type.is_empty()
                    && s.security_type.len() <= 48
            })
    }
}

fn open(directory: &Path) -> Result<Connection> {
    crate::storage::ensure_directory(directory)
        .map_err(|_| Failure::new("STORAGE_UNAVAILABLE", "CATALOG"))?;
    let db =
        crate::storage::open_database(&directory.join("instruments.sqlite3"), Default::default())?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS listings(market TEXT PRIMARY KEY, snapshot BLOB NOT NULL)",
    )?;
    Ok(db)
}
fn saved(db: &Connection, market: &str) -> Result<Option<Listing>> {
    use rusqlite::OptionalExtension;
    let bytes: Option<Vec<u8>> = db
        .query_row(
            "SELECT snapshot FROM listings WHERE market=?1",
            [market],
            |r| r.get(0),
        )
        .optional()?;
    Ok(bytes
        .and_then(|b| serde_json::from_slice::<Listing>(&b).ok())
        .filter(|entry| entry.valid(market)))
}
pub fn catalog(directory: &Path) -> Result<Vec<Listing>> {
    let db = open(directory)?;
    let mut lists = Vec::new();
    for market in MARKETS {
        if let Some(list) = saved(&db, market)? {
            lists.push(list);
        }
    }
    Ok(lists)
}

fn sync_list(
    db: &Connection,
    market: &str,
    force: bool,
    requested: u64,
    fetch: impl FnOnce() -> Result<Value>,
) -> Result<Value> {
    let previous = saved(db, market)?;
    if let Some(list) = &previous {
        if now_ms()
            .checked_sub(list.fetched_at)
            .is_some_and(|age| list.fetched_at >= requested || (!force && age < DAY))
        {
            return Ok(json!(list));
        }
    }
    let mut result = fetch()?;
    let list = Listing {
        market: market.into(),
        list_date: string(&result, "list_date")?.into(),
        fetched_at: now_ms(),
        stocks: serde_json::from_value(result.get_mut("stocks").ok_or(INVALID)?.take())
            .map_err(|_| INVALID)?,
    };
    if !list.valid(market) || previous.is_some_and(|old| old.list_date > list.list_date) {
        return Err(INVALID);
    }
    db.execute(
        "INSERT OR REPLACE INTO listings VALUES (?1,?2)",
        params![market, serde_json::to_vec(&list).map_err(|_| INVALID)?],
    )?;
    Ok(json!(list))
}

fn string<'a>(row: &'a Value, key: &str) -> Result<&'a str> {
    row[key].as_str().ok_or(INVALID)
}
fn rows<'a>(row: &'a Value, key: &str) -> Result<&'a Vec<Value>> {
    row[key].as_array().ok_or(INVALID)
}
fn decimal<'a>(row: &'a Value, key: &str) -> Result<&'a str> {
    let raw = string(row, key)?;
    let unsigned = raw.strip_prefix('-').unwrap_or(raw);
    let (whole, frac) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    if whole.is_empty()
        || whole.len() > 24
        || frac.len() > 4
        || unsigned.ends_with('.')
        || !whole
            .bytes()
            .chain(frac.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return Err(INVALID);
    }
    Ok(raw)
}
fn nonnegative<'a>(row: &'a Value, key: &str) -> Result<&'a str> {
    let raw = decimal(row, key)?;
    if raw.starts_with('-') {
        Err(INVALID)
    } else {
        Ok(raw)
    }
}
fn optional<'a>(row: &'a Value, key: &str) -> Result<Option<&'a str>> {
    if row.get(key) == Some(&Value::Null) {
        Ok(None)
    } else {
        nonnegative(row, key).map(Some)
    }
}

fn valid_batch(items: &[Id]) -> bool {
    (1..=100).contains(&items.len())
        && items.iter().all(Id::check)
        && items.iter().collect::<HashSet<_>>().len() == items.len()
}

impl Query {
    fn request(&self, client: &Client) -> Result<RequestBuilder> {
        let single = |action: &str, id: &Id| -> Result<reqwest::Url> {
            if !id.check() {
                return Err(BAD);
            }
            let mut url = reqwest::Url::parse(&format!("{URL}/{action}")).map_err(|_| BAD)?;
            url.query_pairs_mut()
                .append_pair("symbol", &id.symbol)
                .append_pair("market", &id.market);
            Ok(url)
        };
        let request = match self {
            Self::List { market, .. } if MARKETS.contains(&market.as_str()) => {
                client.get(format!("{URL}?market={market}"))
            }
            Self::Prices { instruments } if valid_batch(instruments) => client
                .post(format!("{URL}/prices"))
                .header(CONTENT_TYPE, "application/json")
                .body(json!({"instruments":instruments}).to_string()),
            Self::Detail { id } => client.get(single("detail", id)?),
            Self::Book { id } => client.get(single("orderbook", id)?),
            Self::Chart { id, next_key } => {
                let mut url = single("charts", id)?;
                url.query_pairs_mut()
                    .append_pair("interval", "1d")
                    .append_pair("size", "300");
                if let Some(key) = next_key {
                    if key.is_empty() || key.len() > 2048 || key.contains(char::is_control) {
                        return Err(BAD);
                    }
                    url.query_pairs_mut().append_pair("next_key", key);
                }
                client.get(url)
            }
            _ => return Err(BAD),
        };
        Ok(request.header(ACCEPT, "application/json"))
    }
    fn parse(&self, result: &Value) -> Result<Value> {
        match self {
            Self::Prices { instruments } => {
                let prices = rows(result, "prices")?;
                if prices.len() != instruments.len() {
                    return Err(INVALID);
                }
                let mut quotes = Vec::with_capacity(prices.len());
                for (id, row) in instruments.iter().zip(prices) {
                    if !id.matches(row) {
                        return Err(INVALID);
                    }
                    match row["instrument_status"].as_str() {
                        Some("NOT_FOUND") => quotes.push(Value::Null),
                        Some("OK") => {
                            id.validate(row)?;
                            quotes.push(json!({
                                "price": nonnegative(row,"trade_price")?,
                                "change": decimal(row,"change_price")?,
                                "rate": decimal(row,"change_rate")?
                            }));
                        }
                        _ => return Err(INVALID),
                    }
                }
                Ok(Value::Array(quotes))
            }
            Self::Detail { id } => {
                let s = &result["stock"];
                id.validate(s)?;
                Ok(json!({
                    "upperLimit": if s["upper_limit_price"].is_null(){None}else{optional(s,"upper_limit_price")?},
                    "lowerLimit": if s["lower_limit_price"].is_null(){None}else{optional(s,"lower_limit_price")?},
                    "open": optional(s, "open_price")?,
                    "high": optional(s, "high_price")?,
                    "low": optional(s, "low_price")?,
                    "volume": optional(s, "trade_volume")?,
                    "securityType": s["security_type"].as_str(),
                    "leverage": if s["leverage_factor"].is_null(){None}else{Some(decimal(s,"leverage_factor")?)},
                    "value": optional(s, "trade_value")?
                }))
            }
            Self::Book { id } => {
                let book = &result["orderbook"];
                id.validate(book)?;
                let mut levels = vec![];
                for (key, side) in [("asks", "ASK"), ("bids", "BID")] {
                    for r in rows(book, key)?.iter().take(10) {
                        levels.push(json!({
                            "side": side,
                            "price": nonnegative(r, "price")?,
                            "quantity": nonnegative(r, "quantity")?
                        }));
                    }
                    if side == "ASK" {
                        levels.reverse()
                    }
                }
                Ok(json!({"levels":levels,"closing":false}))
            }
            Self::Chart { id, next_key } => {
                id.validate(result)?;
                let mut days = vec![];
                let mut last = "";
                for r in rows(result, "candles")? {
                    let stamp = string(r, "timestamp")?;
                    OffsetDateTime::parse(stamp, &Rfc3339).map_err(|_| INVALID)?;
                    let date = stamp.get(..10).ok_or(INVALID)?;
                    if date <= last {
                        return Err(INVALID);
                    }
                    last = date;
                    days.push(json!({
                        "date": date,
                        "open": nonnegative(r, "open_price")?,
                        "high": nonnegative(r, "high_price")?,
                        "low": nonnegative(r, "low_price")?,
                        "close": nonnegative(r, "close_price")?,
                        "volume": nonnegative(r, "trade_volume")?
                    }));
                }
                let key = match result.get("next_key") {
                    Some(Value::Null) => None,
                    Some(Value::String(s))
                        if !s.is_empty()
                            && s.len() <= 2048
                            && Some(s) != next_key.as_ref()
                            && !days.is_empty() =>
                    {
                        Some(s)
                    }
                    _ => return Err(INVALID),
                };
                if days.len() > 300 {
                    return Err(INVALID);
                }
                Ok(json!({"candles":days,"nextKey":key}))
            }
            Self::List { .. } => Err(BAD),
        }
    }
}

// 세션 잠금은 HTTP 요청 중 잡지 않는다. 키 교체 또는 만료 시 대기 중인 작업도 무효화한다.
pub struct Access {
    client: Client,
    bearer: Zeroizing<String>,
    valid: Weak<()>,
    expires_at: u64,
}

impl Session {
    pub fn market_access(&mut self, issued_at: u64) -> Result<Access> {
        let info = self
            .info()
            .filter(|s| s.issued_at == issued_at)
            .ok_or(EXPIRED)?;
        Ok(Access {
            client: self.client()?,
            bearer: self.token.as_ref().ok_or(EXPIRED)?.bearer.clone(),
            valid: Arc::downgrade(&self.market_session),
            expires_at: info.expires_at,
        })
    }
    pub fn market_rejected(&mut self, issued_at: u64, error: Failure) {
        if self.info().is_some_and(|s| s.issued_at == issued_at) {
            self.invalidate(error)
        }
    }
}

#[derive(Default)]
struct Group {
    last: Option<Instant>,
    retry: RetryAfter,
    recent: Vec<(Weak<()>, Query, Instant, Result<Value>)>,
}
static INSTRUMENTS: LazyLock<Mutex<Group>> = LazyLock::new(Default::default);
static MARKET: LazyLock<Mutex<Group>> = LazyLock::new(Default::default);

impl Group {
    // 대기 중 완료된 응답만 사용한다. 같은 창의 다음 갱신까지 연장하지 않는다.
    fn execute(
        &mut self,
        owner: &Weak<()>,
        query: Query,
        requested: Instant,
        fetch: impl FnOnce(&mut Self, &Query) -> Result<Value>,
    ) -> Result<Value> {
        self.recent
            .retain(|(o, _, at, _)| o.strong_count() > 0 && at.elapsed() < Duration::from_secs(30));
        let overlapping = self
            .recent
            .iter()
            .rev()
            .filter(|(o, _, at, _)| o.ptr_eq(owner) && requested <= *at);
        let mut reused = HashMap::new();
        for (_, other, _, response) in overlapping {
            if other == &query {
                return response.clone();
            }
            if let (
                Query::Prices {
                    instruments: needed,
                },
                Query::Prices { instruments },
                Ok(Value::Array(prices)),
            ) = (&query, other, response)
            {
                for (id, price) in instruments.iter().zip(prices) {
                    if needed.contains(id) {
                        reused.entry(id.clone()).or_insert_with(|| price.clone());
                    }
                }
            }
        }
        if let Query::Prices { instruments } = &query {
            if !valid_batch(instruments) {
                return Err(BAD);
            }
            if !reused.is_empty() {
                let missing: Vec<_> = instruments
                    .iter()
                    .filter(|s| !reused.contains_key(*s))
                    .cloned()
                    .collect();
                if !missing.is_empty() {
                    let request = Query::Prices {
                        instruments: missing.clone(),
                    };
                    let response = fetch(self, &request);
                    let Value::Array(values) = response.inspect_err(|error| {
                        self.recent
                            .push((owner.clone(), request, Instant::now(), Err(*error)));
                    })?
                    else {
                        return Err(INVALID);
                    };
                    reused.extend(missing.into_iter().zip(values));
                }
                let result = Value::Array(
                    instruments
                        .iter()
                        .map(|id| reused.remove(id).ok_or(INVALID))
                        .collect::<Result<Vec<_>>>()?,
                );
                // 일부만 새로 읽는 동안 들어온 동일한 요청도 전체 결과를 공유한다.
                self.recent
                    .push((owner.clone(), query, Instant::now(), Ok(result.clone())));
                return Ok(result);
            }
        }
        let result = fetch(self, &query);
        self.recent
            .push((owner.clone(), query, Instant::now(), result.clone()));
        result
    }

    fn pace(&mut self) -> Result<()> {
        if self.retry.is_some_and(|(at, wait)| at.elapsed() < wait) {
            return Err(LIMITED);
        }
        if let Some(last) = self.last {
            std::thread::sleep(Duration::from_millis(105).saturating_sub(last.elapsed()));
        }
        self.last = Some(Instant::now());
        Ok(())
    }
}

fn decode_result(body: &[u8]) -> Result<Value> {
    let mut envelope: Value = serde_json::from_slice(body).map_err(|_| INVALID)?;
    // 이 함수는 조회 그룹 잠금 안에서 실행되므로 비객체 응답에도 가변 인덱싱을 쓰지 않는다.
    let result = envelope.get_mut("result").ok_or(INVALID)?.take();
    OffsetDateTime::parse(string(&result, "data_at")?, &Rfc3339).map_err(|_| INVALID)?;
    Ok(result)
}

impl Access {
    fn check(&self) -> Result<()> {
        if self.valid.strong_count() == 0 || now_ms() >= self.expires_at {
            Err(EXPIRED)
        } else {
            Ok(())
        }
    }

    pub fn read(
        &self,
        query: Query,
        requested: Instant,
        since: u64,
        directory: &Path,
        trace: &TraceBatch,
    ) -> Result<Value> {
        let mut group = match query {
            Query::List { .. } | Query::Detail { .. } => &INSTRUMENTS,
            _ => &MARKET,
        }
        .lock()
        .map_err(|_| INVALID)?;
        self.check()?;
        let send = |group: &mut Group, query: &Query| {
            let request = query.request(&self.client)?;
            let public = request.try_clone().ok_or(BAD)?.build().map_err(|_| BAD)?;
            group.pace()?;
            self.check()?;
            let mut receipt = Receipt::default();
            let body = receipt.measure(|receipt| {
                send_observed(
                    request.bearer_auth(self.bearer.as_str()),
                    &mut group.retry,
                    Some(receipt),
                )
            });
            self.check()?;
            let result = body.and_then(|body| decode_result(&body));
            let parsed = result
                .as_ref()
                .map_err(|e| *e)
                .and_then(|data| match query {
                    Query::List { .. } => Ok(Value::Null),
                    _ => query.parse(data),
                });
            trace.instrument(
                &public,
                receipt,
                parsed
                    .as_ref()
                    .map_err(|e| *e)
                    .and(result.as_ref().map_err(|e| *e)),
            );
            if matches!(query, Query::List { .. }) {
                result
            } else {
                parsed
            }
        };
        if let Query::List { market, force } = &query {
            return sync_list(&open(directory)?, market, *force, since, || {
                send(&mut group, &query)
            });
        }
        group.execute(&self.valid, query, requested, |group, q| {
            match send(group, q) {
                Err(error)
                    if matches!(q, Query::Book { .. })
                        && error.reason == "ORDERBOOK_UNAVAILABLE" =>
                {
                    Ok(json!({"levels":[],"closing":true}))
                }
                Err(error) => Err(error),
                Ok(data) => Ok(data),
            }
        })
    }
}

#[cfg(test)]
mod tests;

// 매수 유의사항은 종목 조회 예산만 공유한다. 검토 문맥을 트레이스에 넣지 않는다.
pub(super) fn warnings(
    request: RequestBuilder,
    check: impl Fn() -> Result<()>,
) -> Result<Zeroizing<Vec<u8>>> {
    let mut group = INSTRUMENTS.lock().map_err(|_| INVALID)?;
    group.pace()?;
    check()?;
    send_observed(request, &mut group.retry, None)
}
