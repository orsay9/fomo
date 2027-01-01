import { formatAccountNumber, num } from '../model'
import { fixed, type Id } from '../quotes'

export type Side = 'BUY' | 'SELL'
type OrderFields = { price: string; quantity: string; orderType: 'LIMIT' | 'MARKET' }
export type Draft = OrderFields & { priceInvalid?: boolean; quantityInvalid?: boolean }
export type Input = Id & OrderFields & { side: Side; securityType?: string }
export type Account = { accountRef: string; name: string; accountNumber: string; orderable: boolean }
export const accountLabel = (a: Account) => a.name + ' · ' + formatAccountNumber(a.accountNumber)
export type Capacity = { data_at: string; buying_power?: string; sellable_quantity?: string }
export type Review = {
  data_at: string
  order_date: string
  currency: string
  expected_order_amount: string
  expected_fee: string
  expected_tax: string
  warnings: string[]
}
type Fill = {
  filled_price: string
  filled_quantity: string
  filled_at: string
  destination?: string
  fee?: string
  tax?: string
}
export type Order = Id & {
  uncertain?: boolean
  order_id: string
  original_order_id?: string
  order_action: string
  ordered_at: string
  order_date?: string
  order_type: string
  status: string
  order_quantity: string
  open_quantity?: string
  order_price?: string | null
  side: Side
  rejection_reason?: string
  execution?: Fill & { filled_amount: string }
  executions?: Fill[]
}
export type Query = { instrument?: Id } & (
  { scope: 'OPEN' } | { scope: 'CLOSED'; from: string; to: string; cursor?: string }
)
export type Orders = { data_at: string; orders: Order[]; has_next: boolean; next_cursor?: string }
export const emptyDraft = (): Draft => ({ orderType: 'LIMIT', price: '', quantity: '0' })
export const sideName = (side: Side) => (side === 'BUY' ? '매수' : '매도')
export const currency = (id: Pick<Id, 'market'>) => (id.market.startsWith('KOS') ? 'KRW' : 'USD')
export const supportedCode = (id: Id) => currency(id) === 'USD' || /^\d{6}$/.test(id.symbol)
export function format(value?: string | null, unit = '') {
  if (value == null) return '—'
  const [whole, fraction = ''] = value.split('.')
  const digits = fraction.replace(/0+$/, '').padEnd(unit === 'USD' ? 2 : 0, '0')
  return (
    (unit === 'USD' ? '$' : '') +
    num(BigInt(whole)) +
    (digits ? '.' + digits : '') +
    (unit === 'KRW' ? '원' : unit === 'USD' ? '' : unit)
  )
}
const scale = 10000n
const usdTick = (price: bigint) => (price < scale ? 1n : 100n)
export function amountText(value: bigint, us: boolean) {
  const whole = String(value / scale)
  if (!us) return whole
  const fraction = String(value % scale).padStart(4, '0')
  return whole + '.' + (value % 100n ? fraction : fraction.slice(0, 2))
}
export function priceFromQuote(value: bigint, us: boolean) {
  if (value <= 0n || value % (us ? usdTick(value) : scale)) return
  return amountText(value, us)
}
export function validPrice(text: string, us: boolean) {
  return us ? /^(?:0(?:\.\d{1,4})?|[1-9]\d{0,11}(?:\.\d{1,2})?)$/.test(text) : /^\d{1,12}$/.test(text)
}
const orderLimit = (us: boolean) => (us ? 100000n : 100000000n) * scale
export function quantityLimit(capacity: Capacity | undefined, side: Side, us: boolean, price: bigint) {
  if (!capacity) return
  const once = price > 0n ? orderLimit(us) / price : undefined
  if (side === 'SELL') {
    if (capacity.sellable_quantity == null) return
    const shares = BigInt(capacity.sellable_quantity)
    return once !== undefined && once < shares ? once : shares
  }
  if (capacity.buying_power == null || once === undefined) return
  const shares = fixed(capacity.buying_power) / price
  return shares < once ? shares : once
}
export function tick(raw: bigint, info: { market: string; securityType?: string }) {
  if (currency(info) === 'USD') return usdTick(raw)
  if (info.securityType === 'ETF' || info.securityType === 'ETN') return raw < 20000000n ? 10000n : 50000n
  if (info.securityType !== 'STOCK') return
  const won = raw / 10000n
  const step =
    won < 2000n
      ? 1n
      : won < 5000n
        ? 5n
        : won < 20000n
          ? 10n
          : won < 50000n
            ? 50n
            : won < 200000n
              ? 100n
              : won < 500000n
                ? 500n
                : 1000n
  return step * 10000n
}
export function amounts(input: Input) {
  const us = currency(input) === 'USD'
  const market = input.orderType === 'MARKET'
  const quantity = /^\d{1,12}$/.test(input.quantity) ? BigInt(input.quantity) : 0n
  const price = !market && validPrice(input.price, us) ? fixed(input.price) : 0n
  const step = tick(price, input)
  const total = price * quantity
  const error =
    !market && !price
      ? us
        ? '1달러 미만은 소수 4자리, 이상은 2자리까지예요'
        : '원 단위 가격을 입력하세요'
      : step && price % step
        ? '호가 단위를 확인하세요'
        : quantity < 1n
          ? '1주 이상 정수로 입력하세요'
          : total > orderLimit(us)
            ? '1회 주문 금액 한도를 초과했어요'
            : ''
  return { price, quantity, total, error }
}
