import { holding, units, type Account, type Catalog, type Order, type Security } from './model'
import { terms } from './terms'
import { traceTime, traceDate } from './clock'
import { mockTraces, type AccountTrace } from '../desktop'

const routes = {
  buyable: [terms.buyingPower, 'GET', '/buyable-amount', 37],
  sellable: [terms.sellable, 'GET', '/sellable-quantity', 31],
  order: ['신규 주문', 'POST', '', 64],
  cancel: ['주문 취소', 'POST', '', 52],
} as const
type Fields = Record<string, string | number>

type MockData =
  | { kind: 'buyable'; usd: boolean; amount: number }
  | { kind: 'sellable'; symbol: string; market: string; quantity: number }
  | {
      kind: 'order'
      id: string
      key: string
      symbol: string
      market: string
      buy: boolean
      limit: boolean
      usd: boolean
      price: number
      quantity: number
      total: number
    }
  | { kind: 'cancel'; id: string; original: string; run: string | null }
export type MockSample = { sequence: number; startedAt: number; time: string; data: MockData }

function fields(data: MockData, time: string): [Fields, Fields] {
  switch (data.kind) {
    case 'buyable': {
      const currency = data.usd ? 'USD' : 'KRW'
      return [{ currency }, { currency, buying_power: data.amount }]
    }
    case 'sellable': {
      const instrument = { symbol: data.symbol, market: data.market }
      return [instrument, { ...instrument, sellable_quantity: data.quantity }]
    }
    case 'cancel':
      return [{}, { order_id: data.id, original_order_id: data.original }]
    case 'order':
      return [
        {
          symbol: data.symbol,
          market: data.market,
          side: data.buy ? 'BUY' : 'SELL',
          order_type: data.limit ? 'LIMIT' : 'MARKET',
          quantity: data.quantity,
          price: data.price,
        },
        {
          order_id: data.id,
          order_date: data.usd ? '2026-12-22' : '2026-12-23',
          ordered_at: '2026-12-23T' + time + '.000+09:00',
          currency: data.usd ? 'USD' : 'KRW',
          expected_order_price: data.price,
          expected_order_amount: data.total,
          expected_fee: 0,
          expected_tax: 0,
        },
      ]
  }
}

