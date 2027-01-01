use super::AccountScreen::{Accounts, Home};
use super::*;
use crate::broker::{broker_error, parse_token, SCOPE};
use serde_json::{json, Value};
use std::sync::Mutex;

fn body(result: Value) -> Body {
    Zeroizing::new(serde_json::to_vec(&json!({"result":result})).unwrap())
}

fn example(q: Query) -> Result<Body> {
    let deposits = |d: usize| {
        (0..d)
            .rev()
            .map(|i| {
                json!({
                    "biz_day":i, "biz_date":format!("2026-12-{:02}",21+i),
                    "deposit": if d == 4 { "-1.2345" } else { "30" },
                    "krw_deposit": if d == 4 { "-1696.8513" } else { "30" }
                })
            })
            .collect::<Vec<_>>()
    };
    Ok(body(match q {
        Query::List => json!({"accounts":[
            {"account_sequence":1,"account_type":"MONEY_TWO","account_number":"00000000001","is_openapi_orderable":false},
            {"account_sequence":2,"account_type":"STOCK","account_number":"000-0000-0002","is_openapi_orderable":true}
        ]}),
        Query::Base => {
            json!({"exchange_rate":"1400.50123","received_at":"2026-12-21T08:20:00+09:00","base_currency":"USD"})
        }
        Query::Cash(_) => {
            json!({"balances":[{"currency":"USD","deposits":deposits(4)},{"currency":"KRW","deposits":deposits(3)}]})
        }
        Query::Buy(2) => {
            json!({"sell_currency":"KRW","buy_currency":"USD","applied_rate":"0.0006821282"})
        }
        Query::Sell(2) => {
            json!({"sell_currency":"USD","buy_currency":"KRW","applied_rate":"1398.23"})
        }
        Query::Positions(_) => json!({"items":[
            {"name":"예시","symbol":"TEST","market":"NASDAQ","quantity":"0.00012345","currency":"USD",
             "average_purchase_price":"123.456","last_price":null,"market_value":null,
             "trade_status":"INVALID","profit_loss":{"amount":null,"rate":null}}
        ]}),
        _ => panic!("잘못된 계좌로 적용환율 요청"),
    }))
}

fn sample(
    get: &(impl Fn(Query) -> Result<Body> + Sync),
    refs: &mut HashMap<u64, String>,
) -> Result<Snapshot> {
    let mut reader = Reader::default();
    reader.install_list(get(Query::List)?)?;
    let accounts = reader.listing.unwrap().1;
    collect(
        &accounts,
        refs,
        &trace::Batch::default(),
        |q, _| get(q),
        |q, _| get(q),
    )
}

#[test]
fn full_account_numbers_directional_rates_and_settlement_days() {
    let mut refs = HashMap::new();
    let first = sample(&example, &mut refs).unwrap();
    let view = serde_json::to_value(&first).unwrap();
    assert_eq!(view["accounts"][0]["accountNumber"], "00000000001");
    assert_eq!(view["accounts"][1]["accountNumber"], "000-0000-0002");
    assert_ne!(
        view["accounts"][1]["accountRef"],
        view["accounts"][1]["accountNumber"]
    );
    assert!(!view.to_string().to_lowercase().contains("sequence"));
    assert_eq!(view["baseRate"], "1400.50123");
    let rows = view["accounts"].as_array().unwrap();
    assert!(rows[0]["sellRate"].is_null());
    assert_eq!(rows[1]["buyRate"], "1466.00");
    assert_eq!(rows[1]["sellRate"], "1398.23");
    assert_eq!(rows[1]["positions"][0]["quantity"], "0.00012345");
    assert!(rows[1]["positions"][0]["marketValue"].is_null());
    assert_eq!(rows[1]["krw"][0]["bizDay"], 0);
    assert_eq!(rows[1]["usd"][3]["krwDeposit"], "-1696.8513");
    for direction in [Query::Buy(2), Query::Sell(2)] {
        let failed = sample(
            &|q| {
                if q == direction {
                    Err(TIMEOUT)
                } else {
                    example(q)
                }
            },
            &mut refs,
        )
        .unwrap();
        let stock = &failed.accounts[1];
        assert!(stock.buy_rate.is_none() && stock.sell_rate.is_none());
        assert_eq!(stock.account_ref, first.accounts[1].account_ref);
    }
    assert!(sample(&example, &mut refs).unwrap().accounts[1]
        .buy_rate
        .is_some());
}

