// 계좌번호는 표시 전용이다. 조회에는 Rust가 보관하는 계좌 순번을 쓴다.
pub(super) mod trace;
use super::{
    now_ms, send_observed, RetryAfter, Session, ACCOUNTS_URL, INVALID_RESPONSE, LIMITED, TIMEOUT,
};
use crate::domain::exchange::{applied_pair, AppliedQuote};
use crate::domain::{Failure, Result};
use reqwest::blocking::{Client, RequestBuilder};
use reqwest::header::ACCEPT;
use serde::{de::DeserializeOwned, Deserialize, Deserializer, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
pub(crate) use trace::Batch as TraceBatch;
pub use trace::{erase as erase_traces, Index as TraceIndex, Key as TraceKey};
use uuid::Uuid;
use zeroize::Zeroizing;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AccountScreen {
    Home,
    Accounts,
}

const CANCELLED: Failure = Failure::new("BROKER", "CANCELLED");
const EXPIRED: Failure = Failure::new("BROKER", "EXPIRED_TOKEN");
pub(crate) const UNAVAILABLE: Failure = Failure::new("BROKER", "ACCOUNT_UNAVAILABLE");
const LIST_TTL: Duration = Duration::from_secs(300);
const REVISIT_TTL: Duration = Duration::from_secs(60);
const INTERVAL: Duration = Duration::from_millis(205);
const DEADLINE: Duration = Duration::from_secs(15);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    fetched_at: u64,
    base_rate: Decimal,
    received_at: String,
    accounts: Vec<Portfolio>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Portfolio {
    account_ref: String,
    name: &'static str,
    account_number: String,
    #[serde(skip)]
    stock: bool,
    is_openapi_orderable: bool,
    buy_rate: Option<String>,
    sell_rate: Option<String>,
    positions: Vec<Position>,
    krw: Vec<Deposit>,
    usd: Vec<Deposit>,
}

#[derive(Deserialize)]
struct Listing {
    accounts: Vec<Account>,
}

#[derive(Deserialize)]
struct Account {
    account_sequence: u64,
    account_number: String,
    account_type: String,
    is_openapi_orderable: bool,
}

impl Account {
    fn orderable(&self) -> bool {
        self.account_type == "STOCK" && self.is_openapi_orderable
    }

    fn name(&self) -> Result<&'static str> {
        match self.account_type.as_str() {
            "STOCK" => Ok("주식계좌"),
            "MONEY_TWO" => Ok("종합계좌"),
            _ => Err(INVALID_RESPONSE),
        }
    }
}

// 문자열과 JSON 숫자 모두 부동소수점 변환 없이 십진 문자열로 전달한다.
#[derive(Clone, Serialize)]
pub(super) struct Decimal(pub(super) String);

impl<'de> Deserialize<'de> for Decimal {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let raw = <&serde_json::value::RawValue>::deserialize(d)?.get();
        let value = raw
            .strip_prefix('"')
            .and_then(|v| v.strip_suffix('"'))
            .unwrap_or(raw);
        let unsigned = value.strip_prefix('-').unwrap_or(value);
        let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
        if value.len() > 128
            || !unsigned
                .split_once('.')
                .map_or_else(|| digits(unsigned), |(a, b)| digits(a) && digits(b))
        {
            return Err(serde::de::Error::custom("invalid decimal"));
        }
        Ok(Self(value.to_owned()))
    }
}

#[derive(Deserialize)]
struct BaseRate {
    base_currency: String,
    exchange_rate: Decimal,
    received_at: String,
}

#[derive(Deserialize)]
struct Positions {
    items: Vec<Position>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all(serialize = "camelCase"))]
struct Position {
    symbol: String,
    market: String,
    name: String,
    currency: String,
    quantity: Decimal,
    average_purchase_price: Decimal,
    last_price: Option<Decimal>,
    market_value: Option<Decimal>,
    trade_status: String,
    profit_loss: ProfitLoss,
}

#[derive(Clone, Deserialize, Serialize)]
struct ProfitLoss {
    amount: Option<Decimal>,
    rate: Option<Decimal>,
}

