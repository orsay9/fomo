// 이전 모의 주문 화면은 회귀 테스트에서만 마운트한다.
import {
  useCallback,
  useSyncExternalStore,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { WorkspaceProps } from '../src/shell/AppShell'
import { unwatch, watch } from '../src/desktop'
import { requestSnapshot, watchFailed, getState, subscribe } from '../src/trading/account'
import { Icon } from '../src/shell/Controls'
import { Credits } from '../src/trading/DailyChart'
import { Traces } from '../src/trading/History'
import { Watchlist, watchDefaults } from '../src/trading/Watch'
import { Balances, balanceDefaults } from '../src/trading/Balances'
import { usePortfolios } from '../src/trading/simulation'
import { seed, traceCapacity } from '../src/trading/trace'
import { tradingCatalog, hundredths, referenceAccount, type Snapshot } from '../src/trading/model'
import { fixedPages } from '../src/trading/terms'
import { useTradingTabs } from '../src/trading/useTradingTabs'
import { TradingHeader } from '../src/trading/TradingHeader'
import { StockPage } from '../src/trading/StockPage'

export function TradingWorkspace(props: WorkspaceProps) {
  const connect = useCallback(
    (notify: () => void) => subscribe(props.workspaceId, notify),
    [props.workspaceId],
  )
  const { account, status, refresh } = useSyncExternalStore(connect, getState)
  const message =
    status === 'failed'
      ? '모의 계좌를 불러올 수 없습니다.'
      : status === 'delayed'
        ? '모의 시세 조회가 지연되고 있습니다.'
        : status === 'loading'
          ? '모의 계좌를 불러오는 중입니다.'
          : ''
  const retry = status === 'delayed' || status === 'failed'
  const reload = () => requestSnapshot(props.workspaceId)
  useImperativeHandle(account ? null : props.menuRef, () => ({ refresh: retry ? reload : undefined }))
  if (account)
    return (
      <Trading
        {...props}
        account={account}
        refresh={refresh}
        message={message}
        retry={retry}
        loading={status === 'loading'}
      />
    )
  return (
    <main className="center">
      <div role={retry ? 'alert' : 'status'}>{message}</div>
      {retry && (
        <button className="retry-button" onClick={reload}>
          다시 시도
        </button>
      )}
    </main>
  )
}

type Props = WorkspaceProps & {
  account: Snapshot & { receivedAt: number }
  refresh: number
  message: string
  retry: boolean
  loading: boolean
}
function Trading(props: Props) {
  const { account, active, workspaceId, menuRef, toolbar, refresh, message, retry, loading } = props
  const { items, catalog } = useMemo(() => tradingCatalog(account.instruments), [account.instruments])
  const accounts = usePortfolios(account.portfolios)
  const fx = hundredths(account.baseRate),
    time = account.dataAt.slice(11, 19)
  const navigation = useTradingTabs(catalog, props, catalog)
  const { page, tab, item, manager, go, update, cache } = navigation
  const [filters, filter] = useState(watchDefaults)
  const [balances, balance] = useState(balanceDefaults)
  const [converted, toggle] = useState(false)
  const [chartLoading, setChartLoading] = useState(false)
  const [traces, showTraces] = useState(false)
  const cancelRefresh = useRef<(() => void) | undefined>(undefined)
  const reload = () => {
    cancelRefresh.current = requestSnapshot(workspaceId)
  }
  useLayoutEffect(
    () => () => {
      cancelRefresh.current?.()
    },
    [page, tab?.index],
  )
  const simulate = active
  const book = simulate && item && catalog[item.id] ? item.id : undefined
  const subscribe = useEffectEvent(() =>
    watch(workspaceId, account.instruments, book ? catalog[book].raw : undefined),
  )
  useEffect(() => {
    if (!simulate) return
    let disposed = false
    void subscribe().catch(() => {
      if (!disposed) watchFailed()
    })
    return () => {
      disposed = true
    }
  }, [workspaceId, book, refresh, simulate])
  useEffect(() => {
    if (simulate)
      return () => {
        void unwatch(workspaceId).catch(() => {})
      }
  }, [workspaceId, simulate])
  // 환율 갱신만으로 주문 가능 값 조회 기록을 추가하지 않는다.
  const selectedAccount = tab && accounts[tab.index]
  const latestOrder = selectedAccount?.orders[0]?.id
  const log = useEffectEvent(() => {
    seed(account.portfolios, catalog)
    if (selectedAccount && book) traceCapacity(selectedAccount, catalog[book], time)
  })
  useEffect(() => {
    if (active) log()
  }, [active, simulate, page, selectedAccount?.accountSequence, latestOrder, refresh])
  const busy = loading || (!!item && chartLoading)
  useImperativeHandle(menuRef, () => ({
    closeTab: tab ? () => manager.ask(tab.id) : undefined,
    refresh: busy ? undefined : reload,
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
        {...{ toolbar, navigation, busy, reload }}
        failed={retry}
        received={account.receivedAt}
        catalog={navigation.labels}
        items={items}
        intervalMs={account.pollIntervalMs}
        nextAt={loading || retry ? undefined : account.receivedAt + account.nextPollInMs}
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
        {page === 'accounts' && (
          <Balances {...{ catalog, fx, go, converted, toggle, accounts }} state={balances} change={balance} />
        )}
        {tab && item && catalog[item.id] && (
          <StockPage
            {...{ tab, cache, accounts, fx, time, refresh, update, converted, toggle }}
            s={catalog[item.id]}
            onLoading={setChartLoading}
            interrupted={!!message}
          />
        )}
      </main>
      <footer>
        <span>
          <i />
          모의 시세
        </span>
        <span>{account.dataAt.slice(0, 10).replaceAll('-', '.')} 기준</span>
        {message && <span role={retry ? 'alert' : 'status'}>{message}</span>}
        {traceButton}
        <Credits />
      </footer>
      {traces && <Traces close={() => showTraces(false)} />}
    </>
  )
}
