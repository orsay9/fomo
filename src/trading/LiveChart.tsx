import { onVisibilityChange, windowHidden } from '../visibility'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { loadPage, needsLatest, type Direction, type HistoryCache } from './dailyHistory'
import { DailyPlot } from './DailyChart'
import { koreaDateTime } from './clock'
import { stockInterval } from './quotes'
import type { NamedStock, Range } from './model'

type Props = {
  currentPrice?: bigint
  cache: HistoryCache
  issuedAt: number
  item: NamedStock
  range: Range
  refresh: RefObject<() => void>
}

function firstDay(last: string, range: Range) {
  const date = new Date(last + 'T00:00:00Z')
  const months = range === '1년' ? 12 : parseInt(range)
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() - months + 1, 0)
  date.setUTCDate(Math.min(day, date.getUTCDate()))
  return date.toISOString().slice(0, 10)
}

export function LiveChart({ currentPrice, cache, issuedAt, item, range, refresh }: Props) {
  const [history] = useState(() => {
    const h = cache.get(item.id) ?? {}
    cache.set(item.id, h)
    return h
  })
  const [, redraw] = useState(0)
  const { page, failures, receivedAt } = history
  const error = failures?.has('latest') ? 'latest' : failures?.has('older') ? 'older' : undefined
  const get = useRef<(side: Direction) => void>(() => {})
  const edge = useCallback(() => get.current('older'), [])
  const us = item.info.region === 'US'
  useEffect(() => {
    let active = true
    let timer: number
    const needsPast = () => {
      const days = history.page?.candles
      return !!(history.page?.nextKey && days?.length && days[0].date > firstDay(days.at(-1)!.date, range))
    }
    const load = async (side: Direction, fill = false) => {
      if (!active || windowHidden()) return
      try {
        do {
          const pending = loadPage(history, side, issuedAt, item)
          if (!pending) break
          await pending
          if (!active) return
          redraw((n) => n + 1)
          side = 'older'
        } while (fill && !windowHidden() && needsPast())
      } catch {
        if (active) redraw((n) => n + 1)
      } finally {
        if (active && !windowHidden() && history.openingDue && !history.latest) void load('latest')
      }
    }
    const check = (initial = false) => {
      if (windowHidden()) return
      const due = needsLatest(history, us)
      if (due || (initial && (!history.page || history.latest))) void load('latest', initial && !history.page)
      if (initial && (history.older || needsPast())) void load('older', true)
    }
    const visibility = () => {
      clearInterval(timer)
      if (windowHidden()) {
        history.activeAt = Date.now()
        return
      }
      check(true)
      timer = window.setInterval(check, stockInterval)
    }
    get.current = (side) => void load(side)
    refresh.current = () => void load('latest')
    visibility()
    const unwatch = onVisibilityChange(visibility)
    return () => {
      if (!windowHidden()) history.activeAt = Date.now()
      active = false
      clearInterval(timer)
      get.current = refresh.current = () => {}
      unwatch()
    }
  }, [issuedAt, history, item.info.key, range, us, refresh])
  const candles = page?.candles
  const last = candles?.at(-1)
  const start = last ? firstDay(last.date, range) : ''
  return (
    <>
      {error && (
        <div className="chart-problem" role="alert">
          {error === 'latest' ? '최신' : '과거'} 일봉 조회 실패
          {receivedAt !== undefined && ' · 마지막 갱신 ' + koreaDateTime(receivedAt)}{' '}
          <button className="link" onClick={() => get.current(error)}>
            다시 조회
          </button>
        </div>
      )}
      {last && candles ? (
        <DailyPlot
          item={item}
          range={range}
          candles={candles}
          start={candles.findIndex((c) => c.date >= start)}
          currentPrice={currentPrice}
          onEdge={edge}
        />
      ) : (
        !error && (
          <div className="center muted">
            {!page ? '차트를 불러오는 중입니다.' : '표시할 일봉이 없습니다.'}
          </div>
        )
      )}
    </>
  )
}
