import { Icon } from '../shell/Controls'
import { Star } from './Watch'
import { Book } from './Market'
import { ChartPanel } from './DailyChart'
import { LiveChart } from './LiveChart'
import { type NamedStock, tint } from './model'
import { fixed, quoteText, amount, percent } from './quotes'
import type { StockTab } from './useTradingTabs'
import type { useLiveMarket } from './useLiveMarket'
import { MarketExchange } from './Exchange'

export function LiveStockPage({
  s,
  tab,
  update,
  market,
  issuedAt,
}: {
  s: NamedStock
  tab: StockTab
  update: (next: Partial<StockTab>) => void
  market: ReturnType<typeof useLiveMarket>
  issuedAt: number
}) {
  const { data, charts } = market
  const { info } = s
  const us = info.region === 'US'
  const q = data?.quotes.get(info.key)
  const price = q ? fixed(q.price) : undefined
  const change = q ? fixed(q.change) : undefined
  const depth = data?.depth
  const book = depth?.levels.map((l) => ({ ...l, price: fixed(l.price), size: fixed(l.quantity) }))
  const stats = data?.stats
  const money = (v?: string | null, field: 'price' | 'amount' = 'price') =>
    v ? quoteText(fixed(v), us, field) : '—'
  const metrics = [
    ['시가', money(stats?.open), ''],
    ['고가', money(stats?.high), 'up'],
    ['저가', money(stats?.low), 'down'],
    ['거래량', stats?.volume ? amount(fixed(stats.volume)) + '주' : '—', ''],
  ]
  const security = stats?.securityType ?? info.securityType
  const multiplier = stats?.leverage ? fixed(stats.leverage) : 0n
  const leveraged = (security === 'ETF' || security === 'ETN') && multiplier !== 0n && multiplier !== 10000n
  const facts = [
    ['시장', info.market],
    ['종목 유형', security === 'STOCK' ? '주식' : (security ?? '—')],
    ...(leveraged ? [[multiplier < 0n ? '인버스' : '레버리지', amount(multiplier) + '배']] : []),
    ['거래대금', money(stats?.value, 'amount')],
  ]
  return (
    <>
      <div className="identity live-identity">
        <div className="instrument-summary">
          <div className="instrument-name">
            <h1>
              <span title={info.name}>{info.name}</span>
              <Star s={s} />
            </h1>
            <small>{info.listing}</small>
          </div>
          <div className="price">
            <strong>{money(q?.price)}</strong>
            <span className={tint(change ?? 0n)}>
              {q
                ? '전일 대비　' + quoteText(change!, us, 'change') + ' (' + percent(q.rate) + ')'
                : q === null
                  ? '시세 없음'
                  : data?.error
                    ? '조회 실패'
                    : '조회 중'}
            </span>
          </div>
        </div>
        <div className="metrics">
          {metrics.map(([name, value, color]) => (
            <div key={name}>
              <small>{name}</small>
              <b className={value === '—' ? '' : color}>{value}</b>
            </div>
          ))}
        </div>
        {us && data?.rates && <MarketExchange rates={data.rates} />}
      </div>
      <div className="desk live-desk">
        <div className="chart-column">
          <ChartPanel range={tab.range} change={(range) => update({ range })}>
            <LiveChart
              key={issuedAt + ':' + s.id + ':' + tab.range}
              currentPrice={price}
              cache={charts}
              refresh={market.refreshChart}
              issuedAt={issuedAt}
              item={s}
              range={tab.range}
            />
          </ChartPanel>
          <section className="market-facts">
            {facts.map(([name, value]) => (
              <div key={name}>
                <small>{name}</small>
                <b>{value}</b>
              </div>
            ))}
          </section>
        </div>
        <Book
          s={{ price, change, us, book }}
          empty={
            <div className="empty book-empty">
              <Icon name={depth ? 'moon' : data?.error ? 'info' : 'refresh'} size={26} />
              {depth
                ? depth.closing
                  ? '시간외 종가 거래 중이에요'
                  : '지금은 표시할 호가가 없어요'
                : data?.error
                  ? '호가를 받지 못했어요'
                  : '호가를 불러오고 있어요'}
            </div>
          }
        />
      </div>
    </>
  )
}
