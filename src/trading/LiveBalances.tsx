import { useMemo } from 'react'
import { Icon } from '../shell/Controls'
import { InstrumentLabel } from './InstrumentLabel'
import { useAuthentication } from './Authentication'
import type { useLiveAccounts } from './useLiveAccounts'
import { AccountPanel, BalanceFrame, columns, Funds } from './Balances'
import { ExchangeRates, type Unit } from './Exchange'
import { SortHeader } from './Watch'
import { koreaDateTime } from './clock'
import { availableDay, evaluate, type LiveSnapshot } from './live'
import { tint, unsorted, type Sort } from './model'

export const liveDefaults = { day: 2, sorts: {} as Record<string, Sort> }
interface Props extends Unit {
  view: LiveSnapshot
  state: typeof liveDefaults
  change: (next: typeof liveDefaults) => void
}

type LivePageProps = Omit<Props, 'view'> & { live: ReturnType<typeof useLiveAccounts> }

export function LiveBalancePage({ live, ...props }: LivePageProps) {
  const auth = useAuthentication()
  if (!live.enabled && auth.registered !== undefined)
    return (
      <div className="blank">
        <Icon name="key" size={38} />
        <h1>
          {auth.problem?.reason === 'EXPIRED_TOKEN'
            ? '실계좌 조회가 종료되었습니다'
            : '실계좌 연결이 필요합니다'}
        </h1>
        <button className="return" onClick={() => auth.show(true)}>
          인증 창 열기
        </button>
      </div>
    )
  if (live.view) return <LiveBalances view={live.view} {...props} />
  if (live.error)
    return (
      <div className="blank">
        <Icon name="wallet" size={38} />
        <h1>실계좌 조회 실패</h1>
        <button className="return" onClick={live.refresh} disabled={live.busy}>
          잔고 다시 조회
        </button>
      </div>
    )
  return <LoadingBalances connecting={!live.enabled} count={auth.session?.accountCount ?? null} {...props} />
}

function LoadingBalances({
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
        <AccountPanel key={i} live funds={funds}>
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
        </AccountPanel>
      ))}
    </BalanceFrame>
  )
}

function LiveBalances({ view, state, change, ...unit }: Props) {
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
          <AccountPanel
            key={key}
            live
            name={account.name}
            accountNumber={account.accountNumber}
            funds={<Funds {...funds} />}
          >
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
                  <div className="holding-row" key={r.info.key}>
                    <InstrumentLabel info={r.info} layout="holding" status={r.status} />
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
          </AccountPanel>
        )
      })}
    </BalanceFrame>
  )
}
