use super::{evaluate, snapshot, units, ExchangeRates, Instrument, Level, Snapshot, Summary, DEMO};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::time::Instant;
use time::{format_description::well_known::Rfc3339, Duration, OffsetDateTime, Weekday};

use super::{Failure, Result};
const INVALID_DATA: Failure = Failure::new("INVALID_SNAPSHOT", "MOCK_DATA");
pub const POLL_INTERVAL: std::time::Duration = std::time::Duration::from_secs(10);

#[derive(Default)]
struct MockCredentials {
    registration: Option<u64>,
    locked: bool,
    denied: bool,
}

impl MockCredentials {
    fn check(&self) -> Result<()> {
        if self.denied {
            return Err(Failure::new("FORBIDDEN", "ACCESS_DENIED"));
        }
        if self.locked {
            return Err(Failure::new("AUTH_REQUIRED", "LOCKED"));
        }
        Ok(())
    }

    fn replace(&mut self, registration: Option<u64>) -> Result<()> {
        self.check()?;
        if registration == Some(0) {
            return Err(Failure::invalid("REGISTRATION"));
        }
        self.registration = registration;
        Ok(())
    }

    fn authorize(&self) -> Result<()> {
        self.check()?;
        self.registration
            .ok_or(Failure::new("AUTH_REQUIRED", "MISSING"))?;
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, Hash, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct InstrumentId {
    pub market: String,
    pub symbol: String,
}

impl InstrumentId {
    fn matches(&self, item: &Instrument) -> bool {
        self.market == item.market && self.symbol == item.symbol
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Stamp {
    session_id: String,
    revision: u64,
    data_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    workspace_id: String,
    poll_interval_ms: u64,
    next_poll_in_ms: u64,
    #[serde(flatten)]
    stamp: Stamp,
    #[serde(flatten)]
    snapshot: Snapshot,
}

#[derive(Clone, Serialize)]
pub struct Quote {
    #[serde(flatten)]
    stamp: Stamp,
    #[serde(flatten)]
    instrument: InstrumentId,
    currency: String,
    price: String,
    change: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    book: Option<Vec<Level>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountUpdate {
    #[serde(flatten)]
    stamp: Stamp,
    account_ref: String,
    base_rate: String,
    exchange_rates: Vec<ExchangeRates>,
    summary: Summary,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    workspace_id: String,
    subscribed: usize,
}

#[derive(Serialize)]
pub struct Candle {
    date: String,
    open: String,
    high: String,
    low: String,
    close: String,
    volume: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chart {
    candles: Vec<Candle>,
    next_key: Option<String>,
}

fn amount(value: i128, currency: &str) -> String {
    if currency == "KRW" {
        return value.to_string();
    }
    format!(
        "{}{}.{:02}",
        if value < 0 { "-" } else { "" },
        value.abs() / 100,
        value.abs() % 100
    )
}

fn signed_change(item: &Instrument) -> Result<i128> {
    let value = units(item.change.trim_start_matches('-'), &item.currency).ok_or(INVALID_DATA)?;
    Ok(if item.change.starts_with('-') {
        -value
    } else {
        value
    })
}

fn levels(item: &Instrument, step: u64) -> Result<Vec<Level>> {
    let price = units(&item.price, &item.currency).ok_or(INVALID_DATA)?;
    let tick = units(&item.tick, &item.currency).ok_or(INVALID_DATA)?;
    Ok([
        5613, 15504, 3047, 12243, 4175, 5086, 8715, 4319, 12538, 8650, 10314, 6591, 15780, 3534,
        8427, 12451, 9876, 3641, 8382, 5417,
    ]
    .into_iter()
    .enumerate()
    .map(|(i, quantity)| Level {
        side: if i < 10 { "ASK" } else { "BID" }.into(),
        price: amount(price + (10 - i as i128) * tick, &item.currency),
        quantity: (quantity + step % 17).to_string(),
    })
    .collect())
}

struct MockBroker {
    alternate_rates: Vec<ExchangeRates>,
    credentials: MockCredentials,
    initial: Snapshot,
    start: OffsetDateTime,
}

impl MockBroker {
    fn new() -> Result<Self> {
        let initial = snapshot(DEMO).ok_or(INVALID_DATA)?;
        let start =
            OffsetDateTime::parse(&initial.account.as_of, &Rfc3339).map_err(|_| INVALID_DATA)?;
        let mut credentials = MockCredentials::default();
        credentials.replace(Some(1))?;
        let alternate_rates = super::exchange::mock_rates(&initial.account).ok_or(INVALID_DATA)?;
        Ok(Self {
            alternate_rates,
            credentials,
            initial,
            start,
        })
    }

    fn find(&self, id: &InstrumentId) -> Result<&Instrument> {
        self.initial
            .account
            .instruments
            .iter()
            .find(|item| id.matches(item))
            .ok_or(Failure::invalid("UNKNOWN_INSTRUMENT"))
    }

    fn quote(&self, id: &InstrumentId, step: u64, include_book: bool) -> Result<Instrument> {
        let mut item = self.find(id)?.clone();
        // 주문 예시 종목은 고정하고 애플과 관심 후보 종목을 기준가에서 최대 9틱 움직인다.
        if matches!(
            item.symbol.as_str(),
            "AAPL" | "MSFT" | "035720" | "TSLA" | "GOOGL" | "AMZN"
        ) {
            let parse = |text: &str| units(text, &item.currency).ok_or(INVALID_DATA);
            let delta = (step % 10) as i128 * parse(&item.tick)?;
            let signed = signed_change(&item)?;
            item.price = amount(parse(&item.price)? + delta, &item.currency);
            item.change = amount(signed + delta, &item.currency);
        }
        if include_book {
            item.book = Some(levels(&item, step)?);
        }
        Ok(item)
    }

    fn chart(
        &self,
        id: &InstrumentId,
        interval: &str,
        range: &str,
        next_key: Option<String>,
    ) -> Result<Chart> {
        self.credentials.authorize()?;
        if interval != "1d" {
            return Err(Failure::invalid("DAILY_ONLY"));
        }
        let item = self.find(id)?;
        let count = match range {
            "1m" => 21,
            "3m" => 62,
            "6m" => 126,
            "1y" => 250,
            _ => return Err(Failure::invalid("RANGE")),
        };
        // 기준일부터 역순으로 생성해 조회 기간과 페이지가 달라도 같은 거래일을 만든다.
        let mut date = self.start.date();
        let tick = units(&item.tick, &item.currency).ok_or(INVALID_DATA)?;
        let mut price = units(&item.price, &item.currency).ok_or(INVALID_DATA)?;
        let previous = price - signed_change(item)?;
        let movement = (price / (1000 * tick)).max(1) * tick;
        let mut seed = item
            .symbol
            .bytes()
            .fold(1u64, |s, b| (s * 31 + b as u64) % 2147483647);
        let mut candles = Vec::with_capacity(count);
        while candles.len() < count {
            if !matches!(date.weekday(), Weekday::Saturday | Weekday::Sunday) {
                seed = seed * 16807 % 2147483647;
                let prior_close = if candles.is_empty() {
                    previous
                } else {
                    (price + (seed as i128 % 21 - 10) * movement).max(tick)
                };
                let open = (prior_close + ((seed / 21 % 5) as i128 - 2) * movement).max(tick);
                let high = open.max(price) + (1 + seed / 105 % 6) as i128 * movement;
                let low = (open.min(price) - (1 + seed / 630 % 6) as i128 * movement).max(tick);
                let (open, high, low, volume) = if item.symbol == "005930" && candles.is_empty() {
                    (81700, 83200, 81300, 18432100)
                } else {
                    (open, high, low, 250_000 + seed % 12_000_000)
                };
                candles.push(Candle {
                    date: date.to_string(),
                    open: amount(open, &item.currency),
                    high: amount(high, &item.currency),
                    low: amount(low, &item.currency),
                    close: amount(price, &item.currency),
                    volume: volume.to_string(),
                });
                price = prior_close;
            }
            date -= Duration::DAY;
        }
        candles.reverse();
        let prefix = format!("{}-{}-{range}-", id.market, id.symbol);
        let offset = match next_key {
            None => 0,
            Some(key) if key == format!("{prefix}100") && count > 100 => 100,
            Some(key) if key == format!("{prefix}200") && count > 200 => 200,
            _ => return Err(Failure::invalid("NEXT_KEY")),
        };
        let next_key = (offset + 100 < count).then(|| format!("{prefix}{}", offset + 100));
        Ok(Chart {
            candles: candles.into_iter().skip(offset).take(100).collect(),
            next_key,
        })
    }
}

#[derive(Default)]
struct Demand {
    instruments: HashSet<InstrumentId>,
    books: HashSet<InstrumentId>,
}

impl Demand {
    fn extend(&mut self, other: &Self) {
        self.instruments.extend(other.instruments.iter().cloned());
        self.books.extend(other.books.iter().cloned());
    }
}

pub struct Updates {
    pub markets: Vec<(Quote, HashSet<String>)>,
    pub account: AccountUpdate,
    pub windows: HashSet<String>,
}

pub struct Market {
    broker: MockBroker,
    next_poll: Instant,
    stamp: Stamp,
    current: Snapshot,
    watches: HashMap<(String, String), Demand>,
}

fn check_workspace(id: &str) -> Result<()> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err(Failure::invalid("WORKSPACE_ID"));
    }
    Ok(())
}

impl Market {
    pub fn new(session_id: String) -> Result<Self> {
        let broker = MockBroker::new()?;
        let mut current = broker.initial.clone();
        for item in &mut current.account.instruments {
            item.book = Some(levels(item, 0)?);
        }
        let stamp = Stamp {
            session_id,
            revision: 1,
            data_at: current.account.as_of.clone(),
        };
        Ok(Self {
            broker,
            next_poll: Instant::now() + POLL_INTERVAL,
            stamp,
            current,
            watches: HashMap::new(),
        })
    }

    pub fn poll_remaining(&self, now: Instant) -> std::time::Duration {
        self.next_poll.saturating_duration_since(now)
    }

    pub fn snapshot(
        &self,
        workspace_id: String,
        account_ref: &str,
        now: Instant,
    ) -> Result<Workspace> {
        check_workspace(&workspace_id)?;
        self.broker.credentials.authorize()?;
        if account_ref != self.current.account.account_ref {
            return Err(Failure::new("FORBIDDEN", "ACCOUNT"));
        }
        Ok(Workspace {
            workspace_id,
            poll_interval_ms: POLL_INTERVAL.as_millis() as u64,
            next_poll_in_ms: self.poll_remaining(now).as_millis() as u64,
            stamp: self.stamp.clone(),
            snapshot: self.current.clone(),
        })
    }

    pub fn chart(
        &self,
        id: InstrumentId,
        interval: &str,
        range: &str,
        next_key: Option<String>,
    ) -> Result<Chart> {
        let mut page = self.broker.chart(&id, interval, range, next_key)?;
        if page.next_key.is_none() {
            let item = self
                .current
                .account
                .instruments
                .iter()
                .find(|s| id.matches(s))
                .ok_or(INVALID_DATA)?;
            let last = page.candles.last_mut().ok_or(INVALID_DATA)?;
            let parse = |text: &str| units(text, &item.currency).ok_or(INVALID_DATA);
            let price = parse(&item.price)?;
            last.high = amount(parse(&last.high)?.max(price), &item.currency);
            last.low = amount(parse(&last.low)?.min(price), &item.currency);
            last.close.clone_from(&item.price);
        }
        Ok(page)
    }

    pub fn watch(
        &mut self,
        window: &str,
        workspace_id: String,
        instruments: Vec<InstrumentId>,
        active_book: Option<InstrumentId>,
    ) -> Result<Subscription> {
        check_workspace(&workspace_id)?;
        self.broker.credentials.authorize()?;
        if instruments.is_empty() || instruments.len() > 100 {
            return Err(Failure::invalid("WATCH_SIZE"));
        }
        for id in &instruments {
            self.broker.find(id)?;
        }
        let demand = Demand {
            instruments: instruments.into_iter().collect(),
            books: active_book.into_iter().collect(),
        };
        if !demand.books.is_subset(&demand.instruments) {
            return Err(Failure::invalid("ACTIVE_BOOK"));
        }
        let subscribed = demand.instruments.len();
        self.watches
            .insert((window.into(), workspace_id.clone()), demand);
        Ok(Subscription {
            workspace_id,
            subscribed,
        })
    }

    pub fn unwatch(&mut self, window: &str, workspace_id: String) -> Result<Subscription> {
        check_workspace(&workspace_id)?;
        self.watches.remove(&(window.into(), workspace_id.clone()));
        Ok(Subscription {
            workspace_id,
            subscribed: 0,
        })
    }

    pub fn remove_window(&mut self, window: &str) {
        self.watches.retain(|(label, _), _| label != window);
    }

    pub fn tick(&mut self) -> Result<Option<Updates>> {
        self.next_poll = Instant::now() + POLL_INTERVAL;
        if self.watches.is_empty() {
            return Ok(None);
        }
        self.broker.credentials.authorize()?;
        let mut by_window = HashMap::<String, Demand>::new();
        let mut all = Demand::default();
        for ((window, _), demand) in &self.watches {
            by_window.entry(window.clone()).or_default().extend(demand);
            all.extend(demand);
        }
        let step = self.stamp.revision;
        let stamp = Stamp {
            session_id: self.stamp.session_id.clone(),
            revision: step + 1,
            data_at: (self.broker.start + Duration::seconds(step as i64))
                .format(&Rfc3339)
                .map_err(|_| INVALID_DATA)?,
        };
        let mut account = self.current.account.clone();
        // 모의 갱신 다섯 번마다 두 환율 응답을 번갈아 사용한다.
        if step.is_multiple_of(5) {
            for p in &mut account.portfolios {
                let sequence = p.rates.account_sequence;
                let rates = if (step / 5) % 2 == 1 {
                    self.broker
                        .alternate_rates
                        .iter()
                        .find(|r| r.account_sequence == sequence)
                } else {
                    self.broker
                        .initial
                        .account
                        .portfolios
                        .iter()
                        .map(|a| &a.rates)
                        .find(|r| r.account_sequence == sequence)
                };
                p.rates = rates.ok_or(INVALID_DATA)?.clone();
            }
        }
        let mut markets = Vec::new();
        for id in all.instruments {
            let item = account
                .instruments
                .iter_mut()
                .find(|s| id.matches(s))
                .ok_or(INVALID_DATA)?;
            *item = self.broker.quote(&id, step, all.books.contains(&id))?;
            let windows = by_window
                .iter()
                .filter(|(_, d)| d.instruments.contains(&id))
                .map(|(w, _)| w.clone())
                .collect();
            markets.push((
                Quote {
                    stamp: stamp.clone(),
                    instrument: id,
                    currency: item.currency.clone(),
                    price: item.price.clone(),
                    change: item.change.clone(),
                    book: item.book.clone(),
                },
                windows,
            ));
        }
        self.current = evaluate(account).ok_or(INVALID_DATA)?;
        self.stamp = stamp.clone();
        let account = AccountUpdate {
            stamp,
            account_ref: self.current.account.account_ref.clone(),
            base_rate: self.current.account.base_rate.clone(),
            exchange_rates: self
                .current
                .account
                .portfolios
                .iter()
                .map(|a| a.rates.clone())
                .collect(),
            summary: self.current.summary.clone(),
        };
        Ok(Some(Updates {
            markets,
            account,
            windows: by_window.into_keys().collect(),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn qqq() -> InstrumentId {
        InstrumentId {
            market: "NASDAQ".into(),
            symbol: "QQQ".into(),
        }
    }

    #[test]
    fn only_mock_registration_can_authorize_reads() {
        let mut market = Market::new("demo".into()).unwrap();
        assert!(market
            .snapshot("tab".into(), "unknown", Instant::now())
            .is_err());
        let store = &mut market.broker.credentials;
        store.replace(Some(2)).unwrap();
        assert!(store.replace(Some(0)).is_err());
        assert_eq!(store.registration, Some(2));
        store.locked = true;
        assert!(store.replace(None).is_err());
        assert_eq!(store.authorize().unwrap_err().reason, "LOCKED");
        store.locked = false;
        store.denied = true;
        assert_eq!(store.authorize().unwrap_err().code, "FORBIDDEN");
        assert!(store.replace(Some(3)).is_err());
        store.denied = false;
        store.replace(None).unwrap();
        assert!(market
            .snapshot("tab".into(), "demo-01", Instant::now())
            .is_err());
        assert!(market.chart(qqq(), "1d", "1y", None).is_err());
        assert!(market
            .watch("main", "tab".into(), vec![qqq()], None)
            .is_err());
    }

    #[test]
    fn demand_is_replaced_merged_and_removed_by_window_and_tab() {
        let mut market = Market::new("demo".into()).unwrap();
        let kodex = InstrumentId {
            market: "KOSPI".into(),
            symbol: "069500".into(),
        };
        assert!(market.tick().unwrap().is_none());
        for (window, id) in [("main", "a"), ("main", "b"), ("second", "a")] {
            market
                .watch(window, id.into(), vec![qqq(), qqq()], Some(qqq()))
                .unwrap();
        }
        assert!(market
            .watch("main", "a".into(), vec![qqq()], Some(kodex.clone()))
            .is_err());
        let tick = market.tick().unwrap().unwrap();
        assert_eq!(tick.markets.len(), 1);
        assert_eq!(tick.markets[0].1.len(), 2);
        assert_eq!(tick.windows.len(), 2);
        market
            .watch("second", "a".into(), vec![kodex], None)
            .unwrap();
        assert_eq!(market.tick().unwrap().unwrap().markets.len(), 2);
        market.unwatch("main", "a".into()).unwrap();
        market.unwatch("main", "a".into()).unwrap();
        market.remove_window("second");
        let tick = market.tick().unwrap().unwrap();
        assert_eq!(tick.markets.len(), 1);
        assert_eq!(tick.markets[0].0.instrument, qqq());
        assert_eq!(tick.markets[0].1, HashSet::from(["main".to_owned()]));
        assert_eq!(tick.account.stamp.revision, 4);
        market.remove_window("main");
        assert!(market.tick().unwrap().is_none());
    }

    #[test]
    fn active_book_has_ten_levels_per_side_and_chart_follows_live_quote() {
        let mut market = Market::new("demo".into()).unwrap();
        let id = InstrumentId {
            market: "NASDAQ".into(),
            symbol: "AAPL".into(),
        };
        market
            .watch(
                "main",
                "a".into(),
                vec![id.clone(), qqq()],
                Some(id.clone()),
            )
            .unwrap();
        let tick = market.tick().unwrap().unwrap();
        let price = |p: &str| units(p, "USD").unwrap();
        for (quote, _) in tick.markets {
            if quote.instrument == qqq() {
                assert!(quote.book.is_none());
                continue;
            }
            let book = quote.book.unwrap();
            assert_eq!(book.len(), 20);
            for (index, level) in book.iter().enumerate() {
                assert_eq!(level.side, if index < 10 { "ASK" } else { "BID" });
                assert_eq!(
                    price(&level.price),
                    price(&quote.price) + 10 - index as i128
                );
                assert!(level.quantity.parse::<u64>().unwrap() > 0);
            }
            let chart = market.chart(id.clone(), "1d", "1m", None).unwrap();
            let last = chart.candles.last().unwrap();
            assert_eq!(last.close, quote.price);
            assert!(
                price(&last.low) <= price(&last.close) && price(&last.close) <= price(&last.high)
            );
        }
    }

    #[test]
    fn daily_history_has_consistent_ranges_and_continuation() {
        let market = Market::new("demo".into()).unwrap();
        let mut key = None;
        let mut candles = vec![];
        loop {
            let page = market.chart(qqq(), "1d", "1y", key).unwrap();
            candles.extend(page.candles);
            key = page.next_key;
            if key.is_none() {
                break;
            }
        }
        assert_eq!(candles.len(), 250);
        assert!(candles.windows(2).all(|pair| pair[0].date < pair[1].date));
        let short = market.chart(qqq(), "1d", "1m", None).unwrap();
        assert_eq!(json!(short.candles), json!(candles[229..]));
        assert_eq!(candles.last().unwrap().close, "540.00");
        assert!(market
            .chart(qqq(), "1d", "1y", Some("invalid".into()))
            .is_err());
    }

    #[test]
    fn daily_change_matches_last_two_prices() {
        let broker = MockBroker::new().unwrap();
        for item in &broker.initial.account.instruments {
            let id = InstrumentId {
                market: item.market.clone(),
                symbol: item.symbol.clone(),
            };
            let candles = broker.chart(&id, "1d", "1m", None).unwrap().candles;
            let close = |i: usize| units(&candles[i].close, &item.currency).unwrap();
            assert_eq!(candles[20].close, item.price);
            assert_eq!(amount(close(20) - close(19), &item.currency), item.change);
        }
    }

    #[test]
    fn webkit_daily_fixture_matches_broker() {
        let history: Value =
            serde_json::from_str(include_str!("../../../fixtures/daily.json")).unwrap();
        let broker = MockBroker::new().unwrap();
        for item in &broker.initial.account.instruments {
            let id = InstrumentId {
                market: item.market.clone(),
                symbol: item.symbol.clone(),
            };
            let column = format!("{}:{}", id.market, id.symbol);
            let mut key = None;
            let mut rows = history[&column].as_array().unwrap().iter();
            loop {
                let page = broker.chart(&id, "1d", "1y", key).unwrap();
                for candle in page.candles {
                    assert_eq!(rows.next().unwrap(), &json!(candle));
                    let value = |text: &str| units(text, &item.currency).unwrap();
                    let tick = value(&item.tick);
                    let low = value(&candle.low);
                    let high = value(&candle.high);
                    assert!(low > 0 && low % tick == 0 && high % tick == 0);
                    for price in [value(&candle.open), value(&candle.close)] {
                        assert!((low..=high).contains(&price) && price % tick == 0);
                    }
                    assert!(candle.volume.parse::<u64>().unwrap() > 0);
                }
                key = page.next_key;
                if key.is_none() {
                    break;
                }
            }
            assert!(rows.next().is_none());
        }
    }

    #[test]
    fn exchange_rates_and_account_valuation_update_together() {
        let mut market = Market::new("demo".into()).unwrap();
        market.watch("main", "a".into(), vec![qqq()], None).unwrap();
        for _ in 0..4 {
            market.tick().unwrap();
        }
        let update = market.tick().unwrap().unwrap().account;
        assert_eq!(update.base_rate, "1400.50");
        assert_eq!(
            update.exchange_rates[0].buy_rate.as_deref(),
            Some("1405.25")
        );
        assert_eq!(
            update.exchange_rates[0].sell_rate.as_deref(),
            Some("1402.45")
        );
        assert_eq!(
            update.exchange_rates[1].sell_rate.as_deref(),
            Some("1398.80")
        );
        assert_eq!(update.summary.cash, "6687234");
        let snapshot = market
            .snapshot("a".into(), "demo-01", Instant::now())
            .unwrap();
        assert_eq!(
            snapshot.snapshot.account.portfolios[1]
                .rates
                .buy_rate
                .as_deref(),
            Some("1408.90")
        );
        assert_eq!(snapshot.snapshot.summary.total, update.summary.total);
    }

    #[test]
    fn snapshots_share_the_next_poll_without_resetting_it() {
        let market = Market::new("demo-s1".into()).unwrap();
        let deadline = market.next_poll;
        for (tab, remaining) in [("a", POLL_INTERVAL / 2), ("b", POLL_INTERVAL / 4)] {
            let snapshot = market
                .snapshot(tab.into(), "demo-01", deadline - remaining)
                .unwrap();
            assert_eq!(snapshot.next_poll_in_ms, remaining.as_millis() as u64);
        }
        assert_eq!(
            market.poll_remaining(deadline + POLL_INTERVAL).as_millis(),
            0
        );
    }

    #[test]
    fn examples_match_commands_and_targeted_events() {
        let mut market = Market::new("demo-s1".into()).unwrap();
        let mut events = vec![];
        for line in include_str!("../../../contracts/m1.jsonl").lines() {
            let example: Value = serde_json::from_str(line).unwrap();
            let args = &example["args"];
            let id = || args["workspaceId"].as_str().unwrap().to_owned();
            match example["command"].as_str() {
                Some("workspace_snapshot") => assert_eq!(
                    example["result"],
                    json!(market
                        .snapshot(
                            id(),
                            args["accountRef"].as_str().unwrap(),
                            market.next_poll - POLL_INTERVAL
                        )
                        .unwrap())
                ),
                Some("market_watch") => {
                    let result = market
                        .watch(
                            "main",
                            id(),
                            serde_json::from_value(args["instruments"].clone()).unwrap(),
                            serde_json::from_value(args["activeBook"].clone()).unwrap(),
                        )
                        .unwrap();
                    assert_eq!(example["result"], json!(result));
                    let tick = market.tick().unwrap().unwrap();
                    for (quote, _) in tick.markets {
                        events.push(json!({"event":"market-updated","payload":quote}));
                    }
                    events.push(json!({"event":"account-updated","payload":tick.account}));
                }
                Some("market_unwatch") => assert_eq!(
                    example["result"],
                    json!(market.unwatch("main", id()).unwrap())
                ),
                Some("market_chart") => {
                    let result = market.chart(
                        InstrumentId {
                            market: args["market"].as_str().unwrap().into(),
                            symbol: args["symbol"].as_str().unwrap().into(),
                        },
                        args["interval"].as_str().unwrap(),
                        args["range"].as_str().unwrap(),
                        args["nextKey"].as_str().map(String::from),
                    );
                    match result {
                        Ok(page) => assert_eq!(example["result"], json!(page)),
                        Err(error) => assert_eq!(example["error"], json!(error)),
                    }
                }
                None => {
                    let index = events.iter().position(|e| *e == example).unwrap();
                    events.remove(index);
                }
                _ => panic!("계약에 없는 명령"),
            }
        }
        assert!(events.is_empty());
    }
}
