import { holding, units, type Account, type Catalog, type Order, type Security } from './model'
import { terms } from './terms'

const routes = {
  buyable: [terms.buyingPower, 'GET', '/buyable-amount', 37],
  sellable: [terms.sellable, 'GET', '/sellable-quantity', 31],
  order: ['신규 주문', 'POST', '', 64],
  cancel: ['주문 취소', 'POST', '', 52],
} as const
type Fields = Record<string, string | number>
type Kind = keyof typeof routes

// 모의 어댑터가 만든 네 종류의 필드만 전달한다. 실제 HTTP 객체나 인증 헤더를 받지 않는다.
function makeEntry(kind: Kind, sequence: number, time: string, input: Fields, result: Fields) {
  const [title, method, suffix, ms] = routes[kind]
  const headers: Record<string, string> = { 'account-sequence': String(sequence) }
  if (kind === 'order') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = crypto.randomUUID()
  }
  let path = '/api/v1/orders' + suffix
  if (method === 'GET')
    path += '?' + new URLSearchParams(Object.entries(input).map(([k, v]) => [k, String(v)]))
  if (kind === 'cancel') path += '/' + encodeURIComponent(result.original_order_id) + '/cancel'
  const request: { headers: Record<string, string>; query?: Fields; body?: Fields } = { headers }
  if (method === 'GET') request.query = input
  if (kind === 'order') request.body = input
  return {
    time,
    title,
    method,
    path,
    status: 200,
    ms,
    request,
    response: {
      headers: { 'Content-Type': 'application/json' },
      body: { result: { data_at: '2026-12-23T' + time + '+09:00', ...result } as Fields },
    },
  }
}
export type Trace = ReturnType<typeof makeEntry>
let traces: Trace[] = []
let seeded = false
function record(entry: Trace) {
  traces = [entry, ...traces.slice(0, 99)]
}
export function clear() {
  traces = []
}
const validId = (value: string | null) => value && /^(KR|US)-\d{8}-\d{3}-\d{10}$/.test(value)
const validTime = (time: string) => /^\d\d:\d\d:\d\d$/.test(time)
const validSecurity = (s: Security) =>
  s && /^[A-Z0-9]{1,6}$/.test(s.id) && ['KOSPI', 'NASDAQ'].includes(s.market)
export function traceOrder(sequence: number, s: Security, o: Order) {
  if (!validId(o.id) || !validTime(o.time) || !validSecurity(s)) return
  if (o.action === 'CANCEL' && validId(o.original)) {
    record(makeEntry('cancel', sequence, o.time, {}, { order_id: o.id, original_order_id: o.original! }))
    return
  }
  if (o.action !== 'NEW_ORDER' || !['LIMIT', 'MARKET'].includes(o.type) || !['BUY', 'SELL'].includes(o.side))
    return
  const price = Number(o.price),
    quantity = Number(o.quantity)
  const input = { symbol: s.id, market: s.market, side: o.side, order_type: o.type, quantity, price }
  const total = o.expectedAmount
    ? Number(o.expectedAmount)
    : Number(BigInt(o.quantity) * units(o.price ?? '0', s.currency)) / (s.us ? 100 : 1)
  if (![price, quantity, total].every((v) => Number.isFinite(v) && v >= 0)) return
  record(
    makeEntry('order', sequence, o.time, input, {
      order_id: o.id,
      order_date: s.us ? '2026-12-22' : '2026-12-23',
      ordered_at: '2026-12-23T' + o.time + '.000+09:00',
      currency: s.us ? 'USD' : 'KRW',
      expected_order_price: price,
      expected_order_amount: total,
      expected_fee: 0,
      expected_tax: 0,
    }),
  )
}
export function seed(accounts: Account[], catalog: Catalog) {
  if (seeded) return
  seeded = true
  accounts
    .flatMap((a) => a.orders.map((o) => ({ o, sequence: a.accountSequence })))
    .sort((x, y) => x.o.time.localeCompare(y.o.time))
    .forEach(({ o, sequence }) => traceOrder(sequence, catalog[o.symbol], o))
}
export function traceCapacity(a: Account, s: Security, time: string) {
  if (!validSecurity(s) || !validTime(time)) return
  const currency = s.us ? 'USD' : 'KRW'
  const instrument = { symbol: s.id, market: s.market }
  record(
    makeEntry(
      'buyable',
      a.accountSequence,
      time,
      { currency },
      { currency, buying_power: Number(a.power[+s.us]) },
    ),
  )
  record(
    makeEntry('sellable', a.accountSequence, time, instrument, {
      ...instrument,
      sellable_quantity: Number(holding(a, s).sellable),
    }),
  )
}
export function entries(id?: string, sequence?: number, orders: Order[] = []) {
  if (!id || sequence === undefined) return traces
  const ids = new Set([id])
  let size
  do {
    size = ids.size
    for (const o of orders) {
      if (o.original && (ids.has(o.original) || ids.has(o.id))) {
        ids.add(o.original)
        ids.add(o.id)
      }
    }
  } while (ids.size !== size)
  return traces.filter(
    (t) =>
      t.request.headers['account-sequence'] === String(sequence) &&
      ids.has(String(t.response.body.result.order_id)),
  )
}