#[test]
fn rejects_missing_days_and_does_not_lookup_rates_without_stock_account() {
    let mut refs = HashMap::new();
    let view = sample(&|q| match q {
        Query::List => Ok(body(json!({"accounts":[{"account_sequence":1,"account_type":"MONEY_TWO","account_number":"00000000001","is_openapi_orderable":true}]}))),
        _ => example(q)
    }, &mut refs).unwrap();
    assert!(!view.accounts[0].is_openapi_orderable);
    let mut cash: Cash = parse(example(Query::Cash(1)).unwrap()).unwrap();
    cash.balances[0].deposits[0].biz_day = 2;
    assert!(cash.by_currency().is_err());
    assert_eq!(
        serde_json::from_str::<Decimal>("123456789.123456789123")
            .unwrap()
            .0,
        "123456789.123456789123"
    );
    assert!(serde_json::from_str::<Decimal>("1e6").is_err());
}

impl Session {
    fn snapshot_with(
        &mut self,
        issued: u64,
        requested: Instant,
        reuse: bool,
        screen: AccountScreen,
        fetch: impl Fn(RequestBuilder, &mut RetryAfter, Option<&mut trace::Receipt>) -> Result<Body>
            + Sync,
    ) -> Result<Snapshot> {
        let mut read = self.start_accounts(issued)?;
        let result = read.snapshot_with(requested, reuse, screen, fetch);
        self.finish_accounts(read, result)
    }

    fn market_rates_with(
        &mut self,
        issued: u64,
        requested: Instant,
        fetch: impl Fn(RequestBuilder, &mut RetryAfter, Option<&mut trace::Receipt>) -> Result<Body>
            + Sync,
    ) -> Result<MarketRates> {
        let mut read = self.start_accounts(issued)?;
        let result = read.market_rates_with(requested, fetch);
        self.finish_accounts(read, result)
    }
}

fn connected() -> (Session, u64) {
    let now = now_ms();
    let token = parse_token(&serde_json::to_vec(&json!({
        "access_token":Uuid::new_v4().to_string(),"token_type":"Bearer","scope":SCOPE,"expires_in":3600
    })).unwrap(),now).unwrap();
    (
        Session {
            token: Some(token),
            ..Session::default()
        },
        now,
    )
}

fn query(builder: RequestBuilder) -> Query {
    let r = builder.build().unwrap();
    assert_eq!(r.method(), "GET");
    assert!(r.headers().contains_key("authorization"));
    assert!(r.body().is_none());
    assert_eq!(
        r.url().origin().ascii_serialization(),
        "https://openapi.kakaopaysec.com"
    );
    let sequence = r
        .headers()
        .get("account-sequence")
        .map(|h| h.to_str().unwrap().parse().unwrap());
    match (r.url().path(), sequence, r.url().query()) {
        ("/api/v1/accounts", None, None) => Query::List,
        ("/api/v1/positions", Some(n), None) => Query::Positions(n),
        ("/api/v1/cash-balance", Some(n), None) => Query::Cash(n),
        ("/api/v1/exchange-rate/base", None, Some("base_currency=USD")) => Query::Base,
        ("/api/v1/exchange-rate/applied", Some(n), Some("sell_currency=KRW&buy_currency=USD")) => {
            Query::Buy(n)
        }
        ("/api/v1/exchange-rate/applied", Some(n), Some("sell_currency=USD&buy_currency=KRW")) => {
            Query::Sell(n)
        }
        _ => panic!("예상하지 않은 조회 경로"),
    }
}

