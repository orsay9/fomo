import daily from './fixtures/daily.json'
import { instruments } from './instruments'
import type { Id, Listing } from '../src/trading/quotes'

const other = [
  { market: 'NYSE', symbol: 'BRK.B', name: '버크셔 해서웨이 B', securityType: 'STOCK' },
  { market: 'AMEX', symbol: 'SAMPLE', name: '미국 지수 펀드', securityType: 'ETF' },
  { market: 'KOSDAQ', symbol: '777777', name: '테스트 반도체', securityType: 'STOCK' },
  { market: 'NASDAQ', symbol: 'SAMPLE', name: '나스닥 예시', securityType: 'STOCK' },
]
const once = new Map<string, number>()
export const savedLists = (): Record<string, Listing> =>
  JSON.parse(sessionStorage.getItem('market-fixture') ?? '{}')
export async function marketFixture(q: {
  kind: string
  market: string
  force: boolean
  id: Id
  instruments: Id[]
  nextKey: string | null
}) {
  const n = (once.get(q.kind) ?? 0) + 1
  once.set(q.kind, n)
  if (
    (location.search === '?token-first-failure' &&
      n === 1 &&
      ['prices', 'detail', 'book'].includes(q.kind)) ||
    (location.search === '?token-detail-error' && n === 2 && q.kind === 'detail')
  )
    throw { reason: 'NETWORK' }
  if (q.kind === 'list') {
    if (location.search === '?token-list-offline') throw { reason: 'NETWORK' }
    if (q.market === 'NASDAQ') {
      const attempt = (once.get('nasdaq') ?? 0) + 1
      once.set('nasdaq', attempt)
      if (location.search === '?token-list-retry' && attempt <= 2)
        throw { reason: attempt === 1 ? 'NETWORK' : 'RATE_LIMITED' }
      if (location.search === '?token-list-session' && q.force && attempt === 2) {
        await new Promise((done) => window.addEventListener('release-list', done, { once: true }))
        throw { reason: 'NETWORK' }
      }
    }
    if (location.search === '?token-list-error' && q.market === 'NASDAQ' && q.force)
      throw { reason: 'NETWORK' }
    const list = {
      market: q.market,
      list_date: '2026-12-23',
      fetched_at: Date.now(),
      stocks: [...instruments, ...other]
        .filter((s) => s.market === q.market)
        .map(({ market, symbol, name, securityType }) => ({
          market,
          symbol,
          name,
          security_type: securityType,
        })),
    }
    sessionStorage.setItem('market-fixture', JSON.stringify({ ...savedLists(), [q.market]: list }))
    return list
  }
  const us = (id: Id) => !id.market.startsWith('KOS')
  if (q.kind === 'prices') {
    if (location.search === '?token-market-error' && n === 2) throw { reason: 'RATE_LIMITED' }
    if (location.search === '?token-market-delay' && n === 2)
      await new Promise((r) => window.addEventListener('finish-market', r, { once: true }))
    if (location.search === '?token-sub-dollar')
      return q.instruments.map((id) =>
        us(id)
          ? { price: '0.5678', change: '-0.0345', rate: '-0.0573' }
          : { price: '82600.9999', change: '1100.9999', rate: '0.0135' },
      )
    return q.instruments.map((id) =>
      id.symbol === 'SAMPLE'
        ? null
        : us(id)
          ? { price: '540.1234', change: '-3.4000', rate: '-0.0063' }
          : { price: '82600.0000', change: '1100.0000', rate: '0.0135' },
    )
  }
  if (q.kind === 'detail')
    return {
      open: us(q.id) ? '542.86' : '81700',
      high: us(q.id) ? '544.48' : '83200',
      low: us(q.id) ? '537.84' : '81300',
      volume: us(q.id) ? '4784768.75' : '18432100',
      value: us(q.id) ? '2642415151.1234' : '1520320000000',
      leverage: q.id.symbol === 'QQQ' && location.search === '?token-inverse' ? '-2' : null,
    }
  if (q.kind === 'book') {
    if (location.search === '?token-depth-error' && n === 2) throw { reason: 'NETWORK' }
    if (location.search === '?token-closed') return { levels: [], closing: true }
    if (us(q.id) && location.search === '?token-book-units')
      return {
        levels: [
          { side: 'ASK', price: '540.12', quantity: '1.1250' },
          { side: 'BID', price: '0.3215', quantity: '25.5' },
        ],
        closing: false,
      }
    if (us(q.id)) return { levels: [], closing: false }
    return {
      levels: Array.from({ length: 20 }, (_, i) => ({
        side: i < 10 ? 'ASK' : 'BID',
        price: String(83600 - i * 100),
        quantity: String(3000 + ((i * 7001) % 11500)),
      })),
      closing: false,
    }
  }
  if (q.kind === 'chart') {
    const data = us(q.id) ? daily['NASDAQ:QQQ'] : daily['KOSPI:005930']
    if (us(q.id) && location.search.startsWith('?token-opening-')) {
      const mode = location.search.slice('?token-opening-'.length)
      const attempt = (once.get('opening') ?? 0) + 1
      once.set('opening', attempt)
      if (mode.startsWith('late') && attempt === 1)
        await new Promise((done) => window.addEventListener('release-chart', done, { once: true }))
      const date = mode === 'holiday' ? '2026-12-24' : mode === 'summer' ? '2027-07-06' : '2026-12-28'
      const last = { ...data.at(-1)!, date, volume: attempt === 1 ? '31000' : '72000' }
      return { candles: [...data.slice(-100, -1), last], nextKey: null }
    }
    if (location.search === '?token-chart-failure' && n === 2) throw { reason: 'NETWORK' }
    if (location.search.startsWith('?token-chart-race-') && n > 1) {
      const side = q.nextKey ? 'older' : 'latest'
      if (location.search.endsWith(side))
        await new Promise((done) => window.addEventListener('release-chart', done, { once: true }))
      if (q.nextKey) return { candles: data.slice(0, -96), nextKey: null }
      return { candles: [...data.slice(-99), { ...data.at(-1)!, date: '2026-12-24' }], nextKey: 'new' }
    }
    if (location.search === '?token-chart-empty' && n === 1) return { candles: [], nextKey: null }
    if (location.search === '?token-chart-late' && n === 2)
      await new Promise((done) => window.addEventListener('release-chart', done, { once: true }))
    if (['?token-chart-update', '?token-chart-late'].includes(location.search) && !q.nextKey && n > 1) {
      const last = { ...data.at(-1)!, high: '85000', low: '80500', close: '83900', volume: '19000000' }
      const candles = [...data.slice(-100, -1), last]
      if (n > 2) candles.push({ ...last, date: '2026-12-24', close: '84000' })
      if (n > 3) candles.push({ ...last, date: '2026-12-25', close: '84100' })
      return { candles, nextKey: 'past' }
    }
    if (q.nextKey) return { candles: data.slice(0, -100), nextKey: null }
    return { candles: data.slice(-100), nextKey: 'past' }
  }
  throw new Error('invalid market command')
}
