import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceProps } from '../shell/AppShell'
import { unwatch, watch, type ViewLocation } from '../desktop'
import { requestSnapshot, watchFailed } from './account'
import { Icon, ManagerButton, TabManager, useManager, dot } from '../shell/Controls'
import { Badge, Book, Search, Summary } from './Market'
import { Authentication, useAuthentication } from './Authentication'
import { LiveBalances, LoadingBalances, liveDefaults } from './LiveBalances'
import { accountInterval, useLiveAccounts } from './useLiveAccounts'
import { koreaTime } from './clock'
import { ChartPanel, Credits, DailyChart, type ChartCache } from './DailyChart'
import { Order } from './Order'
import { History, Traces } from './History'
import { Star, Watchlist, watchDefaults } from './Watch'
import { Balances, Position, balanceDefaults } from './Balances'
import { usePortfolios } from './simulation'
import { seed, traceCapacity } from './trace'
import {
  initialDraft,
  priceText,
  rangeCodes,
  security,
  hundredths,
  valuationRate,
  referenceAccount,
  type Account,
  type Candle,
  type Catalog,
  type Draft,
  type Range,
  type Security,
  type Snapshot,
} from './model'

function RefreshCountdown({ nextAt }: { nextAt?: number }) {
  const [now, tick] = useState(Date.now)
  useLayoutEffect(() => {
    if (!nextAt) return
    let timer: number
    const update = () => {
      const time = Date.now()
      tick(time)
      const left = nextAt - time
      if (left > 0) timer = window.setTimeout(update, left % 1000 || 1000)
    }
    update()
    return () => clearTimeout(timer)
  }, [nextAt])
  const seconds = Math.max(0, Math.ceil(((nextAt ?? now) - now) / 1000))
  return (
    <span className="refresh-countdown" role="timer" title="다음 자동 갱신까지 남은 시간">
      {seconds ? (
        <>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" opacity="0.18" />
            <circle
              cx="8"
              cy="8"
              r="6"
              transform="rotate(-90 8 8)"
              pathLength={accountInterval / 1000}
              strokeDasharray={seconds + ' ' + accountInterval / 1000}
              strokeLinecap="round"
            />
          </svg>
          {seconds}s
        </>
      ) : (
        '갱신 중'
      )}
    </span>
  )
}

const basic = [
  ['home', '홈', 'home'],
  ['watch', '관심종목', 'star'],
  ['accounts', '내 계좌', 'wallet'],
] as const
const limit = 12
type Tab = {
  id: string
  range: Range
  index: number
  open: boolean
  drafts: Record<number, Draft>
  dirty: boolean
}
function makeTab(s: Security, index = 0, range: Range = '3개월'): Tab {
  return { id: s.id, index, open: true, range, drafts: { [index]: initialDraft(s) }, dirty: false }
}
function initial(view: ViewLocation | undefined, first: boolean, catalog: Catalog) {
  if (!view)
    return {
      page: first ? '005930' : 'home',
      tabs: first ? [makeTab(catalog['005930']), makeTab(catalog.QQQ)] : [],
    }
  const tabs = view.stocks.flatMap((row) => {
    const s = catalog[row.symbol]
    const range = (Object.keys(rangeCodes) as Range[]).find((key) => rangeCodes[key] === row.range)
    return s?.market === row.market ? [makeTab(s, 0, range)] : []
  })
  return { tabs, page: view.selected ?? view.page }
}
interface DeskProps {
  fx: bigint
  cache: ChartCache
  s: Security
  tab: Tab
  accounts: Account[]
  time: string
  refresh: number
  onLoading: (value: boolean) => void
  update: (next: Partial<Tab>) => void
  converted: boolean
  toggle: (converted: boolean) => void
  interrupted: boolean
}
function Desk({
  fx,
  s,
  cache,
  tab,
  accounts,
  time,
  refresh,
  onLoading,
  update,
  converted,
  toggle,
  interrupted,
}: DeskProps) {
  const [day, setDay] = useState<Candle>()
  const { index, range, drafts } = tab
  const a = accounts[index],
    draft = drafts[index]
  const edit = (change: Partial<Draft>) =>
    update({ drafts: { ...drafts, [index]: { ...draft, ...change } }, dirty: true })
  const select = (index: number) =>
    update({ index, open: true, drafts: drafts[index] ? drafts : { ...drafts, [index]: initialDraft(s) } })
  return (
    <>
      <Summary s={s} account={a} fx={fx} day={day} star={<Star s={s} />} />
      <div className="desk">
        <div className="chart-column">
          <ChartPanel range={range} change={(range) => update({ range })}>
            <DailyChart
              cache={cache}
              item={s.raw}
              range={range}
              refresh={refresh}
              onLoading={onLoading}
              onDay={setDay}
            />
          </ChartPanel>
          <History key={index} a={a} s={s} time={time} open={tab.open} scope={(open) => update({ open })} />
        </div>
        <Book s={s} locked={draft.type === 'MARKET'} choose={(n) => edit({ price: priceText(n, s) })} />
        <Order
          interrupted={interrupted}
          s={s}
          accounts={accounts}
          index={index}
          select={select}
          draft={draft}
          edit={edit}
        />
        <Position applied={valuationRate(a, fx)} s={s} a={a} converted={converted} toggle={toggle} />
      </div>
    </>
  )
}

