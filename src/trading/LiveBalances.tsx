import { useMemo } from 'react'
import { Icon } from '../shell/Controls'
import { BalanceFrame, columns, Funds } from './Balances'
import { ExchangeRates, type Unit } from './Exchange'
import { SortHeader } from './Watch'
import { koreaDateTime } from './clock'
import { availableDay, evaluate, type LiveSnapshot } from './live'
import { formatAccountNumber, tint, unsorted, type Sort } from './model'

export const liveDefaults = { day: 2, sorts: {} as Record<string, Sort> }
interface Props extends Unit {
  view: LiveSnapshot
  state: typeof liveDefaults
  change: (next: typeof liveDefaults) => void
}

export function LoadingBalances({
  state,
  change,
  count,
  connecting,
  ...unit
}: Omit<Props, 'view'> & { count: number | null; connecting: boolean }) {
  const placeholder = <span className="balance-placeholder" aria-hidden="true" />
  const funds = (
    <Funds krwCash={placeholder} dollarValue={placeholder} deposit={placeholder} converted={unit.converted} />
  )
  return (
    <BalanceFrame
      {...unit}
      day={state.day}
      selectDay={(day) => change({ ...state, day })}
      hasThirdDay={state.day === 3}
      rates={
        <span role="status" className="balance-loading">
          {connecting ? '조회 연결 확인 중' : '잔고와 환율을 불러오고 있어요'}
        </span>
      }
      values={[placeholder, placeholder, placeholder]}
      funds={funds}
    >
      {Array.from({ length: count ?? 1 }, (_, i) => (
        <section className="sheet positions live-positions" aria-hidden="true" key={i}>
          <div className="row panel-head">
            <h2>
              <Icon name="wallet" />
              {placeholder}
            </h2>
            {funds}
          </div>
          <div className="holding-row labels">
            {columns.map(([key, label]) => (
              <span key={key}>{label}</span>
            ))}
          </div>
          {[0, 1].map((index) => (
            <div className="holding-row" key={index}>
              {columns.map(([key]) => (
                <span key={key}>{placeholder}</span>
              ))}
            </div>
          ))}
        </section>
      ))}
    </BalanceFrame>
  )
}

export function LiveBalances({ view, state, change, ...unit }: Props) {
  const day = availableDay(view, state.day)
  const summary = useMemo(() => evaluate(view, day, unit.converted), [view, day, unit.converted])
  if (!view.accounts.length)
    return (
      <div className="blank">
        <Icon name="wallet" size={38} />
        <h1>조회 가능한 계좌가 없습니다</h1>
      </div>
    )
  const reference = view.accounts.find((a) => a.isOpenapiOrderable)
  return (
    <BalanceFrame
      {...unit}
      day={day}
      selectDay={(day) => change({ ...state, day })}
      hasThirdDay={availableDay(view, 3) === 3}
      rates={
        <ExchangeRates
          base={summary.base}
          account={reference}
          accounts={view.accounts}
          receivedAt={koreaDateTime(Date.parse(view.receivedAt))}
        />
      }
      values={summary.values}
      funds={<Funds {...summary.funds} />}
    >
      {summary.unpriced > 0 && (
        <p className="unpriced">
          평가 금액이 없는 {summary.unpriced}개 종목은 잔고 평가 금액에서 제외했어요.
        </p>
      )}
      {summary.accounts.map(({ account, funds, sorted }) => {
        const key = account.accountRef
        const sort = state.sorts[key] ?? unsorted
        return (
          <section className="sheet positions live-positions" key={key} aria-label={account.name}>
            <div className="row panel-head">
              <h2>
                <Icon name="wallet" />
                {account.name}
                <span className="account-number">{formatAccountNumber(account.accountNumber)}</span>
              </h2>
              <Funds {...funds} />
            </div>
            {account.positions.length === 0 ? (
              <p className="empty">보유 종목이 없습니다</p>
            ) : (
              <>
                <div className="holding-row labels">
                  <SortHeader
                    columns={columns}
                    sort={sort}
                    change={(next) => change({ ...state, sorts: { ...state.sorts, [key]: next } })}
                  />
                </div>
                {sorted(sort).map((r) => (
                  <div className="holding-row" key={r.p.market + ':' + r.p.symbol}>
                    <b>
                      <span className="badge" aria-hidden="true">
                        {r.p.name[0]}
                      </span>
                      <span title={r.p.name}>
                        {r.p.name}
                        <small>
                          {r.p.market} · {r.p.symbol}
                          {r.p.tradeStatus === 'INVALID' &&
                            (r.p.lastPrice === null ? ' · 평가 불가' : ' · 마지막 종가')}
                        </small>
                      </span>
                    </b>
                    <span>{r.quantity}</span>
                    <span>{r.average}</span>
                    <span>{r.price}</span>
                    <b>{r.value}</b>
                    <span className={tint(r.profit)}>{r.pnl}</span>
                    <b className={tint(r.change ?? 0n)}>{r.percent}</b>
                  </div>
                ))}
              </>
            )}
          </section>
        )
      })}
    </BalanceFrame>
  )
}
