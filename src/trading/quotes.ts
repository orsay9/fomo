import { num, round, stockMoney, type Candle, type InstrumentInfo } from './model'
import { marketRead } from '../desktop'

export const markets = { 한국: ['KOSPI', 'KOSDAQ'], 미국: ['NYSE', 'NASDAQ', 'AMEX'] } as const
export const listingInterval = 86_400_000
export const stockInterval = 10_000
export const watchInterval = 60_000
export const accountInterval = 60_000

export type Listing = {
  market: string
  list_date: string
  fetched_at: number
  stocks: { market: string; symbol: string; name: string; security_type: string }[]
}
export type Id = Pick<InstrumentInfo, 'symbol' | 'market'>
export type Quote = { price: string; change: string; rate: string }
export type Level = { side: 'ASK' | 'BID'; price: string; quantity: string }
export type Depth = { levels: Level[]; closing: boolean }
export type DailyPage = { candles: Candle[]; nextKey: string | null }
export type Stats = Record<'open' | 'high' | 'low' | 'volume' | 'value', string | null> & {
  upperLimit?: string | null
  lowerLimit?: string | null
  securityType?: string
  leverage?: string | null
}
export interface Reads {
  list: [{ market: string; force: boolean }, Listing]
  prices: [{ instruments: Id[] }, (Quote | null)[]]
  book: [{ id: Id }, Depth]
  detail: [{ id: Id }, Stats]
  chart: [{ id: Id; nextKey: string | null }, DailyPage]
}

export const pairOf = ({ market, symbol }: Id) => ({ market, symbol })
export async function prices(
  issuedAt: number,
  names: InstrumentInfo[],
  stopped: () => boolean,
  watch = false,
) {
  const quotes = new Map<string, Quote | null>()
  const unique = [...new Map(names.map((s) => [s.key, s])).values()]
  for (let i = 0; i < unique.length; i += 100) {
    if (stopped()) break
    const batch = unique.slice(i, i + 100)
    const data = await marketRead(issuedAt, 'prices', { instruments: batch.map(pairOf) }, watch)
    batch.forEach((s, j) => quotes.set(s.key, data[j]))
  }
  return quotes
}

// 시세의 단위는 원과 달러 모두 1/10,000이다.
export function fixed(text: string) {
  const [whole, frac = ''] = text.split('.')
  return BigInt(whole + frac.padEnd(4, '0'))
}
export function amount(n: bigint, places = 0, sign = false) {
  const abs = n < 0n ? -n : n
  const frac = String(abs % 10000n)
    .padStart(4, '0')
    .replace(/0+$/, '')
    .padEnd(places, '0')
  return (n < 0n ? '−' : sign && n > 0n ? '+' : '') + num(abs / 10000n) + (frac ? '.' + frac : '')
}
export function quoteText(
  n: bigint,
  us: boolean,
  field: 'price' | 'change' | 'amount' = 'price',
  suffix = true,
) {
  return stockMoney(n, 10000n, us, field, suffix)
}
export const percent = (rate: string) => amount(fixed(rate) * 100n, 2, true) + '%'

export interface MarketRates {
  fetchedAt: number
  receivedAt: string
  baseRate: string
  buyRate: string | null
  sellRate: string | null
}

// 고시환율 소수 자릿수는 현재가와 다르므로 원화환산을 마친 뒤에 반올림한다.
export function exchange(value: string) {
  const [whole, frac = ''] = value.split('.')
  const scale = 10n ** BigInt(frac.length)
  const raw = BigInt(whole + frac)
  return {
    display: round(raw * 100n, scale),
    compare: (amount: bigint, us: boolean) => amount * (us ? raw : scale),
    asWon: (amount: bigint) => round(amount * raw, 10000n * scale) * 10000n,
  }
}
