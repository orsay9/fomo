import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CandlestickSeries, createChart, HistogramSeries } from 'lightweight-charts'
import { amount, fixed, quoteText } from './quotes'
import { chart } from '../desktop'
import { Modal, Icon } from '../shell/Controls'
import { tint, rangeCodes, units, type Security, type Range, type Candle } from './model'
import notice from '../../reference/hts/vendor/NOTICE?raw'
import license from '../../reference/hts/vendor/LICENSE?raw'
import canvasLicense from '../../reference/hts/vendor/fancy-canvas.LICENSE?raw'

export type ChartCache = Map<string, { refresh: number; candles: Candle[] }>
interface DailyChartProps {
  cache: ChartCache
  item: Security
  range: Range
  onDay: (day: Candle) => void
  refresh: number
  onLoading: (loading: boolean) => void
}

export function DailyChart(props: DailyChartProps) {
  return <DailySeries key={props.item.info.key + ':' + props.range} {...props} />
}

function DailySeries({ item, range, refresh, cache, onDay, onLoading }: DailyChartProps) {
  const key = item.info.key + ':' + range
  const cached = cache.get(key)
  const [candles, setCandles] = useState<Candle[] | undefined>(cached?.candles)
  const [problem, setProblem] = useState('')
  const [attempt, retry] = useState(0)
  const loaded = useRef<number | undefined>(cached?.refresh)
  const { market, symbol } = item.info
  useEffect(() => {
    if (loaded.current === refresh) return
    const controller = new AbortController()
    let pending = true
    onLoading(true)
    setProblem('')
    function finish(rows?: Candle[]) {
      if (!pending) return
      pending = false
      clearTimeout(timer)
      onLoading(false)
      if (!rows?.length) setProblem(rows ? '표시할 일봉이 없습니다.' : '차트를 불러올 수 없습니다.')
      else {
        loaded.current = refresh
        cache.set(key, { refresh, candles: rows })
        setCandles(rows)
      }
    }
    const timer = window.setTimeout(() => {
      controller.abort()
      finish()
    }, 5000)
    void chart({ market, symbol }, rangeCodes[range], controller.signal).then(finish, () => finish())
    return () => {
      pending = false
      clearTimeout(timer)
      controller.abort()
      onLoading(false)
    }
  }, [market, symbol, range, refresh, attempt, onLoading, cache, key])

  return (
    <>
      {problem && (
        <div className="chart-problem" role="alert">
          {problem}{' '}
          <button className="link" onClick={() => retry(attempt + 1)}>
            다시 조회
          </button>
        </div>
      )}
      {candles ? (
        <DailyPlot onDay={onDay} candles={candles} item={item} range={range} />
      ) : (
        !problem && <div className="center muted">차트를 불러오는 중입니다.</div>
      )}
    </>
  )
}

function bar(day: Candle) {
  return {
    time: day.date,
    open: Number(day.open),
    high: Number(day.high),
    low: Number(day.low),
    close: Number(day.close),
    volume: Number(day.volume),
  }
}

function withQuote(day: Candle, price: string, currency: string): Candle {
  if (day.close === price) return day
  const value = units(price, currency)
  return {
    ...day,
    close: price,
    high: value > units(day.high, currency) ? price : day.high,
    low: value < units(day.low, currency) ? price : day.low,
  }
}

type Bar = ReturnType<typeof bar>

