// 조회와 주문 내역에 필요한 두 권한을 단일 토큰으로 요청한다.
pub mod accounts;
pub mod market;
pub mod orders;
mod transport;
use crate::domain::{Failure, Result};
use reqwest::blocking::{Client, RequestBuilder};
use reqwest::header::{ACCEPT, CONTENT_TYPE, RETRY_AFTER};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

const TOKEN_URL: &str = "https://openapi.kakaopaysec.com/oauth2/token";
const ACCOUNTS_URL: &str = "https://openapi.kakaopaysec.com/api/v1/accounts";
const SCOPE: &str = "openapi:read openapi:trade";
const INVALID_RESPONSE: Failure = Failure::new("BROKER", "INVALID_RESPONSE");
const TIMEOUT: Failure = Failure::new("BROKER", "TIMEOUT");
const IDLE_TIMEOUT: Duration = Duration::from_secs(30);
const LIMITED: Failure = Failure::new("BROKER", "RATE_LIMITED");
const MAX_RESPONSE: u64 = 4 * 1024 * 1024;
type RetryAfter = Option<(Instant, Duration)>;

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    scope: &'static str,
    issued_at: u64,
    expires_at: u64,
    account_count: Option<usize>,
    stock_count: Option<usize>,
}

struct Token {
    bearer: Zeroizing<String>,
    info: SessionInfo,
}

// 창이 공통 잠금을 기다리기 전에 기록해야 동시 요청과 사용자의 재시도를 구분할 수 있다.
pub struct ConnectRequest {
    allow_issue: bool,
    requested_at: Instant,
}

impl ConnectRequest {
    pub fn new(allow_issue: bool) -> Self {
        Self {
            allow_issue,
            requested_at: Instant::now(),
        }
    }
}

#[derive(Default)]
pub struct Session {
    pub failure: Option<Failure>,
    client: Option<Client>,
    token: Option<Token>,
    retry_after: RetryAfter,
    last_check: Option<(Instant, Result<()>)>,
    assets: accounts::Reader,
    market_session: std::sync::Arc<()>,
}

impl Session {
    // 같은 세션의 조회에서 TLS 연결 풀을 공유한다.
    fn client(&mut self) -> Result<Client> {
        if let Some(client) = &self.client {
            return Ok(client.clone());
        }
        let client = read_client()?;
        self.client = Some(client.clone());
        Ok(client)
    }

    pub fn info(&mut self) -> Option<SessionInfo> {
        self.expire(now_ms());
        self.token.as_ref().map(|token| token.info)
    }

    fn expire(&mut self, now: u64) {
        if self
            .token
            .as_ref()
            .is_some_and(|token| token.info.expires_at <= now)
        {
            self.invalidate(Failure::new("BROKER", "EXPIRED_TOKEN"));
        }
    }

    fn invalidate(&mut self, reason: Failure) {
        self.failure = Some(reason);
        self.token = None;
        self.market_session = Default::default();
        self.last_check = None;
        self.assets = accounts::Reader::default();
    }

    // 창 간 공통 잠금 안에서 실행한다. 동시에 들어온 요청은 직전 확인 결과를 공유한다.
    pub fn connect(
        &mut self,
        request: ConnectRequest,
        form: impl FnOnce() -> Result<String>,
    ) -> Result<()> {
        self.connect_with(request, form, send_observed)
    }

    fn connect_with(
        &mut self,
        request: ConnectRequest,
        form: impl FnOnce() -> Result<String>,
        send_request: impl FnMut(
            RequestBuilder,
            &mut RetryAfter,
            Option<&mut accounts::trace::Receipt>,
        ) -> Result<Zeroizing<Vec<u8>>>,
    ) -> Result<()> {
        self.expire(now_ms());
        if let Some((finished, result)) = self.last_check {
            if request.requested_at <= finished
                || (result.is_ok() && finished.elapsed() < Duration::from_secs(1))
            {
                return result;
            }
        }
        if self.token.is_none() && !request.allow_issue {
            return Err(Failure::new("BROKER", "EXPIRED_TOKEN"));
        }
        if self
            .retry_after
            .is_some_and(|(start, delay)| start.elapsed() < delay)
        {
            return Err(LIMITED);
        }
        let client = self.client()?;
        let result = self.check(&client, form, send_request);
        self.last_check = Some((Instant::now(), result));
        result
    }

