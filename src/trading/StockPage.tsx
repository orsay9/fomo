import { useState } from 'react'
import { reload } from './account'
import { Book, Summary } from './Market'
import { ChartPanel, DailyChart, type ChartCache } from './DailyChart'
import { Order } from './Order'
import { History } from './History'
import { Star } from './Watch'
import { Position } from './Balances'
import {
  initialDraft,
  priceText,
  valuationRate,
  type Account,
  type Candle,
  type Draft,
  type Security,
} from './model'
import type { StockTab } from './useTradingTabs'

interface StockPageProps {
  fx: bigint
  cache: ChartCache
  s: Security
  tab: StockTab
  accounts: Account[]
  time: string
  refresh: number
  onLoading: (value: boolean) => void
  update: (next: Partial<StockTab>) => void
  converted: boolean
  toggle: (converted: boolean) => void
  interrupted: boolean
}
export function StockPage({
  fx,
  s,
  cache,
  tab,
  accounts,
  time,
  refresh,
  onLoading,
  update,
  converted,
  toggle,
  interrupted,
}: StockPageProps) {
  const [day, setDay] = useState<Candle>()
  const { index, range, drafts } = tab
  const a = accounts[index],
    draft = drafts[index]
  const edit = (change: Partial<Draft>) =>
    update({ drafts: { ...drafts, [index]: { ...draft, ...change } }, dirty: true })
  const select = (index: number) =>
    update({ index, open: true, drafts: drafts[index] ? drafts : { ...drafts, [index]: initialDraft(s) } })
  return (
    <>
      <Summary s={s} account={a} fx={fx} day={day} star={<Star s={s} />} />
      <div className="desk">
        <div className="chart-column">
          <ChartPanel range={range} change={(range) => update({ range })}>
            <DailyChart
              cache={cache}
              item={s}
              range={range}
              refresh={refresh}
              onLoading={onLoading}
              onDay={setDay}
            />
          </ChartPanel>
          <History key={index} a={a} s={s} time={time} open={tab.open} scope={(open) => update({ open })} />
        </div>
        <Book
          reload={reload}
          s={s}
          locked={draft.type === 'MARKET'}
          choose={(n) => edit({ price: priceText(n, s) })}
        />
        <Order
          interrupted={interrupted}
          s={s}
          accounts={accounts}
          index={index}
          select={select}
          draft={draft}
          edit={edit}
        />
        <Position applied={valuationRate(a, fx)} s={s} a={a} converted={converted} toggle={toggle} />
      </div>
    </>
  )
}