function mountPlot(
  node: HTMLDivElement,
  currency: string,
  tick: string,
  point: (index: number | undefined) => void,
  onEdge?: () => void,
) {
  const usd = currency === 'USD'
  const plot = createChart(node, {
    // 내장 로고의 인라인 스타일이 앱 CSP에 막혀 출처 링크는 하단에 둔다.
    layout: { fontFamily: getComputedStyle(node).fontFamily, fontSize: 12, attributionLogo: false },
    localization: {
      locale: 'ko-KR',
      dateFormat: 'yyyy.MM.dd',
      priceFormatter: (n: number) =>
        onEdge
          ? quoteText(BigInt(Math.round(n * 10000)), usd, false, false)
          : usd
            ? '$' + n.toFixed(2)
            : Math.round(n).toLocaleString('ko-KR'),
    },
    grid: { vertLines: { visible: false } },
    timeScale: { rightOffset: 2, minBarSpacing: 0.5, lockVisibleTimeRangeOnResize: true },
    rightPriceScale: {
      borderVisible: false,
      entireTextOnly: true,
      scaleMargins: { top: 0.15, bottom: 0.27 },
    },
  })
  const prices = plot.addSeries(CandlestickSeries, {
    priceFormat: { type: 'price', precision: onEdge ? 4 : usd ? 2 : 0, minMove: Number(tick) },
    borderVisible: false,
  })
  const volume = plot.addSeries(HistogramSeries, {
    priceScaleId: 'volume',
    priceFormat: { type: 'volume' },
    lastValueVisible: false,
    priceLineVisible: false,
  })
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0.01 } })
  let data: Bar[] = []
  let up = '',
    down = ''
  const hist = (d: Bar) => ({ time: d.time, value: d.volume, color: (d.close >= d.open ? up : down) + '80' })
  function palette() {
    const css = getComputedStyle(node)
    const color = (name: string) => css.getPropertyValue('--' + name).trim()
    up = color('rise')
    down = color('fall')
    const line = color('muted') + '28'
    plot.applyOptions({
      layout: { background: { color: color('panel') }, textColor: color('muted') },
      grid: { horzLines: { color: line } },
      timeScale: { borderColor: line },
    })
    prices.applyOptions({ upColor: up, downColor: down, wickUpColor: up, wickDownColor: down })
    volume.setData(data.map(hist))
  }
  palette()
  const theme = new MutationObserver(palette)
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  let fit = true
  function resize() {
    if (!node.clientWidth || !node.clientHeight) return
    // 일봉 축이 짝수 픽셀로 정렬될 때 소수점 높이의 패널을 넘어가지 않도록 한다.
    const height = node.getBoundingClientRect().height
    plot.resize(node.clientWidth, 2 * Math.floor(height / 2))
    if (fit && data.length) {
      if (!onEdge) plot.timeScale().fitContent()
      fit = false
    }
  }
  const observer = new ResizeObserver(resize)
  observer.observe(node)
  plot.subscribeCrosshairMove((e) => point(e.logical === undefined ? undefined : Number(e.logical)))
  const scale = plot.timeScale()
  // 라이브러리의 초기 맞춤·리사이즈도 범위 변경 이벤트를 보낸다.
  // 사용자가 확대하거나 이동해서 경계에 도달할 때만 과거 페이지를 요청한다.
  let exploring = false
  const explore = () => {
    exploring = true
  }
  if (onEdge) {
    node.addEventListener('pointerdown', explore, true)
    node.addEventListener('wheel', explore, true)
    scale.subscribeVisibleLogicalRangeChange((range) => {
      if (exploring && range && range.from < 4 && !fit) {
        exploring = false
        onEdge()
      }
    })
  }
  return {
    set(rows: Candle[], start = 0) {
      const previous = onEdge && data.length ? scale.getVisibleLogicalRange() : null
      const offset = rows.length - data.length
      data = rows.map(bar)
      prices.setData(data)
      volume.setData(data.map(hist))
      resize()
      if (previous) scale.setVisibleLogicalRange({ from: previous.from + offset, to: previous.to + offset })
      else if (onEdge) scale.setVisibleLogicalRange({ from: start - 0.5, to: rows.length + 1.5 })
    },
    last(day: Bar) {
      data[data.length - 1] = day
      prices.update(day)
      volume.update(hist(day))
    },
    dispose() {
      node.removeEventListener('pointerdown', explore, true)
      node.removeEventListener('wheel', explore, true)
      theme.disconnect()
      observer.disconnect()
      plot.remove()
    },
  }
}

