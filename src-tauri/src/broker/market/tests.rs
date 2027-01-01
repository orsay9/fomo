use super::*;

fn id(symbol: &str) -> Id {
    Id {
        market: "NASDAQ".into(),
        symbol: symbol.into(),
    }
}
fn prices(symbols: &[&str]) -> Query {
    Query::Prices {
        instruments: symbols.iter().map(|s| id(s)).collect(),
    }
}

#[test]
fn lists_preserve_last_good_exchange_and_refresh_independently() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let db = open(&root).unwrap();
    let mut data = json!({"list_date":"2026-12-23","stocks":[{"market":"NASDAQ","symbol":"TEST","name":"테스트","security_type":"ETF","ignored":1}]});
    let original = sync_list(&db, "NASDAQ", false, 0, || Ok(data.clone())).unwrap();
    assert!(original["stocks"][0].get("ignored").is_none());
    assert_eq!(
        sync_list(&db, "NASDAQ", false, u64::MAX, || panic!()).unwrap(),
        original
    );
    assert_eq!(
        sync_list(&db, "NASDAQ", true, 0, || panic!()).unwrap(),
        original
    );
    assert!(sync_list(&db, "NYSE", false, 0, || Ok(data.clone())).is_err());
    assert!(sync_list(&db, "NASDAQ", true, u64::MAX, || Ok(
        json!({"list_date":"2026-12-24","stocks":[]})
    ))
    .is_err());
    data["list_date"] = json!("2026-12-22");
    assert!(sync_list(&db, "NASDAQ", true, u64::MAX, || Ok(data.clone())).is_err());
    assert_eq!(
        serde_json::to_value(catalog(&root).unwrap()).unwrap(),
        json!([original])
    );
    let mut old = original;
    old["fetched_at"] = json!(now_ms() - DAY);
    db.execute(
        "UPDATE listings SET snapshot=?1",
        [serde_json::to_vec(&old).unwrap()],
    )
    .unwrap();
    data["list_date"] = json!("2026-12-24");
    assert_eq!(
        sync_list(&db, "NASDAQ", false, u64::MAX, || Ok(data)).unwrap()["list_date"],
        "2026-12-24"
    );
    drop(db);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn request_is_read_only_encodes_cursor_and_rejects_invalid_batches() {
    let client = Client::new();
    let req = prices(&["AAA", "BBB"])
        .request(&client)
        .unwrap()
        .build()
        .unwrap();
    assert_eq!(req.method(), "POST");
    assert_eq!(req.url().as_str(), format!("{URL}/prices"));
    assert!(req.headers().get("account-sequence").is_none());
    assert_eq!(
        serde_json::from_slice::<Value>(req.body().unwrap().as_bytes().unwrap()).unwrap(),
        json!({"instruments":[id("AAA"),id("BBB")]})
    );
    assert!(prices(&["AAA", "AAA"]).request(&client).is_err());
    assert!(prices(&[]).request(&client).is_err());
    assert!(Query::Prices {
        instruments: (0..101).map(|n| id(&format!("S{n}"))).collect()
    }
    .request(&client)
    .is_err());
    let req = Query::Chart {
        id: id("TEST.A"),
        next_key: Some("a+/=&".into()),
    }
    .request(&client)
    .unwrap()
    .build()
    .unwrap();
    assert_eq!(req.method(), "GET");
    assert_eq!(
        req.url().query(),
        Some("symbol=TEST.A&market=NASDAQ&interval=1d&size=300&next_key=a%2B%2F%3D%26")
    );
}

#[test]
fn malformed_envelope_does_not_poison_the_next_market_or_instrument_read() {
    let session = Arc::new(());
    let owner = Arc::downgrade(&session);
    let good = json!({"result":{
        "data_at":"2026-12-28T09:00:00+09:00",
        "orderbook":{"market":"NASDAQ","symbol":"AAA","currency":"USD","asks":[],"bids":[]},
        "stock":{"market":"NASDAQ","symbol":"AAA","currency":"USD","open_price":null,
                 "high_price":null,"low_price":null,"trade_volume":null,"trade_value":null}
    }})
    .to_string();
    let book: fn() -> Query = || Query::Book { id: id("AAA") };
    let detail: fn() -> Query = || Query::Detail { id: id("AAA") };
    for (group, query) in [(&MARKET, book), (&INSTRUMENTS, detail)] {
        let read = |body: &str| {
            group
                .lock()
                .unwrap()
                .execute(&owner, query(), Instant::now(), |_, q| {
                    q.parse(&decode_result(body.as_bytes())?)
                })
        };
        for bad in [
            "[]",
            r#""text""#,
            "null",
            "false",
            "42",
            "{}",
            r#"{"result":[]}"#,
            r#"{"result":{}}"#,
            r#"{"result":{"data_at":"invalid"}}"#,
        ] {
            assert_eq!(read(bad), Err(INVALID));
            assert!(read(&good).is_ok());
        }
    }
}

