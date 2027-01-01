// 데모 빌드 전용. 명세의 테스트 JSON이나 사용자의 계좌·시세를 읽지 않는다.
import { today, shift } from './trading/orders/history'
import { tradingScope } from './desktop'
import { amountText, amounts, currency, type Input, type Order, type Query } from './trading/orders/model'
import type { Id } from './trading/quotes'
import { traceDate } from './trading/clock'
import type { LiveSnapshot } from './trading/live'

const started = Date.now()
const day = (ago = 0) => traceDate(started - ago * 86400000).replaceAll('.', '-')
const now = () => new Date().toISOString()
const stocks = [
  ['KOSPI', '005930', '삼성전자', 'STOCK'],
  ['KOSDAQ', '035760', 'CJ ENM', 'STOCK'],
  ['NASDAQ', 'QQQ', '인베스코 QQQ', 'ETF'],
  ['NASDAQ', 'DEMO', '소액 호가 예시', 'STOCK'],
  ['NYSE', 'KO', '코카콜라', 'STOCK'],
  ['AMEX', 'SPY', 'SPDR S&P 500', 'ETF'],
].map(([market, symbol, name, security_type]) => ({ market, symbol, name, security_type }))
const accounts = [
  { accountRef: 'example-a', name: '종합계좌', accountNumber: '00000000001', orderable: false },
  { accountRef: 'example-b', name: '주식계좌', accountNumber: '00000000002', orderable: true },
]
const rates = { baseRate: '1400.50', buyRate: '1407.20', sellRate: '1390.25' }
function snapshot(): LiveSnapshot {
  const deposits = (amount: string, won: string) =>
    [0, 1, 2].map((bizDay) => ({ bizDay, bizDate: day(-bizDay), deposit: amount, krwDeposit: won }))
  return {
    fetchedAt: Date.now(),
    receivedAt: now(),
    baseRate: rates.baseRate,
    accounts: accounts.map(({ accountRef, orderable, name, accountNumber }, i) => ({
      accountRef,
      name,
      accountNumber,
      isOpenapiOrderable: orderable,
      buyRate: i ? rates.buyRate : null,
      sellRate: i ? rates.sellRate : null,
      krw: deposits('3000000', '3000000'),
      usd: deposits('200', '280100'),
      positions: i
        ? [
            {
              ...stocks[2],
              currency: 'USD',
              quantity: '5',
              averagePurchasePrice: '550',
              lastPrice: '540.12',
              tradeStatus: 'TRADABLE',
              marketValue: '2700.6',
              profitLoss: { amount: '-49.4', rate: '-0.01796' },
            },
          ]
        : [
            {
              ...stocks[0],
              currency: 'KRW',
              quantity: '20',
              averagePurchasePrice: '80000',
              lastPrice: '82600',
              tradeStatus: 'TRADABLE',
              marketValue: '1652000',
              profitLoss: { amount: '52000', rate: '0.0325' },
            },
          ],
    })),
  }
}
function market(q: { kind: string; id: Id; market: string; instruments: Id[] }) {
  const usd = (id: Id) => currency(id) === 'USD'
  if (q.kind === 'list')
    return {
      market: q.market,
      list_date: day(),
      fetched_at: Date.now(),
      stocks: stocks.filter((s) => s.market === q.market),
    }
  if (q.kind === 'prices')
    return q.instruments.map((id) =>
      id.symbol === 'DEMO'
        ? { price: '0.1234', change: '0.0100', rate: '0.0882' }
        : usd(id)
          ? { price: '540.12', change: '-3.4', rate: '-0.0063' }
          : { price: '82600', change: '1100', rate: '0.0135' },
    )
  const us = usd(q.id)
  const small = q.id.symbol === 'DEMO'
  if (q.kind === 'detail')
    return {
      open: small ? '0.1200' : us ? '542.86' : '81700',
      high: small ? '0.1260' : us ? '544.48' : '83200',
      low: small ? '0.1180' : us ? '537.84' : '81300',
      upperLimit: us ? null : '105900',
      volume: '4784768',
      value: small ? '590440.37' : us ? '2584346120' : '395221836800',
      securityType: stocks.find((s) => s.symbol === q.id.symbol)?.security_type,
    }
  if (q.kind === 'book')
    return {
      closing: false,
      levels: Array.from({ length: 20 }, (_, i) => ({
        side: i < 10 ? 'ASK' : 'BID',
        price: small
          ? amountText(BigInt(1244 - i), true)
          : us
            ? ((54021 - i) / 100).toFixed(2)
            : String(83600 - i * 100),
        quantity: String(3000 + ((i * 7001) % 11500)),
      })),
    }
  if (q.kind === 'chart')
    return {
      nextKey: null,
      candles: Array.from({ length: 540 }, (_, i) => {
        const mid =
          (small ? 0.1234 : us ? 540.12 : 82600) *
          (1 - (539 - i) * 0.00046 + 0.018 * Math.sin(i * 0.47) + 0.026 * Math.cos(i * 0.17))
        const price = (n: number) => (mid * n).toFixed(small ? 4 : us ? 2 : 0)
        return {
          date: day(539 - i),
          open: price(1),
          high: price(1.011),
          low: price(0.989),
          close: price(1 + 0.008 * Math.sin(i)),
          volume: String(400000 + ((i * 15743) % 300000)),
        }
      }).filter((row) => ![0, 6].includes(new Date(row.date).getUTCDay())),
    }
  throw { reason: 'INVALID_REQUEST' }
}

