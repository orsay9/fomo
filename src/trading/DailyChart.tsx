import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CandlestickSeries, createChart, HistogramSeries } from 'lightweight-charts'
import { chart } from '../desktop'
import { Sheet } from '../shell/Controls'
import { rangeCodes, stockKey, units, type Stock, type Range, type Candle } from './model'
import notice from '../../reference/hts/vendor/NOTICE?raw'
import license from '../../reference/hts/vendor/LICENSE?raw'
import canvasLicense from '../../reference/hts/vendor/fancy-canvas.LICENSE?raw'

interface DailyChartProps {
  item: Stock
  range: Range
  active: boolean
  refresh: number
  onLoading: (loading: boolean) => void
}

export function DailyChart(props: DailyChartProps) {
  return <DailySeries key={stockKey(props.item) + ':' + props.range} {...props} />
}

function DailySeries({ item, range, refresh, active, onLoading }: DailyChartProps) {
  const [candles, setCandles] = useState<Candle[]>()
  const [problem, setProblem] = useState('')
  const [attempt, retry] = useState(0)
  const loaded = useRef<number | undefined>(undefined)
  const { market, symbol } = item
  useEffect(() => {
    if (!active || loaded.current === refresh) return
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
  }, [active, market, symbol, range, refresh, attempt, onLoading])

  return (
    <div className="trend">
      {problem && (
        <div className="chart-problem" role="alert">
          {problem}{' '}
          <button className="link" onClick={() => retry(attempt + 1)}>
            다시 조회
          </button>
        </div>
      )}
      {candles ? (
        <DailyPlot candles={candles} item={item} range={range} />
      ) : (
        !problem && <div className="center muted">차트를 불러오는 중입니다.</div>
      )}
    </div>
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
) {
  const usd = currency === 'USD'
  const plot = createChart(node, {
    // 내장 로고의 인라인 스타일이 앱 CSP에 막혀 출처 링크는 차트 아래에 둔다.
    layout: { fontFamily: '-apple-system, system-ui, sans-serif', fontSize: 11, attributionLogo: false },
    localization: {
      locale: 'ko-KR',
      dateFormat: 'yyyy.MM.dd',
      priceFormatter: (n: number) => (usd ? '$' + n.toFixed(2) : Math.round(n).toLocaleString('ko-KR')),
    },
    grid: { vertLines: { visible: false } },
    timeScale: { rightOffset: 2, minBarSpacing: 0.5, lockVisibleTimeRangeOnResize: true },
    rightPriceScale: {
      borderVisible: false,
      entireTextOnly: true,
      scaleMargins: { top: 0.09, bottom: 0.27 },
    },
  })
  const prices = plot.addSeries(CandlestickSeries, {
    priceFormat: { type: 'price', precision: usd ? 2 : 0, minMove: Number(tick) },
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
      layout: { background: { color: color('surface') }, textColor: color('muted') },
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
    plot.resize(node.clientWidth, node.clientHeight)
    if (fit && data.length) {
      plot.timeScale().fitContent()
      fit = false
    }
  }
  const observer = new ResizeObserver(resize)
  observer.observe(node)
  plot.subscribeCrosshairMove((e) => point(e.logical === undefined ? undefined : Number(e.logical)))
  return {
    set(rows: Candle[]) {
      data = rows.map(bar)
      prices.setData(data)
      volume.setData(data.map(hist))
      resize()
    },
    last(day: Bar) {
      data[data.length - 1] = day
      prices.update(day)
      volume.update(hist(day))
    },
    dispose() {
      theme.disconnect()
      observer.disconnect()
      plot.remove()
    },
  }
}

function DailyPlot({
  item,
  range,
  candles,
}: Pick<DailyChartProps, 'item' | 'range'> & { candles: Candle[] }) {
  const node = useRef<HTMLDivElement>(null)
  const api = useRef<ReturnType<typeof mountPlot> | null>(null)
  const [hover, point] = useState<number>()
  const [credits, showCredits] = useState(false)
  const { currency, tick, price } = item
  const last = candles[candles.length - 1]
  const latest = useMemo(() => withQuote(last, price, currency), [last, price, currency])
  useLayoutEffect(() => {
    const instance = mountPlot(node.current!, currency, tick, point)
    api.current = instance
    return () => {
      instance.dispose()
      api.current = null
    }
  }, [currency, tick])
  useLayoutEffect(() => {
    api.current?.set(candles)
  }, [candles, currency, tick])
  useLayoutEffect(() => {
    api.current?.last(bar(latest))
  }, [latest, candles, currency, tick])

  const current =
    hover !== undefined && candles[hover] && hover !== candles.length - 1 ? candles[hover] : latest
  const format = (price: string) => (currency === 'USD' ? price : BigInt(price).toLocaleString('ko-KR'))
  const description = `${candles[0].date} ~ ${last.date} · ${candles.length}개 일봉`
  return (
    <>
      <div className="candle-info muted">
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
            {label} <b>{format(value)}</b>
          </span>
        ))}
        <span>
          거래량 <b>{BigInt(current.volume).toLocaleString('ko-KR')}</b>
        </span>
      </div>
      <div
        className="plot"
        ref={node}
        role="img"
        aria-label={item.name + ' ' + range + ' 합성 일봉 차트'}
        aria-description={description}
      />
      <div className="chart-source row muted">
        <span>{description}</span>
        <span>
          <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
            TradingView
          </a>{' '}
          <button title="차트 라이선스" onClick={() => showCredits(true)}>
            Lightweight Charts™
          </button>
        </span>
      </div>
      {credits && (
        <Sheet title="차트 라이선스" close={() => showCredits(false)}>
          <h2>TradingView Lightweight Charts™</h2>
          <pre className="license">{[notice, license, canvasLicense].join('\n')}</pre>
        </Sheet>
      )}
    </>
  )
}
