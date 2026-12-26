import { useMemo, useSyncExternalStore } from 'react'
import { decimal, pair, type Account, type Order, type Security } from './model'
import { traceOrder } from './trace'

// M1은 모의 주문을 보내지 않는다. 확인한 취소만 같은 창의 새 스냅샷에 다시 반영한다.
type Cancellation = { sequence: number; order: Order }
let cancelled: Cancellation[] = []
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const cancelable = (o: Order) =>
  o.action !== 'CANCEL' && ['NEW', 'PARTIAL_FILLED'].includes(o.status) && BigInt(o.remaining) > 0n

export function confirmCancel(sequence: number, s: Security, o: Order, time: string) {
  if (!cancelable(o) || cancelled.some((c) => c.sequence === sequence && c.order.original === o.id)) return
  const id = o.id.slice(0, -10) + String(200 + cancelled.length).padStart(10, '0')
  const order: Order = {
    ...o,
    id,
    original: o.id,
    action: 'CANCEL',
    quantity: o.remaining,
    filled: '0',
    remaining: '0',
    status: 'CANCELED',
    price: null,
    fills: [],
    reserved: null,
    expectedAmount: null,
    time,
  }
  cancelled = [...cancelled, { sequence, order }]
  traceOrder(sequence, s, order)
  listeners.forEach((fn) => fn())
  return id
}
export function usePortfolios(source: Account[]) {
  const actions = useSyncExternalStore(subscribe, () => cancelled)
  return useMemo(() => {
    if (!actions.length) return source
    const accounts = structuredClone(source)
    for (const { sequence, order } of actions) {
      const a = accounts.find((a) => a.accountSequence === sequence)
      if (!a) continue
      const original = a.orders.find((o) => o.id === order.original)
      if (!original || !cancelable(original) || original.remaining !== order.quantity) continue
      a.orders.unshift(order)
      original.remaining = '0'
      if (original.filled === '0') original.status = 'CANCELED'
      if (original.side === 'SELL') {
        const h = a.holdings.find((h) => h.symbol === order.symbol)!
        h.sellable = String(BigInt(h.sellable) + BigInt(order.quantity))
      } else if (original.reserved) {
        const [k, u] = pair(a.power),
          [dk, du] = pair(original.reserved)
        a.power = [String(k + dk), decimal(u + du, 'USD')]
      }
    }
    return accounts
  }, [source, actions])
}