type Props = WorkspaceProps & {
  account: Snapshot & { receivedAt: number }
  refresh: number
  message: string
  retry: boolean
  loading: boolean
}
export function Trading({
  account,
  active,
  workspaceId,
  initialView,
  onNavigate,
  onStatus,
  menuRef,
  toolbar,
  first,
  refresh,
  message,
  retry,
  loading,
}: Props) {
  const [cache] = useState<ChartCache>(() => new Map())
  const items = useMemo(() => account.instruments.map(security), [account.instruments])
  const catalog: Catalog = useMemo(() => Object.fromEntries(items.map((s) => [s.id, s])), [items])
  const accounts = usePortfolios(account.portfolios)
  const fx = hundredths(account.baseRate),
    time = account.dataAt.slice(11, 19)
  const [{ tabs, page }, set] = useState(() => initial(initialView, first, catalog))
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
  const nav = useRef<HTMLElement>(null)
  const manager = useManager()
  const tab = tabs.find((t) => t.id === page)
  const item = tab ? catalog[tab.id] : undefined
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
  const dirty = tabs.some((t) => t.dirty)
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
  const info = '종목 ' + tabs.length + '개' + (item ? ' · ' + item.name : '')
  const closeNote = tabs.length ? '열려 있는 종목 탭 ' + tabs.length + '개가 함께 닫힙니다.' : undefined
  useLayoutEffect(() => {
    onStatus(workspaceId, { dirty, info, closeNote })
  }, [workspaceId, dirty, onStatus, info, closeNote])
  useEffect(() => {
    onNavigate(workspaceId, {
      page: tab ? 'stock' : page,
      selected: tab?.id ?? null,
      stocks: tabs.map((t) => ({ market: catalog[t.id].market, symbol: t.id, range: rangeCodes[t.range] })),
    })
  }, [workspaceId, tabs, page, onNavigate])
  useLayoutEffect(() => {
    nav.current?.querySelector('.chosen')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active, page])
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
  function go(id: string, index?: number) {
    if (!catalog[id]) {
      set({ tabs, page: id })
      return
    }
    const existing = tabs.find((t) => t.id === id)
    if (!existing && tabs.length >= limit) return manager.show('full')
    const s = catalog[id]
    const next = existing
      ? tabs.map((t) =>
          t !== existing || index === undefined || index === t.index
            ? t
            : {
                ...t,
                index,
                open: true,
                drafts: { ...t.drafts, [index]: t.drafts[index] ?? initialDraft(s) },
              },
        )
      : tabs.concat(makeTab(s, index))
    set({ tabs: next, page: id })
  }
  function remove(id: string) {
    const index = tabs.findIndex((t) => t.id === id)
    const closed = catalog[id]
    for (const range of Object.keys(rangeCodes)) cache.delete(closed.market + ':' + id + ':' + range)
    const rest = tabs.filter((t) => t.id !== id)
    const next = page === id ? (rest[index] ?? rest[index - 1])?.id : page
    set({ tabs: rest, page: rest.length && next ? next : 'home' })
  }
  const update = (change: Partial<Tab>) =>
    set((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === page ? { ...t, ...change } : t)) }))
  const traceButton = (
    <button className="log-toggle" data-action="traces" onClick={() => showTraces(true)}>
      <Icon name="log" size={15} />
      API 트레이스
    </button>
  )
  return (
    <>
      {toolbar && createPortal(<Search items={items} go={go} live={realAccounts} />, toolbar)}
      <nav ref={nav} aria-label="주식 거래 화면">
        {basic.map(([key, title, icon]) => (
          <button className="tab" key={key} data-id={key} aria-pressed={page === key} onClick={() => go(key)}>
            <Icon name={icon} />
            {title}
          </button>
        ))}
        <div className="open-tabs">
          {tabs.map((t) => {
            const s = catalog[t.id]
            return (
              <div key={t.id} className={'stock-tab' + (page === t.id ? ' chosen' : '')}>
                <button aria-pressed={page === t.id} data-id={t.id} onClick={() => go(t.id)}>
                  <Badge s={s} />
                  {s.us ? s.id : s.name}
                  {t.dirty && dot}
                </button>
                <button
                  className="icon close"
                  title={page === t.id ? '종목 탭 닫기 (⌘W)' : '종목 탭 닫기'}
                  aria-label={s.name + ' 탭 닫기'}
                  onClick={() => (t.dirty ? manager.ask(t.id) : remove(t.id))}
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            )
          })}
        </div>
        <ManagerButton name="종목 탭" limit={limit} count={tabs.length} open={() => manager.show('list')} />
        <Authentication />
        <div className={'refresh' + (failed ? ' retry' : '')}>
          <small title="마지막 계좌 갱신 시각 · 한국 시간">
            {busy && !realAccounts ? '갱신 중' : received ? koreaTime(received) + ' KST' : '—'}
          </small>
          {live.enabled && <RefreshCountdown nextAt={live.nextAt} />}
          <button
            data-action="refresh"
            aria-label={failed ? '다시 시도' : '새로고침'}
            title="현재 탭 새로고침 (⌘R)"
            aria-busy={busy}
            disabled={busy || locked}
            onClick={reload}
          >
            <Icon name="refresh" />
            {failed ? '다시 시도' : ''}
          </button>
        </div>
      </nav>
      <TabManager
        manager={manager}
        name="종목 탭"
        current={page}
        limit={limit}
        select={go}
        remove={remove}
        entries={tabs.map((t) => ({
          id: t.id,
          title: catalog[t.id].name,
          info: catalog[t.id].market + ' · ' + t.id,
          icon: <Badge s={catalog[t.id]} />,
          dirty: t.dirty,
        }))}
      />
      <main key={page}>
        {page === 'home' && (
          <div className="blank">
            <Icon name="home" size={42} />
            <h1>홈</h1>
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
        {realAccounts &&
          (locked && !busy ? (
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
          ) : live.view ? (
            <LiveBalances
              view={live.view}
              state={liveState}
              change={changeLive}
              converted={converted}
              toggle={toggle}
            />
          ) : live.error ? (
            <div className="blank">
              <Icon name="wallet" size={38} />
              <h1>실계좌 조회 실패</h1>
              <button className="return" onClick={reload} disabled={busy}>
                잔고 다시 조회
              </button>
            </div>
          ) : (
            <LoadingBalances
              connecting={locked}
              count={auth.session?.accountCount ?? null}
              state={liveState}
              change={changeLive}
              converted={converted}
              toggle={toggle}
            />
          ))}
        {page === 'accounts' && !realAccounts && (
          <Balances {...{ catalog, fx, go, converted, toggle, accounts }} state={balances} change={balance} />
        )}
        {tab && item && (
          <Desk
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