// 모의 API 경로와 헤더는 저장된 합성 필드로만 구성한다.
function makeEntry({ data, sequence, startedAt, time }: MockSample) {
  const { kind } = data
  const [input, result] = fields(data, time)
  const [title, method, suffix, ms] = routes[kind]
  const headers: Record<string, string> = { 'account-sequence': String(sequence) }
  if (kind === 'order') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = data.key
  }
  let path = '/api/v1/orders' + suffix
  if (method === 'GET')
    path += '?' + new URLSearchParams(Object.entries(input).map(([k, v]) => [k, String(v)]))
  if (kind === 'cancel') path += '/' + encodeURIComponent(result.original_order_id) + '/cancel'
  const request: { headers: Record<string, string>; query?: Fields; body?: Fields } = { headers }
  if (method === 'GET') request.query = input
  if (kind === 'order') request.body = input
  return {
    mock: true as const,
    screen: 'stock' as const,
    date: traceDate(startedAt),
    time: traceTime(startedAt),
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
const accountTitles: Record<AccountTrace['path'], string> = {
  '/api/v1/instruments': '종목 목록 조회',
  '/api/v1/instruments/detail': '종목 상세 조회',
  '/api/v1/instruments/orderbook': '호가 조회',
  '/api/v1/instruments/charts': '일봉 조회',
  '/api/v1/instruments/prices': '현재가 조회',
  '/api/v1/accounts': '계좌 목록 조회',
  '/api/v1/positions': '보유 주식 조회',
  '/api/v1/cash-balance': '추정예수금 조회',
  '/api/v1/exchange-rate/base?base_currency=USD': '고시환율 조회',
  '/api/v1/exchange-rate/applied?sell_currency=KRW&buy_currency=USD': '달러 매수 환율 조회',
  '/api/v1/exchange-rate/applied?sell_currency=USD&buy_currency=KRW': '달러 매도 환율 조회',
}
export function accountEntry(entry: AccountTrace) {
  return {
    ...entry,
    mock: false as const,
    method: entry.path === '/api/v1/instruments/prices' ? 'POST' : 'GET',
    date: traceDate(entry.startedAt),
    time: traceTime(entry.startedAt),
    title: accountTitles[entry.path] ?? accountTitles[entry.path.split('?')[0]] ?? 'API 조회',
  }
}
export type Trace = ReturnType<typeof makeEntry>
export type DisplayTrace = Trace | ReturnType<typeof accountEntry>
const run = crypto.randomUUID()
let traces: MockSample[] = []
let seeded = false
let saved = Promise.resolve()
let failed = false
function write(action: 'seed' | 'append' | 'clear', samples: MockSample[] = []) {
  saved = saved
    .then(async () => {
      await mockTraces(action, samples)
      if (action === 'clear') failed = false
    })
    .catch(() => {
      failed = true
    })
}
function record(...samples: MockSample[]) {
  traces = [...samples.slice().reverse(), ...traces].slice(0, 1000)
  if (seeded) write('append', samples)
}
export function clear() {
  traces = []
  if (seeded) write('clear')
}
export async function restoreTraces() {
  await saved
  if (failed) throw Error('MOCK_TRACE')
  const pending = saved
  const records = await mockTraces('read')
  if (pending === saved) traces = records
}
const validId = (value: string | null) => value && /^(KR|US)-\d{8}-\d{3}-\d{10}$/.test(value)
const validTime = (time: string) => /^\d\d:\d\d:\d\d$/.test(time)
const validSecurity = (s: Security) =>
  s && /^[A-Z0-9]{1,6}$/.test(s.id) && ['KOSPI', 'NASDAQ'].includes(s.market)
export function traceOrder(sequence: number, s: Security, o: Order, historical = false) {
  if (!validId(o.id) || !validTime(o.time) || !validSecurity(s)) return
  const startedAt = historical ? Date.parse('2026-12-23T' + o.time + '+09:00') : Date.now()
  if (o.action === 'CANCEL' && validId(o.original)) {
    record({
      sequence,
      time: o.time,
      startedAt,
      data: { kind: 'cancel', id: o.id, original: o.original!, run: historical ? null : run },
    })
    return
  }
  if (o.action !== 'NEW_ORDER' || !['LIMIT', 'MARKET'].includes(o.type) || !['BUY', 'SELL'].includes(o.side))
    return
  const price = Number(o.price),
    quantity = Number(o.quantity)
  const total = o.expectedAmount
    ? Number(o.expectedAmount)
    : Number(BigInt(o.quantity) * units(o.price ?? '0', s.currency)) / (s.us ? 100 : 1)
  if (![price, quantity, total].every((v) => Number.isFinite(v) && v >= 0)) return
  record({
    sequence,
    time: o.time,
    startedAt,
    data: {
      kind: 'order',
      key: crypto.randomUUID(),
      id: o.id,
      symbol: s.id,
      market: s.market,
      buy: o.side === 'BUY',
      limit: o.type === 'LIMIT',
      usd: s.us,
      price,
      quantity,
      total,
    },
  })
}
export function seed(accounts: Account[], catalog: Catalog) {
  if (seeded) return
  accounts
    .flatMap((a) => a.orders.map((o) => ({ o, sequence: a.accountSequence })))
    .sort((x, y) => x.o.time.localeCompare(y.o.time))
    .forEach(({ o, sequence }) => traceOrder(sequence, catalog[o.symbol], o, true))
  seeded = true
  write('seed', traces.slice().reverse())
}
export function traceCapacity(a: Account, s: Security, time: string) {
  if (!validSecurity(s) || !validTime(time)) return
  const sequence = a.accountSequence,
    startedAt = Date.now()
  record(
    { sequence, startedAt, time, data: { kind: 'buyable', usd: s.us, amount: Number(a.power[+s.us]) } },
    {
      sequence,
      startedAt,
      time,
      data: { kind: 'sellable', symbol: s.id, market: s.market, quantity: Number(holding(a, s).sellable) },
    },
  )
}
export function entries(id?: string, sequence?: number, orders: Order[] = []) {
  if (!id || sequence === undefined) return traces.map(makeEntry)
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
  return traces
    .filter(
      (t) =>
        t.sequence === sequence &&
        (t.data.kind === 'order' || (t.data.kind === 'cancel' && (!t.data.run || t.data.run === run))) &&
        ids.has(t.data.id),
    )
    .map(makeEntry)
}