#[test]
fn quote_identity_precision_and_missing_rows() {
    let query = prices(&["AAA", "BBB"]);
    let mut data = json!({"prices":[{"symbol":"AAA","market":"NASDAQ","currency":"USD","instrument_status":"OK","trade_price":"99.9876","change_price":"-0.50","change_rate":"-0.0050"},{"symbol":"BBB","market":"NASDAQ","instrument_status":"NOT_FOUND"}]});
    assert_eq!(
        query.parse(&data).unwrap(),
        json!([{"price":"99.9876","change":"-0.50","rate":"-0.0050"},null])
    );
    for (key, bad) in [
        ("currency", "KRW"),
        ("market", "NYSE"),
        ("symbol", "BBB"),
        ("trade_price", "-1"),
        ("trade_price", "10.00001"),
    ] {
        let mut other = data.clone();
        other["prices"][0][key] = json!(bad);
        assert!(query.parse(&other).is_err());
    }
    data["prices"].as_array_mut().unwrap().pop();
    assert!(query.parse(&data).is_err());
}

#[test]
fn empty_depth_asks_order_and_daily_pagination() {
    let query = Query::Book { id: id("AAA") };
    let mut book = json!({"orderbook":{"market":"NASDAQ","symbol":"AAA","currency":"USD","asks":[],"bids":[]}});
    assert_eq!(
        query.parse(&book).unwrap(),
        json!({"levels":[],"closing":false})
    );
    book["orderbook"]["asks"] =
        json!([{"price":"11","quantity":"9.25"},{"price":"12","quantity":"1"}]);
    book["orderbook"]["bids"] = json!([{"price":"10","quantity":"4"}]);
    let levels = query.parse(&book).unwrap();
    assert_eq!(levels["levels"][0]["price"], "12");
    assert_eq!(levels["levels"][2]["side"], "BID");
    let chart = Query::Chart {
        id: id("AAA"),
        next_key: Some("page".into()),
    };
    let bar = json!({"timestamp":"2026-12-23T00:00:00+09:00","open_price":"1","high_price":"3","close_price":"2.0012","low_price":"1","trade_volume":"0.1234"});
    let mut data =
        json!({"market":"NASDAQ","symbol":"AAA","currency":"USD","candles":[bar],"next_key":null});
    assert_eq!(
        chart.parse(&data).unwrap()["candles"][0]["date"],
        "2026-12-23"
    );
    data["next_key"] = json!("page");
    assert!(chart.parse(&data).is_err());
    data["next_key"] = Value::Null;
    data["candles"] = json!([bar, bar]);
    assert!(chart.parse(&data).is_err());
}

#[test]
fn two_windows_merge_only_overlapping_symbols_preserving_order_and_nulls() {
    let group = Mutex::new(Group::default());
    let session = Arc::new(());
    let owner = Arc::downgrade(&session);
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        let first = scope.spawn(|| {
            group
                .lock()
                .unwrap()
                .execute(&owner, prices(&["AAA", "BBB"]), Instant::now(), |_, _| {
                    barrier.wait();
                    Ok(json!([1, null]))
                })
                .unwrap()
        });
        let requested = Instant::now();
        barrier.wait();
        let mut guard = group.lock().unwrap();
        assert_eq!(first.join().unwrap(), json!([1, null]));
        assert_eq!(
            guard
                .execute(&owner, prices(&["CCC", "BBB", "AAA"]), requested, |_, q| {
                    assert_eq!(q, &prices(&["CCC"]));
                    Ok(json!([3]))
                })
                .unwrap(),
            json!([3, null, 1])
        );
        assert_eq!(
            guard
                .execute(&owner, prices(&["AAA", "BBB"]), requested, |_, _| panic!())
                .unwrap(),
            json!([1, null])
        );
        let other = Arc::new(());
        assert_eq!(
            guard
                .execute(
                    &Arc::downgrade(&other),
                    prices(&["AAA"]),
                    requested,
                    |_, _| Ok(json!([4]))
                )
                .unwrap(),
            json!([4])
        );
        assert_eq!(
            guard
                .execute(
                    &owner,
                    prices(&["AAA"]),
                    Instant::now() + Duration::from_millis(1),
                    |_, _| Ok(json!([5]))
                )
                .unwrap(),
            json!([5])
        );
    });
}

