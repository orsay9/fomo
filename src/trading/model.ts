import type demo from '../../tests/fixtures/workspace.json'

type Stamp = { sessionId: string; revision: number; dataAt: string }
type Summary = { stocks: string; cash: string; total: string }
type Level = { side: 'ASK' | 'BID'; price: string; quantity: string }
export type Stock = (typeof demo)['instruments'][number] & { book?: Level[] }
export type Snapshot = Omit<typeof demo, 'instruments' | 'portfolios'> &
  Stamp & {
    workspaceId: string
    pollIntervalMs: number
    nextPollInMs: number
    summary: Summary
    instruments: Stock[]
    portfolios: Account[]
  }
export type MarketUpdate = Stamp & Pick<Stock, 'market' | 'symbol' | 'currency' | 'price' | 'change' | 'book'>
type ExchangeQuote = {
  accountSequence: number
  isOpenapiOrderable: boolean
  buyRate: string | null
  sellRate: string | null
}
export type AccountUpdate = Stamp & {
  accountRef: string
  summary: Summary
  baseRate: string
  exchangeRates: ExchangeQuote[]
}
export type Candle = { date: string; open: string; high: string; low: string; close: string; volume: string }
export const rangeCodes = { '1개월': '1m', '3개월': '3m', '6개월': '6m', '1년': '1y' } as const
export type Range = keyof typeof rangeCodes
export type RangeCode = (typeof rangeCodes)[Range]
// Rust에서 자릿수를 검증한 금액만 고정소수점 정수로 읽는다.
function scaled(value: string, digits: number) {
  const [integer, fraction = ''] = value.split('.')
  return BigInt(integer + fraction.padEnd(digits, '0'))
}
export const hundredths = (value: string) => scaled(value, 2)
export function units(value: string, currency: string): bigint {
  return currency === 'KRW' ? BigInt(value) : hundredths(value)
}

export function decimal(amount: bigint, currency: string) {
  if (currency === 'KRW') return String(amount)
  return String(amount / 100n) + '.' + String(amount % 100n).padStart(2, '0')
}

export function stepValue(value: bigint, increment: bigint, direction: 1n | -1n) {
  if (value <= 0n) return null
  const remainder = value % increment
  const next = direction > 0n ? value + increment - remainder : value - (remainder || increment)
  return next > 0n ? next : null
}

export const stockKey = (stock: Pick<Stock, 'market' | 'symbol'>) => stock.market + ':' + stock.symbol

export type Instrument = Pick<Stock, 'market' | 'symbol' | 'name'> & { securityType?: string }
const regionByMarket = new Map([
  ['KOSPI', 'KR'],
  ['KOSDAQ', 'KR'],
  ['NASDAQ', 'US'],
  ['NYSE', 'US'],
  ['AMEX', 'US'],
])
export function instrumentInfo({ market, symbol, name, securityType }: Instrument) {
  const region = regionByMarket.get(market) ?? market
  return {
    key: stockKey({ market, symbol }),
    market,
    symbol,
    name,
    region,
    securityType,
    tabTitle: region === 'US' && securityType !== 'STOCK' ? symbol : name,
    listing: market + ' · ' + symbol,
  }
}
export type InstrumentInfo = ReturnType<typeof instrumentInfo>
export type NamedStock = { id: string; info: InstrumentInfo; alias?: string }
export type Directory = Record<string, NamedStock>

// 한 스냅샷의 여러 계좌가 같은 종목 정보를 공유한다. 시세와 잔고는 보관하지 않는다.
export function instrumentDirectory() {
  const entries = new Map<string, InstrumentInfo>()
  return (stock: Instrument) => {
    const key = stockKey(stock)
    const existing = entries.get(key)
    if (existing) return existing
    const info = instrumentInfo(stock)
    entries.set(key, info)
    return info
  }
}

export function security(raw: Stock, identify = instrumentInfo) {
  const amount = (v: string) => units(v, raw.currency)
  return {
    ...raw,
    raw,
    info: identify(raw),
    id: raw.symbol,
    us: raw.currency === 'USD',
    price: amount(raw.price),
    change: amount(raw.change),
    tick: amount(raw.tick),
    upper: raw.upperLimit ? amount(raw.upperLimit) : null,
    book: raw.book?.map((l) => ({ ...l, price: amount(l.price), size: BigInt(l.quantity) })),
  }
}
export type Security = ReturnType<typeof security>
export type Catalog = Record<string, Security>

export function tradingCatalog(stocks: Stock[]) {
  const identify = instrumentDirectory()
  const items = stocks.map((stock) => security(stock, identify))
  const catalog: Catalog = Object.fromEntries(items.map((s) => [s.id, s]))
  return { items, catalog }
}

