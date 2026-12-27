import { useMemo, type ReactNode } from 'react'
import { Icon } from '../shell/Controls'
import { InstrumentLabel } from './InstrumentLabel'
import { useAuthentication } from './Authentication'
import type { useLiveAccounts } from './useLiveAccounts'
import { AccountPanel, columns } from './Balances'
import { CurrencySwitch, ExchangeRates, type Unit } from './Exchange'
import { SortHeader } from './Watch'
import { koreaDateTime } from './clock'
import { evaluate, type LiveSnapshot } from './live'
import { tint, unsorted, type Sort, type InstrumentInfo } from './model'

import { fixedPages, terms } from './terms'
import { InfoTip } from './InfoTip'
export const liveDefaults = { sorts: {} as Record<string, Sort> }
interface Props extends Unit {
  openStock: (info: InstrumentInfo) => void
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

type Summary = ReturnType<typeof evaluate>['funds']
function AssetSummary({ data, converted }: { data?: Summary; converted: boolean }) {
  const placeholder = <span className="balance-placeholder" aria-hidden="true" />
  return (
    <div className="asset-summary">
      <div className="valuation">
        <span>잔고 {terms.valuation}</span>
        <strong>{data?.valuation ?? placeholder}</strong>
      </div>
      <div className="estimate">
        <div>
          추정예수금
          {data && (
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
                결제일까지의 최솟값입니다. 먼저 결제가 끝난 통화는 마지막 잔액을 반영해요. 실제 출금 가능
                금액과 다를 수 있어요.
              </p>
            </InfoTip>
          )}
        </div>
        <strong>{data?.deposit ?? placeholder}</strong>
      </div>
      <div className="funds breakdown">
        <div className="cash">
          <span>보유 현금</span>
          <div className="cash-unit">
            <span>원화</span>
            <b>{data?.krwCash ?? placeholder}</b>
          </div>
          <div className="cash-unit dollars">
            <span>{converted ? '달러 환산' : '달러'}</span>
            <b>{data?.dollarValue ?? placeholder}</b>
          </div>
        </div>
        <div className="countries">
          <span>잔고 평가</span>
          <div>
            <span>한국</span>
            <b>{data?.domestic ?? placeholder}</b>
          </div>
          <div>
            <span>미국</span>
            <b>{data?.overseas ?? placeholder}</b>
          </div>
        </div>
      </div>
    </div>
  )
}
function AssetFrame({
  rates,
  data,
  children,
  ...unit
}: Unit & { rates: ReactNode; data?: Summary; children: ReactNode }) {
  return (
    <div className="page accounts-page">
      <div className="page-title">
        <h1>{fixedPages.accounts.title}</h1>
        {rates}
        <div className="row">
          <CurrencySwitch {...unit} />
        </div>
      </div>
      <section className="sheet account-overview">
        <AssetSummary data={data} converted={unit.converted} />
      </section>
      <h2 className="balances-heading">{terms.byAccount}</h2>
      {children}
    </div>
  )
}
function LoadingBalances({
  count,
  connecting,
  converted,
  toggle,
}: Omit<Props, 'view'> & { count: number | null; connecting: boolean }) {
  return (
    <AssetFrame
      converted={converted}
      toggle={toggle}
      rates={
        <span role="status" className="balance-loading">
          {connecting ? '조회 연결 확인 중' : '잔고와 환율을 불러오고 있어요'}
        </span>
      }
    >
      {Array.from({ length: count ?? 1 }, (_, i) => (
        <AccountPanel key={i} live funds={<AssetSummary converted={converted} />}>
          <div className="holding-row labels">
            {columns.map(([key, label]) => (
              <span key={key}>{label}</span>
            ))}
          </div>
          {[0, 1].map((index) => (
            <div className="holding-row" key={index}>
              {columns.map(([key]) => (
                <span key={key}>
                  <span className="balance-placeholder" aria-hidden="true" />
                </span>
              ))}
            </div>
          ))}
        </AccountPanel>
      ))}
    </AssetFrame>
  )
}

function LiveBalances({ view, state, change, openStock, ...unit }: Props) {
  const summary = useMemo(() => evaluate(view, unit.converted), [view, unit.converted])
  if (!view.accounts.length)
    return (
      <div className="blank">
        <Icon name="wallet" size={38} />
        <h1>조회 가능한 계좌가 없습니다</h1>
      </div>
    )
  const reference = view.accounts.find((a) => a.isOpenapiOrderable)
  return (
    <AssetFrame
      {...unit}
      data={summary.funds}
      rates={
        <ExchangeRates
          base={summary.base}
          account={reference}
          accounts={view.accounts}
          receivedAt={koreaDateTime(Date.parse(view.receivedAt))}
        />
      }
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
            funds={<AssetSummary data={funds} converted={unit.converted} />}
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
                    <button className="holding-link" data-action="holding" onClick={() => openStock(r.info)}>
                      <InstrumentLabel info={r.info} layout="holding" status={r.status} />
                    </button>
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
    </AssetFrame>
  )
}