#[test]
fn rate_limit_and_session_invalidation_do_not_leak_across_groups() {
    let mut group = Group {
        retry: Some((Instant::now(), Duration::from_secs(2))),
        ..Default::default()
    };
    assert!(group.pace().is_err());
    assert!(Group::default().pace().is_ok());
    group.retry = Some((
        Instant::now() - Duration::from_secs(3),
        Duration::from_secs(2),
    ));
    assert!(group.pace().is_ok());
    let session = Arc::new(());
    let mut access = Access {
        valid: Arc::downgrade(&session),
        expires_at: 0,
        bearer: Zeroizing::default(),
        client: Client::new(),
    };
    assert!(access.check().is_err());
    access.expires_at = u64::MAX;
    assert!(access.check().is_ok());
    drop(session);
    assert!(access.check().is_err());
}

#[test]
fn third_window_arriving_during_partial_fetch_reuses_whole_response() {
    let session = Arc::new(());
    let owner = Arc::downgrade(&session);
    let mut group = Group::default();
    let start = Instant::now();
    group
        .execute(&owner, prices(&["AAA"]), start, |_, _| Ok(json!([1])))
        .unwrap();
    let mut third = None;
    group
        .execute(&owner, prices(&["BBB", "AAA"]), start, |_, q| {
            assert_eq!(q, &prices(&["BBB"]));
            third = Some(Instant::now());
            Ok(json!([2]))
        })
        .unwrap();
    assert_eq!(
        group
            .execute(
                &owner,
                prices(&["BBB", "AAA"]),
                third.unwrap(),
                |_, _| panic!()
            )
            .unwrap(),
        json!([2, 1])
    );
}

#[test]
fn webview_contract_rejects_extra_headers_and_preserves_nullable_details() {
    let query = serde_json::from_value::<Query>(json!({"kind":"detail","id":id("AAA")})).unwrap();
    let data = json!({"stock":{"symbol":"AAA","market":"NASDAQ","currency":"USD","open_price":null,
    "high_price":null,"low_price":null,"upper_limit_price":null,"lower_limit_price":null,
    "trade_volume":"0","trade_value":"0"}});
    assert_eq!(
        query.parse(&data).unwrap(),
        json!({"open":null,"high":null,"low":null,"upperLimit":null,"lowerLimit":null,"securityType":null,"leverage":null,"volume":"0","value":"0"})
    );
    let mut inverse = data.clone();
    inverse["stock"]["leverage_factor"] = json!("-2");
    inverse["stock"]["security_type"] = json!("ETF");
    assert_eq!(query.parse(&inverse).unwrap()["leverage"], "-2");
    inverse["stock"]["leverage_factor"] = json!("NaN");
    assert!(query.parse(&inverse).is_err());
    assert!(serde_json::from_value::<Query>(
        json!({"kind":"chart","id":id("AAA"),"nextKey":"test"})
    )
    .is_ok());
    assert!(
        serde_json::from_value::<Query>(json!({"kind":"book","id":id("AAA"),"headers":{}}))
            .is_err()
    );
    assert!(serde_json::from_value::<Query>(json!({"kind":"order","id":id("AAA")})).is_err());
    assert_eq!(
        super::super::broker_error(422, &json!({"error":{"code":"ORDERBOOK_UNAVAILABLE"}})).reason,
        "ORDERBOOK_UNAVAILABLE"
    );
}

#[test]
fn market_group_paces_requests_and_honors_retry_after() {
    let mut group = Group::default();
    group.pace().unwrap();
    let first = group.last.unwrap();
    group.pace().unwrap();
    assert!(group.last.unwrap().duration_since(first) >= Duration::from_millis(100));
    assert_eq!(
        super::super::response_error(429, b"{}", Some(5), &mut group.retry),
        LIMITED
    );
    assert_eq!(group.pace(), Err(LIMITED));
    group.retry = group.retry.map(|(at, wait)| (at - wait, wait));
    assert!(group.pace().is_ok());
}
