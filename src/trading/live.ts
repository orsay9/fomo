import { portfolioMetrics, type Holding } from './allocation'
import {
  compare,
  instrumentDirectory,
  money,
  num,
  round,
  stockMoney,
  type Directory,
  type Instrument,
  type Sort,
  type StockField,
} from './model'

interface Deposit {
  bizDay: number
  bizDate: string
  deposit: string
  krwDeposit: string
}

interface Position extends Instrument {
  currency: 'USD' | 'KRW'
  quantity: string
  averagePurchasePrice: string
  marketValue: string | null
  lastPrice: string | null
  tradeStatus: 'INVALID' | 'TRADABLE'
  profitLoss: { amount: string | null; rate: string | null }
}

export interface RateAccount {
  name: string
  buyRate: string | null
  sellRate: string | null
}

export function hasAppliedRate(
  account: RateAccount,
): account is RateAccount & { buyRate: string; sellRate: string } {
  return !!account.buyRate && !!account.sellRate
}

interface Portfolio extends RateAccount {
  accountRef: string
  accountNumber: string
  isOpenapiOrderable: boolean
  positions: Position[]
  krw: Deposit[]
  usd: Deposit[]
}

export interface LiveSnapshot {
  fetchedAt: number
  baseRate: string
  receivedAt: string
  accounts: Portfolio[]
}

