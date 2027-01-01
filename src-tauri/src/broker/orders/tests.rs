use super::*;
use crate::broker::{broker_error, read_client, response_error};
use std::sync::Arc;
use uuid::Uuid;

fn examples() -> Value {
    serde_json::from_str(include_str!("../../../../docs/examples/order-cases.json")).unwrap()
}
fn access(owner: &Arc<()>) -> Access {
    Access {
        sequence: 2,
        client: read_client().unwrap(),
        owner: Arc::downgrade(owner),
        bearer: Zeroizing::new(Uuid::new_v4().to_string()),
        expires_at: now_ms() + 60000,
    }
}
fn sample(price: &str, quantity: &str) -> Input {
    Input {
        market: "KOSPI".into(),
        symbol: "005930".into(),
        side: Side::Buy,
        quantity: quantity.into(),
        order_type: OrderType::Limit,
        price: price.into(),
        security_type: Some("STOCK".into()),
    }
}
#[test]
fn a03_a04_a06_check_only_fixed_decimal_numeric_body_and_costs() {
    let owner = Arc::new(());
    let a = access(&owner);
    for (idx, price, total) in [
        (0, "82600", "247800"),
        (1, "540.12", "1080.24"),
        (2, "0.3215", "1.2860"),
        (3, "0", "540.12"),
    ] {
        let expected = &examples()["checks"][idx]["wireBody"];
        let usd = idx != 0;
        let mut input = sample(price, &expected["quantity"].to_string());
        if usd {
            input.market = "NASDAQ".into();
            input.symbol = "QQQ".into();
        }
        if idx == 1 {
            input.side = Side::Sell
        }
        if idx == 3 {
            input.order_type = OrderType::Market
        }
        let mut warnings = 0;
        let mut checks = 0;
        let result=a.check_with(input,|_|{warnings+=1;Ok(vec![])},|builder|{
            checks+=1;
            let request=a.request(builder).build().unwrap();
            assert_eq!(request.url().as_str(),format!("{BASE}/check"));
            assert_eq!(request.method(),"POST");
            assert_eq!(request.headers()["account-sequence"], "2");
            assert_eq!(request.headers()[CONTENT_TYPE],"application/json");
            assert!(request.headers().contains_key("authorization"));
            assert!(!request.headers().contains_key("idempotency-key"));
            let raw=request.body().unwrap().as_bytes().unwrap();
            assert_eq!(serde_json::from_slice::<Value>(raw).unwrap(),*expected);
            let unit=if usd {"USD"}else{"KRW"};
            Ok(Zeroizing::new(format!(r#"{{"result":{{"data_at":"2026-12-23T09:45:00+09:00","order_date":"2026-12-23","currency":"{unit}","expected_order_price":{price},"expected_order_amount":{total},"expected_fee":0.0105,"expected_tax":0}}}}"#).into_bytes()))
        }).unwrap();
        assert_eq!((checks, warnings), (1, usize::from(idx != 1)));
        assert_eq!(result["expected_order_amount"], total);
        assert_eq!(result["expected_fee"], "0.0105");
        assert!(result.get("order_id").is_none());
    }
}
#[test]
fn sub_dollar_prices_preserve_precision_and_enforce_dollar_limit() {
    for (price, quantity, value) in [
        ("0.0001", "1000000000", 1),
        ("0.1234", "3", 1234),
        ("0.9999", "1", 9999),
        ("1.00", "1", 10000),
        ("1.01", "1", 10100),
    ] {
        let mut input = sample(price, quantity);
        input.market = "NASDAQ".into();
        input.symbol = "DEMO".into();
        let (_, wire, units, total) = input.body().unwrap();
        assert_eq!(units, value);
        assert_eq!(total, value * quantity.parse::<i128>().unwrap());
        assert!(wire.contains(&format!(r#""price":{price}"#)));
        if price == "0.0001" {
            input.quantity = "1000000001".into();
            assert!(input.body().is_err());
        }
    }
}

#[test]
fn a04_invalid_inputs_and_missing_warnings_never_reach_check() {
    let owner = Arc::new(());
    let a = access(&owner);
    for q in examples()["checks"][4]["inputQuantities"]
        .as_array()
        .unwrap()
    {
        assert_eq!(
            a.check_with(
                sample("82600", q.as_str().unwrap()),
                |_| unreachable!(),
                |_| unreachable!()
            ),
            Err(BAD)
        );
    }
    for p in ["-2", "0", "1.2", "1e2", "82601", "100000001"] {
        assert!(sample(p, "1").body().is_err());
    }
    for p in [
        "0.32156",
        "1.001",
        "1.0000",
        "540.123",
        "1e3",
        "0.0000",
        "100000.01",
    ] {
        let mut us = sample(p, "1");
        us.market = "NASDAQ".into();
        us.symbol = "QQQ".into();
        assert!(us.body().is_err());
    }
    assert_eq!(
        a.check_with(sample("82600", "3"), |_| Err(INVALID), |_| unreachable!()),
        Err(WARNING)
    );
    assert_eq!(
        broker_error(422, &json!({"error":{"code":"ORDER_HOURS_CLOSED"}})).reason,
        "ORDER_HOURS_CLOSED"
    );
    for (code, reason) in [
        ("INVESTOR_EXCHANGE_NOT_INTEGRATED", "ORDER_EXCHANGE"),
        ("ORDER_QUANTITY_LIMIT_EXCEEDED", "ORDER_QUANTITY_LIMIT"),
        ("MARKET_ORDER_NOT_ALLOWED_NOW", "ORDER_MARKET"),
        ("STOCK_RESTRICTED", "ORDER_RESTRICTED"),
        ("LACK_SELLABLE_QUANTITY", "INSUFFICIENT"),
    ] {
        assert_eq!(
            broker_error(422, &json!({"error":{"code":code}})).reason,
            reason
        );
    }
    drop(owner);
    assert_eq!(a.active(), Err(EXPIRED));
}
#[test]
fn a09_a10_cursor_constraints_and_retry_budget() {
    let query = |j: Value| serde_json::from_value::<Query>(j);
    assert!(query(json!({"scope":"OPEN","from":"2026-01-01"})).is_err());
    let q = query(json!({"scope":"OPEN"})).unwrap();
    assert_eq!(q.url().unwrap().query(), Some("scope=OPEN"));
    let closed = |day: &str| {
        query(
            json!({"scope":"CLOSED","from":"2026-01-01","to":day,"cursor":"a+&/=",
        "instrument":{"market":"NYSE","symbol":"BRK.B"}}),
        )
        .unwrap()
        .url()
    };
    assert_eq!(closed("2026-03-31").unwrap().query(),Some("scope=CLOSED&from=2026-01-01&to=2026-03-31&limit=20&cursor=a%2B%26%2F%3D&market=NYSE&symbol=BRK.B"));
    assert!(closed("2026-04-01").is_err());
    for id in ["..", "x/cancel", "x?", "../../", "", "x%2f"] {
        assert!(!valid_order_id(id))
    }
    let mut group = Budget::default();
    for (header, secs) in [(None, 3), (Some(7), 7)] {
        let e = response_error(
            429,
            br#"{"error":{"data":{"retry_after_seconds":3}}}"#,
            header,
            &mut group.retry,
        );
        assert_eq!(e, LIMITED);
        assert_eq!(group.retry.unwrap().1.as_secs(), secs);
        assert_eq!(group.reserve(false), Err(LIMITED));
    }
}
#[test]
fn a12_a18_detail_keeps_fractional_quantities_and_strips_unknowns() {
    let bytes=br#"{"result":{"order_id":"US-20261222-000-0000000005","market":"NASDAQ","symbol":"QQQ","ordered_at":"2026-12-23T01:15:11.000+09:00","side":"SELL","order_action":"NEW_ORDER","status":"FILLED","order_type":"MARKET","order_price":0,"order_quantity":0.000012345678912345,"open_quantity":0,"execution":{"filled_quantity":0.000012345678912345,"filled_price":1,"filled_amount":0.000012345678912345,"filled_at":"2026-12-23T01:15:11.000+09:00"},"account_sequence":1}}"#;
    let row: Record = decode(bytes).unwrap();
    row.validate().unwrap();
    let output = serde_json::to_value(row).unwrap();
    assert_eq!(
        output["execution"]["filled_quantity"],
        "0.000012345678912345"
    );
    assert!(output.get("account_sequence").is_none());
    assert_eq!(
        output["order_quantity"],
        output["execution"]["filled_amount"]
    );
}

#[test]
fn a07_a10_history_yields_to_interactive_reads_across_windows() {
    let mut budget = Budget::default();
    assert_eq!(budget.reserve(true), Ok(Duration::ZERO));
    assert!(budget.reserve(false).unwrap() > Duration::ZERO);
    budget.last = None;
    assert!(budget.reserve(true).unwrap() > Duration::ZERO);
    budget.last_page = None;
    budget.waiting = 1;
    assert!(budget.reserve(true).unwrap() > Duration::ZERO);
    assert_eq!(budget.reserve(false), Ok(Duration::ZERO));
    budget.defer(Instant::now(), Duration::from_secs(30));
    budget.defer(Instant::now(), Duration::from_secs(1));
    assert_eq!(budget.retry.unwrap().1.as_secs(), 30);
    assert_eq!(budget.reserve(true), Err(LIMITED));
    assert_eq!(normalized("82600.00"), "82600");
    assert_eq!(normalized("540.12000"), "540.12");
    assert_eq!(normalized("540.12001"), "540.12001");
}

#[test]
fn official_warrant_warning_includes_last_trading_day() {
    let warning = serde_json::from_value(json!({
        "warning_type": "STOCK_WARRANTS", "end_date":"2026-12-24"
    }))
    .unwrap();
    assert_eq!(
        warning_text(warning),
        "신주인수권증서 · 마지막 거래 가능일 2026-12-24"
    );
    let mut unsupported = sample("100", "1");
    unsupported.symbol = "123456789".into();
    assert!(unsupported.body().is_err());
}

#[test]
fn inconsistent_history_is_kept_for_confirmation() {
    let mut row: Record = decode(br#"{"result":{"order_id":"example","market":"KOSPI","symbol":"005930","ordered_at":"2026-12-23T01:15:11+09:00","side":"BUY","order_action":"NEW_ORDER","status":"FILLED","order_type":"LIMIT","order_quantity":3,"open_quantity":1}}"#).unwrap();
    row.validate().unwrap();
    row.check_status(Some(true));
    assert!(row.uncertain);
    row.open_quantity = Some(Decimal("0.00".into()));
    row.check_status(None);
    assert!(row.uncertain);
    row.status = "PARTIAL_FILLED".into();
    row.execution = Some(serde_json::from_str(r#"{"filled_at":"2026-12-23T01:16:00+09:00","filled_quantity":1,"filled_price":1,"filled_amount":1}"#).unwrap());
    row.check_status(Some(false));
    assert!(!row.uncertain);
    row.check_status(Some(true));
    assert!(row.uncertain);
    for status in ["CANCELED", "EXPIRED", "FILLED"] {
        row.status = status.into();
        row.check_status(Some(false));
        assert!(row.uncertain);
    }
    row.order_quantity = Decimal("1.00".into());
    row.check_status(Some(false));
    assert!(!row.uncertain);
}
