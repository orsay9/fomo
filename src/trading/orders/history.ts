import { listOrders } from '../../desktop'
import { stockKey } from '../model'
import { currency, format, type Order, type Orders, type Query } from './model'
import type { Id } from '../quotes'

export type Period = '최근 내역' | '1주' | '1개월' | '90일' | '기간 지정'
export interface Filters {
  period: Period
  from: string
  to: string
  region: string
  side: string
  filled: boolean
  instrument?: Id
  search: string
}
export type HistoryView = {
  account: string
  source: string
  filters: Filters
  selected?: string
  previous: string[]
  scroll: number
  detailScroll: number
  saved?: Position
}

const localDay = (timeZone: string) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
const seoul = localDay('Asia/Seoul')
const newYork = localDay('America/New_York')
export const today = (us = false) => (us ? newYork : seoul).format(Date.now())
export const calendar = () => today() + '/' + today(true)
export function shift(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10)
}
export function range(f: Filters, end = today()) {
  if (f.period === '기간 지정') return { from: f.from, to: f.to }
  if (f.period === '최근 내역') return { from: undefined, to: end }
  if (f.period === '1개월') {
    const date = new Date(end)
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 0))
    last.setUTCDate(Math.min(date.getUTCDate(), last.getUTCDate()))
    return { from: shift(last.toISOString().slice(0, 10), 1), to: end }
  }
  return { from: shift(end, f.period === '1주' ? -6 : -89), to: end }
}
export function historyView(account: string, source: string, instrument?: Id): HistoryView {
  return {
    account,
    source,
    scroll: 0,
    detailScroll: 0,
    previous: [],
    filters: {
      period: '최근 내역',
      from: shift(today(), -89),
      to: today(),
      region: '',
      side: '',
      filled: false,
      instrument,
      search: '',
    },
  }
}
export function orderDay(row: Order) {
  if (row.order_date) return row.order_date
  const parts = /^(?:KR|US)-(\d{4})(\d{2})(\d{2})-/.exec(row.order_id)
  if (!parts) return
  const day = parts.slice(1).join('-')
  if (Number.isFinite(Date.parse(day)) && shift(day, 0) === day) return day
}
const positive = (n?: string) => !!n && /[1-9]/.test(n)
export const filled = (o: Order) => o.order_action !== 'CANCEL' && positive(o.execution?.filled_quantity)
function normalized(value?: string) {
  return value?.includes('.') ? value.replace(/\.?0+$/, '') : value
}
export function uncertain(o: Order, scope?: Query['scope']) {
  if (o.uncertain !== undefined) return o.uncertain
  // 데모·합성 응답은 Rust의 상태 검사를 거치지 않는다.
  const remaining = positive(o.open_quantity)
  if (scope === 'CLOSED' && remaining) return true
  switch (o.status) {
    case 'NEW':
      return scope === 'CLOSED' || !remaining || filled(o)
    case 'FILLED':
      return (
        scope === 'OPEN' ||
        remaining ||
        !filled(o) ||
        normalized(o.execution?.filled_quantity) !== normalized(o.order_quantity)
      )
    case 'PARTIAL_FILLED':
      return !filled(o) || o.open_quantity == null || (scope === 'OPEN' && !remaining)
    case 'PENDING':
      return scope === 'CLOSED'
    case 'REJECTED':
    case 'EXPIRED':
    case 'CANCELED':
    case 'REPLACED':
      return scope === 'OPEN' || remaining || filled(o)
    default:
      return true
  }
}
export function label(o: Order) {
  if (uncertain(o)) return '상태 확인 필요'
  const cancel = o.order_action === 'CANCEL'
  if (o.status === 'REJECTED') return cancel ? '취소 거부' : '주문 거부'
  if (o.status === 'PENDING') return cancel ? '취소 확인 중' : '접수 대기'
  if (o.status === 'PARTIAL_FILLED') {
    return positive(o.open_quantity) ? '부분 체결 · 진행 중' : '부분 체결 · 종료'
  }
  const names: Record<string, string> = {
    NEW: '미체결',
    FILLED: '체결 완료',
    CANCELED: '취소됨',
    EXPIRED: '만료',
    REPLACED: '정정됨',
  }
  return Object.hasOwn(names, o.status) ? names[o.status] : '상태 확인 필요'
}
export const actionName = (row: Order) =>
  row.order_action === 'CANCEL'
    ? '취소'
    : row.order_action === 'REPLACE'
      ? '정정'
      : row.order_action === 'NEW_ORDER'
        ? '신규'
        : '기타'
// 내역에는 증권사 앱 전용 주문도 포함된다. 검토 입력의 허용 유형과 분리한다.
const orderTypes = new Map<string, { name: string; priced: boolean }>([
  ['LIMIT', { name: '지정가', priced: true }],
  ['MARKET', { name: '시장가', priced: false }],
  ['CONDITIONAL_LIMIT', { name: '조건부지정가', priced: true }],
  ['MIDPOINT', { name: '중간가', priced: false }],
  ['OPTIMAL', { name: '최적가', priced: false }],
  ['PRE_HOURS_CLOSE', { name: '장전 시간외 종가', priced: false }],
  ['AFTER_HOURS_CLOSE', { name: '장후 시간외 종가', priced: false }],
  ['AFTER_HOURS_SINGLE', { name: '시간외 단일가', priced: true }],
  ['LOC', { name: 'LOC', priced: true }],
  ['MOC', { name: 'MOC', priced: false }],
])
export function orderTypeName(type: string) {
  if (!type || type === 'UNKNOWN') return '기타'
  return orderTypes.get(type)?.name ?? type
}
export function priceText(o: Order) {
  if (
    o.order_action === 'CANCEL' ||
    orderTypes.get(o.order_type)?.priced === false ||
    !o.order_price ||
    !positive(o.order_price)
  )
    return '—'
  return format(o.order_price, currency(o))
}
export function matches(row: Order, f: Filters, name: string) {
  const q = f.search.trim().toLowerCase()
  return (
    (!f.side || row.side === f.side) &&
    (!f.region || currency(row) === f.region) &&
    (!f.filled || filled(row)) &&
    (!f.instrument || stockKey(row) === stockKey(f.instrument)) &&
    (!q || (row.symbol + ' ' + name).toLowerCase().includes(q))
  )
}

