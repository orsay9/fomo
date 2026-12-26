import type demo from '../../fixtures/workspace.json'

export type Snapshot = typeof demo & { summary: { stocks: string; cash: string; total: string } }
export type Stock = Snapshot['instruments'][number]
export const pages = ['대시보드', '차트', '주문', '잔고', '주문·체결'] as const
export type Page = (typeof pages)[number]
export const days = { '1개월': 21, '3개월': 62, '6개월': 126, '1년': 250 }
export type Range = keyof typeof days
export type Draft = { side: '매수' | '매도'; price: string; quantity: string }

export const stockKey = (stock: Stock) => stock.market + ':' + stock.symbol

interface TradingState {
  item: Stock
  page: Page
  range: Range
  drafts: Record<string, Draft>
}

export function startTrading(item: Stock): TradingState {
  return { item, page: '대시보드', range: '3개월', drafts: {} }
}

export function currentDraft({ item, drafts }: TradingState): Draft {
  return drafts[stockKey(item)] ?? { price: item.price, quantity: '1', side: '매수' }
}

type Change = { page: Page } | { range: Range } | { item: Stock } | { draft: Draft }

export function changeTrading(state: TradingState, change: Change): TradingState {
  if ('item' in change) {
    return { ...state, item: change.item, page: state.page === '대시보드' ? '대시보드' : '차트' }
  }
  if ('draft' in change) {
    return { ...state, drafts: { ...state.drafts, [stockKey(state.item)]: change.draft } }
  }
  return { ...state, ...change }
}

// 금액은 원 또는 센트 단위로 유지한다. 입력 검증 전에는 변환하지 않는다.
export function units(value: string, currency: string): bigint {
  if (currency === 'KRW') return BigInt(value)
  const [integer, fraction = ''] = value.split('.')
  return BigInt(integer + fraction.padEnd(2, '0'))
}

export function decimal(amount: bigint, currency: string) {
  if (currency === 'KRW') return String(amount)
  return String(amount / 100n) + '.' + String(amount % 100n).padStart(2, '0')
}

export function money(amount: bigint, currency = 'KRW') {
  const [whole, part] = decimal(amount, currency).split('.')
  const grouped = BigInt(whole).toLocaleString('ko-KR')
  return currency === 'KRW' ? grouped + '원' : '$' + grouped + '.' + part
}

export function exchangeRate(value: string) {
  const [whole, fraction = ''] = value.split('.')
  const hundredths = fraction.padEnd(2, '0')
  return BigInt(whole).toLocaleString('ko-KR') + (hundredths === '00' ? '' : '.' + hundredths) + '원'
}

export function quote(item: Stock) {
  const price = units(item.price, item.currency)
  const change = units(item.change, item.currency)
  const magnitude = change < 0n ? -change : change
  const previous = price - change
  const sign = change < 0n ? '−' : change > 0n ? '+' : ''
  return {
    price: money(price, item.currency),
    tint: change < 0n ? 'fall' : change > 0n ? 'rise' : 'muted',
    delta: sign + money(magnitude, item.currency),
    percent: sign + decimal((magnitude * 10000n + previous / 2n) / previous, 'USD') + '%',
  }
}

export function validate(draft: Draft, stock: Stock) {
  const { currency } = stock
  const tick = units(stock.tick, currency)
  const shares = /^[0-9]{1,12}$/.test(draft.quantity) ? BigInt(draft.quantity) : 0n
  const format = currency === 'USD' ? /^[0-9]{1,12}(\.[0-9]{1,2})?$/ : /^[0-9]{1,12}$/
  const price = format.test(draft.price) ? units(draft.price, currency) : 0n
  const validPrice = price > 0n && price % tick === 0n
  const error = !shares
    ? '수량은 1주 이상, 12자리 이내의 정수로 입력하세요.'
    : !validPrice
      ? '지정가를 ' + money(tick, currency) + ' 단위로 입력하세요.'
      : ''
  return { shares, price, validPrice, tick, error, total: error ? '—' : money(price * shares, currency) }
}

export function stepValue(value: bigint, increment: bigint, direction: 1n | -1n) {
  if (value <= 0n) return null
  const remainder = value % increment
  const next = direction > 0n ? value + increment - remainder : value - (remainder || increment)
  return next > 0n ? next : null
}

export function trend(item: Stock, range: Range, asOf: string) {
  const count = days[range]
  let seed = count
  for (const byte of new TextEncoder().encode(item.symbol)) seed = (seed * 31 + byte) % 2147483647
  let value = 0
  const direction = item.change.startsWith('-') ? -1 : 1
  const values = Array.from({ length: count }, (_, i) => {
    seed = (seed * 16807) % 2147483647
    value = value * 0.84 + (seed / 2147483647 - 0.5) * 0.92
    const t = i / (count - 1)
    return value + direction * (3 * t + 0.35 * Math.sin(t * 19))
  })
  const labels = [-3, -2, -1, 0].map((offset) => {
    const date = new Date(asOf.slice(0, 10))
    if (range === '1개월') date.setUTCDate(date.getUTCDate() + offset * 10)
    else date.setUTCMonth(date.getUTCMonth() + offset * (range === '1년' ? 4 : range === '6개월' ? 2 : 1))
    const month = date.getUTCMonth() + 1
    return range === '1년' ? (date.getUTCFullYear() % 100) + '.' + month : month + '.' + date.getUTCDate()
  })
  return { values, labels }
}
