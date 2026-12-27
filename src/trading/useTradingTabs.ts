import { useEffect, useLayoutEffect, useState } from 'react'
import type { WorkspaceProps } from '../shell/AppShell'
import type { ViewLocation } from '../desktop'
import { useManager } from '../shell/Controls'
import type { ChartCache } from './DailyChart'
import { initialDraft, rangeCodes, type Catalog, type Draft, type Range, type Security } from './model'
import { terms } from './terms'

const limit = 12
export type StockTab = {
  id: string
  market: string
  range: Range
  index: number
  open: boolean
  drafts: Record<number, Draft>
  dirty: boolean
}
function makeTab(s: Security, index = 0, range: Range = '3개월'): StockTab {
  return {
    id: s.id,
    market: s.market,
    index,
    open: true,
    range,
    drafts: { [index]: initialDraft(s) },
    dirty: false,
  }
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

type Props = Pick<WorkspaceProps, 'workspaceId' | 'initialView' | 'first' | 'onNavigate' | 'onStatus'>
export function useTradingTabs(
  catalog: Catalog,
  { workspaceId, initialView, first, onNavigate, onStatus }: Props,
) {
  const [cache] = useState<ChartCache>(() => new Map())
  const [{ tabs, page }, set] = useState(() => initial(initialView, first, catalog))
  const manager = useManager()
  const tab = tabs.find((t) => t.id === page)
  const item = tab ? catalog[tab.id] : undefined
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
      selected: tab?.id ?? null,
      stocks: tabs.map((t) => ({ market: t.market, symbol: t.id, range: rangeCodes[t.range] })),
    })
  }, [workspaceId, tabs, page, onNavigate, tab])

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
  return { page, tab, item, cache, update, go, tabs, manager, limit, remove, move }
}