// 워크스페이스의 주문 화면 사이에서만 공유한다. 실패한 요청은 캐시하지 않는다.
export function orderCache(issuedAt: number) {
  const pages = new Map<string, Orders>()
  const pending = new Map<string, { promise: Promise<Orders>; stopped: () => boolean }>()
  let generation = 0
  let last = 0
  let queue = Promise.resolve()
  function read(account: string, query: Query, fresh: boolean, stopped: () => boolean): Promise<Orders> {
    const key = JSON.stringify([account, query])
    if (!fresh && pages.has(key)) return Promise.resolve(pages.get(key)!)
    const epoch = generation
    const cancelled = () => epoch !== generation || stopped()
    const current = pending.get(key)
    if (current && !current.stopped())
      return current.promise.then(
        (value) => value,
        (err) => {
          if (err?.reason === 'CANCELLED' && !cancelled()) return read(account, query, fresh, stopped)
          throw err
        },
      ) as Promise<Orders>
    async function request() {
      if (query.scope === 'CLOSED') {
        const wait = 510 - (Date.now() - last)
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      }
      if (cancelled()) throw { reason: 'CANCELLED' }
      if (query.scope === 'CLOSED') last = Date.now()
      const result = await listOrders(issuedAt, account, query)
      if (cancelled()) throw { reason: 'CANCELLED' }
      if (Date.parse(result.data_at) < Date.parse(pages.get(key)?.data_at ?? ''))
        throw { reason: 'INVALID_RESPONSE' }
      result.orders = result.orders.map((o) => ({ ...o, uncertain: uncertain(o, query.scope) }))
      if (
        !result.has_next ||
        (result.next_cursor && query.scope === 'CLOSED' && result.next_cursor !== query.cursor)
      )
        pages.set(key, result)
      return result
    }
    const promise = (query.scope === 'CLOSED' ? queue.then(request) : request()).finally(() => {
      if (pending.get(key)?.promise === promise) pending.delete(key)
    })
    if (query.scope === 'CLOSED')
      queue = promise.then(
        () => {},
        () => {},
      )
    pending.set(key, { promise, stopped: cancelled })
    return promise
  }
  return {
    read,
    clear: () => {
      generation++
      pages.clear()
      pending.clear()
    },
  }
}
export type Cache = ReturnType<typeof orderCache>

export interface Position {
  to: string
  cursor?: string
  seen: Set<string>
  done: boolean
  checked: number
  open: Order[]
  retained: Map<string, Order>
  closed: Map<string, Order>
}
export const start = (to: string): Position => ({
  to,
  seen: new Set(),
  done: false,
  checked: 0,
  open: [],
  retained: new Map(),
  closed: new Map(),
})
export function nextPage(pos: Position, from?: string, instrument?: Id): Query & { scope: 'CLOSED' } {
  const lower = shift(pos.to, -89)
  return {
    scope: 'CLOSED',
    instrument,
    from: from && lower < from ? from : lower,
    to: pos.to,
    cursor: pos.cursor,
  }
}
export function absorb(pos: Position, query: ReturnType<typeof nextPage>, page: Orders, from?: string) {
  const cursor = page.next_cursor
  if (page.has_next && (!cursor || pos.seen.has(cursor))) throw { reason: 'CURSOR' }
  if (query.cursor && page.orders.length && page.orders.every((o) => pos.closed.has(o.order_id)))
    throw { reason: 'CURSOR' }
  for (const order of page.orders) {
    pos.retained.delete(order.order_id)
    pos.closed.set(order.order_id, order)
  }
  pos.open = pos.open.filter((o) => !pos.closed.has(o.order_id))
  if (page.has_next && cursor) {
    pos.seen.add(cursor)
    pos.cursor = cursor
    return
  }
  // 새 탐색으로 끝까지 확인한 구간에서만 이전 표시용 행을 걷어 낸다.
  for (const [id, row] of pos.retained) {
    const day = orderDay(row)
    if (day && day >= query.from && day <= query.to) pos.retained.delete(id)
  }
  pos.cursor = undefined
  pos.seen.clear()
  pos.checked += 1 + (Date.parse(query.to) - Date.parse(query.from)) / 86400000
  pos.done = query.from === from
  if (pos.done) pos.retained.clear()
  if (!pos.done) pos.to = shift(query.from, -1)
}
export function merge(open: Order[], closed: Map<string, Order>) {
  const rows = new Map(open.map((o) => [o.order_id, o]))
  for (const [key, row] of closed) rows.set(key, row)
  return Array.from(rows.values()).sort(
    (a, b) => Date.parse(b.ordered_at) - Date.parse(a.ordered_at) || b.order_id.localeCompare(a.order_id),
  )
}
