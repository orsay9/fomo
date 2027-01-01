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
import { PortfolioSummary, CountryDetails, type Summary } from './PortfolioSummary'
import { Home, type HomeControls } from './Home'

export const liveDefaults = { sorts: {} as Record<string, Sort> }
interface Props extends Unit {
  openStock: (info: InstrumentInfo, account?: string) => void
  view: LiveSnapshot
  summary: ReturnType<typeof evaluate>
  state: typeof liveDefaults
  change: (next: typeof liveDefaults) => void
}

type LivePageProps = Omit<Props, 'view' | 'summary'> & {
  live: ReturnType<typeof useLiveAccounts>
  home?: HomeControls
  openHistory: () => void
}

export function LiveBalancePage({ live, home, openHistory, ...props }: LivePageProps) {
  const auth = useAuthentication()
  const summary = useMemo(
    () => live.view && evaluate(live.view, props.converted, auth.instruments.directory),
    [live.view, props.converted, auth.instruments.directory],
  )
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
  if (!summary && live.error)
    return (
      <div className="blank">
        <Icon name="wallet" size={38} />
        <h1>실계좌 조회 실패</h1>
        <button className="return" onClick={live.refresh} disabled={live.busy}>
          잔고 다시 조회
        </button>
      </div>
    )
  if (live.view && !live.view.accounts.length)
    return (
      <div className="blank">
        <Icon name="wallet" size={38} />
        <h1>조회 가능한 계좌가 없습니다</h1>
      </div>
    )
  if (home)
    return (
      <Home
        {...home}
        openStock={props.openStock}
        actions={
          <button className="history-link" onClick={openHistory}>
            <Icon name="history" size={16} />
            주문내역
          </button>
        }
        summary={summary}
        converted={props.converted}
        toggle={props.toggle}
      />
    )
  if (live.view && summary) return <LiveBalances view={live.view} summary={summary} {...props} />
  return <LoadingBalances connecting={!live.enabled} count={auth.session?.accountCount ?? null} {...props} />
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
        <PortfolioSummary detailed data={data} converted={unit.converted} />
        {data && <CountryDetails data={data} />}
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
}: Omit<Props, 'view' | 'summary'> & { count: number | null; connecting: boolean }) {
  return (
    <AssetFrame
      converted={converted}
      toggle={toggle}
      rates={
        <span role="status" className="balance-loading">
          {connecting ? '조회·거래 연결 확인 중' : '잔고와 환율을 불러오고 있어요'}
        </span>
      }
    >
      {Array.from({ length: count ?? 1 }, (_, i) => (
        <AccountPanel key={i} funds={<PortfolioSummary detailed converted={converted} />}>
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

function LiveBalances({ view, summary, state, change, openStock, ...unit }: Props) {
  return (
    <AssetFrame
      {...unit}
      data={summary.funds}
      rates={
        <ExchangeRates
          base={summary.base}
          account={summary.reference}
          accounts={view.accounts}
          receivedAt={koreaDateTime(Date.parse(view.receivedAt))}
        />
      }
    >
      {summary.unpriced > 0 && (
        <p className="unpriced">
          시세가 없는 잔고 {summary.unpriced}건은 투자 금액에만 포함하고 평가 금액과 손익 계산에서 제외했어요.
        </p>
      )}
      {summary.accounts.map(({ account, funds, sorted }) => {
        const key = account.accountRef
        const sort = state.sorts[key] ?? unsorted
        return (
          <AccountPanel
            key={key}
            name={account.name}
            accountNumber={account.accountNumber}
            details={<CountryDetails data={funds} />}
            funds={<PortfolioSummary detailed data={funds} converted={unit.converted} />}
          >
            {account.positions.length > 0 && (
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
                    <button
                      className="holding-link"
                      data-action="holding"
                      onClick={() => openStock(r.info, key)}
                    >
                      <InstrumentLabel info={r.info} layout="holding" status={r.status} />
                    </button>
                    <span>{r.quantity}</span>
                    <span>{r.average}</span>
                    <span>{r.price}</span>
                    <span>{r.investment}</span>
                    <b>{r.value}</b>
                    <span className={tint(r.gain ?? 0n)}>{r.profit}</span>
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
