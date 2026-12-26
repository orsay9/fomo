import type demo from '../../fixtures/workspace.json'

type Stamp = { sessionId: string; revision: number; dataAt: string }
type Summary = { stocks: string; cash: string; total: string }
type Level = { side: 'ASK' | 'BID'; price: string; quantity: string }
export type Stock = (typeof demo)['instruments'][number] & { book?: Level[] }
export type Snapshot = Omit<typeof demo, 'instruments'> &
  Stamp & {
    workspaceId: string
    summary: Summary
    instruments: Stock[]
  }
export type MarketUpdate = Stamp & Pick<Stock, 'market' | 'symbol' | 'currency' | 'price' | 'change' | 'book'>
export type AccountUpdate = Stamp & { accountRef: string; summary: Summary }
export type Candle = { date: string; close: string }
export const pages = ['대시보드', '차트', '주문', '잔고', '주문·체결'] as const
export type Page = (typeof pages)[number]
export const rangeCodes = { '1개월': '1m', '3개월': '3m', '6개월': '6m', '1년': '1y' } as const
export type Range = keyof typeof rangeCodes
export type RangeCode = (typeof rangeCodes)[Range]
export const pageCodes = {
  대시보드: 'dashboard',
  차트: 'chart',
  주문: 'dashboard',
  잔고: 'balance',
  '주문·체결': 'orders',
}
export type Draft = { side: '매수' | '매도'; price: string; quantity: string }

export const stockKey = (stock: Pick<Stock, 'market' | 'symbol'>) => stock.market + ':' + stock.symbol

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

export function trend(candles: Candle[], range: Range, currentPrice: string) {
  const values = candles.map((candle, index) =>
    Number(index === candles.length - 1 ? currentPrice : candle.close),
  )
  const labels = [0, 1, 2, 3].map((index) => {
    const date = candles[Math.round(((candles.length - 1) * index) / 3)].date
    const [year, month, day] = date.split('-').map(Number)
    return range === '1년' ? (year % 100) + '.' + month : month + '.' + day
  })
  return { values, labels }
}
