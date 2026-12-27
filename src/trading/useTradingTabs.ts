import { useEffect, useLayoutEffect, useState } from 'react'
import type { WorkspaceProps } from '../shell/AppShell'
import type { ViewLocation } from '../desktop'
import { useManager } from '../shell/Controls'
import type { ChartCache } from './DailyChart'
import {
  initialDraft,
  rangeCodes,
  instrumentInfo,
  stockKey,
  type Catalog,
  type Directory,
  type Draft,
  type Range,
  type NamedStock,
} from './model'
import { terms } from './terms'

const limit = 12
export type StockTab = {
  id: string
  info: NamedStock['info']
  market: string
  symbol: string
  range: Range
  index: number
  open: boolean
  drafts: Record<number, Draft>
  dirty: boolean
}
function makeTab(s: NamedStock, catalog: Catalog, index = 0, range: Range = '3개월'): StockTab {
  return {
    id: s.id,
    info: s.info,
    market: s.info.market,
    symbol: s.info.symbol,
    index,
    open: true,
    range,
    drafts: catalog[s.id] ? { [index]: initialDraft(catalog[s.id]) } : {},
    dirty: false,
  }
}
function initial(view: ViewLocation | undefined, first: boolean, catalog: Catalog) {
  if (!view && first && !catalog['005930'])
    view = {
      page: 'stock',
      selected: 'KOSPI:005930',
      stocks: [
        { market: 'KOSPI', symbol: '005930', range: '3m' },
        { market: 'NASDAQ', symbol: 'QQQ', range: '3m' },
      ],
    }
  if (!view)
    return {
      page: first ? '005930' : 'home',
      tabs: first ? [makeTab(catalog['005930'], catalog), makeTab(catalog.QQQ, catalog)] : [],
    }
  const tabs = view.stocks.flatMap((row) => {
    const s = catalog[row.symbol]
    const range = (Object.keys(rangeCodes) as Range[]).find((key) => rangeCodes[key] === row.range)
    const entry =
      s?.market === row.market ? s : { id: stockKey(row), info: instrumentInfo({ ...row, name: row.symbol }) }
    return [makeTab(entry, catalog, 0, range)]
  })
  const selected =
    tabs.find((t) => stockKey(t) === view.selected || t.id === view.selected) ??
    tabs.find((t) => t.symbol === view.selected)
  return { tabs, page: selected?.id ?? (view.page === 'stock' ? 'home' : view.page) }
}

type Props = Pick<WorkspaceProps, 'workspaceId' | 'initialView' | 'first' | 'onNavigate' | 'onStatus'>
const emptyCatalog: Catalog = Object.create(null)
export function useTradingTabs(
  directory: Directory,
  { workspaceId, initialView, first, onNavigate, onStatus }: Props,
  catalog: Catalog = emptyCatalog,
) {
  const [cache] = useState<ChartCache>(() => new Map())
  const [{ tabs, page }, set] = useState(() => initial(initialView, first, catalog))
  const labels: Directory = Object.create(null)
  for (const t of tabs) labels[t.id] = directory[t.id] ?? catalog[t.id] ?? { id: t.id, info: t.info }
  const manager = useManager()
  const tab = tabs.find((t) => t.id === page)
  const item = tab ? labels[tab.id] : undefined
  const dirty = tabs.some((t) => t.dirty)
  const info = '종목 ' + tabs.length + '개' + (item ? ' · ' + item.info.name : '')
  const closeNote = tabs.length
    ? '열려 있는 ' + terms.stockTab + ' ' + tabs.length + '개가 함께 닫힙니다.'
    : undefined
  useLayoutEffect(() => {
    onStatus(workspaceId, { dirty, info, closeNote })
  }, [workspaceId, dirty, onStatus, info, closeNote])
  useEffect(() => {
    onNavigate(workspaceId, {
      page: tab ? 'stock' : page,
      selected: tab
        ? tabs.some((t) => t.id !== tab.id && t.symbol === tab.symbol)
          ? stockKey(tab)
          : tab.id
        : null,
      stocks: tabs.map((t) => ({ market: t.market, symbol: t.symbol, range: rangeCodes[t.range] })),
    })
  }, [workspaceId, tabs, page, onNavigate, tab])

  function go(id: string, index?: number, fallback?: NamedStock) {
    const s = directory[id] ?? labels[id] ?? fallback
    if (!s) {
      set({ tabs, page: id })
      return
    }
    const existing = tabs.find((t) => t.id === id)
    if (!existing && tabs.length >= limit) return manager.show('full')
    const next = existing
      ? tabs.map((t) =>
          t !== existing || index === undefined || index === t.index
            ? t
            : {
                ...t,
                index,
                open: true,
                drafts: { ...t.drafts, [index]: t.drafts[index] ?? initialDraft(catalog[id]) },
              },
        )
      : tabs.concat(makeTab(s, catalog, index))
    set({ tabs: next, page: id })
  }
  function remove(id: string) {
    const index = tabs.findIndex((t) => t.id === id)
    const closed = tabs[index]
    if (!closed) return
    for (const range of Object.keys(rangeCodes)) cache.delete(closed.market + ':' + id + ':' + range)
    const rest = tabs.filter((t) => t.id !== id)
    const next = page === id ? (rest[index] ?? rest[index - 1])?.id : page
    set({ tabs: rest, page: rest.length && next ? next : 'home' })
  }
  const update = (change: Partial<StockTab>) =>
    set((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === page ? { ...t, ...change } : t)) }))

  // 드래그 중 바뀐 주문 상태도 보존하도록 놓는 시점의 탭을 그대로 이동한다.
  function move(id: string, to: number) {
    set((current) => {
      const tabs = current.tabs.slice()
      const from = tabs.findIndex((t) => t.id === id)
      if (from < 0 || to < 0 || to >= tabs.length || from === to) return current
      const [moved] = tabs.splice(from, 1)
      tabs.splice(to, 0, moved)
      return { ...current, tabs }
    })
  }
  return { labels, page, tab, item, cache, update, go, tabs, manager, limit, remove, move }
}
