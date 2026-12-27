// HTTP 객체는 저장하지 않는다. 조회 요청의 경로와 허용한 응답 필드만 기록한다.
use super::{Body, Failure, Query, Result};
use reqwest::header::{HeaderMap, CONTENT_TYPE, DATE, RETRY_AFTER};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{collections::BTreeMap, sync::Mutex};
mod archive;
use archive::Archive;
pub use archive::{erase, Key};

const STORAGE: Failure = Failure::new("STORAGE_UNAVAILABLE", "ACCOUNT_TRACES");

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Screen {
    #[default]
    Accounts,
    Home,
    Auth,
    Stock,
    Watch,
}

#[derive(Default)]
pub(in crate::broker) struct Receipt {
    pub(super) timing: Option<(u64, u64)>,
    server_code: Option<String>,
    status: Option<u16>,
    headers: BTreeMap<&'static str, String>,
    request_id: Option<String>,
}

impl Receipt {
    pub(in crate::broker) fn measure(
        &mut self,
        send: impl FnOnce(&mut Self) -> Result<Body>,
    ) -> Result<Body> {
        let at = super::now_ms();
        let clock = std::time::Instant::now();
        let response = send(self);
        self.timing = Some((at, clock.elapsed().as_millis() as u64));
        response
    }

    pub(in crate::broker) fn head(&mut self, status: u16, headers: &HeaderMap) {
        self.status = Some(status);
        for (key, label) in [
            (CONTENT_TYPE, "Content-Type"),
            (DATE, "Date"),
            (RETRY_AFTER, "Retry-After"),
        ] {
            if let Some(value) = headers.get(key).and_then(|v| v.to_str().ok()) {
                self.headers.insert(label, value.to_string());
            }
        }
    }

    pub(in crate::broker) fn error(&mut self, bytes: &[u8]) {
        let Ok(body) = serde_json::from_slice::<Value>(bytes) else {
            return;
        };
        self.server_code = crate::broker::server_code(&body)
            .filter(|code| {
                matches!(
                    *code,
                    "ORDERBOOK_UNAVAILABLE"
                        | "INSTRUMENT_NOT_FOUND"
                        | "TOO_MANY_INSTRUMENTS"
                        | "INVALID_MARKET"
                        | "BAD_REQUEST"
                        | "BAD_REQUEST_ERROR"
                        | "INVALID_ACCOUNT_SEQ"
                        | "INVALID_TOKEN"
                        | "EXPIRED_TOKEN"
                        | "REVOKED_TOKEN"
                        | "USER_CONTEXT_REQUIRED"
                        | "NOT_ALLOWED_SCOPE"
                        | "IP_NOT_ALLOWED"
                        | "USER_CONTEXT_NOT_FOUND"
                        | "ACCOUNT_NOT_ALLOWED"
                        | "ACCOUNT_UNAVAILABLE"
                        | "ACCOUNT_NOT_OPENAPI_ORDERABLE"
                        | "ROUTE_NOT_FOUND"
                        | "METHOD_NOT_ALLOWED"
                        | "TOO_MANY_REQUESTS"
                        | "INTERNAL_SERVER_ERROR"
                        | "UPSTREAM_CONNECTION_FAILED"
                        | "UPSTREAM_UNAVAILABLE"
                        | "USER_CONTEXT_UNAVAILABLE"
                        | "IP_ALLOW_UNAVAILABLE"
                        | "UPSTREAM_TIMEOUT"
                        | "REQUEST_TIMEOUT"
                )
            })
            .map(str::to_owned);
        self.request_id = body
            .pointer("/error/request_id")
            .and_then(Value::as_str)
            .filter(|id| uuid::Uuid::try_parse(id).is_ok())
            .map(str::to_owned);
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "UPPERCASE")]
enum Source {
    Server,
    Transport,
    App,
}