impl Positions {
    fn validate(&self) -> Result<()> {
        let mut keys = HashSet::new();
        for p in &self.items {
            let priced = p.last_price.is_some();
            if !matches!(
                (p.market.as_str(), p.currency.as_str()),
                ("KOSPI" | "KOSDAQ", "KRW") | ("NYSE" | "NASDAQ" | "AMEX", "USD")
            ) || !matches!(p.trade_status.as_str(), "TRADABLE" | "INVALID")
                || (!priced && p.trade_status != "INVALID")
                || p.symbol.trim().is_empty()
                || p.name.trim().is_empty()
                || !keys.insert((&p.market, &p.symbol))
                || p.quantity.0.starts_with('-')
                || p.average_purchase_price.0.starts_with('-')
                || [
                    p.market_value.is_some(),
                    p.profit_loss.amount.is_some(),
                    p.profit_loss.rate.is_some(),
                ]
                .iter()
                .any(|present| *present != priced)
            {
                return Err(INVALID_RESPONSE);
            }
        }
        Ok(())
    }
}

#[derive(Deserialize)]
struct Cash {
    balances: Vec<Balance>,
}

#[derive(Deserialize)]
struct Balance {
    currency: String,
    deposits: Vec<Deposit>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all(serialize = "camelCase"))]
struct Deposit {
    biz_day: usize,
    biz_date: String,
    deposit: Decimal,
    krw_deposit: Decimal,
}

