import { compare, instrumentDirectory, money, num, round, type Instrument, type Sort } from './model'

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

interface Portfolio {
  accountRef: string
  accountNumber: string
  name: string
  isOpenapiOrderable: boolean
  buyRate: string | null
  sellRate: string | null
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

export function availableDay(view: LiveSnapshot, day: number) {
  return day === 3 && !view.accounts.some((a) => a.usd[3]) ? 2 : day
}

// 응답에서 가장 긴 소수부에 맞춰 정수로 계산한다. 환산 직전까지 원본 정밀도를 유지한다.
export function evaluate(view: LiveSnapshot, day: number, converted: boolean) {
  let digits = 4
  function measure(...values: (string | null)[]) {
    for (const value of values) digits = Math.max(digits, value?.split('.')[1]?.length ?? 0)
  }
  measure(view.baseRate)
  for (const a of view.accounts) {
    measure(a.sellRate)
    for (const d of [...a.krw, ...a.usd]) measure(d.deposit, d.krwDeposit)
    for (const p of a.positions)
      measure(
        p.quantity,
        p.averagePurchasePrice,
        p.lastPrice,
        p.marketValue,
        p.profitLoss.amount,
        p.profitLoss.rate,
      )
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
  const usd = (n: bigint, cash = false) =>
    (n < 0n ? '−' : '') + '$' + format(n < 0n ? -n : n, cash && n % (scale / 100n) ? 4 : 2)
  const base = read(view.baseRate)
  const funds = (cash: bigint, dollars: bigint, deposit: bigint | null, dates: string[] = []) => ({
    krwCash: format(cash) + '원',
    dollarValue: converted ? money(dollars) : usd(dollars, true),
    deposit: deposit === null ? '—' : money(round(deposit, scale)),
    depositTitle: deposit === null ? '해당 결제일 없음' : [...dates, format(deposit) + '원'].join(' · '),
    converted,
  })
  let domestic = 0n,
    overseas = 0n,
    foreign = 0n,
    totalCash = 0n,
    totalDollars = 0n,
    totalDeposit = 0n
  let unpriced = 0
  const identify = instrumentDirectory()
  const accounts = view.accounts.map((account) => {
    const fx = account.buyRate && account.sellRate ? read(account.sellRate) : base
    const convert = (n: bigint) => round(n * fx, scale * scale)
    const cash = read(account.krw[0].deposit)
    const dollars = read(account.usd[0].deposit)
    const dollarValue = converted ? convert(dollars) : dollars
    totalCash += cash
    totalDollars += dollarValue
    const local = account.krw[day],
      us = account.usd[day]
    const deposit = us ? read(us.krwDeposit) + (local ? read(local.krwDeposit) : 0n) : null
    totalDeposit += deposit ?? 0n
    const dates = []
    if (local) dates.push('한국 ' + local.bizDate)
    if (us) dates.push('미국 ' + us.bizDate)
    const rows = account.positions.map((p) => {
      const info = identify(p)
      const dollars = p.currency === 'USD'
      const amount = (v: string | null, signed = false) => {
        if (v === null) return '—'
        const n = read(v)
        const text = dollars ? (converted ? money(convert(n)) : usd(n)) : format(n) + '원'
        return (signed && n > 0n && (!converted || !dollars || convert(n) > 0n) ? '+' : '') + text
      }
      if (p.marketValue === null) unpriced++
      else if (dollars) {
        overseas += read(p.marketValue)
        foreign += convert(read(p.marketValue))
      } else domestic += read(p.marketValue)
      const priceKey = (v: string | null) => (v === null ? null : read(v) * (dollars ? fx : scale))
      const change = p.profitLoss.rate === null ? null : read(p.profitLoss.rate)
      const keys: Record<string, bigint | string | null> = {
        name: info.name,
        quantity: read(p.quantity),
        average: priceKey(p.averagePurchasePrice),
        price: priceKey(p.lastPrice),
        value: priceKey(p.marketValue),
        pnl: priceKey(p.profitLoss.amount),
        change,
      }
      return {
        info,
        status:
          p.tradeStatus === 'INVALID' ? (p.lastPrice === null ? '평가 불가' : '마지막 종가') : undefined,
        keys,
        quantity: format(read(p.quantity)) + '주',
        average: amount(p.averagePurchasePrice),
        price: amount(p.lastPrice),
        value: amount(p.marketValue),
        pnl: amount(p.profitLoss.amount, true),
        profit: p.profitLoss.amount === null ? 0n : read(p.profitLoss.amount),
        change,
        percent: change === null ? '—' : (change > 0n ? '+' : '') + format(change * 100n, 2) + '%',
      }
    })
    return {
      account,
      funds: funds(cash, dollarValue, deposit, dates),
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
    unpriced,
    values: [
      money(round(domestic, scale) + foreign),
      money(round(domestic, scale)),
      converted ? money(foreign) : usd(overseas),
    ] as [string, string, string],
    funds: funds(totalCash, totalDollars, totalDeposit),
    accounts,
  }
}
