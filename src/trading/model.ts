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
export function decimal(amount: bigint, currency: string) {
  if (currency === 'KRW') return String(amount)
  return String(amount / 100n) + '.' + String(amount % 100n).padStart(2, '0')
}

export const stockKey = (stock: Pick<Instrument, 'market' | 'symbol'>) => stock.market + ':' + stock.symbol

export type Instrument = { market: string; symbol: string; name: string; securityType?: string }
const regionByMarket = new Map([
  ['KOSPI', 'KR'],
  ['KOSDAQ', 'KR'],
  ['NASDAQ', 'US'],
  ['NYSE', 'US'],
  ['AMEX', 'US'],
])
export function instrumentInfo({ market, symbol, name, securityType }: Instrument) {
  const region = regionByMarket.get(market) ?? market
  const ticker = region === 'US' && securityType && securityType !== 'STOCK'
  return {
    key: stockKey({ market, symbol }),
    market,
    symbol,
    name: ticker ? symbol : name,
    officialName: name,
    region,
    securityType,
    listing: market + ' · ' + (ticker ? securityType : symbol),
  }
}
export type InstrumentInfo = ReturnType<typeof instrumentInfo>
export type NamedStock = { id: string; info: InstrumentInfo; alias?: string }
export type Directory = Record<string, NamedStock>

// 한 스냅샷의 여러 계좌가 같은 종목 정보를 공유한다. 시세와 잔고는 보관하지 않는다.
export function instrumentDirectory(directory?: Directory) {
  const entries = new Map<string, InstrumentInfo>()
  return (stock: Instrument) => {
    const key = stockKey(stock)
    const existing = entries.get(key)
    if (existing) return existing
    const securityType = directory?.[key]?.info.securityType ?? stock.securityType
    const info = instrumentInfo({ ...stock, securityType })
    entries.set(key, info)
    return info
  }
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
export const rateLabel = (fx: bigint) => num(fx / 100n) + '.' + String(fx % 100n).padStart(2, '0') + '원'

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
