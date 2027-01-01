import { canRead, demoMode } from '../desktop'
import { useImperativeHandle, useLayoutEffect, useMemo, useState } from 'react'
import type { WorkspaceProps } from '../shell/AppShell'
import { Icon } from '../shell/Controls'
import { useAuthentication } from './Authentication'
import { LiveBalancePage, liveDefaults } from './LiveBalances'
import { useLiveMarket } from './useLiveMarket'
import { LiveStockPage } from './LiveStockPage'
import { useLiveAccounts } from './useLiveAccounts'
import { Credits } from './DailyChart'
import { AccountTraces } from './History'
import { Watchlist, watchDefaults } from './Watch'
import { homeDefaults } from './Home'
import { useTradingTabs } from './useTradingTabs'
import { orderCache, historyView, type HistoryView } from './orders/history'
import { dirty, newCard, type CardState } from './orders/shared'
import { OrderHistory } from './orders/OrderHistory'
import { instrumentInfo, type InstrumentInfo } from './model'
import { pairOf } from './quotes'
import { TradingHeader } from './TradingHeader'

export function TradingWorkspace(props: WorkspaceProps) {
  const { active, menuRef, toolbar } = props
  const auth = useAuthentication()
  const { directory } = auth.instruments
  const items = useMemo(() => Object.values(directory), [directory])
  const tabs = useTradingTabs(directory, props)
  const { page, tab, item, manager, go, update } = tabs
  const [filters, filter] = useState(watchDefaults)
  const [home, setHome] = useState(homeDefaults)
  const [balances, balance] = useState(liveDefaults)
  const [converted, toggle] = useState(false)
  const [traces, showTraces] = useState(false)
  const issuedAt = canRead(auth.session) ? auth.session?.issuedAt : undefined
  const [cards, setCards] = useState<Map<string, CardState>>(new Map())
  const [history, openHistory] = useState<HistoryView>()
  const [viewing, view] = useState(false)
  const [refreshId, bump] = useState(0)
  const cache = useMemo(() => orderCache(issuedAt ?? 0), [issuedAt])
  const showing = !!history && viewing && issuedAt !== undefined
  function saveCard(id: string, state: CardState) {
    setCards((prev) => new Map(prev).set(id, state))
  }
  function openStock(info: InstrumentInfo, sourceAccount?: string) {
    if (!tabs.labels[info.key] && tabs.tabs.length >= tabs.limit) return manager.show('full')
    const current = cards.get(info.key) ?? newCard()
    const account = sourceAccount ?? current.account
    saveCard(info.key, {
      ...current,
      account,
      orderDay: current.account === account ? current.orderDay : undefined,
      tab: '호가',
    })
    view(false)
    go(info.key, { id: info.key, info })
  }
  function enterHistory(account: string, info?: InstrumentInfo) {
    openHistory(historyView(account, page, info && pairOf(info)))
    view(true)
  }
  const navigation = {
    ...tabs,
    go: (id: string) => {
      view(false)
      go(id)
    },
    remove: (id: string) => {
      if (dirty(cards.get(id)) && manager.removing !== id) return manager.ask(id)
      setCards((prev) => {
        const next = new Map(prev)
        next.delete(id)
        return next
      })
      if (history?.source === id) {
        openHistory(undefined)
        view(false)
      }
      tabs.remove(id)
    },
  }
  useLayoutEffect(() => {
    setCards(new Map())
    openHistory(undefined)
    view(false)
    setHome(homeDefaults)
    balance(liveDefaults)
  }, [issuedAt])
  const assets = page === 'accounts' || page === 'home'
  const market = useLiveMarket(active && !showing, issuedAt, page, navigation.tabs, item, directory)
  const live = useLiveAccounts(active && !showing && assets ? page : undefined, auth.session, auth.sync)
  const error = showing ? undefined : assets ? live.error : market.error
  const { busy, nextAt, refresh, intervalMs } = assets ? live : market
  const reload =
    issuedAt === undefined
      ? auth.disconnected
      : () => {
          bump((n) => n + 1)
          if (showing) cache.clear()
          else refresh()
        }
  useImperativeHandle(menuRef, () => ({
    closeTab: showing ? () => view(false) : tab ? () => manager.ask(tab.id) : undefined,
    refresh: busy ? undefined : reload,
  }))
  if (!active) return null
  return (
    <>
      <TradingHeader
        {...{ toolbar, navigation, items, busy, nextAt, reload, intervalMs }}
        catalog={navigation.labels}
        draft={(id) => dirty(cards.get(id))}
        failed={!!error}
        timestampFailed={showing ? false : assets ? !!live.error : !!market.data?.quotes?.failed}
        received={showing ? undefined : assets ? live.receivedAt : market.data?.quotes?.at}
      />
      {showing && history ? (
        <main key="history">
          <OrderHistory
            {...{ cache, issuedAt, refreshId }}
            view={history}
            change={openHistory}
            origin={navigation.labels[history.source]?.info.name ?? '홈'}
            back={() => {
              view(false)
              go(history.source)
            }}
            openStock={(row) => {
              const fallback = instrumentInfo({ ...row, name: row.symbol })
              openStock(directory[fallback.key]?.info ?? fallback, history.account)
            }}
          />
        </main>
      ) : (
        <main key={page}>
          {assets && (
            <LiveBalancePage
              {...{ live, converted, toggle }}
              home={page === 'home' ? { state: home, change: setHome } : undefined}
              state={balances}
              change={balance}
              openStock={openStock}
              openHistory={() => enterHistory('')}
            />
          )}
          {page === 'watch' && (
            <Watchlist
              go={go}
              live={{ directory, quotes: market.data?.quotes?.value }}
              state={filters}
              change={filter}
            />
          )}
          {tab &&
            item &&
            (issuedAt !== undefined ? (
              <LiveStockPage
                s={item}
                {...{ tab, update, issuedAt, market }}
                panel={{
                  state: cards.get(page) ?? newCard(),
                  save: (next) => saveCard(page, next),
                  cache,
                  history: (account) => enterHistory(account, item.info),
                  refreshId,
                }}
              />
            ) : (
              <div className="blank">
                <Icon name="key" size={38} />
                <h1>{item.info.name}</h1>
                <button className="return" onClick={() => auth.show(true)}>
                  조회·거래 연결이 필요합니다
                </button>
              </div>
            ))}
        </main>
      )}
      <footer className="live-footer">
        <span>
          {live.enabled && <i />}
          {demoMode
            ? '데모 · 합성 데이터'
            : '카카오페이증권 · ' + (live.enabled ? '조회 + 거래 권한' : '미연결')}
        </span>
        {error && (
          <span role="alert">
            {error}
            {assets ? live.view && ' 마지막 조회 결과를 표시합니다.' : ' · 다음 갱신을 기다리고 있어요'}
          </span>
        )}
        {history && !showing && (
          <button className="history-return" onClick={() => view(true)}>
            ‹ 주문내역으로
          </button>
        )}
        <button className="log-toggle" data-action="traces" onClick={() => showTraces(true)}>
          <Icon name="log" size={15} />
          API 트레이스
        </button>
        {tab && !showing && <Credits />}
      </footer>
      {traces && <AccountTraces key={issuedAt} issuedAt={issuedAt} close={() => showTraces(false)} />}
    </>
  )
}
