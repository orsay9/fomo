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
import { TradingHeader } from './TradingHeader'

export function TradingWorkspace(props: WorkspaceProps) {
  const { active, menuRef, toolbar } = props
  const auth = useAuthentication()
  const { directory } = auth.instruments
  const items = useMemo(() => Object.values(directory), [directory])
  const navigation = useTradingTabs(directory, props)
  const { page, tab, item, manager, go, update } = navigation
  const [filters, filter] = useState(watchDefaults)
  const [home, setHome] = useState(homeDefaults)
  const [balances, balance] = useState(liveDefaults)
  const [converted, toggle] = useState(false)
  const [traces, showTraces] = useState(false)
  const issuedAt = auth.session?.scope === 'openapi:read' ? auth.session.issuedAt : undefined
  useLayoutEffect(() => {
    setHome(homeDefaults)
    balance(liveDefaults)
  }, [issuedAt])
  const assets = page === 'accounts' || page === 'home'
  const market = useLiveMarket(active, issuedAt, page, navigation.tabs, item, directory)
  const live = useLiveAccounts(active && assets ? page : undefined, auth.session, auth.sync)
  const error = assets ? live.error : market.error
  const { busy, nextAt, refresh, intervalMs } = assets ? live : market
  const reload = issuedAt === undefined ? auth.disconnected : refresh
  useImperativeHandle(menuRef, () => ({
    closeTab: tab ? () => manager.ask(tab.id) : undefined,
    refresh: busy ? undefined : reload,
  }))
  if (!active) return null
  return (
    <>
      <TradingHeader
        {...{ toolbar, navigation, items, busy, nextAt, reload, intervalMs }}
        catalog={navigation.labels}
        failed={!!error}
        timestampFailed={assets ? !!live.error : !!market.data?.quotes?.failed}
        received={assets ? live.receivedAt : market.data?.quotes?.at}
      />
      <main key={page}>
        {assets && (
          <LiveBalancePage
            {...{ live, converted, toggle }}
            home={page === 'home' ? { state: home, change: setHome } : undefined}
            state={balances}
            change={balance}
            openStock={(info) => go(info.key, undefined, { id: info.key, info })}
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
            <LiveStockPage s={item} {...{ tab, update, issuedAt, market }} />
          ) : (
            <div className="blank">
              <Icon name="key" size={38} />
              <h1>{item.info.name}</h1>
              <button className="return" onClick={() => auth.show(true)}>
                조회 연결이 필요합니다
              </button>
            </div>
          ))}
      </main>
      <footer className="live-footer">
        <span>
          {live.enabled && <i />}카카오페이증권 · {live.enabled ? '조회 전용' : '미연결'}
        </span>
        {error && (
          <span role="alert">
            {error}
            {assets ? live.view && ' 마지막 조회 결과를 표시합니다.' : ' · 다음 갱신을 기다리고 있어요'}
          </span>
        )}
        <button className="log-toggle" data-action="traces" onClick={() => showTraces(true)}>
          <Icon name="log" size={15} />
          API 트레이스
        </button>
        {tab && <Credits />}
      </footer>
      {traces && <AccountTraces key={issuedAt} issuedAt={issuedAt} close={() => showTraces(false)} />}
    </>
  )
}
