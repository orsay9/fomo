import { money, num, rate, round, stockMoney, type InstrumentInfo } from './model'

export const countries = ['kr', 'us'] as const
export type Region = (typeof countries)[number]
export type Scope = 'all' | Region
export const regions = { kr: '한국', us: '미국' } as const

export interface Holding {
  info: InstrumentInfo
  region: Region
  quantity: bigint
  price: bigint | null
  investment: bigint
  value: bigint | null
  gain: bigint | null
  change: bigint | null
  fx: bigint
  status?: string
}

type Format = (amount: bigint, places?: number) => string
// 도넛 안에서만 큰 금액의 단위를 줄인다.
function compact(n: bigint, scale: bigint, dollars: boolean, exact: string, format: Format) {
  if (n < (dollars ? 1_000_000n : 100_000_000n) * scale) return exact
  const large = n >= (dollars ? 100_000_000n : 1_000_000_000_000n) * scale
  const unit = (large ? 100_000_000n : 10_000n) * (dollars ? 1n : 10_000n)
  const suffix = dollars ? (large ? '억 달러' : '만 달러') : large ? '조 원' : '억 원'
  const step = (unit * scale) / 100n
  return (n % step ? '약 ' : '') + format((n / step) * (scale / 100n)) + suffix
}

export function portfolioMetrics(scale: bigint, format: Format, converted: boolean) {
  const square = scale * scale
  // 손익과 수익률은 같은 정밀도로 합산한다. 비중·평가액은 행별 환산액을 유지한다.
  function performance<S extends Scope>(rows: Holding[], scope: S) {
    const dollars = scope === 'us' && !converted
    let cost = 0n,
      market = 0n,
      won = 0n
    let pricedCost = 0n,
      pricedGain = 0n,
      priced = 0
    let missing = false
    for (const r of rows) {
      const foreign = r.region === 'us'
      const toWon = (n: bigint) => (foreign ? round(n * r.fx, square) * scale : n)
      const display = (n: bigint) => (dollars ? n : toWon(n))
      cost += display(r.investment)
      if (r.value === null) continue
      priced++
      won += toWon(r.value)
      market += display(r.value)
      if (r.gain === null) missing = true
      else {
        const factor = dollars ? scale : r.fx
        pricedGain += r.gain * factor
        pricedCost += r.investment * factor
      }
    }
    const available = !missing && priced > 0
    const gain = dollars
      ? stockMoney(pricedGain / scale, scale, true, 'change')
      : pricedGain !== 0n && pricedGain > -square && pricedGain < square
        ? '1원 미만 ' + (pricedGain < 0n ? '손실' : '이익')
        : stockMoney(round(pricedGain, square), 1n, false, 'change')
    const valuation = !priced && rows.length ? '—' : stockMoney(market, scale, dollars, 'amount')
    return {
      scope,
      won,
      marketValue: priced ? market : null,
      valuation,
      count: rows.length,
      priced,
      compact: compact(market, scale, dollars, valuation, format),
      investment: stockMoney(cost, scale, dollars, 'investment'),
      gain: available ? gain : '—',
      direction: available ? pricedGain : 0n,
      returnBase: pricedCost,
      percent: available ? rate(pricedGain, pricedCost) : '—',
    }
  }

  function breakdown(rows: Holding[]) {
    return {
      all: performance(rows, 'all'),
      kr: performance(
        rows.filter((r) => r.region === 'kr'),
        'kr',
      ),
      us: performance(
        rows.filter((r) => r.region === 'us'),
        'us',
      ),
    }
  }

  function combine(rows: Holding[]) {
    const groups = new Map<string, Holding[]>()
    for (const r of rows) {
      const group = groups.get(r.info.key)
      if (group) group.push(r)
      else groups.set(r.info.key, [r])
    }
    return Array.from(groups.values(), (group) => {
      const { info, region } = group[0]
      const result = performance(group, region)
      let quantity = 0n,
        pricedQuantity = 0n,
        priceSum = 0n
      let last: bigint | null = null
      for (const r of group) {
        quantity += r.quantity
        if (r.price !== null) {
          last = r.price
          priceSum += r.price * r.fx * r.quantity
          pricedQuantity += r.quantity
        }
      }
      const priceKey = pricedQuantity ? round(priceSum, pricedQuantity) : null
      const price =
        last === null || priceKey === null
          ? '—'
          : region === 'us' && converted
            ? money(round(priceKey, square))
            : stockMoney(last, scale, region === 'us', 'price')
      // 단일 잔고의 응답 수익률과 합산 비율 모두 분자·분모를 보존해 정렬한다.
      const returnBase = group.length === 1 ? scale : result.returnBase
      const change = group.length === 1 ? group[0].change : returnBase ? result.direction : null
      const percent =
        group.length === 1
          ? change === null
            ? '—'
            : (change > 0n ? '+' : '') + format(change * 100n, 2) + '%'
          : result.percent
      const value = result.priced ? result.won : null
      const keys = { name: info.name, weight: value, quantity, price: priceKey, value, change }
      return {
        ...result,
        info,
        region,
        keys,
        dollarKeys:
          region === 'us' && !converted ? { ...keys, price: last, value: result.marketValue } : undefined,
        price,
        change,
        returnBase,
        percent,
        quantity: format(quantity) + '주',
        status:
          result.priced < group.length
            ? result.priced
              ? '일부 평가 불가'
              : '평가 불가'
            : group.find((r) => r.status)?.status,
      }
    })
  }
  return { breakdown, combine }
}

export function portion(value: bigint, total: bigint) {
  if (!total) return '—'
  const p = round(value * 10000n, total)
  return num(p / 100n) + '.' + String(p % 100n).padStart(2, '0') + '%'
}