export function DailyPlot({
  item,
  range,
  candles,
  onDay,
  onEdge,
  start = 0,
}: {
  item: Pick<Security, 'info' | 'us'> & { raw: { currency: string; tick: string; price?: string } }
  range: Range
  onDay?: (day: Candle) => void
  candles: Candle[]
  onEdge?: () => void
  start?: number
}) {
  const node = useRef<HTMLDivElement>(null)
  const api = useRef<ReturnType<typeof mountPlot> | null>(null)
  const [hover, point] = useState<number>()
  const { currency, tick, price } = item.raw
  const last = candles[candles.length - 1]
  const latest = useMemo(
    () => (price === undefined ? last : withQuote(last, price, currency)),
    [last, price, currency],
  )
  useLayoutEffect(() => {
    const instance = mountPlot(node.current!, currency, tick, point, onEdge)
    api.current = instance
    return () => {
      instance.dispose()
      api.current = null
    }
  }, [currency, tick, onEdge])
  useLayoutEffect(() => {
    api.current?.set(candles, start)
  }, [candles, currency, tick, onEdge, start])
  useLayoutEffect(() => {
    api.current?.last(bar(latest))
    onDay?.(latest)
  }, [latest, candles, currency, tick, onDay])

  const current =
    hover !== undefined && candles[hover] && hover !== candles.length - 1 ? candles[hover] : latest
  const format = (price: string) => quoteText(fixed(price), item.us, false, false)
  const description = `${candles[0].date} ~ ${last.date} · ${candles.length}개 일봉`
  return (
    <>
      <div className="legend candle-info">
        <time dateTime={current.date}>{current.date.slice(5).replace('-', '.')}</time>
        {(
          [
            ['시가', current.open],
            ['고가', current.high],
            ['저가', current.low],
            ['종가', current.close],
          ] as const
        ).map(([label, value]) => (
          <span key={label}>
            {label} <b className={tint(fixed(current.close) - fixed(current.open))}>{format(value)}</b>
          </span>
        ))}
        <span>
          거래량 <b>{amount(fixed(current.volume))}</b>
        </span>
      </div>
      <div
        className="plot"
        ref={node}
        role="img"
        aria-label={item.info.name + ' ' + range + (onEdge ? ' 일봉 차트' : ' 합성 일봉 차트')}
        aria-description={description}
      />
    </>
  )
}

export function ChartPanel({
  range,
  change,
  children,
}: {
  range: Range
  change: (value: Range) => void
  children: React.ReactNode
}) {
  const [expanded, expand] = useState(false)
  useEffect(() => {
    if (!expanded) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) expand(false)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [expanded])
  return (
    <>
      {expanded && <div className="chart-shade" onClick={() => expand(false)} />}
      <section className={'chart' + (expanded ? ' expanded' : '')}>
        <div className="row panel-head">
          <h2>
            <Icon name="chart" />
            일봉
          </h2>
          <div className="ranges" role="group" aria-label="차트 기간">
            {(Object.keys(rangeCodes) as Range[]).map((r) => (
              <button key={r} aria-pressed={r === range} onClick={() => change(r)}>
                {r}
              </button>
            ))}
          </div>
          <button
            className="icon"
            aria-label={expanded ? '차트 축소' : '차트 확대'}
            onClick={() => expand(!expanded)}
          >
            <Icon name={expanded ? 'shrink' : 'expand'} size={16} />
          </button>
        </div>
        {children}
      </section>
    </>
  )
}

export function Credits() {
  const [open, show] = useState(false)
  return (
    <>
      <button onClick={() => show(true)}>TradingView Lightweight Charts™</button>
      {open && (
        <Modal title="차트 라이선스" close={() => show(false)}>
          <h2>
            <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
              TradingView Lightweight Charts™
            </a>
          </h2>
          <pre className="license">{[notice, license, canvasLicense].join('\n')}</pre>
        </Modal>
      )}
    </>
  )
}
