import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { marketRead, marketRates } from '../desktop'
import { type Directory, type NamedStock } from './model'
import {
  pairOf,
  prices,
  stockInterval,
  watchInterval,
  type Depth,
  type Quote,
  type Stats,
  type MarketRates,
} from './quotes'
import { usePolling } from './usePolling'
import type { StockTab } from './useTradingTabs'
import { useWatch } from './Watch'
import type { HistoryCache } from './dailyHistory'

interface Data {
  quotes: Map<string, Quote | null>
  rates?: MarketRates
  stats?: Stats
  depth?: Depth
  error?: string
  receivedAt?: number
}

export function useLiveMarket(
  active: boolean,
  issuedAt: number | undefined,
  page: string,
  tabs: StockTab[],
  item: NamedStock | undefined,
  directory: Directory,
) {
  const { favorites } = useWatch()
  const cache = useMemo(() => new Map<string, Data>(), [issuedAt])
  const refreshChart = useRef(() => {})
  const charts = useMemo<HistoryCache>(() => new Map(), [issuedAt])
  const [, redraw] = useState(0)
  useLayoutEffect(() => {
    const open = new Set(tabs.map((t) => t.id))
    for (const k of cache.keys()) if (k !== 'watch' && !open.has(k)) cache.delete(k)
    for (const k of charts.keys()) if (!open.has(k)) charts.delete(k)
  }, [tabs, cache, charts])
  const names = item
    ? [item.info]
    : page === 'watch'
      ? favorites.flatMap((id) => (directory[id] ? [directory[id].info] : []))
      : []
  const key =
    active && issuedAt !== undefined && names.length
      ? JSON.stringify([issuedAt, page, ...names.map((n) => n.key).sort()])
      : undefined
  const interval = page === 'watch' ? watchInterval : stockInterval
  const timer = usePolling(key, interval, async (stopped) => {
    if (issuedAt === undefined) return
    const previous = cache.get(page)
    const id = item && pairOf(item.info)
    const [quote, stats, book, rates] = await Promise.allSettled([
      prices(issuedAt, names, stopped, page === 'watch'),
      id ? marketRead(issuedAt, 'detail', { id }) : undefined,
      id ? marketRead(issuedAt, 'book', { id }) : undefined,
      item?.info.region === 'US' ? marketRates(issuedAt) : undefined,
    ])
    if (stopped()) return
    const failed = [
      quote.status === 'rejected' ? '현재가' : '',
      stats.status === 'rejected' ? '종목 상세' : '',
      book.status === 'rejected' ? '호가' : '',
      rates.status === 'rejected' ? '환율' : '',
    ].filter(Boolean)
    cache.set(page, {
      quotes: quote.status === 'fulfilled' ? quote.value : (previous?.quotes ?? new Map()),
      rates: rates.status === 'fulfilled' ? rates.value : previous?.rates,
      stats: stats.status === 'fulfilled' ? stats.value : previous?.stats,
      depth: book.status === 'fulfilled' ? book.value : undefined,
      receivedAt: failed.length ? previous?.receivedAt : Date.now(),
      error: failed.length ? failed.join(' · ') + ' 조회 실패' : undefined,
    })
    redraw((n) => n + 1)
  })
  function refresh() {
    if (!key || timer.busy) return
    timer.refresh()
    refreshChart.current()
  }
  return { ...timer, refresh, refreshChart, data: cache.get(page), charts, scheduled: !!key }
}