impl Cash {
    fn by_currency(mut self) -> Result<(Vec<Deposit>, Vec<Deposit>)> {
        self.balances.sort_by(|a, b| a.currency.cmp(&b.currency));
        let [mut krw, mut usd]: [Balance; 2] =
            self.balances.try_into().map_err(|_| INVALID_RESPONSE)?;
        if krw.currency != "KRW"
            || usd.currency != "USD"
            || krw.deposits.len() != 3
            || !matches!(usd.deposits.len(), 3 | 4)
        {
            return Err(INVALID_RESPONSE);
        }
        for balance in [&mut krw, &mut usd] {
            balance.deposits.sort_by_key(|d| d.biz_day);
            if balance
                .deposits
                .iter()
                .enumerate()
                .any(|(i, d)| d.biz_day != i || d.biz_date.is_empty())
            {
                return Err(INVALID_RESPONSE);
            }
        }
        Ok((krw.deposits, usd.deposits))
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Query {
    List,
    Base,
    Positions(u64),
    Cash(u64),
    Buy(u64),
    Sell(u64),
}

impl Query {
    fn route(self) -> (&'static str, Option<u64>) {
        match self {
            Self::List => (ACCOUNTS_URL, None),
            Self::Base => ("https://openapi.kakaopaysec.com/api/v1/exchange-rate/base?base_currency=USD", None),
            Self::Positions(n) => ("https://openapi.kakaopaysec.com/api/v1/positions", Some(n)),
            Self::Cash(n) => ("https://openapi.kakaopaysec.com/api/v1/cash-balance", Some(n)),
            Self::Buy(n) => ("https://openapi.kakaopaysec.com/api/v1/exchange-rate/applied?sell_currency=KRW&buy_currency=USD", Some(n)),
            Self::Sell(n) => ("https://openapi.kakaopaysec.com/api/v1/exchange-rate/applied?sell_currency=USD&buy_currency=KRW", Some(n)),
        }
    }

    fn request(self, client: &Client, bearer: &str) -> RequestBuilder {
        let (url, sequence) = self.route();
        let request = client
            .get(url)
            .header(ACCEPT, "application/json")
            .bearer_auth(bearer);
        match sequence {
            Some(n) => request.header("account-sequence", n),
            None => request,
        }
    }
}

type Body = Zeroizing<Vec<u8>>;
#[cfg(test)]
fn parse<T: DeserializeOwned>(body: Body) -> Result<T> {
    decode(&body)
}

pub(super) fn decode<T: DeserializeOwned>(body: &[u8]) -> Result<T> {
    #[derive(Deserialize)]
    struct Response<T> {
        result: T,
    }
    serde_json::from_slice::<Response<T>>(body)
        .map(|r| r.result)
        .map_err(|_| INVALID_RESPONSE)
}

fn rates(
    get: &mut impl FnMut(Query, &mut trace::Receipt) -> Result<Body>,
    log: &trace::Batch,
    n: u64,
) -> Result<Option<(String, String)>> {
    let mut pair = || {
        let buy = read_query(Query::Buy(n), get, log, |body| {
            let quote: AppliedQuote = decode(body)?;
            quote.won_per_dollar("KRW", "USD").ok_or(INVALID_RESPONSE)?;
            Ok(quote)
        })?;
        read_query(Query::Sell(n), get, log, |body| {
            let sell: AppliedQuote = decode(body)?;
            applied_pair(&buy, &sell).map(Some).ok_or(INVALID_RESPONSE)
        })
    };
    match pair() {
        Err(e) if e != UNAVAILABLE && !super::connection_lost(e) => Ok(None),
        result => result,
    }
}

type Rates = HashMap<u64, (String, String)>;

fn load_rates(
    accounts: &[Account],
    mut get: impl FnMut(Query, &mut trace::Receipt) -> Result<Body>,
    log: &trace::Batch,
) -> Result<(BaseRate, Rates)> {
    let base = read_query(Query::Base, &mut get, log, |body| {
        let base: BaseRate = decode(body)?;
        if OffsetDateTime::parse(&base.received_at, &Rfc3339).is_err()
            || base.base_currency != "USD"
            || base.exchange_rate.0.starts_with('-')
            || !base
                .exchange_rate
                .0
                .bytes()
                .any(|c| matches!(c, b'1'..=b'9'))
        {
            return Err(INVALID_RESPONSE);
        }
        Ok(base)
    })?;
    let mut pairs = HashMap::new();
    for account in accounts.iter().filter(|a| a.orderable()) {
        if let Some(pair) = rates(&mut get, log, account.account_sequence)? {
            pairs.insert(account.account_sequence, pair);
        }
    }
    Ok((base, pairs))
}

// HTTP 200이라도 응답 검증을 통과해야 성공으로 기록한다. 소요 시간은 HTTP 수신까지다.
fn read_query<T>(
    query: Query,
    get: &mut impl FnMut(Query, &mut trace::Receipt) -> Result<Body>,
    log: &trace::Batch,
    validate: impl FnOnce(&[u8]) -> Result<T>,
) -> Result<T> {
    let mut receipt = trace::Receipt::default();
    let response = get(query, &mut receipt);
    validate_response(query, receipt, response, log, validate)
}

fn validate_response<T>(
    query: Query,
    receipt: trace::Receipt,
    response: Result<Body>,
    log: &trace::Batch,
    validate: impl FnOnce(&[u8]) -> Result<T>,
) -> Result<T> {
    let result = response
        .as_ref()
        .map_err(|e| *e)
        .and_then(|body| validate(body));
    if let Some((at, ms)) = receipt.timing {
        let observed = match &result {
            Ok(_) => response,
            Err(failure) => Err(*failure),
        };
        log.record(query, at, ms, receipt, &observed);
    }
    result
}

fn load_balances(
    accounts: &[Account],
    refs: &mut HashMap<u64, String>,
    mut get: impl FnMut(Query, &mut trace::Receipt) -> Result<Body>,
    log: &trace::Batch,
) -> Result<Vec<Portfolio>> {
    let mut portfolios = Vec::new();
    for a in accounts {
        let name = a.name()?;
        let n = a.account_sequence;
        let positions = read_query(Query::Positions(n), &mut get, log, |body| {
            let positions: Positions = decode(body)?;
            positions.validate()?;
            Ok(positions.items)
        })?;
        let (krw, usd) = read_query(Query::Cash(n), &mut get, log, |body| {
            decode::<Cash>(body)?.by_currency()
        })?;
        portfolios.push(Portfolio {
            account_ref: refs
                .entry(n)
                .or_insert_with(|| Uuid::new_v4().to_string())
                .clone(),
            name,
            stock: a.account_type == "STOCK",
            is_openapi_orderable: a.orderable(),
            account_number: a.account_number.clone(),
            buy_rate: None,
            sell_rate: None,
            positions,
            krw,
            usd,
        });
    }
    Ok(portfolios)
}

fn collect(
    accounts: &[Account],
    refs: &mut HashMap<u64, String>,
    log: &trace::Batch,
    balances: impl FnMut(Query, &mut trace::Receipt) -> Result<Body>,
    rates: impl FnMut(Query, &mut trace::Receipt) -> Result<Body> + Send,
) -> Result<Snapshot> {
    // 각 그룹은 고유한 호출 간격과 429 대기 시간을 가진다. 두 결과가 모두 도착한 뒤 한 번만 합산한다.
    let (positions, exchange) = std::thread::scope(|scope| {
        let worker = scope.spawn(move || load_rates(accounts, rates, log));
        let positions = load_balances(accounts, refs, balances, log);
        (positions, worker.join().unwrap_or(Err(INVALID_RESPONSE)))
    });
    let errors = [positions.as_ref().err(), exchange.as_ref().err()];
    if let Some(error) = errors.iter().copied().flatten().max_by_key(|e| {
        if super::connection_lost(**e) {
            3
        } else if **e == UNAVAILABLE {
            2
        } else if **e == CANCELLED {
            0
        } else {
            1
        }
    }) {
        return Err(*error);
    }
    let (base, mut pairs) = exchange?;
    let mut portfolios = positions?;
    for (account, portfolio) in accounts.iter().zip(&mut portfolios) {
        (portfolio.buy_rate, portfolio.sell_rate) = pairs.remove(&account.account_sequence).unzip();
    }
    Ok(Snapshot {
        fetched_at: now_ms(),
        base_rate: base.exchange_rate,
        received_at: base.received_at,
        accounts: portfolios,
    })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MarketRates {
    fetched_at: u64,
    received_at: String,
    base_rate: Decimal,
    buy_rate: Option<String>,
    sell_rate: Option<String>,
}
impl From<&Snapshot> for MarketRates {
    fn from(view: &Snapshot) -> Self {
        let account = view.accounts.iter().find(|a| a.is_openapi_orderable);
        Self {
            fetched_at: view.fetched_at,
            received_at: view.received_at.clone(),
            base_rate: view.base_rate.clone(),
            buy_rate: account.and_then(|a| a.buy_rate.clone()),
            sell_rate: account.and_then(|a| a.sell_rate.clone()),
        }
    }
}

type Get<'a> = dyn FnMut(Query, &mut trace::Receipt) -> Result<Body> + Send + 'a;

#[derive(Default)]
pub(super) struct Reader {
    market_rates: Option<(Instant, Result<MarketRates>)>,
    traces: trace::Log,
    pending_auth: Option<trace::Batch>,
    listing: Option<(SystemTime, Vec<Account>)>,
    refs: HashMap<u64, String>,
    previous: Option<(Instant, Result<Snapshot>)>,
    account_call: Option<Instant>,
    exchange_call: Option<Instant>,
    exchange_retry: RetryAfter,
}

fn pace(last: &mut Option<Instant>) {
    if let Some(previous) = last {
        std::thread::sleep(INTERVAL.saturating_sub(previous.elapsed()));
    }
    *last = Some(Instant::now());
}

impl Reader {
    pub(super) fn auth_list(
        &mut self,
        send: impl FnOnce(&mut trace::Receipt) -> Result<Body>,
    ) -> Result<(usize, usize)> {
        self.before_list();
        let batch = trace::Batch::auth();
        let mut receipt = trace::Receipt::default();
        let result = receipt.measure(send);
        let checked = validate_response(Query::List, receipt, result, &batch, |body| {
            self.install_list(body)
        });
        // 최초 연결 시 키체인에서 파생한 기록 키는 연결 직후에 붙는다.
        if self.traces.attached() {
            self.traces.flush(batch, &[]);
        } else {
            self.pending_auth = Some(batch);
        }
        checked
    }

    pub(super) fn install_list(&mut self, body: impl AsRef<[u8]>) -> Result<(usize, usize)> {
        let Listing { mut accounts } = decode(body.as_ref())?;
        accounts.sort_by_key(|a| a.account_sequence);
        if accounts
            .windows(2)
            .any(|p| p[0].account_sequence == p[1].account_sequence)
            || accounts.iter().any(|a| {
                a.name().is_err()
                    || a.account_number.trim().is_empty()
                    || a.account_number.chars().any(char::is_control)
            })
        {
            return Err(INVALID_RESPONSE);
        }
        self.refs
            .retain(|n, _| accounts.iter().any(|a| a.account_sequence == *n));
        let counts = (
            accounts.len(),
            accounts
                .iter()
                .filter(|a| a.account_type == "STOCK")
                .count(),
        );
        self.market_rates = None;
        self.listing = Some((SystemTime::now(), accounts));
        Ok(counts)
    }

    fn list_fresh(&self) -> bool {
        self.listing
            .as_ref()
            .is_some_and(|(at, _)| at.elapsed().is_ok_and(|age| age < LIST_TTL))
    }

    pub(super) fn before_list(&mut self) {
        self.previous = None;
        self.listing = None;
        pace(&mut self.account_call);
    }
}

impl Session {
    pub fn attach_traces(&mut self, directory: &std::path::Path, key: TraceKey) {
        if self.info().is_some() {
            self.assets.traces.attach(directory, key);
            if let Some(batch) = self.assets.pending_auth.take() {
                self.assets.traces.flush(batch, &[]);
            }
        }
    }

    pub fn record_market(&mut self, issued_at: u64, batch: TraceBatch) {
        if self.info().is_some_and(|info| info.issued_at == issued_at) {
            self.assets.traces.flush(batch, &[]);
        }
    }

    pub fn trace_version(&self) -> u64 {
        self.assets.traces.version
    }

    pub fn account_traces(&mut self, issued_at: u64, clear: bool) -> Result<TraceIndex> {
        self.info()
            .filter(|info| info.issued_at == issued_at)
            .ok_or(EXPIRED)?;
        self.assets.traces.read(clear)
    }

    pub fn account_trace_response(&mut self, issued_at: u64, id: i64) -> Result<serde_json::Value> {
        self.info()
            .filter(|info| info.issued_at == issued_at)
            .ok_or(EXPIRED)?;
        self.assets.traces.response(id)
    }

    // 호출자는 계좌 작업을 직렬화한다. 저장소는 시세 기록과 조회가 계속 사용하므로 세션에 남긴다.
    pub fn start_accounts(&mut self, issued_at: u64) -> Result<AccountRead> {
        let info = self
            .info()
            .filter(|info| info.issued_at == issued_at)
            .ok_or(EXPIRED)?;
        let client = self.client()?;
        let bearer = self.token.as_ref().ok_or(EXPIRED)?.bearer.clone();
        let mut assets = std::mem::take(&mut self.assets);
        std::mem::swap(&mut assets.traces, &mut self.assets.traces);
        Ok(AccountRead {
            client,
            bearer,
            info,
            assets,
            owner: std::sync::Arc::downgrade(&self.market_session),
            retry_after: self.retry_after,
            batch: None,
        })
    }

    pub fn finish_accounts<T>(&mut self, mut read: AccountRead, result: Result<T>) -> Result<T> {
        // 같은 밀리초에 새 토큰이 발급된 경우에도 세션 자체가 다르면 결과를 버린다.
        if !read
            .owner
            .ptr_eq(&std::sync::Arc::downgrade(&self.market_session))
            || !self
                .info()
                .is_some_and(|info| info.issued_at == read.info.issued_at)
        {
            return Err(EXPIRED);
        }
        if let Err(error) = &result {
            if super::connection_lost(*error) {
                self.invalidate(*error);
                return result;
            }
        }
        self.retry_after = read.retry_after;
        if let Some(batch) = read.batch {
            let accounts = read
                .assets
                .listing
                .as_ref()
                .map(|(_, list)| list.as_slice())
                .unwrap_or_default();
            self.assets.traces.flush(batch, accounts);
            if result.is_ok() {
                self.failure = None;
            }
        }
        std::mem::swap(&mut read.assets.traces, &mut self.assets.traces);
        self.assets = read.assets;
        self.token.as_mut().ok_or(EXPIRED)?.info = read.info;
        result
    }
}

pub struct AccountRead {
    client: Client,
    bearer: Zeroizing<String>,
    info: super::SessionInfo,
    owner: std::sync::Weak<()>,
    assets: Reader,
    retry_after: RetryAfter,
    batch: Option<TraceBatch>,
}

impl AccountRead {
    pub fn account_snapshot(
        &mut self,
        requested: Instant,
        reuse: bool,
        screen: AccountScreen,
    ) -> Result<Snapshot> {
        self.snapshot_with(requested, reuse, screen, send_observed)
    }

    fn snapshot_with(
        &mut self,
        requested: Instant,
        reuse: bool,
        screen: AccountScreen,
        fetch: impl Fn(RequestBuilder, &mut RetryAfter, Option<&mut trace::Receipt>) -> Result<Body>
            + Sync,
    ) -> Result<Snapshot> {
        if let Some((finished, response)) = &self.assets.previous {
            let max_age = if reuse { REVISIT_TTL } else { Duration::ZERO };
            if requested <= *finished
                || (self.assets.list_fresh()
                    && response.as_ref().is_ok_and(|s| {
                        now_ms()
                            .checked_sub(s.fetched_at)
                            .is_some_and(|ms| Duration::from_millis(ms) < max_age)
                    }))
            {
                return response.clone();
            }
        }
        let result = self.read_with(
            trace::Batch::portfolio(screen),
            true,
            fetch,
            |list, refs, log, balances, exchange| collect(list, refs, log, balances, exchange),
        );
        if let Ok(view) = &result {
            self.info.account_count = Some(view.accounts.len());
            self.info.stock_count = Some(view.accounts.iter().filter(|a| a.stock).count());
            self.assets.market_rates = Some((Instant::now(), Ok(MarketRates::from(view))));
        }
        self.assets.previous = Some((Instant::now(), result.clone()));
        result
    }

    pub fn market_rates(&mut self, requested: Instant) -> Result<MarketRates> {
        self.market_rates_with(requested, send_observed)
    }

    fn market_rates_with(
        &mut self,
        requested: Instant,
        fetch: impl Fn(RequestBuilder, &mut RetryAfter, Option<&mut trace::Receipt>) -> Result<Body>
            + Sync,
    ) -> Result<MarketRates> {
        if let Some((finished, result)) = &self.assets.market_rates {
            if requested <= *finished
                || (result.is_ok() && finished.elapsed() < REVISIT_TTL && self.assets.list_fresh())
            {
                return result.clone();
            }
        }
        let result = self.read_with(
            trace::Batch::market(false),
            true,
            fetch,
            |list, _, log, _, exchange| {
                let account = list.iter().find(|a| a.orderable());
                let selected = account.map(std::slice::from_ref).unwrap_or_default();
                let (base, mut pairs) = load_rates(selected, exchange, log)?;
                let (buy_rate, sell_rate) = account
                    .and_then(|a| pairs.remove(&a.account_sequence))
                    .unzip();
                Ok(MarketRates {
                    fetched_at: now_ms(),
                    received_at: base.received_at,
                    base_rate: base.exchange_rate,
                    buy_rate,
                    sell_rate,
                })
            },
        );
        self.assets.market_rates = Some((Instant::now(), result.clone()));
        result
    }

    // 계좌 목록·호출 간격·제한 응답은 화면에 관계없이 같은 세션이 관리한다.
    fn read_with<T>(
        &mut self,
        batch: trace::Batch,
        needs_exchange: bool,
        fetch: impl Fn(RequestBuilder, &mut RetryAfter, Option<&mut trace::Receipt>) -> Result<Body>
            + Sync,
        read: impl FnOnce(
            &[Account],
            &mut HashMap<u64, String>,
            &trace::Batch,
            &mut Get<'_>,
            &mut Get<'_>,
        ) -> Result<T>,
    ) -> Result<T> {
        let client = &self.client;
        let bearer = &self.bearer;
        let expires_at = self.info.expires_at;
        let owner = &self.owner;
        let start = Instant::now();
        let reader = &mut self.assets;
        let mut result = (|| {
            let stopped = AtomicBool::new(false);
            let limited =
                |retry: RetryAfter| retry.is_some_and(|(start, delay)| start.elapsed() < delay);
            if limited(self.retry_after) || (needs_exchange && limited(reader.exchange_retry)) {
                return Err(LIMITED);
            }
            let get = |q: Query,
                       last: &mut Option<Instant>,
                       retry: &mut RetryAfter,
                       receipt: &mut trace::Receipt| {
                if limited(*retry) {
                    return Err(LIMITED);
                }
                if stopped.load(Ordering::Relaxed) {
                    return Err(CANCELLED);
                }
                pace(last);
                if stopped.load(Ordering::Relaxed) {
                    return Err(CANCELLED);
                }
                if owner.strong_count() == 0 || now_ms() >= expires_at {
                    return Err(EXPIRED);
                }
                let left = DEADLINE.checked_sub(start.elapsed()).ok_or(TIMEOUT)?;
                let request = q
                    .request(client, bearer)
                    .timeout(left.min(Duration::from_secs(10)));
                let response = receipt.measure(|info| fetch(request, retry, Some(info)));
                if response.as_ref().is_err_and(|e| {
                    super::connection_lost(*e)
                        || *e == UNAVAILABLE
                        || !matches!(q, Query::Buy(_) | Query::Sell(_))
                }) {
                    stopped.store(true, Ordering::Relaxed);
                }
                response
            };
            if !reader.list_fresh() {
                let mut receipt = trace::Receipt::default();
                let response = get(
                    Query::List,
                    &mut reader.account_call,
                    &mut self.retry_after,
                    &mut receipt,
                );
                validate_response(Query::List, receipt, response, &batch, |body| {
                    reader.install_list(body)
                })?;
            }
            let accounts = &reader.listing.as_ref().ok_or(INVALID_RESPONSE)?.1;
            read(
                accounts,
                &mut reader.refs,
                &batch,
                &mut |q, receipt| get(q, &mut reader.account_call, &mut self.retry_after, receipt),
                &mut |q, receipt| {
                    get(
                        q,
                        &mut reader.exchange_call,
                        &mut reader.exchange_retry,
                        receipt,
                    )
                },
            )
        })();
        self.batch = Some(batch);
        if owner.strong_count() == 0 || now_ms() >= expires_at {
            result = Err(EXPIRED);
        }
        if let Err(error) = &result {
            if *error == UNAVAILABLE {
                reader.listing = None;
                reader.market_rates = None;
            }
        }
        result
    }
}

#[cfg(test)]
mod tests;

// 잔고를 조회하지 않고 인증 때 받은 목록과 같은 세션 참조를 사용한다.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderAccount {
    account_ref: String,
    name: &'static str,
    account_number: String,
    orderable: bool,
}

impl AccountRead {
    pub fn reject_order<T>(&mut self, owner: &std::sync::Weak<()>) -> Result<T> {
        if !self.owner.ptr_eq(owner) {
            return Err(EXPIRED);
        }
        self.assets.listing = None;
        self.assets.market_rates = None;
        self.assets.previous = None;
        Err(UNAVAILABLE)
    }

    pub fn order_accounts(&mut self) -> Result<Vec<OrderAccount>> {
        self.read_with(
            trace::Batch::auth(),
            false,
            send_observed,
            |list, refs, _, _, _| {
                list.iter()
                    .map(|a| {
                        Ok(OrderAccount {
                            account_ref: refs
                                .entry(a.account_sequence)
                                .or_insert_with(|| Uuid::new_v4().to_string())
                                .clone(),
                            name: a.name()?,
                            account_number: a.account_number.clone(),
                            orderable: a.orderable(),
                        })
                    })
                    .collect()
            },
        )
    }

    pub fn order_access(&mut self, reference: &str, review: bool) -> Result<super::orders::Access> {
        let sequence = self.read_with(
            trace::Batch::auth(),
            false,
            send_observed,
            |list, refs, _, _, _| {
                list.iter()
                    .find(|a| {
                        refs.get(&a.account_sequence)
                            .is_some_and(|id| id == reference)
                            && (!review || a.orderable())
                    })
                    .map(|a| a.account_sequence)
                    .ok_or(Failure::invalid("ORDER_ACCOUNT"))
            },
        )?;
        Ok(super::orders::Access {
            sequence,
            client: self.client.clone(),
            bearer: self.bearer.clone(),
            owner: self.owner.clone(),
            expires_at: self.info.expires_at,
        })
    }
}
