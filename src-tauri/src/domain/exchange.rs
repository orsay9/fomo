use super::{hundredths, Account, ExchangeRates};
use serde::Deserialize;

// 적용환율 조회의 두 응답을 요청한 계좌에 연결한다. 응답 자체에는 순번이 없다.
#[derive(Deserialize)]
struct Sample {
    sequence: u32,
    buy: Option<Response>,
    sell: Option<Response>,
}

#[derive(Deserialize)]
struct Response {
    result: AppliedQuote,
}

#[derive(Deserialize)]
pub(crate) struct AppliedQuote {
    sell_currency: String,
    buy_currency: String,
    applied_rate: String,
}

impl AppliedQuote {
    pub(crate) fn won_per_dollar(&self, sell: &str, buy: &str) -> Option<String> {
        if self.sell_currency != sell || self.buy_currency != buy {
            return None;
        }
        let rate = &self.applied_rate;
        let hundredths = match (sell, buy) {
            ("KRW", "USD") => {
                // 1원당 달러를 10^-10 단위로 받아 역수의 소수 둘째 자리에서만 반올림한다.
                if rate.split_once('.')?.1.len() != 10 {
                    return None;
                }
                let scaled = super::scaled(rate, 10)?;
                (1_000_000_000_000 + scaled / 2).checked_div(scaled)?
            }
            ("USD", "KRW") => hundredths(rate)?,
            _ => return None,
        };
        (hundredths > 0).then(|| format!("{}.{:02}", hundredths / 100, hundredths % 100))
    }
}

fn quote_pair(sample: &Sample) -> Option<(String, String)> {
    applied_pair(&sample.buy.as_ref()?.result, &sample.sell.as_ref()?.result)
}

pub(crate) fn applied_pair(buy: &AppliedQuote, sell: &AppliedQuote) -> Option<(String, String)> {
    let buy = buy.won_per_dollar("KRW", "USD")?;
    let sell = sell.won_per_dollar("USD", "KRW")?;
    (hundredths(&buy)? >= hundredths(&sell)?).then_some((buy, sell))
}

fn match_rates(account: &Account, samples: &[Sample]) -> Vec<ExchangeRates> {
    account
        .portfolios
        .iter()
        .map(|a| {
            let mut rates = a.rates.clone();
            let quote = samples
                .iter()
                .find(|s| rates.is_openapi_orderable && s.sequence == rates.account_sequence)
                .and_then(quote_pair);
            // 한쪽 조회가 실패하면 이전 값이나 다른 계좌의 환율을 섞지 않는다.
            (rates.buy_rate, rates.sell_rate) = quote.unzip();
            rates
        })
        .collect()
}

pub(super) fn mock_rates(account: &Account) -> Option<Vec<ExchangeRates>> {
    let samples: Vec<Sample> =
        serde_json::from_str(include_str!("../../../fixtures/exchange.json")).ok()?;
    Some(match_rates(account, &samples))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_quote_uses_base_only_for_affected_account() {
        let mut account: Account = serde_json::from_str(super::super::DEMO).unwrap();
        let mut samples: Vec<Sample> =
            serde_json::from_str(include_str!("../../../fixtures/exchange.json")).unwrap();
        samples[0].buy = None;
        let rates = match_rates(&account, &samples);
        for (a, rates) in account.portfolios.iter_mut().zip(rates) {
            a.rates = rates;
        }
        let first = &account.portfolios[0].rates;
        assert!(
            first.is_openapi_orderable && first.buy_rate.is_none() && first.sell_rate.is_none()
        );
        assert_eq!(
            account.portfolios[1].rates.sell_rate.as_deref(),
            Some("1398.80")
        );
        assert_eq!(
            super::super::evaluate(account).unwrap().summary.cash,
            (4738400 + 1190425 + 756751).to_string()
        );
    }

    #[test]
    fn non_orderable_account_uses_no_applied_endpoint() {
        let mut account: Account = serde_json::from_str(super::super::DEMO).unwrap();
        let first = &mut account.portfolios[0].rates;
        first.account_sequence = 9;
        first.is_openapi_orderable = false;
        first.buy_rate = None;
        first.sell_rate = None;
        let rates = mock_rates(&account).unwrap();
        assert!(rates[0].buy_rate.is_none() && rates[0].sell_rate.is_none());
        assert_eq!(rates[1].sell_rate.as_deref(), Some("1398.80"));
        assert!(super::super::evaluate(account).is_some());
    }

    #[test]
    fn verifies_applied_rate_units_and_directions() {
        let mut quote = AppliedQuote {
            sell_currency: "KRW".into(),
            buy_currency: "USD".into(),
            applied_rate: "0.0006821282".into(),
        };
        assert_eq!(
            quote.won_per_dollar("KRW", "USD").as_deref(),
            Some("1466.00")
        );
        assert!(quote.won_per_dollar("USD", "KRW").is_none());
        for invalid in ["0.0000000000", "0.01", "-1.0000000000", "0.00068212820"] {
            quote.applied_rate = invalid.into();
            assert!(quote.won_per_dollar("KRW", "USD").is_none());
        }
    }
}