const domesticTypes = [
  'LIMIT',
  'LIMIT',
  'LIMIT',
  'MIDPOINT',
  'CONDITIONAL_LIMIT',
  'OPTIMAL',
  'PRE_HOURS_CLOSE',
  'AFTER_HOURS_CLOSE',
  'AFTER_HOURS_SINGLE',
  'MARKET',
]
const usTypes = ['LIMIT', 'MOC', 'LOC', 'MARKET']

function records(account: string) {
  return Array.from({ length: 46 }, (_, i): Order => {
    const us = i % 2 === 1
    const types = us ? usTypes : domesticTypes
    const orderType = types[Math.floor(i / 2) % types.length]
    const daysAgo = Math.max(0, i - 5)
    const orderDay = shift(today(us), -daysAgo)
    const minutesAgo = [5, 0, 1, 2, 3, 4][i] ?? i
    const time = new Date(started - daysAgo * 86400000 - minutesAgo * 60000).toISOString()
    const price = us ? '540.12' : '82600'
    const id = (n: number) => 'DEMO-' + account.slice(-1) + '-' + n
    const fill = {
      filled_at: time,
      filled_price: price,
      filled_quantity: '2',
      fee: us ? '0.54' : '24',
      tax: '0',
    }
    const canceled = i === 2,
      open = i < 2,
      rejected = i === 6
    return {
      market: us ? 'NASDAQ' : 'KOSPI',
      symbol: us ? 'QQQ' : '005930',
      side: i === 0 || i % 3 ? 'BUY' : 'SELL',
      order_id: id(i),
      order_date: orderDay,
      ordered_at: time,
      order_type: orderType,
      order_action: canceled ? 'CANCEL' : i === 4 ? 'REPLACE' : 'NEW_ORDER',
      original_order_id: canceled ? id(4) : i === 4 ? id(0) : undefined,
      order_price:
        !canceled && ['LIMIT', 'CONDITIONAL_LIMIT', 'AFTER_HOURS_SINGLE', 'LOC'].includes(orderType)
          ? price
          : '0',
      order_quantity: canceled ? '3' : i === 4 ? '5' : i === 0 ? '7' : '2',
      open_quantity: open ? '2' : '0',
      status: open
        ? 'NEW'
        : canceled
          ? 'CANCELED'
          : rejected
            ? 'REJECTED'
            : i === 4
              ? 'PARTIAL_FILLED'
              : 'FILLED',
      rejection_reason: rejected ? '거래 가능 시간 종료' : undefined,
      ...(open || canceled || rejected
        ? {}
        : {
            execution: { ...fill, filled_amount: us ? '1080.24' : '165200' },
            executions: [{ ...fill, destination: us ? undefined : 'KRX' }],
          }),
    }
  })
}

export function simulate(command: string, args: Record<string, unknown>) {
  if (command === 'credential_startup') return
  if (command === 'credential_session')
    return {
      registered: true,
      error: null,
      session: {
        scope: tradingScope,
        issuedAt: started,
        expiresAt: started + 86400000 * 365,
        accountCount: 2,
        stockCount: 1,
      },
    }
  if (command === 'instrument_catalog') return []
  if (args.issuedAt !== started) throw { reason: 'EXPIRED_TOKEN' }
  if (command === 'market_read') return market(args.query as Parameters<typeof market>[0])
  if (command === 'account_snapshot') return snapshot()
  if (command === 'market_rates') return { ...rates, fetchedAt: Date.now(), receivedAt: now() }
  if (command === 'account_traces') return { entries: [], failed: false }
  if (command === 'order_accounts') return accounts
  const a = accounts.find((row) => row.accountRef === args.accountRef)
  if (!a) throw { reason: 'ACCOUNT_UNAVAILABLE' }
  if (command === 'order_detail') {
    const row = records(a.accountRef).find((r) => r.order_id === args.orderId)
    if (!row) throw { reason: 'INVALID_REQUEST' }
    return row
  }
  if (command === 'order_list') {
    const q = args.query as Query,
      s = q.instrument
    const rows = records(a.accountRef)
      .sort((a, b) => b.ordered_at.localeCompare(a.ordered_at))
      .filter(
        (r) =>
          (!s || (s.market === r.market && s.symbol === r.symbol)) &&
          (q.scope === 'OPEN'
            ? r.status === 'NEW'
            : r.status !== 'NEW' && r.order_date! >= q.from && r.order_date! <= q.to),
      )
    const first = q.scope === 'CLOSED' ? Number(q.cursor ?? 0) : 0
    return {
      data_at: now(),
      orders: rows.slice(first, first + 20),
      has_next: rows.length > first + 20,
      next_cursor: String(first + 20),
    }
  }
  if (!a.orderable) throw { reason: 'ACCOUNT_UNAVAILABLE' }
  if (command === 'order_capacity')
    return {
      data_at: now(),
      ...(args.side === 'BUY'
        ? { buying_power: currency(args.instrument as Id) === 'USD' ? '5000.0025' : '4956000' }
        : { sellable_quantity: '5' }),
    }
  if (command === 'order_check') {
    const input = args.input as Input,
      us = currency(input) === 'USD'
    const { error, quantity, total } = amounts(input)
    const marketPrice = input.symbol === 'DEMO' ? 1235n : us ? 5401200n : 1059000000n
    const value = total || marketPrice * quantity
    if (error || (input.side === 'SELL' ? quantity > 5n : value > (us ? 50000025n : 49560000000n)))
      throw { reason: 'INSUFFICIENT' }
    return {
      data_at: now(),
      order_date: today(us),
      currency: currency(input),
      expected_order_amount: amountText(value, us),
      expected_fee: us ? '0.54' : '37',
      expected_tax: '0',
      warnings: [],
    }
  }
  throw { reason: 'FOMO_SYNTHETIC_ONLY' }
}