#[test]
fn unavailable_account_waits_for_the_next_refresh_and_coalesces_requests() {
    let (mut session, now) = connected();
    let start = Instant::now();
    let requests = Mutex::new(Vec::new());
    let fetch = |builder, _: &mut RetryAfter, _: Option<&mut trace::Receipt>| {
        let q = query(builder);
        let mut requests = requests.lock().unwrap();
        let list_calls = requests.iter().filter(|item| **item == Query::List).count();
        requests.push(q);
        if list_calls == 1 && q == Query::Positions(1) {
            return Err(broker_error(
                422,
                &json!({"error":{"code":"ACCOUNT_UNAVAILABLE"}}),
            ));
        }
        example(q)
    };
    assert!(matches!(
        session.snapshot_with(now, start, false, Accounts, fetch),
        Err(UNAVAILABLE)
    ));
    assert!(session.assets.listing.is_none());
    assert!(matches!(
        session.snapshot_with(now, start, false, Accounts, |_, _, _| unreachable!()),
        Err(UNAVAILABLE)
    ));
    {
        let failed = requests.lock().unwrap();
        for q in [Query::List, Query::Positions(1)] {
            assert_eq!(failed.iter().filter(|item| **item == q).count(), 1);
        }
    }
    let snapshot = session
        .snapshot_with(now, Instant::now(), false, Accounts, fetch)
        .unwrap();
    let requests = requests.into_inner().unwrap();
    assert_eq!(requests.iter().filter(|q| **q == Query::List).count(), 2);
    let restarted = requests.iter().rposition(|q| *q == Query::List).unwrap();
    assert_eq!(requests[restarted..].len(), 8);
    assert_eq!(
        requests
            .iter()
            .filter(|q| **q == Query::Positions(1))
            .count(),
        2
    );
    let shared = session
        .snapshot_with(now, start, false, Accounts, |_, _, _| unreachable!())
        .unwrap();
    assert_eq!(
        snapshot.accounts[0].account_ref,
        shared.accounts[0].account_ref
    );
    assert!(session
        .snapshot_with(now + 1, start, false, Accounts, |_, _, _| unreachable!())
        .is_err());
    session.assets.previous = None;
    let revoked = Failure::new("BROKER", "REVOKED_TOKEN");
    assert!(session
        .snapshot_with(now, Instant::now(), false, Accounts, |_, _, _| Err(revoked))
        .is_err());
    assert!(session.info().is_none() && session.assets.previous.is_none());
    assert!(session
        .snapshot_with(
            now,
            Instant::now(),
            false,
            Accounts,
            |_, _, _| unreachable!()
        )
        .is_err());
}

#[test]
fn regular_settlement_stops_at_day_two_and_keeps_broker_values() {
    let mut cash: Cash = parse(example(Query::Cash(2)).unwrap()).unwrap();
    let usd = &mut cash.balances[0].deposits;
    usd.retain(|d| d.biz_day != 3);
    let (krw, usd) = cash.by_currency().unwrap();
    assert_eq!((krw.len(), usd.len()), (3, 3));
    assert_eq!(usd[2].deposit.0, "-1.2345");
    assert_eq!(usd[2].krw_deposit.0, "-1696.8513");
    let result = body(json!({"items":[{
        "name":"해외 예시","symbol":"TEST.B","market":"NYSE",
        "quantity":"0.3","currency":"USD","average_purchase_price":"2.9876543",
        "last_price":"3.1","market_value":"0.93","trade_status":"TRADABLE",
        "profit_loss":{"amount":"0.03370371","rate":"0.0376"}
    }]}));
    let holdings: Positions = parse(result).unwrap();
    holdings.validate().unwrap();
    let row = serde_json::to_value(&holdings.items[0]).unwrap();
    assert_eq!(row["marketValue"], "0.93");
    assert_eq!(row["averagePurchasePrice"], "2.9876543");
    assert_eq!(row["profitLoss"]["rate"], "0.0376");
}

#[test]
fn no_substitution_on_missing_or_restricted_account_data() {
    let mut refs = HashMap::new();
    assert!(matches!(
        sample(
            &|q| match q {
                Query::Cash(2) => Err(TIMEOUT),
                _ => example(q),
            },
            &mut refs
        ),
        Err(TIMEOUT)
    ));
    assert!(matches!(
        sample(
            &|q| match q {
                Query::Sell(2) => Err(EXPIRED),
                _ => example(q),
            },
            &mut refs
        ),
        Err(EXPIRED)
    ));
    let (mut session, issued_at) = connected();
    session.assets.exchange_retry = Some((Instant::now(), Duration::from_secs(30)));
    let result = session.snapshot_with(
        issued_at,
        Instant::now(),
        false,
        Accounts,
        |_, _, _| unreachable!(),
    );
    assert!(matches!(result, Err(LIMITED)));
    assert!(session.retry_after.is_none());
    assert!(session.info().is_some());
}

