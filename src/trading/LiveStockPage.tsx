import { Icon } from '../shell/Controls'
import { Star } from './Watch'
import { OrderPanel } from './orders/OrderPanel'
import type { PanelProps } from './orders/shared'
import { ChartPanel } from './DailyChart'
import { LiveChart } from './LiveChart'
import { instrumentInfo, type NamedStock, tint } from './model'
import { fixed, quoteText, amount, percent } from './quotes'
import type { StockTab } from './useTradingTabs'
import type { useLiveMarket } from './useLiveMarket'
import { koreaDateTime, koreaTime } from './clock'
import { MarketExchange } from './Exchange'

function lastRead(name: string, at?: number) {
  return at === undefined ? undefined : name + ' 마지막 조회 ' + koreaDateTime(at)
}

function ReadFailure({ name, at }: { name: string; at?: number }) {
  return (
    <small className="read-failure">
      {name} 조회 실패{at !== undefined && ' · 이전 값 · ' + koreaTime(at)}
    </small>
  )
}

export function LiveStockPage({
  s,
  tab,
  update,
  market,
  issuedAt,
  panel,
}: {
  s: NamedStock
  tab: StockTab
  update: (next: Partial<StockTab>) => void
  market: ReturnType<typeof useLiveMarket>
  issuedAt: number
  panel: PanelProps
}) {
  const { data, charts } = market
  const stats = data?.stats?.value
  const security = stats?.securityType ?? s.info.securityType
  const info =
    security === s.info.securityType
      ? s.info
      : instrumentInfo({ ...s.info, name: s.info.officialName, securityType: security })
  const us = info.region === 'US'
  const q = data?.quotes?.value?.get(info.key)
  const price = q ? fixed(q.price) : undefined
  const change = q ? fixed(q.change) : undefined
  const depth = data?.depth?.value
  const book = depth?.levels.map((l) => ({ ...l, price: fixed(l.price), size: fixed(l.quantity) }))
  const money = (v?: string | null, field: 'price' | 'amount' = 'price') =>
    v ? quoteText(fixed(v), us, field) : '—'
  const metrics = [
    ['시가', money(stats?.open), ''],
    ['고가', money(stats?.high), 'up'],
    ['저가', money(stats?.low), 'down'],
    ['거래량', stats?.volume ? amount(fixed(stats.volume)) + '주' : '—', ''],
  ]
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
              <span title={info.officialName}>{info.name}</span>
              <Star s={s} />
            </h1>
            <small>{info.listing}</small>
          </div>
          <div className="price" title={lastRead('현재가', data?.quotes?.at)}>
            <strong>{money(q?.price)}</strong>
            <span className={tint(change ?? 0n)}>
              {q
                ? '전일 대비　' + quoteText(change!, us, 'change') + ' (' + percent(q.rate) + ')'
                : q === null
                  ? '시세 없음'
                  : !data?.quotes?.failed && '조회 중'}
            </span>
            {data?.quotes?.failed && <ReadFailure name="현재가" at={data.quotes.at} />}
          </div>
        </div>
        <div className="metrics" title={lastRead('종목 상세', data?.stats?.at)}>
          {metrics.map(([name, value, color]) => (
            <div key={name}>
              <small>{name}</small>
              <b className={value === '—' ? '' : color}>{value}</b>
            </div>
          ))}
          {data?.stats?.failed && <ReadFailure name="종목 상세" at={data.stats.at} />}
        </div>
        {us && data?.rates && (
          <div className="live-rates" title={lastRead('환율', data.rates.at)}>
            {data.rates.value && <MarketExchange rates={data.rates.value} />}
            {data.rates.failed && <ReadFailure name="환율" at={data.rates.at} />}
          </div>
        )}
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
          <section className="market-facts" title={lastRead('종목 상세', data?.stats?.at)}>
            {facts.map(([name, value]) => (
              <div key={name}>
                <small>{name}</small>
                <b>{value}</b>
              </div>
            ))}
          </section>
        </div>
        <OrderPanel
          key={issuedAt + ':' + s.id}
          {...panel}
          {...{ issuedAt, market }}
          info={info}
          updated={lastRead('호가', data?.depth?.at)}
          s={{ price, change, us, book }}
          empty={
            <div className="empty book-empty">
              <Icon name={depth ? 'moon' : data?.depth?.failed ? 'info' : 'refresh'} size={26} />
              {depth
                ? depth.closing
                  ? '시간외 종가 거래 중이에요'
                  : '지금은 표시할 호가가 없어요'
                : data?.depth?.failed
                  ? '호가를 받지 못했어요'
                  : '호가를 불러오고 있어요'}
              {data?.depth?.failed && data.depth.at !== undefined && (
                <small>마지막 조회 {koreaDateTime(data.depth.at)}</small>
              )}
            </div>
          }
        />
      </div>
    </>
  )
}