export function formatAccountNumber(value: string) {
  const digits = value.replace(/[-\s]/g, '')
  if (!/^\d{11}$/.test(digits)) return value
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`
}

export const num = (n: bigint | number) => n.toLocaleString('ko-KR')
export function money(n: bigint, s?: { us: boolean }, suffix = true) {
  const abs = n < 0n ? -n : n
  return (
    (n < 0n ? '−' : '') +
    (s?.us
      ? '$' + num(abs / 100n) + '.' + String(abs % 100n).padStart(2, '0')
      : num(abs) + (suffix ? '원' : ''))
  )
}
export const signed = (n: bigint, s?: { us: boolean }) => (n > 0n ? '+' : '') + money(n, s)

// 시세와 계좌 잔고의 정수 단위(scale)가 다르므로 계산을 마친 값만 여기서 절사한다.
export type StockField = 'price' | 'average' | 'investment' | 'amount' | 'change'
export function stockMoney(n: bigint, scale: bigint, us: boolean, field: StockField, suffix = true) {
  const precise = field === 'price' || field === 'average' || field === 'investment'
  if (us && precise && n > 0n && n < scale) {
    return '$0.' + String((n * 10000n) / scale).padStart(4, '0')
  }
  const units = (n * (us ? 100n : 1n)) / scale
  return (field === 'change' && units > 0n ? '+' : '') + money(units, { us }, suffix)
}

export const tint = (n: bigint) => (n > 0n ? 'up' : n < 0n ? 'down' : '')
export const round = (n: bigint, base: bigint) => (n + (n < 0n ? -base : base) / 2n) / base
export const rate = (n: bigint, base: bigint) =>
  base <= 0n
    ? '—'
    : (n > 0n ? '+' : n < 0n ? '−' : '') + decimal(round((n < 0n ? -n : n) * 10000n, base), 'USD') + '%'
export const pct = (s: Security) => rate(s.change, s.price - s.change)
export const won = (cents: bigint, fx: bigint) => round(cents * fx, 10000n)
export const depositPair = ([krw, usd]: string[]) => [BigInt(krw), scaled(usd, 4)]
export const depositWon = (dollars: bigint, fx: bigint) => round(dollars * fx, 1_000_000n)
export function dollarCash(dollars: bigint) {
  const abs = dollars < 0n ? -dollars : dollars
  const remainder = abs % 100n
  const subcents = remainder ? String(remainder).padStart(2, '0') : ''
  return (dollars < 0n ? '−' : '') + money(abs / 100n, { us: true }) + subcents
}
export const krw = (amount: bigint, s: Security, fx: bigint) => (s.us ? won(amount, fx) : amount)
export const rateLabel = (fx: bigint) => num(fx / 100n) + '.' + String(fx % 100n).padStart(2, '0') + '원'

type Portfolio = (typeof demo)['portfolios'][number]
type Example = Portfolio['orders'][number]
export type Order = Omit<Example, 'fills'> & { fills: Example['fills'][number][] }
export type Account = Omit<Portfolio, 'orders' | keyof ExchangeQuote> & ExchangeQuote & { orders: Order[] }
export function valuationRate(a: Account | undefined, base: bigint) {
  return a?.isOpenapiOrderable && a.buyRate && a.sellRate ? hundredths(a.sellRate) : base
}
export function referenceAccount(accounts: Account[]) {
  return accounts.reduce<Account | undefined>(
    (first, a) => (a.isOpenapiOrderable && (!first || first.accountSequence > a.accountSequence) ? a : first),
    undefined,
  )
}
export const pair = (v: string[]) => [BigInt(v[0]), units(v[1], 'USD')]
export function holding(a: Account, s: Security) {
  const h = a.holdings.find((h) => h.symbol === s.id)
  const quantity = BigInt(h?.quantity ?? 0),
    average = units(h?.average ?? '0', s.currency)
  const value = quantity * s.price
  const investment = average * quantity
  return { s, quantity, average, sellable: BigInt(h?.sellable ?? 0), investment, value, pnl: value - investment }
}
export type Sort = { key: string; dir: number }
export const unsorted: Sort = { key: '', dir: 1 }
export function toggle(sort: Sort, key: string, numeric: boolean) {
  const dir = numeric ? -1 : 1
  return sort.key !== key ? { key, dir } : sort.dir === dir ? { key, dir: -dir } : unsorted
}
export function compare(a: string | bigint, b: string | bigint, sort: Sort) {
  return (
    sort.dir *
    (typeof a === 'string' ? a.localeCompare(String(b), 'ko') : a === b ? 0 : a < BigInt(b) ? -1 : 1)
  )
}
export const orderTypes = { LIMIT: '지정가', MARKET: '시장가' }
export type Draft = { side: '매수' | '매도'; type: keyof typeof orderTypes; price: string; qty: string }
export const priceText = (value: bigint, s: Security) => money(value, s, false).replace('$', '')
export const initialDraft = (s: Security): Draft => ({
  side: '매수',
  type: 'LIMIT',
  price: priceText(s.price, s),
  qty: '1',
})
