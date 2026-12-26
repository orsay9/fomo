import {
  holding,
  money,
  num,
  pair,
  priceText,
  stepValue,
  units,
  type Account,
  type Draft,
  type Security,
} from './model'
import { terms } from './terms'

export const marketRules = { usOffsetBps: 700 }
export const noEstimate = '최우선 호가가 예상 주문 가격 범위를 벗어나 체결 금액을 추정할 수 없습니다.'
export function marketBasis(s: Security, buy: boolean) {
  return s.us ? '현재가 ' + (buy ? '+' : '−') + num(marketRules.usOffsetBps / 100) + '%' : '상한가'
}
export function marketPrice(s: Security, buy: boolean) {
  if (!s.us) return s.upper
  const offset = marketRules.usOffsetBps
  if (!Number.isInteger(offset) || offset < 0 || offset >= 10000 || s.price <= 0n) return null
  const divisor = s.tick * 10000n
  const price = s.price * BigInt(10000 + (buy ? offset : -offset))
  return ((price + (buy ? divisor - 1n : 0n)) / divisor) * s.tick
}
export function parse(text: string, usd = false) {
  const parts = text.split('.')
  if (parts.length > 2 || (parts.length === 2 && (!usd || !/^\d{1,2}$/.test(parts[1])))) return null
  if (!/^(\d+|\d{1,3}(,\d{3})+)$/.test(parts[0]) || parts[0].replaceAll(',', '').length > 12) return null
  return units(text.replaceAll(',', ''), usd ? 'USD' : 'KRW') || null
}
export function step(text: string, s: Security, price: boolean, dir: 1n | -1n) {
  const value = parse(text, price && s.us)
  if (!value) return text
  const next = stepValue(value, price ? s.tick : 1n, dir)
  if (!next) return text
  const display = price ? priceText(next, s) : num(next)
  return parse(display, price && s.us) ? display : text
}
export function validate(s: Security, a: Account, d: Draft) {
  const market = d.type === 'MARKET',
    buy = d.side === '매수'
  const qty = parse(d.qty) ?? 0n
  const best = buy ? s.book?.filter((l) => l.side === 'ASK').at(-1) : s.book?.find((l) => l.side === 'BID')
  const fill = market ? best?.price : parse(d.price, s.us)
  const price = (market ? marketPrice(s, buy) : fill) ?? 0n
  const power = pair(a.power)[+s.us],
    position = holding(a, s)
  const valid = !!fill && price > 0n && fill % s.tick === 0n
  const max = !valid ? 0n : buy ? power / price : position.sellable
  const total = qty * price
  let error = ''
  if (!valid)
    error = market
      ? '현재가와 호가를 확인할 수 없어 시장가를 추정할 수 없습니다.'
      : '지정가를 ' + money(s.tick, s) + ' 단위로 입력하세요.'
  else if (!qty) error = '수량은 1주 이상 정수로 입력하세요.'
  else if (qty > max)
    error = !buy
      ? terms.sellable + '을 초과했습니다.'
      : market
        ? marketBasis(s, buy) + ' 기준 주문 가능 수량은 ' + num(max) + '주입니다.'
        : terms.buyingPower + '을 초과했습니다.'
  else if (total > (s.us ? 10000000n : 100000000n)) error = '1회 주문 한도를 초과했습니다.'
  const outside = market && s.us && fill && (buy ? fill > price : fill < price)
  const estimate = valid && !outside ? fill : null
  return {
    qty,
    market,
    buy,
    valid,
    price,
    fill: estimate,
    amount: error || !estimate ? null : estimate * qty,
    power,
    position,
    max,
    total,
    error,
  }
}
export type Estimate = ReturnType<typeof validate>