#[test]
fn login_list_is_shared_and_groups_overlap_without_bursting() {
    use std::sync::Condvar;
    let mut session = Session::default();
    session
        .connect_with(
            super::super::ConnectRequest::new(true),
            || Ok(String::new()),
            |builder, _, receipt| {
                let r = builder.build().unwrap();
                if r.method() == "POST" {
                    assert!(receipt.is_none());
                    return Ok(super::super::tests::reply(SCOPE, 3600));
                }
                receipt.unwrap().head(200, &Default::default());
                assert_eq!(r.url().path(), "/api/v1/accounts");
                example(Query::List)
            },
        )
        .unwrap();
    let id = session.info().unwrap().issued_at;
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let secret = Uuid::new_v4().to_string();
    let key = || TraceKey::derive("synthetic", &secret).unwrap();
    session.attach_traces(&dir, key());
    let requests = Mutex::new(Vec::new());
    let both_started = Condvar::new();
    let start = Instant::now();
    let mut read = session.start_accounts(id).unwrap();
    let result = read.snapshot_with(start, true, Home, |builder, _, receipt| {
        receipt.unwrap().head(200, &Default::default());
        let q = query(builder);
        assert_ne!(q, Query::List);
        let mut calls = requests.lock().unwrap();
        calls.push((q, Instant::now()));
        both_started.notify_all();
        // 두 그룹이 동시에 요청을 시작해야 두 응답 모두 반환된다.
        let (guard, wait) = both_started
            .wait_timeout_while(calls, Duration::from_secs(3), |v| v.len() < 2)
            .unwrap();
        drop(guard);
        assert!(!wait.timed_out());
        example(q)
    });
    // 계좌 결과를 반영하기 전에도 다른 창에서 인증 기록과 시세에 접근할 수 있다.
    assert_eq!(session.account_traces(id, false).unwrap().entries.len(), 1);
    session.market_access(id).unwrap();
    let snapshot = session.finish_accounts(read, result).unwrap();
    let calls = requests.into_inner().unwrap();
    assert_eq!(calls.len(), 7);
    let index = session.account_traces(id, false).unwrap();
    assert_eq!(index.entries.len(), 8);
    let index = serde_json::to_value(index).unwrap();
    let entries = index["entries"].as_array().unwrap();
    assert!(entries
        .windows(2)
        .all(|e| e[0]["startedAt"].as_u64() >= e[1]["startedAt"].as_u64()));
    for e in entries {
        let path = e["path"].as_str().unwrap();
        let response = session
            .account_trace_response(id, e["id"].as_i64().unwrap())
            .unwrap();
        let result = &response["body"]["result"];
        assert_eq!(e["status"], 200);
        assert_eq!(
            e["screen"],
            if path == "/api/v1/accounts" {
                "auth"
            } else {
                "home"
            }
        );
        let sequence = &e["request"]["headers"]["account-sequence"];
        if let Some(n) = sequence.as_str() {
            assert_eq!(
                e["accountNumber"],
                if n == "1" {
                    "00000000001"
                } else {
                    "000-0000-0002"
                }
            );
        } else {
            assert!(e.get("accountNumber").is_none());
            assert!(path.contains("/accounts") || path.contains("/base?"));
        }
        match path {
            "/api/v1/accounts" => {
                assert_eq!(result["accounts"][0]["account_number"], "00000000001")
            }
            "/api/v1/exchange-rate/base?base_currency=USD" => {
                assert_eq!(result["exchange_rate"], "1400.50123")
            }
            "/api/v1/exchange-rate/applied?sell_currency=KRW&buy_currency=USD" => {
                assert_eq!(result["applied_rate"], "0.0006821282")
            }
            "/api/v1/exchange-rate/applied?sell_currency=USD&buy_currency=KRW" => {
                assert_eq!(result["applied_rate"], "1398.23")
            }
            "/api/v1/positions" | "/api/v1/cash-balance" => assert!(sequence.is_string()),
            _ => panic!("예상하지 않은 기록"),
        }
    }
    let latest = entries
        .iter()
        .find(|e| e["path"] == "/api/v1/cash-balance")
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    let response = session.account_trace_response(id, latest).unwrap();
    assert_eq!(
        response["body"]["result"]["balances"][0]["deposits"][0]["deposit"],
        "-1.2345"
    );
    assert!(session.account_traces(id + 1, true).is_err());
    assert!(session.account_trace_response(id + 1, latest).is_err());
    assert!(calls[..2].iter().any(|(q, _)| *q == Query::Base));
    assert!(calls[..2].iter().any(|(q, _)| *q == Query::Positions(1)));
    for exchange in [true, false] {
        let times = calls
            .iter()
            .filter(|(q, _)| matches!(q, Query::Base | Query::Buy(_) | Query::Sell(_)) == exchange)
            .map(|(_, at)| *at)
            .collect::<Vec<_>>();
        assert_eq!(times.len(), if exchange { 3 } else { 4 });
        assert!(times
            .windows(2)
            .all(|pair| pair[1].duration_since(pair[0]) >= Duration::from_millis(200)));
    }
    let cached = session
        .assets
        .previous
        .as_mut()
        .unwrap()
        .1
        .as_mut()
        .unwrap();
    cached.fetched_at = snapshot.fetched_at - 15_000;
    let revisit = session
        .snapshot_with(id, Instant::now(), true, Accounts, |_, _, _| unreachable!())
        .unwrap();
    assert_eq!(revisit.fetched_at, snapshot.fetched_at - 15_000);
    assert_eq!(session.account_traces(id, false).unwrap().entries.len(), 8);
    session
        .snapshot_with(id, Instant::now(), false, Accounts, |builder, _, _| {
            let q = query(builder);
            assert_ne!(q, Query::List);
            example(q)
        })
        .unwrap();
    session.assets.listing.as_mut().unwrap().0 = SystemTime::now() - LIST_TTL;
    let count = std::sync::atomic::AtomicUsize::new(0);
    let refreshed = session
        .snapshot_with(id, Instant::now(), true, Accounts, |builder, _, _| {
            let q = query(builder);
            if q == Query::List {
                count.fetch_add(1, Ordering::Relaxed);
                return Ok(body(json!({"accounts":[]})));
            }
            assert_eq!(q, Query::Base);
            example(q)
        })
        .unwrap();
    assert_eq!(count.load(Ordering::Relaxed), 1);
    assert!(refreshed.accounts.is_empty());
    assert!(session.assets.refs.is_empty());
    let index = session.account_traces(id, false).unwrap();
    assert_eq!(index.entries.len(), 17);
    let latest_list = serde_json::to_value(&index.entries[1]).unwrap();
    assert_eq!(latest_list["path"], "/api/v1/accounts");
    assert_eq!(latest_list["screen"], "accounts");
    session.invalidate(EXPIRED);
    assert!(session.account_trace_response(id, latest).is_err());
    assert!(session.account_traces(id, false).is_err());

    let bytes = std::fs::read(dir.join("account-traces.sqlite3")).unwrap();
    let stored = String::from_utf8_lossy(&bytes);
    for marker in [
        "00000000001",
        "000-0000-0002",
        "account_number",
        "accountNumber",
    ] {
        assert!(!stored.contains(marker));
    }
    let (mut restored, issued) = connected();
    restored.attach_traces(&dir, key());
    let index = serde_json::to_value(restored.account_traces(issued, false).unwrap()).unwrap();
    let auth = &index["entries"][16];
    assert_eq!(auth["screen"], "auth");
    let list = restored
        .account_trace_response(issued, auth["id"].as_i64().unwrap())
        .unwrap();
    assert_eq!(
        list["body"]["result"]["accounts"][0]["account_number"],
        "00000000001"
    );
    assert!(index["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["accountNumber"] == "000-0000-0002"));
    drop(restored);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn changed_sequences_drop_cached_accounts_without_retry() {
    use std::sync::atomic::AtomicUsize;
    let (mut session, id) = connected();
    session
        .assets
        .install_list(example(Query::List).unwrap())
        .unwrap();
    let list_calls = AtomicUsize::new(0);
    let invalid = broker_error(400, &json!({"error":{"code":"INVALID_ACCOUNT_SEQ"}}));
    assert_eq!(invalid, UNAVAILABLE);
    let result = session.snapshot_with(id, Instant::now(), true, Accounts, |builder, _, _| {
        let q = query(builder);
        match q {
            Query::List => {
                list_calls.fetch_add(1, Ordering::Relaxed);
                example(q)
            }
            Query::Positions(1) => Err(invalid),
            _ => example(q),
        }
    });
    assert!(matches!(result, Err(UNAVAILABLE)));
    assert_eq!(list_calls.load(Ordering::Relaxed), 0);
    assert!(session.assets.listing.is_none());
}

#[test]
fn rate_limit_is_local_to_the_affected_group() {
    let (mut session, id) = connected();
    session
        .assets
        .install_list(example(Query::List).unwrap())
        .unwrap();
    let result = session
        .snapshot_with(id, Instant::now(), true, Accounts, |builder, retry, _| {
            let q = query(builder);
            if q == Query::Buy(2) {
                *retry = Some((Instant::now(), Duration::from_secs(30)));
                return Err(LIMITED);
            }
            example(q)
        })
        .unwrap();
    assert!(result.accounts[1].buy_rate.is_none() && result.accounts[1].sell_rate.is_none());
    assert!(session.assets.exchange_retry.is_some());
    assert!(session.retry_after.is_none());
    session
        .connect_with(
            crate::broker::ConnectRequest::new(false),
            || unreachable!(),
            |builder, _, _| {
                assert_eq!(query(builder), Query::List);
                example(Query::List)
            },
        )
        .unwrap();
}

#[test]
fn market_rates_skip_balances_share_quotes_and_keep_precision() {
    let (mut session, issued) = connected();
    session
        .assets
        .install_list(example(Query::List).unwrap())
        .unwrap();
    let data = session
        .market_rates_with(issued, Instant::now(), |b, _, _| {
            let q = query(b);
            assert!(matches!(q, Query::Base | Query::Buy(2) | Query::Sell(2)));
            example(q)
        })
        .unwrap();
    assert_eq!(data.base_rate.0, "1400.50123");
    assert_eq!(data.sell_rate.as_deref(), Some("1398.23"));
    assert!(data.buy_rate.is_some());
    session
        .market_rates_with(issued, Instant::now(), |_, _, _| unreachable!())
        .unwrap();
    assert_eq!(session.trace_version(), 3);
    assert!(session.assets.previous.is_none());
}

// auth_task와 같은 잠금 범위로 합성 세션만 공유한다. HTTP 전송과 키체인은 사용하지 않는다.
#[test]
#[ignore = "다중 창 지연 분포를 별도 측정"]
fn measure_market_access_wait() {
    use std::sync::mpsc::sync_channel;
    use std::thread;
    for (area, target) in [("account", Query::Cash(2)), ("rates", Query::Sell(2))] {
        for delay in [0, 350] {
            let mut waits = Vec::new();
            for _ in 0..5 {
                let (mut session, issued) = connected();
                session
                    .assets
                    .install_list(example(Query::List).unwrap())
                    .unwrap();
                let shared = Mutex::new(session);
                let (started, ready) = sync_channel(0);
                thread::scope(|scope| {
                    let worker = scope.spawn(|| {
                        let mut a = shared.lock().unwrap().start_accounts(issued).unwrap();
                        let fetch = |req, _: &mut RetryAfter, _: Option<&mut trace::Receipt>| {
                            let q = query(req);
                            if q == target {
                                started.send(()).unwrap();
                                thread::sleep(Duration::from_millis(delay));
                            }
                            example(q)
                        };
                        if area == "account" {
                            let result = a.snapshot_with(Instant::now(), false, Home, fetch);
                            shared.lock().unwrap().finish_accounts(a, result).unwrap();
                        } else {
                            let result = a.market_rates_with(Instant::now(), fetch);
                            shared.lock().unwrap().finish_accounts(a, result).unwrap();
                        }
                    });
                    ready.recv_timeout(Duration::from_secs(5)).unwrap();
                    let start = Instant::now();
                    let mut b = shared.lock().unwrap();
                    waits.push(start.elapsed().as_micros());
                    b.market_access(issued).unwrap();
                    drop(b);
                    worker.join().unwrap();
                });
            }
            println!("{area} delay_ms={delay} wait_us={waits:?}");
        }
    }
}

#[test]
fn replaced_or_expired_session_discards_results_and_pending_traces() {
    for replace in [true, false] {
        let (mut session, issued) = connected();
        let mut read = session.start_accounts(issued).unwrap();
        let result = read.market_rates_with(Instant::now(), |req, _, _| example(query(req)));
        assert!(result.is_ok());
        if replace {
            session = connected().0;
            session.token.as_mut().unwrap().info.issued_at = issued;
        } else {
            session.token.as_mut().unwrap().info.expires_at = 0;
        }
        assert!(matches!(
            session.finish_accounts(read, result),
            Err(EXPIRED)
        ));
        assert!(session.assets.market_rates.is_none() && session.assets.listing.is_none());
        assert_eq!(session.trace_version(), 0);
        assert_eq!(session.info().is_some(), replace);
    }
}

#[test]
fn outstanding_read_stops_after_key_removal_and_preserves_new_session() {
    let (mut session, issued) = connected();
    let mut read = session.start_accounts(issued).unwrap();
    session.market_access(issued).unwrap();
    session = Session::default();
    let result = read.snapshot_with(Instant::now(), false, Accounts, |_, _, _| unreachable!());
    assert!(matches!(
        session.finish_accounts(read, result),
        Err(EXPIRED)
    ));
    assert!(session.failure.is_none());
    assert_eq!(session.trace_version(), 0);
}

#[test]
fn order_accounts_do_not_require_balances_and_reject_foreign_references() {
    let (mut s, issued) = connected();
    s.assets
        .install_list(example(Query::List).unwrap())
        .unwrap();
    let mut read = s.start_accounts(issued).unwrap();
    let accounts = read.order_accounts().unwrap();
    assert_eq!(accounts.len(), 2);
    let rows = serde_json::to_value(&accounts).unwrap();
    assert_eq!(rows[0]["accountNumber"], "00000000001");
    assert_eq!(rows[1]["accountNumber"], "000-0000-0002");
    assert_eq!(rows[1]["name"], "주식계좌");
    assert_ne!(accounts[0].account_ref, "00000000001");
    assert!(read.order_access(&accounts[0].account_ref, true).is_err());
    assert_eq!(
        read.order_access(&accounts[0].account_ref, false)
            .unwrap()
            .sequence,
        1
    );
    assert_eq!(
        read.order_access(&accounts[1].account_ref, true)
            .unwrap()
            .sequence,
        2
    );
    assert!(read.assets.previous.is_none());
    s.finish_accounts(read, Ok(())).unwrap();
    let (mut other, issued2) = connected();
    other
        .assets
        .install_list(example(Query::List).unwrap())
        .unwrap();
    let mut other = other.start_accounts(issued2).unwrap();
    assert!(other.order_access(&accounts[1].account_ref, true).is_err());
    assert!(other.order_access(&accounts[0].account_ref, false).is_err());
}

#[test]
fn order_accounts_keep_numeric_sequence_and_only_eligible_stock_accounts_can_review() {
    let (mut session, issued) = connected();
    session.assets.install_list(body(json!({"accounts":[
        {"account_sequence":10,"account_type":"STOCK","account_number":"00000000001","is_openapi_orderable":true},
        {"account_sequence":3,"account_type":"STOCK","account_number":"00000000002","is_openapi_orderable":false},
        {"account_sequence":2,"account_type":"MONEY_TWO","account_number":"00000000003","is_openapi_orderable":true},
        {"account_sequence":5,"account_type":"STOCK","account_number":"00000000004","is_openapi_orderable":true}
    ]}))).unwrap();
    let mut read = session.start_accounts(issued).unwrap();
    let rows = read.order_accounts().unwrap();
    let mut sequence = vec![];
    for row in &rows {
        let actual = read.order_access(&row.account_ref, false).unwrap().sequence;
        assert_eq!(
            read.order_access(&row.account_ref, true).is_ok(),
            row.orderable
        );
        sequence.push((actual, row.orderable));
    }
    assert_eq!(sequence, [(2, false), (3, false), (5, true), (10, true)]);
}

#[test]
fn unavailable_after_order_access_expires_the_cached_list() {
    let (mut session, issued) = connected();
    session
        .assets
        .install_list(example(Query::List).unwrap())
        .unwrap();
    let mut read = session.start_accounts(issued).unwrap();
    let accounts = read.order_accounts().unwrap();
    let access = read.order_access(&accounts[1].account_ref, true).unwrap();
    let access = session.finish_accounts(read, Ok(access)).unwrap();
    assert!(session.assets.list_fresh());
    let mut read = session.start_accounts(issued).unwrap();
    assert_eq!(
        read.reject_order::<()>(&std::sync::Weak::new()),
        Err(EXPIRED)
    );
    assert!(read.assets.list_fresh());
    let result = read.reject_order::<()>(&access.owner);
    assert_eq!(session.finish_accounts(read, result), Err(UNAVAILABLE));
    assert!(session.assets.listing.is_none());
    assert!(session.info().is_some());
}