    fn check(
        &mut self,
        client: &Client,
        form: impl FnOnce() -> Result<String>,
        mut send_request: impl FnMut(
            RequestBuilder,
            &mut RetryAfter,
            Option<&mut accounts::trace::Receipt>,
        ) -> Result<Zeroizing<Vec<u8>>>,
    ) -> Result<()> {
        if self.token.is_none() {
            let request = client
                .post(TOKEN_URL)
                .header(ACCEPT, "application/json")
                .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
                .body(form()?);
            let response = send_request(request, &mut self.retry_after, None)?;
            self.token = Some(parse_token(&response, now_ms())?);
        }
        let token = self.token.as_mut().ok_or(INVALID_RESPONSE)?;
        let request = client
            .get(ACCOUNTS_URL)
            .header(ACCEPT, "application/json")
            .bearer_auth(token.bearer.as_str());
        let result = self
            .assets
            .auth_list(|receipt| send_request(request, &mut self.retry_after, Some(receipt)));
        match result {
            Ok((all, stocks)) => {
                token.info.account_count = Some(all);
                token.info.stock_count = Some(stocks);
                Ok(())
            }
            Err(error) => {
                token.info.account_count = None;
                token.info.stock_count = None;
                if connection_lost(error) {
                    self.invalidate(error);
                }
                Err(error)
            }
        }
    }
}

fn read_client() -> Result<Client> {
    client_builder()
        .https_only(true)
        .build()
        .map_err(|_| Failure::new("BROKER", "CLIENT_SETUP_FAILED"))
}

