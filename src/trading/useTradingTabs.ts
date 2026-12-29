import { useEffect, useLayoutEffect, useState } from 'react'
import type { WorkspaceProps } from '../shell/AppShell'
import type { ViewLocation } from '../desktop'
import { useManager } from '../shell/Controls'
import { rangeCodes, instrumentInfo, type Directory, type Range, type NamedStock } from './model'
import { terms } from './terms'

const limit = 12
export type StockTab = {
  id: string
  info: NamedStock['info']
  market: string
  symbol: string
  range: Range
}
function makeTab(s: NamedStock, range: Range = '3개월'): StockTab {
  return {
    id: s.id,
    info: s.info,
    market: s.info.market,
    symbol: s.info.symbol,
    range,
  }
}
function initial(view: ViewLocation | undefined, first: boolean) {
  if (!view && first)
    view = {
      page: 'stock',
      selected: 'KOSPI:005930',
      stocks: [
        { market: 'KOSPI', symbol: '005930', range: '3m' },
        { market: 'NASDAQ', symbol: 'QQQ', range: '3m' },
      ],
    }
  if (!view) return { page: 'home', tabs: [] as StockTab[] }
  const tabs = view.stocks.map((row) => {
    const range = (Object.keys(rangeCodes) as Range[]).find((key) => rangeCodes[key] === row.range)
    const info = instrumentInfo({ ...row, name: row.symbol })
    return makeTab({ id: info.key, info }, range)
  })
  const selected = tabs.find((t) => t.id === view.selected) ?? tabs.find((t) => t.symbol === view.selected)
  return { tabs, page: selected?.id ?? (view.page === 'stock' ? 'home' : view.page) }
}

type Props = Pick<WorkspaceProps, 'workspaceId' | 'initialView' | 'first' | 'onNavigate' | 'onStatus'>
export function useTradingTabs(
  directory: Directory,
  { workspaceId, initialView, first, onNavigate, onStatus }: Props,
) {
  const [{ tabs, page }, set] = useState(() => initial(initialView, first))
  const labels: Directory = Object.create(null)
  for (const t of tabs) labels[t.id] = directory[t.id] ?? { id: t.id, info: t.info }
  const manager = useManager()
  const tab = tabs.find((t) => t.id === page)
  const item = tab ? labels[tab.id] : undefined
  const info = '종목 ' + tabs.length + '개' + (item ? ' · ' + item.info.name : '')
  const closeNote = tabs.length
    ? '열려 있는 ' + terms.stockTab + ' ' + tabs.length + '개가 함께 닫힙니다.'
    : undefined
  useLayoutEffect(() => {
    onStatus(workspaceId, { info, closeNote })
  }, [workspaceId, onStatus, info, closeNote])
  useEffect(() => {
    onNavigate(workspaceId, {
      page: tab ? 'stock' : page,
      selected: tab?.id ?? null,
      stocks: tabs.map((t) => ({ market: t.market, symbol: t.symbol, range: rangeCodes[t.range] })),
    })
  }, [workspaceId, tabs, page, onNavigate, tab])

  function go(id: string, fallback?: NamedStock) {
    const s = directory[id] ?? labels[id] ?? fallback
    if (!s) {
      set({ tabs, page: id })
      return
    }
    const existing = tabs.find((t) => t.id === id)
    if (!existing && tabs.length >= limit) return manager.show('full')
    const next = existing ? tabs : tabs.concat(makeTab(s))
    set({ tabs: next, page: id })
  }
  function remove(id: string) {
    const index = tabs.findIndex((t) => t.id === id)
    if (index < 0) return
    const rest = tabs.filter((t) => t.id !== id)
    const next = page === id ? (rest[index] ?? rest[index - 1])?.id : page
    set({ tabs: rest, page: rest.length && next ? next : 'home' })
  }
  const update = (change: Partial<StockTab>) =>
    set((prev) => ({ ...prev, tabs: prev.tabs.map((t) => (t.id === page ? { ...t, ...change } : t)) }))

  // 드래그 중 바뀐 차트 기간도 보존하도록 놓는 시점의 탭을 그대로 이동한다.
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
  return { labels, page, tab, item, update, go, tabs, manager, limit, remove, move }
}
