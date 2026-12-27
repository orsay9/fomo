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
import { accountInterval, quoteInterval } from './quotes'
import { useLiveMarket } from './useLiveMarket'
import { LiveStockPage } from './LiveStockPage'
import { useDirectory } from './Instruments'
import { useLiveAccounts } from './useLiveAccounts'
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
  const auth = useAuthentication()
  const registered = auth.registered === true
  const directory = useDirectory(auth.instruments.lists, catalog)
  const available = useMemo(
    () => (registered ? Object.values(directory) : items),
    [directory, registered, items],
  )
  const navigation = useTradingTabs(catalog, registered ? directory : catalog, props)
  const { page, tab, item, manager, go, update, cache } = navigation
  const [filters, filter] = useState(watchDefaults)
  const [balances, balance] = useState(balanceDefaults)
  const [liveState, changeLive] = useState(liveDefaults)
  const issuedAt = auth.session?.scope === 'openapi:read' ? auth.session.issuedAt : undefined
  const market = useLiveMarket(active, issuedAt, page, navigation.tabs, item, directory)
  const realMarket = registered && page !== 'accounts'
  const realAccounts = page === 'accounts' && auth.registered !== false
  const live = useLiveAccounts(active && page === 'accounts', auth.session, auth.sync)
  const failed = realAccounts ? !!live.error : realMarket ? !!market.data?.error : retry
  const received = realAccounts ? live.receivedAt : realMarket ? market.data?.receivedAt : account.receivedAt
  const [converted, toggle] = useState(false)
  const [chartLoading, setChartLoading] = useState(false)
  const [traces, showTraces] = useState(false)
  const cancelRefresh = useRef<(() => void) | undefined>(undefined)
  const reload = () => {
    if (realAccounts) return live.enabled ? live.refresh() : undefined
    if (realMarket) return market.refresh()
    cancelRefresh.current = requestSnapshot(workspaceId)
  }
  useLayoutEffect(
    () => () => {
      cancelRefresh.current?.()
    },
    [page, tab?.index],
  )
  const simulate = active && !registered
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
  const busy = realAccounts
    ? live.enabled
      ? live.busy
      : auth.registered === undefined
    : realMarket
      ? market.busy
      : loading || (!!item && chartLoading)
  const locked = realAccounts ? !live.enabled : realMarket && !market.scheduled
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
        {...{ toolbar, navigation, realAccounts, busy, locked, failed, received, reload }}
        catalog={navigation.labels}
        items={available}
        intervalMs={realAccounts ? accountInterval : realMarket ? quoteInterval : account.pollIntervalMs}
        nextAt={
          realAccounts
            ? live.nextAt
            : realMarket
              ? market.nextAt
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
        {(tab || page === 'watch') && realMarket && issuedAt === undefined && (
          <div className="blank">
            <Icon name="stock" size={42} />
            <h1>{item?.info.name ?? fixedPages.watch.title}</h1>
            <button className="return" onClick={() => auth.show(true)}>
              조회 연결이 필요합니다
            </button>
          </div>
        )}
        {page === 'watch' && (!realMarket || issuedAt !== undefined) && (
          <Watchlist
            {...{ catalog, fx, go, converted, toggle }}
            account={referenceAccount(accounts)}
            live={
              realMarket ? { directory, quotes: market.data?.quotes, rates: market.data?.rates } : undefined
            }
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
        {tab &&
          item &&
          (realMarket && issuedAt !== undefined ? (
            <LiveStockPage s={item} {...{ tab, update, issuedAt, market }} />
          ) : realMarket ? null : !catalog[item.id] ? (
            <div className="blank">
              <button className="return" onClick={() => auth.show(true)}>
                조회 연결이 필요합니다
              </button>
            </div>
          ) : (
            <StockPage
              {...{ tab, cache, accounts, fx, time, refresh, update, converted, toggle }}
              s={catalog[item.id]}
              onLoading={setChartLoading}
              interrupted={!!message}
            />
          ))}
      </main>
      {realAccounts || realMarket ? (
        <footer className="live-footer">
          <span>
            {live.enabled && <i />}
            카카오페이증권 · {live.enabled ? '조회 전용' : busy ? '연결 확인 중' : '미연결'}
          </span>
          {realMarket ? (
            market.data?.error ? (
              <span role="alert">{market.data.error} · 다음 갱신을 기다리고 있어요</span>
            ) : (
              <span className="notice">
                {tab ? '조회 권한으로는 주문 내역을 볼 수 없습니다' : '실제 주문은 전송되지 않습니다'}
              </span>
            )
          ) : live.error ? (
            <span role="alert">
              {live.error}
              {live.view && ' 마지막 조회 결과를 표시합니다.'}
            </span>
          ) : (
            <span className="notice">실제 주문은 전송되지 않습니다</span>
          )}
          {traceButton}
          {realMarket && tab && <Credits />}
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
          initialLive={realAccounts || realMarket}
          close={() => showTraces(false)}
        />
      )}
    </>
  )
}