fn client_builder() -> reqwest::blocking::ClientBuilder {
    Client::builder()
        .pool_idle_timeout(IDLE_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
}

pub fn token_form(id: &str, secret: &str) -> String {
    form_urlencoded::Serializer::new(String::new())
        .append_pair("grant_type", "client_credentials")
        .append_pair("client_id", id)
        .append_pair("client_secret", secret)
        .append_pair("scope", SCOPE)
        .finish()
}

fn send_observed(
    request: RequestBuilder,
    retry_after: &mut RetryAfter,
    mut receipt: Option<&mut accounts::trace::Receipt>,
) -> Result<Zeroizing<Vec<u8>>> {
    let response = request.send().map_err(transport::send_error)?;
    let status = response.status().as_u16();
    if let Some(info) = &mut receipt {
        info.head(status, response.headers());
    }
    let retry = response
        .headers()
        .get(RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok());
    let body = read_body(response);
    if status != 200 {
        if let (Some(info), Ok(bytes)) = (receipt, &body) {
            info.error(bytes);
        }
    }
    // 한도 응답 본문이 불완전해도 헤더 또는 기본 대기 시간을 적용한다.
    if status == 429 {
        return Err(response_error(
            status,
            body.as_ref().map_or(&[], |v| v.as_slice()),
            retry,
            retry_after,
        ));
    }
    let body = body?;
    if status == 200 {
        return Ok(body);
    }
    Err(response_error(status, &body, retry, retry_after))
}

fn read_body(response: impl Read) -> Result<Zeroizing<Vec<u8>>> {
    let mut body = Zeroizing::new(Vec::new());
    response
        .take(MAX_RESPONSE + 1)
        .read_to_end(&mut body)
        .map_err(transport::read_error)?;
    if body.len() > MAX_RESPONSE as usize {
        return Err(INVALID_RESPONSE);
    }
    Ok(body)
}

fn response_error(
    status: u16,
    body: &[u8],
    retry: Option<u64>,
    retry_after: &mut RetryAfter,
) -> Failure {
    let error = serde_json::from_slice::<serde_json::Value>(body).unwrap_or_default();
    if status == 429 {
        let seconds = retry
            .or_else(|| error.pointer("/error/data/retry_after_seconds")?.as_u64())
            .unwrap_or(10)
            .max(1);
        *retry_after = Some((Instant::now(), Duration::from_secs(seconds)));
        return LIMITED;
    }
    broker_error(status, &error)
}

fn server_code(body: &serde_json::Value) -> Option<&str> {
    body["error"]
        .as_str()
        .or_else(|| body["error"]["code"].as_str())
        .or_else(|| body["error_code"].as_str())
}

pub(crate) fn connection_lost(error: Failure) -> bool {
    matches!(
        error.reason,
        "EXPIRED_TOKEN"
            | "REVOKED_TOKEN"
            | "INVALID_TOKEN"
            | "INVALID_CLIENT"
            | "INVALID_SCOPE"
            | "IP_NOT_ALLOWED"
    )
}

fn broker_error(status: u16, body: &serde_json::Value) -> Failure {
    let reason = match server_code(body) {
        Some("unauthorized_client" | "IP_NOT_ALLOWED") => "IP_NOT_ALLOWED",
        Some("invalid_client" | "INVALID_CLIENT") => "INVALID_CLIENT",
        Some("invalid_scope" | "NOT_ALLOWED_SCOPE") => "INVALID_SCOPE",
        Some("INVALID_ACCOUNT_SEQ") if status == 400 => "ACCOUNT_UNAVAILABLE",
        Some("ACCOUNT_NOT_ALLOWED") if status == 403 => "ACCOUNT_UNAVAILABLE",
        Some("ACCOUNT_UNAVAILABLE" | "ACCOUNT_NOT_OPENAPI_ORDERABLE") if status == 422 => {
            "ACCOUNT_UNAVAILABLE"
        }
        Some("ORDER_HOURS_CLOSED") if status == 422 => "ORDER_HOURS_CLOSED",
        Some("PRICE_OUT_OF_RANGE") if status == 422 => "PRICE_OUT_OF_RANGE",
        Some("ORDER_QUANTITY_LIMIT_EXCEEDED") => "ORDER_QUANTITY_LIMIT",
        Some("INVESTOR_EXCHANGE_NOT_INTEGRATED") => "ORDER_EXCHANGE",
        Some("MARKET_ORDER_TYPE_NOT_ALLOWED" | "MARKET_ORDER_NOT_ALLOWED_NOW") => "ORDER_MARKET",
        Some("ORDER_AMOUNT_LIMIT_EXCEEDED") => "ORDER_LIMIT",
        Some(
            "LACK_ORDERABLE_AMOUNT"
            | "LACK_BUYING_POWER"
            | "LACK_SELLABLE_QUANTITY"
            | "INSUFFICIENT_BUYING_POWER"
            | "INSUFFICIENT_SELLABLE_QUANTITY",
        ) => "INSUFFICIENT",
        Some(
            "ORDER_TYPE_NOT_ALLOWED"
            | "ORDER_RESTRICTED"
            | "PREREQUISITE_REQUIRED"
            | "STOCK_RESTRICTED"
            | "TRADING_HALTED"
            | "MARGIN_TRADING_ENABLED",
        ) => "ORDER_RESTRICTED",
        Some("ORDERBOOK_UNAVAILABLE") if status == 422 => "ORDERBOOK_UNAVAILABLE",
        Some("REVOKED_TOKEN") => "REVOKED_TOKEN",
        Some("EXPIRED_TOKEN") => "EXPIRED_TOKEN",
        Some("INVALID_TOKEN") => "INVALID_TOKEN",
        _ if status == 401 => "INVALID_TOKEN",
        _ if status == 403 => "DENIED",
        _ if status >= 500 => "BROKER_UNAVAILABLE",
        _ => "REQUEST_REJECTED",
    };
    Failure::new("BROKER", reason)
}

fn parse_token(bytes: &[u8], issued_at: u64) -> Result<Token> {
    #[derive(Deserialize)]
    struct Reply {
        access_token: String,
        token_type: String,
        scope: String,
        expires_in: u64,
    }
    let reply: Reply = serde_json::from_slice(bytes).map_err(|_| INVALID_RESPONSE)?;
    let bearer = Zeroizing::new(reply.access_token);
    let mut actual: Vec<_> = reply.scope.split_ascii_whitespace().collect();
    actual.sort_unstable();
    if actual != SCOPE.split(' ').collect::<Vec<_>>() {
        return Err(Failure::new("BROKER", "INVALID_SCOPE"));
    }
    if reply.token_type != "Bearer"
        || bearer.is_empty()
        || !bearer.bytes().all(|c| c.is_ascii_graphic())
        || reply.expires_in == 0
    {
        return Err(INVALID_RESPONSE);
    }
    let expires_at = reply
        .expires_in
        .checked_mul(1000)
        .and_then(|ttl| issued_at.checked_add(ttl))
        .ok_or(INVALID_RESPONSE)?;
    Ok(Token {
        bearer,
        info: SessionInfo {
            scope: SCOPE,
            issued_at,
            expires_at,
            account_count: None,
            stock_count: None,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use uuid::Uuid;
    const SEND_FAILED: Failure = Failure::new("TRANSPORT", "SEND_FAILED");

    pub(super) fn reply(scope: &str, expires_in: u64) -> Zeroizing<Vec<u8>> {
        Zeroizing::new(
            serde_json::to_vec(&json!({
                "access_token": Uuid::new_v4().to_string(),
                "scope": scope, "expires_in": expires_in, "token_type": "Bearer"
            }))
            .unwrap(),
        )
    }

    #[test]
    fn combined_scope_and_encoded_form_on_fixed_endpoints() {
        let mut session = Session::default();
        let mut requests = 0;
        session.connect_with(ConnectRequest::new(true), || Ok(token_form("a+b", "=&")), |builder, _, _| {
            let request = builder.build().unwrap();
            assert_eq!(request.headers()[ACCEPT], "application/json");
            requests += 1;
            if requests == 1 {
                assert_eq!(request.method(), "POST");
                assert_eq!(request.url().as_str(), TOKEN_URL);
                assert_eq!(request.headers()[CONTENT_TYPE], "application/x-www-form-urlencoded");
                assert!(!request.headers().contains_key("authorization"));
                assert!(request.body().unwrap().as_bytes().unwrap() ==
                    b"grant_type=client_credentials&client_id=a%2Bb&client_secret=%3D%26&scope=openapi%3Aread+openapi%3Atrade");
                return Ok(reply(SCOPE, 3600));
            }
            assert_eq!(request.method(), "GET");
            assert_eq!(request.url().as_str(), ACCOUNTS_URL);
            assert!(request.headers().contains_key("authorization"));
            assert!(!request.headers().contains_key("account-sequence"));
            assert!(request.body().is_none());
            Ok(Zeroizing::new(br#"{"result":{"accounts":[{"account_type":"STOCK","account_sequence":2,"account_number":"00000000002","is_openapi_orderable":true},{"account_type":"MONEY_TWO","account_sequence":1,"account_number":"00000000001","is_openapi_orderable":false}]}}"#.to_vec()))
        }).unwrap();
        assert_eq!(requests, 2);
        let info = session.info().unwrap();
        assert_eq!(
            serde_json::to_value(info).unwrap(),
            json!({
                "scope": SCOPE, "issuedAt": info.issued_at, "expiresAt": info.issued_at + 3600000,
                "accountCount": 2, "stockCount": 1
            })
        );
        // 다른 창의 중복 요청과 재확인은 키를 다시 읽지 않는다.
        session
            .connect_with(
                ConnectRequest::new(true),
                || unreachable!(),
                |_, _, _| unreachable!(),
            )
            .unwrap();
        session.last_check = None;
        session
            .connect_with(
                ConnectRequest::new(false),
                || unreachable!(),
                |builder, _, _| {
                    assert_eq!(builder.build().unwrap().method(), "GET");
                    Ok(Zeroizing::new(br#"{"result":{"accounts":[]}}"#.to_vec()))
                },
            )
            .unwrap();
        assert_eq!(session.info().unwrap().account_count, Some(0));
        assert_eq!(session.info().unwrap().issued_at, info.issued_at);
    }

    #[test]
    fn cancelled_password_does_not_issue_or_lookup() {
        let mut session = Session::default();
        let cancelled = Failure::new("FORBIDDEN", "PASSWORD_REQUIRED");
        let result = session.connect_with(
            ConnectRequest::new(true),
            || Err(cancelled),
            |_, _, _| unreachable!(),
        );
        assert_eq!(result, Err(cancelled));
        assert!(session.info().is_none());
    }

    #[test]
    fn two_windows_share_the_same_issuance_and_result() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Barrier, Mutex,
        };
        for fail in [false, true] {
            let session = Mutex::new(Session::default());
            let start = Barrier::new(2);
            let requests = AtomicUsize::new(0);
            std::thread::scope(|scope| {
                for _ in 0..2 {
                    scope.spawn(|| {
                        let attempt = ConnectRequest::new(true);
                        start.wait();
                        let mut session = session.lock().unwrap();
                        let result = session.connect_with(
                            attempt,
                            || Ok(String::new()),
                            |builder, _, _| {
                                requests.fetch_add(1, Ordering::Relaxed);
                                if fail {
                                    return Err(TIMEOUT);
                                }
                                if builder.build().unwrap().method() == "POST" {
                                    return Ok(reply(SCOPE, 3600));
                                }
                                Ok(Zeroizing::new(br#"{"result":{"accounts":[]}}"#.to_vec()))
                            },
                        );
                        assert_eq!(result, if fail { Err(TIMEOUT) } else { Ok(()) });
                    });
                }
            });
            assert_eq!(requests.into_inner(), if fail { 1 } else { 2 });
        }
    }

    #[test]
    fn retry_after_password_cancellation_or_slow_account_response() {
        let mut session = Session::default();
        let cancelled = Failure::new("FORBIDDEN", "PASSWORD_REQUIRED");
        assert_eq!(
            session.connect_with(
                ConnectRequest::new(true),
                || Err(cancelled),
                |_, _, _| unreachable!()
            ),
            Err(cancelled)
        );
        let mut requests = 0;
        let result = session.connect_with(
            ConnectRequest::new(true),
            || Ok(String::new()),
            |builder, _, _| {
                requests += 1;
                if builder.build().unwrap().method() == "POST" {
                    return Ok(reply(SCOPE, 3600));
                }
                struct SlowResponse;
                impl Read for SlowResponse {
                    fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                        Err(std::io::ErrorKind::TimedOut.into())
                    }
                }
                read_body(SlowResponse)
            },
        );
        assert_eq!(result, Err(Failure::new("TRANSPORT", "RESPONSE_TIMEOUT")));
        assert_eq!(requests, 2);
        let issued_at = session.info().unwrap().issued_at;
        session
            .connect_with(
                ConnectRequest::new(false),
                || unreachable!(),
                |builder, _, _| {
                    assert_eq!(builder.build().unwrap().method(), "GET");
                    Ok(Zeroizing::new(br#"{"result":{"accounts":[]}}"#.to_vec()))
                },
            )
            .unwrap();
        let info = session.info().unwrap();
        assert_eq!(info.issued_at, issued_at);
        assert_eq!(info.account_count, Some(0));
    }

    #[test]
    fn missing_or_broader_scope_and_invalid_ttl_fail_closed() {
        assert!(parse_token(&reply("openapi:trade openapi:read", 120), 0).is_ok());
        for scope in [
            "",
            "openapi:trade",
            "openapi:read",
            "openapi:read openapi:trade admin",
            "openapi:read openapi:trade openapi:trade",
        ] {
            assert_eq!(
                parse_token(&reply(scope, 120), 0).err().unwrap().reason,
                "INVALID_SCOPE"
            );
        }
        for seconds in [0, u64::MAX] {
            assert_eq!(
                parse_token(&reply(SCOPE, seconds), 0).err(),
                Some(INVALID_RESPONSE)
            );
        }
        assert!(parse_token(b"{}", 0).is_err());
        assert!(accounts::Reader::default()
            .install_list(Zeroizing::new(b"{}".to_vec()))
            .is_err());
    }

    #[test]
    fn expired_or_revoked_token_never_silently_reissued() {
        let mut session = Session {
            token: Some(parse_token(&reply(SCOPE, 12), now_ms()).unwrap()),
            ..Session::default()
        };
        let revoked = Failure::new("BROKER", "REVOKED_TOKEN");
        assert_eq!(
            session.connect_with(
                ConnectRequest::new(false),
                || unreachable!(),
                |_, _, _| Err(revoked)
            ),
            Err(revoked)
        );
        assert!(session.info().is_none());
        assert_eq!(session.failure, Some(revoked));
        session.token = Some(parse_token(&reply(SCOPE, 1), 500).unwrap());
        session.expire(1499);
        assert!(session.token.is_some());
        session.expire(1500);
        assert_eq!(session.failure.unwrap().reason, "EXPIRED_TOKEN");
        assert!(session.token.is_none());
        assert_eq!(
            session
                .connect(ConnectRequest::new(false), || unreachable!())
                .unwrap_err()
                .reason,
            "EXPIRED_TOKEN"
        );
    }

    #[test]
    fn error_payloads_are_not_forwarded_and_rate_limit_is_respected() {
        for (status, error, reason) in [
            (400, json!("unauthorized_client"), "IP_NOT_ALLOWED"),
            (401, json!("invalid_client"), "INVALID_CLIENT"),
            (400, json!("invalid_scope"), "INVALID_SCOPE"),
            (401, json!({"code":"REVOKED_TOKEN"}), "REVOKED_TOKEN"),
            (401, json!({"code":"EXPIRED_TOKEN"}), "EXPIRED_TOKEN"),
            (403, json!({"code":"NOT_ALLOWED_SCOPE"}), "INVALID_SCOPE"),
        ] {
            let payload = json!({"error": error, "error_description": Uuid::new_v4().to_string()});
            let failure = broker_error(status, &payload);
            assert_eq!(
                serde_json::to_value(failure).unwrap(),
                json!({"code":"BROKER","reason":reason})
            );
        }
        for retry in [Some(4), None] {
            let mut session = Session::default();
            let start = Instant::now();
            assert_eq!(
                response_error(
                    429,
                    br#"{"error":{"code":"TOO_MANY_REQUESTS","data":{"retry_after_seconds":2}}}"#,
                    retry,
                    &mut session.retry_after
                ),
                LIMITED
            );
            let (received, wait) = session.retry_after.unwrap();
            assert!((start..=Instant::now()).contains(&received));
            assert_eq!(wait, Duration::from_secs(retry.unwrap_or(2)));
            assert_eq!(
                session.connect(ConnectRequest::new(true), || unreachable!()),
                Err(LIMITED)
            );
            session.retry_after = Some((received - wait, wait));
            assert_eq!(
                session.connect_with(
                    ConnectRequest::new(true),
                    || Ok(String::new()),
                    |_, _, _| Err(SEND_FAILED)
                ),
                Err(SEND_FAILED)
            );
        }
    }

    #[test]
    fn account_failure_keeps_valid_token_without_previous_counts() {
        let mut session = Session::default();
        let mut token = parse_token(&reply(SCOPE, 120), now_ms()).unwrap();
        token.info.account_count = Some(1);
        token.info.stock_count = Some(1);
        session.token = Some(token);
        assert_eq!(
            session.connect_with(
                ConnectRequest::new(false),
                || unreachable!(),
                |_, _, _| Err(SEND_FAILED)
            ),
            Err(SEND_FAILED)
        );
        let info = session.info().unwrap();
        assert!(info.account_count.is_none() && info.stock_count.is_none());
    }
}