#[derive(Deserialize, Serialize)]
struct Diagnostic {
    source: Source,
    code: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: i64,
    started_at: u64,
    ms: u64,
    path: String,
    #[serde(default)]
    screen: Screen,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    account_number: Option<String>,
    status: Option<u16>,
    request: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    diagnostic: Option<Diagnostic>,
}

#[derive(Default, Serialize)]
pub struct Index {
    pub(super) entries: Vec<Entry>,
    failed: bool,
}

#[derive(Default)]
pub(super) struct Log {
    pub(super) version: u64,
    archive: Option<Archive>,
    failed: bool,
}

impl Log {
    pub(super) fn attached(&self) -> bool {
        self.archive.is_some()
    }

    pub(super) fn attach(&mut self, directory: &std::path::Path, key: Key) {
        self.archive = Archive::new(directory, key).ok();
        self.failed = self.archive.is_none();
    }

    pub(super) fn flush(&mut self, batch: Batch, accounts: &[super::Account]) {
        let mut entries = batch
            .entries
            .into_inner()
            .unwrap_or_else(|e| e.into_inner());
        entries.sort_by_key(|(entry, _, _)| entry.started_at);
        for (mut entry, sequence, response) in entries {
            if let Some(n) = sequence {
                entry.account_number = accounts
                    .iter()
                    .find(|a| a.account_sequence == n)
                    .map(|a| a.account_number.clone());
            }
            self.version += 1;
            if self
                .archive
                .as_mut()
                .is_none_or(|db| db.append(&mut entry, &response).is_err())
            {
                self.failed = true;
            }
        }
    }

    #[cfg(test)]
    fn record(&mut self, query: Query, at: u64, ms: u64, receipt: Receipt, result: &Result<Body>) {
        let batch = Batch::default();
        batch.record(query, at, ms, receipt, result);
        self.flush(batch, &[]);
    }

    pub(super) fn read(&mut self, clear: bool) -> Result<Index> {
        let db = self.archive.as_ref().ok_or(STORAGE)?;
        if clear {
            db.clear().map_err(|_| STORAGE)?;
            self.failed = false;
            self.version += 1;
        }
        let mut index = db.list().map_err(|_| STORAGE)?;
        index.failed |= self.failed;
        Ok(index)
    }

    pub(super) fn response(&self, id: i64) -> Result<Value> {
        self.archive
            .as_ref()
            .ok_or(STORAGE)?
            .response(id)
            .map_err(|_| STORAGE)
    }
}

// 병렬 요청 중에는 선별한 기록만 모으고, 두 그룹이 끝난 뒤 시작 순서대로 저장한다.
#[derive(Default)]
pub(crate) struct Batch {
    screen: Screen,
    entries: Mutex<Vec<(Entry, Option<u64>, Value)>>,
}

impl Batch {
    pub(super) fn portfolio(screen: super::AccountScreen) -> Self {
        Self {
            screen: match screen {
                super::AccountScreen::Home => Screen::Home,
                super::AccountScreen::Accounts => Screen::Accounts,
            },
            ..Self::default()
        }
    }

    pub(super) fn auth() -> Self {
        Self {
            screen: Screen::Auth,
            ..Self::default()
        }
    }

    pub(super) fn record(
        &self,
        query: Query,
        started_at: u64,
        ms: u64,
        receipt: Receipt,
        result: &Result<Body>,
    ) {
        let (url, sequence) = query.route();
        let mut headers = json!({"Accept":"application/json"});
        if let Some(sequence) = sequence {
            headers["account-sequence"] = sequence.to_string().into();
        }
        let payload = result
            .as_ref()
            .map_err(|e| *e)
            .and_then(|bytes| payload(query, bytes).ok_or(super::INVALID_RESPONSE));
        self.push(
            url,
            sequence,
            json!({"headers":headers}),
            receipt,
            (started_at, ms),
            payload,
        );
    }

