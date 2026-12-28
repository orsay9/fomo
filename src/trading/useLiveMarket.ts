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

interface Reading<T> {
  value?: T
  at?: number
  failed: boolean
}

interface Data {
  quotes?: Reading<Map<string, Quote | null>>
  rates?: Reading<MarketRates>
  stats?: Reading<Stats>
  depth?: Reading<Depth>
}

async function receive<T>(
  request: Promise<T>,
  previous?: Reading<T>,
  timestamp?: (value: T) => number,
): Promise<Reading<T>> {
  try {
    const value = await request
    return { value, at: timestamp ? timestamp(value) : Date.now(), failed: false }
  } catch {
    return { ...previous, failed: true }
  }
}

function failure(data?: Data) {
  const names = [
    data?.quotes?.failed && '현재가',
    data?.stats?.failed && '종목 상세',
    data?.depth?.failed && '호가',
    data?.rates?.failed && '환율',
  ].filter(Boolean)
  return names.length ? names.join(' · ') + ' 조회 실패' : undefined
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
    // 응답마다 최신 캐시에 해당 항목만 반영한다. 타이머는 모든 요청이 끝난 뒤에 재개한다.
    async function publish<K extends keyof Data>(field: K, request: Promise<Data[K]>) {
      const reading = await request
      if (stopped()) return
      if (field === 'depth' && reading?.failed) reading.value = undefined
      cache.set(page, { ...cache.get(page), [field]: reading })
      redraw((n) => n + 1)
    }
    await Promise.all([
      publish('quotes', receive(prices(issuedAt, names, stopped, page === 'watch'), previous?.quotes)),
      id && publish('stats', receive(marketRead(issuedAt, 'detail', { id }), previous?.stats)),
      id && publish('depth', receive(marketRead(issuedAt, 'book', { id }), previous?.depth)),
      item?.info.region === 'US' &&
        publish('rates', receive(marketRates(issuedAt), previous?.rates, (r) => r.fetchedAt)),
    ])
  })
  function refresh() {
    if (!key || timer.busy) return
    timer.refresh()
    refreshChart.current()
  }
  const data = cache.get(page)
  return { ...timer, refresh, refreshChart, data, error: failure(data), charts, scheduled: !!key }
}
