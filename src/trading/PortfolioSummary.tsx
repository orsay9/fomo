import { Icon } from '../shell/Controls'
import { InfoTip } from './InfoTip'
import type { evaluate } from './live'
import { tint } from './model'
import { terms } from './terms'
import { countries, regions } from './allocation'

export type Summary = ReturnType<typeof evaluate>['funds']

function DepositDetails({ data }: { data: Summary }) {
  return (
    <InfoTip label="일자별 추정예수금" autoFlip>
      <strong>일자별 추정예수금</strong>
      <div className="deposit-head">
        <span>기준</span>
        <span>한국</span>
        <span>미국</span>
        <span>추정예수금</span>
      </div>
      {data.daily.map((day, i) => (
        <div key={i} className={'daily-deposit' + (day.lowest ? ' minimum' : '')}>
          <span>D+{i}</span>
          <small>{day.korea}</small>
          <small>{day.usa}</small>
          <b>{day.amount}</b>
        </div>
      ))}
      <p>
        결제일까지의 최솟값입니다. 먼저 결제가 끝난 통화는 마지막 잔액을 반영해요. 실제 출금 가능 금액과 다를
        수 있어요.
      </p>
    </InfoTip>
  )
}

export function PortfolioSummary({
  data,
  converted,
  detailed = false,
}: {
  data?: Summary
  converted: boolean
  detailed?: boolean
}) {
  const placeholder = <span className="balance-placeholder" aria-hidden="true" />
  const total = data?.breakdown.all
  return (
    <div className="asset-summary">
      <div className="valuation">
        <div className="metric-label">
          <Icon name="trend" size={16} />
          잔고 {terms.valuation}
        </div>
        <strong className="figure">{total?.valuation ?? placeholder}</strong>
        <div className={'performance' + (detailed ? ' detailed' : '')}>
          {detailed && (
            <div className="capital">
              <span className="detail-label">{terms.investment}</span>
              <b>{total?.investment ?? placeholder}</b>
            </div>
          )}
          <div className="profit-pair">
            <span className="detail-label">{terms.unrealized}</span>
            <b className={'profit ' + tint(total?.direction ?? 0n)}>
              {total ? total.gain + (total.percent === '—' ? '' : ' (' + total.percent + ')') : placeholder}
            </b>
          </div>
        </div>
      </div>
      <div className="estimate">
        <div className="metric-label">
          <Icon name="wallet" size={16} />
          추정예수금
          {data && <DepositDetails data={data} />}
        </div>
        <strong className="figure">{data?.deposit ?? placeholder}</strong>
        <span className="detail-label">보유 현금</span>
        <div className="cash cash-values">
          <div className="cash-unit">
            <span>원화</span>
            <b>{data?.krwCash ?? placeholder}</b>
          </div>
          <div className="cash-unit dollars">
            <span>{converted ? '달러 환산' : '달러'}</span>
            <b>{data?.dollarValue ?? placeholder}</b>
          </div>
        </div>
      </div>
    </div>
  )
}

export function CountryDetails({ data }: { data: Summary }) {
  if (!data.breakdown.all.count) return null
  return (
    <div className="countries">
      <table aria-label="국가별 투자 현황">
        <thead>
          <tr>
            <th scope="col">시장</th>
            <th scope="col">{terms.investment}</th>
            <th scope="col">{terms.valuation}</th>
            <th scope="col">{terms.unrealized}</th>
            <th scope="col">{terms.returnRate}</th>
          </tr>
        </thead>
        <tbody>
          {countries.map((region) => {
            const r = data.breakdown[region]
            return (
              <tr key={r.scope} data-region={r.scope}>
                <th scope="row">{regions[region]}</th>
                <td>{r.investment}</td>
                <td>{r.valuation}</td>
                <td className={tint(r.direction)}>{r.gain}</td>
                <td className={tint(r.direction)}>{r.percent}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
