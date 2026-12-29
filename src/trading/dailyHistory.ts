import { marketRead } from '../desktop'
import type { NamedStock } from './model'
import { pairOf, type DailyPage } from './quotes'

export type Direction = 'latest' | 'older'
type Boundary = { day: string; open: boolean }
export type History = {
  page?: DailyPage
  latest?: Promise<void>
  older?: Promise<void>
  openingDue?: boolean
  boundary?: Boundary
  activeAt?: number
  receivedAt?: number
  failures?: Set<Direction>
}
export type HistoryCache = Map<string, History>
export const resumeMinutes = 5

const clock = (timeZone: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
const seoul = clock('Asia/Seoul')
const newYork = clock('America/New_York')

function boundaryAt(now: number, us: boolean) {
  const local = (us ? newYork : seoul).format(now)
  const day = local.slice(0, 10)
  const weekday = new Date(day).getUTCDay()
  const open = weekday > 0 && weekday < 6 && local.slice(-5) >= (us ? '09:30' : '09:00')
  return { day, open }
}

export function needsLatest(history: History, us: boolean) {
  const now = Date.now()
  const { day, open } = boundaryAt(now, us)
  const previous = history.boundary
  const resumed = history.activeAt !== undefined && now - history.activeAt >= resumeMinutes * 60_000
  history.activeAt = now
  history.boundary = { day, open }
  // 개장 전부터 진행 중인 요청으로 개장 후 확인을 대신하지 않는다.
  if (
    open &&
    previous?.day === day &&
    !previous.open &&
    (us || (history.page?.candles.at(-1)?.date ?? '') < day)
  ) {
    history.openingDue = true
  }
  return resumed || previous?.day !== day || !!history.openingDue
}

// 최신 페이지와 과거 페이지가 동시에 도착해도 응답을 적용하는 시점의 캐시에 병합한다.
export function loadPage(history: History, side: Direction, issuedAt: number, item: NamedStock) {
  const pending = history[side]
  if (pending) return pending
  const nextKey = side === 'latest' ? null : history.page?.nextKey
  if (nextKey === undefined || (side === 'older' && !nextKey)) return
  if (side === 'latest') {
    // 자동 검사 전에 사용자가 직접 조회한 경우에도 그 시작 시각을 기준으로 삼는다.
    history.boundary = boundaryAt(Date.now(), item.info.region === 'US')
    history.openingDue = false
  }
  history[side] = marketRead(issuedAt, 'chart', { id: pairOf(item.info), nextKey })
    .then((result) => {
      const page = history.page
      if (side === 'latest') {
        if (!result.candles.length && page?.candles.length) throw new Error('Empty chart update')
        const byDate = new Map(page?.candles.map((c) => [c.date, c]))
        for (const candle of result.candles) byDate.set(candle.date, candle)
        history.page = {
          candles: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
          nextKey: page?.candles.length ? page.nextKey : result.nextKey,
        }
        history.receivedAt = Date.now()
      } else if (page) {
        const add = result.candles.filter((c) => c.date < page.candles[0].date)
        if (!add.length && result.nextKey) throw new Error('Invalid chart cursor')
        history.page = { candles: add.concat(page.candles), nextKey: result.nextKey }
      }
      history.failures?.delete(side)
    })
    .catch((error) => {
      history.failures ??= new Set()
      history.failures.add(side)
      throw error
    })
    .finally(() => {
      history[side] = undefined
    })
  return history[side]
}