// 수량과 평균 단가를 곱한 결과까지 정확히 담을 수 있는 공통 정수 단위를 사용한다.
export function evaluate(view: LiveSnapshot, converted: boolean, directory?: Directory) {
  let digits = 4
  const places = (value: string | null) => value?.split('.')[1]?.length ?? 0
  function measure(...values: (string | null)[]) {
    for (const value of values) digits = Math.max(digits, places(value))
  }
  measure(view.baseRate)
  for (const a of view.accounts) {
    measure(a.sellRate)
    for (const d of [...a.krw, ...a.usd]) measure(d.deposit, d.krwDeposit)
    for (const p of a.positions) {
      digits = Math.max(digits, places(p.quantity) + places(p.averagePurchasePrice))
      measure(p.lastPrice, p.marketValue, p.profitLoss.rate, p.profitLoss.amount)
    }
  }
  const scale = 10n ** BigInt(digits)
  const read = (v: string) => {
    const [whole, fraction = ''] = v.split('.')
    return BigInt(whole + fraction.padEnd(digits, '0'))
  }
  const format = (n: bigint, places = 0) => {
    const abs = n < 0n ? -n : n
    const fraction = String(abs % scale)
      .padStart(digits, '0')
      .replace(/0+$/, '')
      .padEnd(places, '0')
    return (n < 0n ? '−' : '') + num(abs / scale) + (fraction ? '.' + fraction : '')
  }
  const metrics = portfolioMetrics(scale, format, converted)
  const base = read(view.baseRate)
  // 계좌 순번대로 받은 이번 조회 결과에서만 공통 환산 기준을 고른다.
  const reference = view.accounts.find(hasAppliedRate)
  type Day = { value: bigint; korea: Set<string>; usa: Set<string> }
  const days = (size: number): Day[] =>
    Array.from({ length: size }, () => ({ value: 0n, korea: new Set<string>(), usa: new Set<string>() }))
  const combined = days(Math.max(0, ...view.accounts.map((a) => Math.max(a.krw.length, a.usd.length))))
  const empty = () => ({ cash: 0n, dollars: 0n, dollarPlaces: 0, holdings: [] as Holding[] })
  const total = empty()
  type AppliedRate = { name: string; source: string; amount: string }
  const rates: AppliedRate[] = []
  function summary(values: ReturnType<typeof empty>, daily: Day[], applied: AppliedRate[]) {
    const { cash, dollars, dollarPlaces, holdings } = values
    const breakdown = metrics.breakdown(holdings)
    const minimum = daily.reduce((best, d, i) => (d.value < daily[best].value ? i : best), 0)
    return {
      breakdown,
      applied,
      krwCash: format(cash) + '원',
      dollarValue: converted
        ? money(dollars)
        : (dollars < 0n ? '−$' : '$') + format(dollars < 0n ? -dollars : dollars, dollarPlaces),
      deposit: daily.length ? money(round(daily[minimum].value, scale)) : '—',
      daily: daily.map((day, i) => ({
        lowest: i === minimum,
        korea: [...day.korea].join(', ') || '—',
        usa: [...day.usa].join(', ') || '—',
        amount: money(round(day.value, scale)),
      })),
    }
  }
  let unpriced = 0
  const identify = instrumentDirectory(directory)
  const accounts = view.accounts.map((account) => {
    const provider = hasAppliedRate(account) ? account : reference
    const fx = provider?.sellRate ? read(provider.sellRate) : base
    const applied = {
      name: account.name,
      source: !provider ? '고시환율' : provider === account ? '달러 매도' : provider.name + ' 매도',
      amount: format(fx, 2) + '원',
    }
    rates.push(applied)
    const convert = (n: bigint) => round(n * fx, scale * scale)
    const cash = read(account.krw[0].deposit)
    const dollars = read(account.usd[0].deposit)
    const dollarValue = converted ? convert(dollars) : dollars
    const values = { ...empty(), cash, dollars: dollarValue, dollarPlaces: places(account.usd[0].deposit) }
    const daily = days(Math.max(account.krw.length, account.usd.length))
    // D+3가 일부 미국 잔고에만 있어도 결제가 끝난 통화와 계좌의 잔액은 그대로 남는다.
    combined.forEach((all, i) => {
      const kr = account.krw[i],
        us = account.usd[i]
      const value =
        read((kr ?? account.krw.at(-1)!).krwDeposit) + read((us ?? account.usd.at(-1)!).krwDeposit)
      for (const day of daily[i] ? [daily[i], all] : [all]) {
        day.value += value
        if (kr) day.korea.add(kr.bizDate)
        if (us) day.usa.add(us.bizDate)
      }
    })
    const rows = account.positions.map((p) => {
      const info = identify(p)
      const dollars = p.currency === 'USD'
      const quantity = read(p.quantity)
      const average = read(p.averagePurchasePrice)
      const investment = (quantity * average) / scale
      const price = p.lastPrice === null ? null : read(p.lastPrice)
      const value = p.marketValue === null ? null : read(p.marketValue)
      const amount = (n: bigint | null, field: StockField) => {
        if (n === null) return '—'
        if (dollars && converted) return stockMoney(convert(n), 1n, false, field)
        return stockMoney(n, scale, dollars, field)
      }
      if (value === null) unpriced++
      const priceKey = (n: bigint | null) => (n === null ? null : n * (dollars ? fx : scale))
      const change = p.profitLoss.rate === null ? null : read(p.profitLoss.rate)
      const gain = p.profitLoss.amount === null ? null : read(p.profitLoss.amount)
      const status =
        p.tradeStatus === 'INVALID' ? (p.lastPrice === null ? '평가 불가' : '마지막 종가') : undefined
      values.holdings.push({
        info,
        region: dollars ? 'us' : 'kr',
        quantity,
        price,
        investment,
        value,
        gain,
        change,
        fx: dollars ? fx : scale,
        status,
      })
      const keys: Record<string, bigint | string | null> = {
        name: info.name,
        quantity,
        average: priceKey(average),
        price: priceKey(price),
        investment: priceKey(investment),
        value: priceKey(value),
        gain: priceKey(gain),
        change,
      }
      return {
        info,
        status,
        gain,
        profit: amount(gain, 'change'),
        keys,
        quantity: format(quantity) + '주',
        average: amount(average, 'average'),
        price: amount(price, 'price'),
        investment: amount(investment, 'investment'),
        value: amount(value, 'amount'),
        change,
        percent: change === null ? '—' : (change > 0n ? '+' : '') + format(change * 100n, 2) + '%',
      }
    })
    total.cash += cash
    total.dollars += dollarValue
    total.dollarPlaces = Math.max(total.dollarPlaces, values.dollarPlaces)
    total.holdings.push(...values.holdings)
    return {
      account,
      funds: summary(values, daily, [applied]),
      sorted(sort: Sort) {
        if (!sort.key) return rows
        return rows.slice().sort((a, b) => {
          const l = a.keys[sort.key],
            r = b.keys[sort.key]
          if (l === null || r === null) return Number(l === null) - Number(r === null)
          return compare(l, r, sort)
        })
      },
    }
  })
  return {
    base: round(base * 100n, scale),
    reference,
    unpriced,
    funds: summary(total, combined, rates),
    holdings: metrics.combine(total.holdings),
    accounts,
  }
}
