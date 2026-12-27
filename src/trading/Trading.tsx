import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { WorkspaceProps } from '../shell/AppShell'
import { unwatch, watch } from '../desktop'
import { requestSnapshot, watchFailed } from './account'
import { Icon } from '../shell/Controls'
import { useAuthentication } from './Authentication'
import { LiveBalancePage, liveDefaults } from './LiveBalances'
import { accountInterval, useLiveAccounts } from './useLiveAccounts'
import { Credits } from './DailyChart'
import { Traces } from './History'
import { Watchlist, watchDefaults } from './Watch'
import { Balances, balanceDefaults } from './Balances'
import { usePortfolios } from './simulation'
import { seed, traceCapacity } from './trace'
import { tradingCatalog, hundredths, referenceAccount, type Snapshot } from './model'
import { fixedPages } from './terms'
import { useTradingTabs } from './useTradingTabs'
import { TradingHeader } from './TradingHeader'
import { StockPage } from './StockPage'

type Props = WorkspaceProps & {
  account: Snapshot & { receivedAt: number }
  refresh: number
  message: string
  retry: boolean
  loading: boolean
}
export function Trading(props: Props) {
  const { account, active, workspaceId, menuRef, toolbar, refresh, message, retry, loading } = props
  const { items, catalog } = useMemo(() => tradingCatalog(account.instruments), [account.instruments])
  const accounts = usePortfolios(account.portfolios)
  const fx = hundredths(account.baseRate),
    time = account.dataAt.slice(11, 19)
  const navigation = useTradingTabs(catalog, props)
  const { page, tab, item, manager, go, update, cache } = navigation
  const [filters, filter] = useState(watchDefaults)
  const [balances, balance] = useState(balanceDefaults)
  const [liveState, changeLive] = useState(liveDefaults)
  const auth = useAuthentication()
  const realAccounts = page === 'accounts' && auth.registered !== false
  const live = useLiveAccounts(active && page === 'accounts', auth.session, auth.sync)
  const failed = realAccounts ? !!live.error : retry
  const received = realAccounts ? live.receivedAt : account.receivedAt
  const [converted, toggle] = useState(false)
  const [chartLoading, setChartLoading] = useState(false)
  const [traces, showTraces] = useState(false)
  const cancelRefresh = useRef<(() => void) | undefined>(undefined)
  const reload = () => {
    if (realAccounts) return live.enabled ? live.refresh() : undefined
    cancelRefresh.current = requestSnapshot(workspaceId)
  }
  useLayoutEffect(
    () => () => {
      cancelRefresh.current?.()
    },
    [page, tab?.index],
  )
  const book = active ? item?.id : undefined
  const subscribe = useEffectEvent(() =>
    watch(workspaceId, account.instruments, book ? catalog[book].raw : undefined),
  )
  useEffect(() => {
    let disposed = false
    void subscribe().catch(() => {
      if (!disposed) watchFailed()
    })
    return () => {
      disposed = true
    }
  }, [workspaceId, book, refresh])
  useEffect(
    () => () => {
      void unwatch(workspaceId).catch(() => {})
    },
    [workspaceId],
  )
  // 환율 갱신만으로 주문 가능 값 조회 기록을 추가하지 않는다.
  const selectedAccount = tab && accounts[tab.index]
  const latestOrder = selectedAccount?.orders[0]?.id
  const log = useEffectEvent(() => {
    seed(account.portfolios, catalog)
    if (selectedAccount && item) traceCapacity(selectedAccount, item, time)
  })
  useEffect(() => {
    if (active) log()
  }, [active, page, selectedAccount?.accountSequence, latestOrder, refresh])
  const busy = realAccounts
    ? live.enabled
      ? live.busy
      : auth.registered === undefined
    : loading || (!!item && chartLoading)
  const locked = realAccounts && !live.enabled
  useImperativeHandle(menuRef, () => ({
    closeTab: tab ? () => manager.ask(tab.id) : undefined,
    refresh: busy || locked ? undefined : reload,
  }))
  if (!active) return null
  const traceButton = (
    <button className="log-toggle" data-action="traces" onClick={() => showTraces(true)}>
      <Icon name="log" size={15} />
      API 트레이스
    </button>
  )
  return (
    <>
      <TradingHeader
        {...{ toolbar, navigation, catalog, items, realAccounts, busy, locked, failed, received, reload }}
        intervalMs={realAccounts ? accountInterval : account.pollIntervalMs}
        nextAt={
          realAccounts
            ? live.nextAt
            : loading || retry
              ? undefined
              : account.receivedAt + account.nextPollInMs
        }
      />
      <main key={page}>
        {page === 'home' && (
          <div className="blank">
            <Icon name={fixedPages.home.icon} size={42} />
            <h1>{fixedPages.home.title}</h1>
          </div>
        )}
        {page === 'watch' && (
          <Watchlist
            {...{ catalog, fx, go, converted, toggle }}
            account={referenceAccount(accounts)}
            state={filters}
            change={filter}
          />
        )}
        {page === 'accounts' &&
          (realAccounts ? (
            <LiveBalancePage {...{ live, converted, toggle }} state={liveState} change={changeLive} />
          ) : (
            <Balances
              {...{ catalog, fx, go, converted, toggle, accounts }}
              state={balances}
              change={balance}
            />
          ))}
        {tab && item && (
          <StockPage
            {...{ tab, cache, accounts, fx, time, refresh, update, converted, toggle }}
            s={item}
            onLoading={setChartLoading}
            interrupted={!!message}
          />
        )}
      </main>
      {realAccounts ? (
        <footer className="live-footer">
          <span>
            {live.enabled && <i />}
            카카오페이증권 · {live.enabled ? '조회 전용' : busy ? '연결 확인 중' : '미연결'}
          </span>
          {live.error ? (
            <span role="alert">
              {live.error}
              {live.view && ' 마지막 조회 결과를 표시합니다.'}
            </span>
          ) : (
            <span className="notice">시세와 주문은 모의 화면에서만 제공됩니다</span>
          )}
          {traceButton}
        </footer>
      ) : (
        <footer>
          <span>
            <i />
            모의 시세
          </span>
          <span>{account.dataAt.slice(0, 10).replaceAll('-', '.')} 기준</span>
          {message ? (
            <span role={retry ? 'alert' : 'status'}>{message}</span>
          ) : (
            <span className="notice">실제 주문은 전송되지 않습니다</span>
          )}
          {traceButton}
          <Credits />
        </footer>
      )}
      {traces && (
        <Traces
          key={auth.session?.issuedAt}
          issuedAt={auth.session?.issuedAt}
          initialLive={realAccounts}
          close={() => showTraces(false)}
        />
      )}
    </>
  )
}