    pub(crate) fn market(watch: bool) -> Self {
        Self {
            screen: if watch { Screen::Watch } else { Screen::Stock },
            ..Self::default()
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.entries.lock().is_ok_and(|entries| entries.is_empty())
    }

    pub(in crate::broker) fn instrument(
        &self,
        request: &reqwest::blocking::Request,
        receipt: Receipt,
        result: Result<&Value>,
    ) {
        let Some(timing) = receipt.timing else { return };
        let path = request.url().as_str();
        let mut input = json!({"headers":{"Accept":"application/json"}});
        if request.method() == reqwest::Method::POST {
            input["headers"]["Content-Type"] = json!("application/json");
            // 요청 객체나 인증 헤더를 직렬화하지 않는다.
            let ids = request
                .body()
                .and_then(|v| v.as_bytes())
                .and_then(|b| serde_json::from_slice::<Value>(b).ok());
            if let Some(items) = ids.as_ref().and_then(|v| v["instruments"].as_array()) {
                input["body"] = json!({"instruments":items.iter().map(|v|fields(v,&["market","symbol"])).collect::<Vec<_>>()});
            }
        }
        let payload = result.and_then(|v| {
            instrument_payload(request.url().path(), v).ok_or(super::INVALID_RESPONSE)
        });
        self.push(path, None, input, receipt, timing, payload);
    }

    fn push(
        &self,
        url: &str,
        sequence: Option<u64>,
        request: Value,
        receipt: Receipt,
        (started_at, ms): (u64, u64),
        result: Result<Value>,
    ) {
        // 앱의 진단 코드를 서버가 보낸 응답 본문에 합성하지 않는다.
        let (body, diagnostic) = match result {
            Ok(body) => (body, None),
            Err(failure) => {
                let mut body = Value::Null;
                let source = if failure.code == "TRANSPORT" {
                    Source::Transport
                } else if receipt.status.is_some_and(|status| status != 200) {
                    let mut error = Map::new();
                    if let Some(code) = receipt.server_code {
                        error.insert("code".into(), code.into());
                    }
                    if let Some(id) = receipt.request_id {
                        error.insert("request_id".into(), id.into());
                    }
                    if !error.is_empty() {
                        body = json!({"error":error});
                    }
                    Source::Server
                } else {
                    Source::App
                };
                (
                    body,
                    Some(Diagnostic {
                        source,
                        code: failure.reason.to_owned(),
                    }),
                )
            }
        };
        let entry = Entry {
            id: 0,
            started_at,
            ms,
            path: url
                .trim_start_matches("https://openapi.kakaopaysec.com")
                .to_owned(),
            screen: self.screen,
            account_number: None,
            status: receipt.status,
            diagnostic,
            request,
        };
        let response = json!({"headers":receipt.headers, "body":body});
        self.entries
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push((entry, sequence, response));
    }
}

// 응답이 확장돼도 새 필드나 중첩 인증 정보를 자동으로 노출하지 않는다.
fn fields(value: &Value, names: &[&str]) -> Map<String, Value> {
    names
        .iter()
        .filter_map(|&name| {
            let v = value.get(name)?;
            (!v.is_array() && !v.is_object()).then(|| (name.to_owned(), v.clone()))
        })
        .collect()
}

fn instrument_payload(path: &str, v: &Value) -> Option<Value> {
    let mut body = fields(v, &["data_at"]);
    let rows = |parent: &Value, key: &str, keys: &[&str]| -> Option<Value> {
        Some(Value::Array(
            parent[key]
                .as_array()?
                .iter()
                .map(|item| Value::Object(fields(item, keys)))
                .collect(),
        ))
    };
    match path.strip_prefix("/api/v1/instruments")? {
        "" => {
            body.extend(fields(v, &["list_date"]));
            body.insert(
                "stocks".into(),
                rows(
                    v,
                    "stocks",
                    &["market", "symbol", "stock_id", "name", "security_type"],
                )?,
            );
        }
        "/detail" => {
            body.insert(
                "stock".into(),
                Value::Object(fields(
                    &v["stock"],
                    &[
                        "market",
                        "symbol",
                        "name",
                        "security_type",
                        "status",
                        "currency",
                        "leverage_factor",
                        "upper_limit_price",
                        "lower_limit_price",
                        "open_price",
                        "high_price",
                        "low_price",
                        "close_price",
                        "trade_volume",
                        "trade_value",
                    ],
                )),
            );
        }
        "/prices" => {
            body.insert(
                "prices".into(),
                rows(
                    v,
                    "prices",
                    &[
                        "market",
                        "symbol",
                        "instrument_status",
                        "currency",
                        "trade_price",
                        "change_price",
                        "change_rate",
                    ],
                )?,
            );
        }
        "/orderbook" => {
            let book = &v["orderbook"];
            let mut result = fields(book, &["market", "symbol", "currency"]);
            for side in ["asks", "bids"] {
                result.insert(side.into(), rows(book, side, &["price", "quantity"])?);
            }
            body.insert("orderbook".into(), Value::Object(result));
        }
        "/charts" => {
            body.extend(fields(v, &["market", "symbol", "currency", "next_key"]));
            body.insert(
                "candles".into(),
                rows(
                    v,
                    "candles",
                    &[
                        "timestamp",
                        "open_price",
                        "high_price",
                        "low_price",
                        "close_price",
                        "trade_volume",
                    ],
                )?,
            );
        }
        _ => return None,
    }
    Some(json!({"result":body}))
}

fn payload(query: Query, bytes: &[u8]) -> Option<Value> {
    let raw = serde_json::from_slice::<Value>(bytes).ok()?;
    let result = raw.get("result")?;
    let mut output = fields(result, &["data_at"]);
    match query {
        Query::Positions(_) => {
            let items = result
                .get("items")?
                .as_array()?
                .iter()
                .map(|p| {
                    let mut item = fields(
                        p,
                        &[
                            "symbol",
                            "name",
                            "market",
                            "currency",
                            "quantity",
                            "average_purchase_price",
                            "last_price",
                            "trade_status",
                            "market_value",
                        ],
                    );
                    if let Some(profit) = p.get("profit_loss") {
                        item.insert(
                            "profit_loss".into(),
                            Value::Object(fields(profit, &["amount", "rate"])),
                        );
                    }
                    Value::Object(item)
                })
                .collect();
            output.insert("items".into(), Value::Array(items));
            for name in ["total_purchase_amount", "market_value", "profit_loss"] {
                if let Some(value) = result.get(name) {
                    let mut summary = fields(value, &["krw", "usd", "rate"]);
                    if let Some(amount) = value.get("amount") {
                        summary.insert(
                            "amount".into(),
                            Value::Object(fields(amount, &["krw", "usd"])),
                        );
                    }
                    output.insert(name.into(), Value::Object(summary));
                }
            }
        }
        Query::Cash(_) => {
            let balances = result
                .get("balances")?
                .as_array()?
                .iter()
                .map(|b| {
                    let mut balance = fields(
                        b,
                        &["currency", "withdrawable_amount", "exchangeable_amount"],
                    );
                    let deposits = b
                        .get("deposits")?
                        .as_array()?
                        .iter()
                        .map(|d| {
                            Value::Object(fields(
                                d,
                                &["biz_day", "biz_date", "deposit", "krw_deposit"],
                            ))
                        })
                        .collect();
                    balance.insert("deposits".into(), Value::Array(deposits));
                    Some(Value::Object(balance))
                })
                .collect::<Option<Vec<_>>>()?;
            output.insert("balances".into(), Value::Array(balances));
        }
        Query::List => {
            let accounts = result
                .get("accounts")?
                .as_array()?
                .iter()
                .map(|account| {
                    Value::Object(fields(
                        account,
                        &[
                            "account_sequence",
                            "account_number",
                            "account_type",
                            "is_openapi_orderable",
                        ],
                    ))
                })
                .collect();
            output.insert("accounts".into(), Value::Array(accounts));
        }
        Query::Base => output.extend(fields(
            result,
            &["base_currency", "exchange_rate", "received_at"],
        )),
        Query::Buy(_) | Query::Sell(_) => output.extend(fields(
            result,
            &["sell_currency", "buy_currency", "applied_rate"],
        )),
    }
    Some(json!({"result":output}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;
    use zeroize::Zeroizing;

    #[test]
    fn actual_market_path_is_saved_without_credentials_or_unlisted_fields() {
        let url = "https://openapi.kakaopaysec.com/api/v1/instruments";
        let client = reqwest::blocking::Client::new();
        let post = client
            .post(format!("{url}/prices"))
            .bearer_auth("omitted")
            .body(
                json!({"instruments":[{"market":"NASDAQ","symbol":"AAA","other":"omitted"}]})
                    .to_string(),
            )
            .build()
            .unwrap();
        let batch = Batch::market(true);
        let prices = json!({"prices":[{"symbol":"AAA","market":"NASDAQ","trade_price":"2.51","other":"omitted"}]});
        batch.instrument(&post, Receipt::default(), Ok(&prices));
        assert!(batch.is_empty());
        let sent = || Receipt {
            status: Some(200),
            timing: Some((1, 23)),
            ..Receipt::default()
        };
        batch.instrument(&post, sent(), Ok(&prices));
        let entries = batch.entries.into_inner().unwrap();
        let (entry, _, response) = &entries[0];
        assert!(matches!(entry.screen, Screen::Watch));
        assert_eq!(entry.request["body"]["instruments"][0]["symbol"], "AAA");
        assert_eq!(entry.ms, 23);
        assert_eq!(
            response["body"]["result"]["prices"][0]["trade_price"],
            "2.51"
        );
        assert!(!json!([entry, response]).to_string().contains("omitted"));
        let batch = Batch::market(false);
        for (action, data) in [
            (
                "orderbook",
                json!({"orderbook":{"asks":[{"price":"1","quantity":"2","ignored":"omitted"}],"bids":[]}}),
            ),
            (
                "charts",
                json!({"candles":[{"timestamp":"sample","close_price":"3.01","other":"omitted"}]}),
            ),
            (
                "detail",
                json!({"stock":{"leverage_factor":"-2","hidden":"omitted"}}),
            ),
        ] {
            let request = client
                .get(format!("{url}/{action}?symbol=AAA&market=NASDAQ"))
                .build()
                .unwrap();
            batch.instrument(&request, sent(), Ok(&data));
        }
        let entries = batch.entries.into_inner().unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(
            entries[0].0.path,
            "/api/v1/instruments/orderbook?symbol=AAA&market=NASDAQ"
        );
        assert!(matches!(entries[0].0.screen, Screen::Stock));
        assert_eq!(
            entries[0].2["body"]["result"]["orderbook"]["asks"][0]["quantity"],
            "2"
        );
        assert_eq!(
            entries[1].2["body"]["result"]["candles"][0]["close_price"],
            "3.01"
        );
        assert_eq!(
            entries[2].2["body"]["result"]["stock"]["leverage_factor"],
            "-2"
        );
        assert!(!json!(entries).to_string().contains("omitted"));
    }

    #[test]
    fn older_summaries_keep_their_sequence_without_inventing_a_number_or_a_cause() {
        let summary: Entry = serde_json::from_value(json!({
            "id": 8, "startedAt": 100, "ms": 8, "path": "/api/v1/positions",
            "status": null, "request": {"headers":{"account-sequence":"1"}}
        }))
        .unwrap();
        assert!(matches!(summary.screen, Screen::Accounts));
        assert!(summary.account_number.is_none() && summary.diagnostic.is_none());
    }

    #[test]
    fn diagnostic_sources_preserve_http_status_and_exclude_untrusted_fields() {
        let batch = Batch::default();
        let mut receipt = Receipt::default();
        let _ = super::super::validate_response::<()>(
            Query::Positions(1),
            Receipt::default(),
            Err(super::super::CANCELLED),
            &batch,
            |_| unreachable!(),
        );
        assert!(batch.entries.lock().unwrap().is_empty());
        let mut headers = HeaderMap::new();
        headers.insert("authorization", "private".parse().unwrap());
        receipt.head(403, &headers);
        receipt
            .error(br#"{"error":{"code":"private","message":"private","request_id":"private"}}"#);
        batch.record(
            Query::List,
            1,
            2,
            receipt,
            &Err(Failure::new("BROKER", "DENIED")),
        );
        let error = Err(Failure::new("TRANSPORT", "CONNECTION_RESET"));
        batch.record(Query::Positions(1), 2, 3, Receipt::default(), &error);
        let mut receipt = Receipt::default();
        receipt.head(200, &headers);
        batch.record(Query::Base, 3, 2, receipt, &error);
        let mut receipt = Receipt::default();
        let result = receipt.measure(|receipt| {
            receipt.head(200, &headers);
            Ok(Zeroizing::new(br#"{"result":{"items":[]}}"#.to_vec()))
        });
        let rejected = super::super::validate_response::<()>(
            Query::Positions(1),
            receipt,
            result,
            &batch,
            |_| Err(super::super::INVALID_RESPONSE),
        );
        assert!(rejected.is_err());
        let records = batch.entries.into_inner().unwrap();
        assert_eq!(records.len(), 4);
        for ((entry, _, response), (status, source, code)) in records.iter().zip([
            (Some(403), "SERVER", "DENIED"),
            (None, "TRANSPORT", "CONNECTION_RESET"),
            (Some(200), "TRANSPORT", "CONNECTION_RESET"),
            (Some(200), "APP", "INVALID_RESPONSE"),
        ]) {
            assert_eq!(entry.status, status);
            assert_eq!(
                serde_json::to_value(&entry.diagnostic).unwrap(),
                json!({"source":source,"code":code})
            );
            assert_eq!(response, &json!({"headers":{}, "body":null}));
        }
    }

    #[test]
    fn list_and_rate_only_keep_allowed_fields() {
        let list = payload(Query::List, br#"{"result":{"accounts":[{"account_number":"00000000001","account_sequence":1,"client_secret":"private"}],"token":"private"}}"#).unwrap();
        assert_eq!(
            list["result"]["accounts"][0]["account_number"],
            "00000000001"
        );
        let rate = payload(Query::Sell(1), br#"{"result":{"applied_rate":"1400.50","cookie":"private","buy_currency":{"value":"private"}}}"#).unwrap();
        assert_eq!(rate["result"]["applied_rate"], "1400.50");
        assert!(!list.to_string().contains("private") && !rate.to_string().contains("private"));
    }

    #[test]
    fn storage_failure_keeps_existing_records_and_rejects_unknown_versions() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let mut log = Log::default();
        log.attach(
            &dir,
            Key::derive("synthetic", &Uuid::new_v4().to_string()).unwrap(),
        );
        let db = rusqlite::Connection::open(dir.join("account-traces.sqlite3")).unwrap();
        let record = |log: &mut Log| {
            log.record(
                Query::Cash(1),
                123,
                20,
                Receipt::default(),
                &Err(super::super::TIMEOUT),
            )
        };
        record(&mut log);
        db.execute_batch("CREATE TRIGGER prevent_record BEFORE UPDATE ON traces BEGIN SELECT RAISE(ABORT, 'blocked'); END;").unwrap();
        record(&mut log);
        let index = log.read(false).unwrap();
        assert!(index.failed);
        assert_eq!(index.entries.len(), 1);
        db.execute_batch("PRAGMA user_version=2").unwrap();
        assert!(erase(&dir).is_err());
        assert_eq!(log.read(false).unwrap().entries.len(), 1);
        drop((db, log));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restores_only_the_latest_thousand_for_the_same_key_and_clears_on_disk() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let secret = Uuid::new_v4().to_string();
        let open = || {
            let mut log = Log::default();
            log.attach(&dir, Key::derive("synthetic", &secret).unwrap());
            log
        };
        let mut log = open();
        let result = Ok(Zeroizing::new(br#"{"result":{"items":[{"symbol":"SYNTHETIC","quantity":"0.125","authorization":"private","name":{"secret":"private"},"profit_loss":{"rate":"0.2","account_number":"private"}}],"account_number":"private"}}"#.to_vec()));
        for i in 1..=1_001 {
            let mut receipt = Receipt::default();
            let mut headers = HeaderMap::new();
            headers.insert(CONTENT_TYPE, "application/json".parse().unwrap());
            headers.insert("set-cookie", "private".parse().unwrap());
            receipt.head(200, &headers);
            log.record(
                Query::Positions(2),
                1_730_000_000_000 + i,
                37,
                receipt,
                &result,
            );
        }
        drop(log);
        let db = fs::read(dir.join("account-traces.sqlite3")).unwrap();
        let data = String::from_utf8_lossy(&db);
        for marker in ["SYNTHETIC", "private", "account-sequence", "0.125", &secret] {
            assert!(!data.contains(marker));
        }
        let mut wrong = Log::default();
        wrong.attach(&dir, Key::derive("other", &secret).unwrap());
        assert!(wrong.read(false).unwrap().entries.is_empty());
        assert!(wrong.response(1001).is_err());
        drop(wrong);
        let mut log = open();
        let index = log.read(false).unwrap();
        assert!(!index.failed);
        assert_eq!(index.entries.len(), 1_000);
        assert_eq!(index.entries[0].started_at, 1_730_000_001_001);
        assert_eq!(index.entries[999].id, 2);
        assert!(log.response(1).is_err());
        let t = &index.entries[0];
        assert_eq!(t.path, "/api/v1/positions");
        assert_eq!(t.ms, 37);
        assert_eq!(t.request["headers"]["account-sequence"], "2");
        let response = log.response(t.id).unwrap();
        assert_eq!(response["body"]["result"]["items"][0]["quantity"], "0.125");
        assert_eq!(response["headers"]["Content-Type"], "application/json");
        assert!(!response.to_string().contains("private"));
        assert!(log.read(true).unwrap().entries.is_empty());
        drop(log);
        let mut log = open();
        assert!(log.read(false).unwrap().entries.is_empty());
        let mut receipt = Receipt::default();
        receipt.head(429, &HeaderMap::new());
        let request_id = Uuid::new_v4().to_string();
        receipt.error(
            &serde_json::to_vec(&json!({"error":{"request_id":request_id,"message":"private","code":"TOO_MANY_REQUESTS"}}))
                .unwrap(),
        );
        log.record(Query::Cash(3), 12, 5, receipt, &Err(super::super::LIMITED));
        log.record(
            Query::Positions(3),
            18,
            23,
            Receipt::default(),
            &Err(super::super::TIMEOUT),
        );
        let index = log.read(false).unwrap();
        assert_eq!(index.entries[0].status, None);
        assert_eq!(index.entries[1].status, Some(429));
        let err = log.response(index.entries[1].id).unwrap();
        assert!(!err.to_string().contains("private"));
        assert_eq!(err["body"]["error"]["request_id"], request_id);
        assert_eq!(err["body"]["error"]["code"], "TOO_MANY_REQUESTS");
        let summary = serde_json::to_value(&index.entries[1]).unwrap();
        assert_eq!(
            summary["diagnostic"],
            json!({"source":"SERVER","code":"RATE_LIMITED"})
        );
        erase(&dir).unwrap();
        assert!(log.read(false).unwrap().entries.is_empty());
        drop(log);
        fs::remove_dir_all(dir).unwrap();
    }
}
