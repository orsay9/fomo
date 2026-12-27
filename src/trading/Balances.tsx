import type { ReactNode } from 'react'
import { Icon } from '../shell/Controls'
import { InstrumentLabel } from './InstrumentLabel'
import { SortHeader } from './Watch'
import {
  compare,
  depositPair,
  depositWon,
  dollarCash,
  formatAccountNumber,
  holding,
  krw,
  money,
  num,
  rate,
  valuationRate,
  referenceAccount,
  tint,
  unsorted,
  won,
  type Account,
  type Catalog,
  type Security,
  type Sort,
} from './model'
import { fixedPages, terms } from './terms'

import { CurrencySwitch, displayAmount, ExchangeRates, type Unit } from './Exchange'

export function Position({ s, a, applied, ...unit }: Unit & { s: Security; a: Account; applied: bigint }) {
  const p = holding(a, s)
  const rows = [
    [terms.holdings, num(p.quantity) + '주', ''],
    [terms.averagePrice, displayAmount(p.average, s, applied, unit.converted), ''],
    [terms.valuation, displayAmount(p.value, s, applied, unit.converted), ''],
    [terms.unrealized, displayAmount(p.pnl, s, applied, unit.converted, true), tint(p.pnl)],
    [terms.returnRate, rate(s.price - p.average, p.average), tint(p.pnl)],
  ] as const
  return (
    <section className="position">
      <div className="row panel-head">
        <h2>
          <Icon name="wallet" />
          보유 잔고
        </h2>
        {s.us && p.quantity > 0n ? <CurrencySwitch {...unit} /> : <small>{a.name}</small>}
      </div>
      {p.quantity ? (
        rows.map(([label, v, c]) => (
          <div className="row" key={label}>
            <span>{label}</span>
            <b className={c}>{v}</b>
          </div>
        ))
      ) : (
        <p className="empty">이 계좌에 보유한 수량이 없습니다</p>
      )}
    </section>
  )
}
export const columns = [
  ['name', '보유 종목'],
  ['quantity', terms.holdings],
  ['average', terms.averagePrice],
  ['price', '현재가'],
  ['investment', terms.investment],
  ['value', terms.valuation],
  ['gain', terms.unrealized],
  ['change', terms.returnRate],
]
type Row = ReturnType<typeof holding>
function sorted(rows: Row[], sort: Sort, applied: bigint) {
  function key(r: Row) {
    switch (sort.key) {
      case 'name':
        return r.s.info.name
      case 'change':
        return ((r.s.price - r.average) * 1000000000n) / r.average
      case 'quantity':
        return r.quantity
      case 'price':
        return krw(r.s.price, r.s, applied)
      case 'average':
      case 'investment':
      case 'gain':
        return krw(r.pnl, r.s, applied)
      case 'value':
        return krw(r[sort.key], r.s, applied)
      default:
        return 0n
    }
  }
  return sort.key ? rows.sort((a, b) => compare(key(a), key(b), sort)) : rows
}
export function Funds({
  krwCash,
  dollarValue,
  deposit,
  depositTitle,
  converted,
}: {
  krwCash: ReactNode
  dollarValue: ReactNode
  deposit: ReactNode
  depositTitle?: string
  converted: boolean
}) {
  return (
    <div className="funds">
      <div className="cash">
        <span>보유 현금</span>
        <div className="cash-unit">
          <span>원화</span>
          <b>{krwCash}</b>
        </div>
        <div className="cash-unit dollars">
          <span>{converted ? '달러 환산' : '달러'}</span>
          <b>{dollarValue}</b>
        </div>
      </div>
      <div className="deposit">
        <span>추정예수금</span>
        <b title={depositTitle}>{deposit}</b>
      </div>
    </div>
  )
}

interface AccountPanelProps {
  live?: boolean
  name?: string
  accountNumber?: string
  details?: ReactNode
  funds: ReactNode
  children: ReactNode
}

export function AccountPanel({ live, name, accountNumber, funds, details, children }: AccountPanelProps) {
  return (
    <section
      className={'sheet positions' + (live ? ' live-positions' : '')}
      aria-label={name}
      aria-hidden={name === undefined}
    >
      <div className="row panel-head">
        <h2>
          <Icon name="wallet" size={19} />
          {name ?? <span className="balance-placeholder" />}
          {accountNumber && <span className="account-number">{formatAccountNumber(accountNumber)}</span>}
        </h2>
        {funds}
      </div>
      {details}
      {children && <div className="account-body">{children}</div>}
    </section>
  )
}

