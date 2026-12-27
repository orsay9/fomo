use super::hundredths;
use serde::Deserialize;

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

pub(crate) fn applied_pair(buy: &AppliedQuote, sell: &AppliedQuote) -> Option<(String, String)> {
    let buy = buy.won_per_dollar("KRW", "USD")?;
    let sell = sell.won_per_dollar("USD", "KRW")?;
    (hundredths(&buy)? >= hundredths(&sell)?).then_some((buy, sell))
}

#[cfg(test)]
mod tests {
    use super::*;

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
