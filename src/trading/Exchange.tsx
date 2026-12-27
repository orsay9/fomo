import { Icon } from '../shell/Controls'
import { exchange, type MarketRates } from './quotes'
import { koreaDateTime } from './clock'
import { InfoTip } from './InfoTip'
import { money, signed, won, hundredths, rateLabel, type Account, type Security } from './model'
import { terms } from './terms'

export interface Unit {
  converted: boolean
  toggle: (v: boolean) => void
}
export function CurrencySwitch({ converted, toggle }: Unit) {
  return (
    <button
      className="unit-switch"
      aria-label="원화환산"
      aria-pressed={converted}
      title={converted ? '종목 통화로 보기' : '원화로 환산하기'}
      onClick={() => toggle(!converted)}
    >
      $ <Icon name="arrow" size={16} /> ₩
    </button>
  )
}

export function displayAmount(n: bigint, s: Security, applied: bigint, converted: boolean, profit = false) {
  const format = profit ? signed : money
  return s.us && converted ? format(won(n, applied)) : format(n, s)
}

type RateAccount = Pick<Account, 'name' | 'isOpenapiOrderable' | 'buyRate' | 'sellRate'>

function quote(account?: RateAccount) {
  if (!account?.isOpenapiOrderable || !account.buyRate || !account.sellRate) return null
  return [account.buyRate, account.sellRate].map((rate) => rateLabel(hundredths(rate)))
}

interface RateProps {
  base: bigint
  account?: RateAccount
  accounts?: RateAccount[]
  receivedAt?: string
}

export function ExchangeRates({ base, account, accounts = [], receivedAt }: RateProps) {
  const current = quote(account)
  const rows = accounts.map((a) => ({ account: a, rates: quote(a) }))
  const compare = rows.some(({ rates }) => rates?.[0] !== current?.[0] || rates?.[1] !== current?.[1])
  return (
    <div className="exchange-rates" role="group" aria-label="달러 환율">
      <div className="base-rate">
        <div className="rate-label">
          {terms.baseRate}
          <InfoTip label="환율 안내">
            <strong>{terms.baseRate}</strong>서울외국환중개 매매기준율입니다.
            {receivedAt && <div>고시 수신 {receivedAt}</div>}
            <strong className="fx-help">
              {terms.appliedRate}
              {account && (
                <small>
                  {account.name}
                  {accounts.length > 0 && ' 기준'}
                </small>
              )}
            </strong>
            달러를 살 때와 팔 때의 예상 환율입니다.
            <br />
            실제 환전 시 달라질 수 있습니다.
            {compare && (
              <>
                <table className="rate-compare" aria-label="계좌별 적용환율">
                  <thead>
                    <tr>
                      <th scope="col">계좌</th>
                      <th scope="col">달러 매수</th>
                      <th scope="col">달러 매도</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ account: a, rates }) => (
                      <tr key={a.name}>
                        <th scope="row">{a.name}</th>
                        {rates ? (
                          <>
                            <td>{rates[0]}</td>
                            <td>{rates[1]}</td>
                          </>
                        ) : (
                          <td colSpan={2}>조회 불가 · 고시환율 기준</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>원화환산에는 각 계좌의 달러 매도 환율을 사용합니다.</p>
              </>
            )}
          </InfoTip>
        </div>
        <b>{rateLabel(base)}</b>
      </div>
      <div className={account ? 'fx-pair' : 'fx-missing'} role="group" aria-label={terms.appliedRate}>
        <div className="rate-label">달러 매수</div>
        <div className="rate-label">달러 매도</div>
        {current ? (
          <>
            <b>{current[0]}</b>
            <b>{current[1]}</b>
          </>
        ) : (
          <span>조회 불가 · 고시환율 기준</span>
        )}
      </div>
    </div>
  )
}

export function MarketExchange({ rates }: { rates: MarketRates }) {
  const account = {
    name: '대표 주식계좌',
    isOpenapiOrderable: true,
    buyRate: rates.buyRate,
    sellRate: rates.sellRate,
  }
  return (
    <ExchangeRates
      base={exchange(rates.baseRate).display}
      account={account}
      receivedAt={koreaDateTime(Date.parse(rates.receivedAt))}
    />
  )
}
