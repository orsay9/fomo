import { onVisibilityChange, windowHidden } from '../visibility'
import { useCallback, useEffect, useRef, useState } from 'react'
import { marketRead } from '../desktop'
import { DailyPlot } from './DailyChart'
import { pairOf, type DailyPage } from './quotes'
import type { NamedStock, Range } from './model'

type History = { page?: DailyPage; pending?: Promise<DailyPage> }
export type HistoryCache = Map<string, History>
type Props = { currentPrice?: bigint; cache: HistoryCache; issuedAt: number; item: NamedStock; range: Range }

function earlier(history: History, issuedAt: number, item: NamedStock) {
  if (history.pending) return history.pending
  const page = history.page
  const nextKey = page?.nextKey ?? null
  history.pending = marketRead(issuedAt, 'chart', { id: pairOf(item.info), nextKey })
    .then((older) => {
      const first = page?.candles[0]?.date
      const add = older.candles.filter((c) => !first || c.date < first)
      if (first && !add.length && older.nextKey) throw new Error('Invalid chart cursor')
      history.page = { candles: add.concat(page?.candles ?? []), nextKey: older.nextKey }
      return history.page
    })
    .finally(() => {
      history.pending = undefined
    })
  return history.pending
}

function firstDay(last: string, range: Range) {
  const date = new Date(last + 'T00:00:00Z')
  const months = range === '1년' ? 12 : parseInt(range)
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() - months + 1, 0)
  date.setUTCDate(Math.min(day, date.getUTCDate()))
  return date.toISOString().slice(0, 10)
}

export function LiveChart({ currentPrice, cache, issuedAt, item, range }: Props) {
  const [history] = useState(() => {
    const h = cache.get(item.id) ?? {}
    cache.set(item.id, h)
    return h
  })
  const [page, set] = useState(history.page)
  const [error, fail] = useState(false)
  const [busy, loading] = useState(false)
  const get = useRef(() => {})
  const edge = useCallback(() => get.current(), [])
  useEffect(() => {
    let active = true
    let pending = false
    const load = async (fill: boolean) => {
      if (!active || pending || windowHidden() || history.page?.nextKey === null) return
      pending = true
      loading(true)
      fail(false)
      try {
        do {
          const data = await earlier(history, issuedAt, item)
          if (!active) return
          set(data)
          if (
            !fill ||
            !data.nextKey ||
            !data.candles.length ||
            windowHidden() ||
            data.candles[0].date <= firstDay(data.candles.at(-1)!.date, range)
          )
            break
        } while (active)
      } catch {
        if (active) fail(true)
      } finally {
        pending = false
        if (active) loading(false)
      }
    }
    const initial = () => {
      if (windowHidden()) return
      if (history.page) set(history.page)
      const days = history.page?.candles
      if (!days?.length || days[0].date > firstDay(days.at(-1)!.date, range)) void load(true)
    }
    get.current = () => void load(false)
    initial()
    const unwatch = onVisibilityChange(initial)
    return () => {
      active = false
      get.current = () => {}
      unwatch()
    }
  }, [issuedAt, history, item.info.key, range])
  const candles = page?.candles
  const last = candles?.at(-1)
  const start = last ? firstDay(last.date, range) : ''
  const us = item.info.region === 'US'
  return (
    <>
      {error && (
        <div className="chart-problem" role="alert">
          일봉을 불러올 수 없습니다.{' '}
          <button className="link" onClick={edge}>
            다시 조회
          </button>
        </div>
      )}
      {last && candles ? (
        <DailyPlot
          item={{ ...item, us, raw: { currency: us ? 'USD' : 'KRW', tick: us ? '0.0001' : '1' } }}
          range={range}
          candles={candles}
          start={candles.findIndex((c) => c.date >= start)}
          currentPrice={currentPrice}
          onEdge={edge}
        />
      ) : (
        !error && (
          <div className="center muted">
            {busy || !page ? '차트를 불러오는 중입니다.' : '표시할 일봉이 없습니다.'}
          </div>
        )
      )}
    </>
  )
}