const regularDays = ['오늘', 'D+1', 'D+2']
export const balanceDefaults = { day: 2, sorts: [] as Sort[] }
interface Props extends Unit {
  accounts: Account[]
  catalog: Catalog
  fx: bigint
  go: (id: string, i: number) => void
  state: typeof balanceDefaults
  change: (next: typeof balanceDefaults) => void
}
export function Balances({ accounts, catalog, fx, go, state, change, ...unit }: Props) {
  const { day, sorts } = state
  let domestic = 0n,
    foreign = 0n,
    overseas = 0n,
    total = 0n,
    cashKRW = 0n,
    dollarTotal = 0n
  const sheets = accounts.map((a, i) => {
    const [local, dollars] = depositPair(a.deposits[day])
    const cash = depositPair(a.deposits[0])
    cashKRW += cash[0]
    const applied = valuationRate(a, fx)
    const dollarValue = unit.converted ? depositWon(cash[1], applied) : cash[1]
    dollarTotal += dollarValue
    const deposit = local + depositWon(dollars, fx)
    total += deposit
    const sort = sorts[i] ?? unsorted
    const rows = a.holdings.map((h) => holding(a, catalog[h.symbol]))
    for (const r of rows) {
      if (r.s.us) {
        overseas += r.value
        foreign += won(r.value, applied)
      } else domestic += r.value
    }
    return (
      <AccountPanel
        key={a.accountSequence}
        name={a.name}
        funds={
          <Funds
            krwCash={money(cash[0])}
            dollarValue={unit.converted ? money(dollarValue) : dollarCash(dollarValue)}
            converted={unit.converted}
            deposit={money(deposit)}
          />
        }
      >
        <div className="holding-row labels">
          <SortHeader
            columns={columns}
            sort={sort}
            change={(sort) => {
              const next = sorts.slice()
              next[i] = sort
              change({ ...state, sorts: next })
            }}
          />
        </div>
        {sorted(rows, sort, applied).map(({ s, quantity, average, investment, value: v, pnl }) => (
          <button
            className="holding-row"
            data-action="holding"
            key={s.id}
            data-id={s.id}
            data-index={i}
            onClick={() => go(s.id, i)}
          >
            <InstrumentLabel info={s.info} layout="holding" />
            <span>{num(quantity)}주</span>
            <span>{displayAmount(average, s, applied, unit.converted)}</span>
            <span>{displayAmount(s.price, s, applied, unit.converted)}</span>
            <span>{displayAmount(investment, s, applied, unit.converted)}</span>
            <b>{displayAmount(v, s, applied, unit.converted)}</b>
            <span className={tint(pnl)}>{displayAmount(pnl, s, applied, unit.converted, true)}</span>
            <b className={tint(pnl)}>{rate(s.price - average, average)}</b>
          </button>
        ))}
      </AccountPanel>
    )
  })
  return (
    <BalanceFrame
      {...unit}
      day={day}
      selectDay={(day) => change({ ...state, day })}
      rates={<ExchangeRates base={fx} account={referenceAccount(accounts)} accounts={accounts} />}
      values={[
        money(domestic + foreign),
        money(domestic),
        unit.converted ? money(foreign) : money(overseas, { us: true }),
      ]}
      funds={
        <Funds
          krwCash={money(cashKRW)}
          dollarValue={unit.converted ? money(dollarTotal) : dollarCash(dollarTotal)}
          converted={unit.converted}
          deposit={money(total)}
        />
      }
    >
      {sheets}
    </BalanceFrame>
  )
}

interface FrameProps extends Unit {
  rates: ReactNode
  values: [ReactNode, ReactNode, ReactNode]
  funds: ReactNode
  day: number
  selectDay: (day: number) => void
  hasThirdDay?: boolean
  children: ReactNode
}

function BalanceControls({
  rates,
  day,
  selectDay,
  hasThirdDay,
  ...unit
}: Omit<FrameProps, 'values' | 'funds' | 'children'>) {
  const days = hasThirdDay ? [...regularDays, '미국 D+3'] : regularDays
  return (
    <div className="page-title">
      <h1>{fixedPages.accounts.title}</h1>
      {rates}
      <div className="row">
        <small>예수금 기준</small>
        <div className="switches" role="group" aria-label="예수금 기준">
          {days.map((d, i) => (
            <button key={d} aria-pressed={i === day} onClick={() => selectDay(i)}>
              {d}
            </button>
          ))}
        </div>
        <CurrencySwitch {...unit} />
      </div>
    </div>
  )
}

function BalanceOverview({ values, funds }: Pick<FrameProps, 'values' | 'funds'>) {
  return (
    <section className="sheet account-overview">
      <div className="totals">
        {['잔고 ' + terms.valuation, '한국 주식', '미국 주식'].map((key, i) => (
          <div className="valuation" key={key}>
            <span>{key}</span>
            <strong>{values[i]}</strong>
          </div>
        ))}
        {funds}
      </div>
    </section>
  )
}

export function BalanceFrame({ values, funds, children, ...controls }: FrameProps) {
  return (
    <div className="page accounts-page">
      <BalanceControls {...controls} />
      <BalanceOverview values={values} funds={funds} />
      <h2 className="balances-heading">{terms.byAccount}</h2>
      {children}
    </div>
  )
}
