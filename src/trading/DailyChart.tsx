import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CandlestickSeries, createChart, HistogramSeries } from 'lightweight-charts'
import { amount, fixed, quoteText } from './quotes'
import { ExternalLink, Modal, Icon } from '../shell/Controls'
import { rate, tint, rangeCodes, type NamedStock, type Range, type Candle } from './model'
import notice from '../../docs/licenses/lightweight-charts/NOTICE?raw'

// NOTICE 앞 두 줄은 공식 출처 표기이며 뒤의 배포 정보는 번들에 함께 보관한다.
const [chartName, attribution] = notice.split(/\r?\n/)
const [copyright, website] = attribution.split(/ (?=https:\/\/)/)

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

type Bar = ReturnType<typeof bar>

function mountPlot(
  node: HTMLDivElement,
  currency: string,
  tick: string,
  point: (index: number | undefined) => void,
  onEdge: () => void,
) {
  const usd = currency === 'USD'
  const plot = createChart(node, {
    // 내장 로고의 인라인 스타일이 앱 CSP에 막혀 출처 링크는 하단에 둔다.
    layout: { fontFamily: getComputedStyle(node).fontFamily, fontSize: 12, attributionLogo: false },
    localization: {
      locale: 'ko-KR',
      dateFormat: 'yyyy.MM.dd',
      priceFormatter: (n: number) => quoteText(BigInt(Math.round(n * 10000)), usd, 'price', false),
    },
    grid: { vertLines: { visible: false } },
    timeScale: {
      rightOffset: 0,
      fixRightEdge: true,
      fixLeftEdge: true,
      minBarSpacing: 0.5,
      lockVisibleTimeRangeOnResize: true,
    },
    rightPriceScale: {
      borderVisible: false,
      entireTextOnly: true,
      scaleMargins: { top: 0.15, bottom: 0.27 },
    },
  })
  const prices = plot.addSeries(CandlestickSeries, {
    priceFormat: { type: 'price', precision: 4, minMove: Number(tick) },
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
  let ready = false
  function resize() {
    if (!node.clientWidth || !node.clientHeight) return
    // 일봉 축이 짝수 픽셀로 정렬될 때 소수점 높이의 패널을 넘어가지 않도록 한다.
    const height = node.getBoundingClientRect().height
    plot.resize(node.clientWidth, 2 * Math.floor(height / 2))
    schedule()
    ready = data.length > 0
  }
  const observer = new ResizeObserver(resize)
  observer.observe(node)
  plot.subscribeCrosshairMove((e) => point(e.logical === undefined ? undefined : Number(e.logical)))
  const scale = plot.timeScale()
  let reference: bigint | undefined
  let rows: Candle[] = []
  let frame = 0
  function marker(kind: 'high' | 'low') {
    const tag = document.createElement('div')
    tag.className = 'extreme ' + kind
    tag.hidden = true
    node.appendChild(tag)
    return (index: number) => {
      const day = rows[index]
      const x = day ? scale.timeToCoordinate(day.date) : null
      const y = day ? prices.priceToCoordinate(Number(day[kind])) : null
      tag.hidden =
        x === null || y === null || x < 0 || x > scale.width() || y < 0 || y > plot.paneSize().height
      if (tag.hidden || x === null || y === null) return
      const n = fixed(day[kind])
      const diff = reference && reference > 0n ? rate(n - reference, reference) + ', ' : ''
      const date = day.date.slice(2).replaceAll('-', '.') + '.'
      const text = (kind === 'high' ? '최고 ' : '최저 ') + quoteText(n, usd) + ' (' + diff + date + ')'
      if (tag.textContent !== text) tag.textContent = text
      const left = Math.max(0, Math.min(scale.width() - tag.offsetWidth, x - tag.offsetWidth / 2))
      tag.style.left = left + 'px'
      tag.style.setProperty('--stem', x - left + 'px')
      tag.style.top = (kind === 'high' ? y - tag.offsetHeight - 9 : y + 9) + 'px'
    }
  }
  const high = marker('high'),
    low = marker('low')
  function draw() {
    frame = 0
    const range = scale.getVisibleLogicalRange()
    if (!range) return
    const first = Math.max(0, Math.ceil(range.from)),
      last = Math.min(data.length - 1, Math.floor(range.to))
    let max = first,
      min = first
    for (let i = first + 1; i <= last; i++) {
      if (data[i].high >= data[max].high) max = i
      if (data[i].low <= data[min].low) min = i
    }
    high(max)
    low(min)
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw)
  }

  // 라이브러리의 초기 맞춤·리사이즈도 범위 변경 이벤트를 보낸다.
  // 사용자가 확대하거나 이동해서 경계에 도달할 때만 과거 페이지를 요청한다.
  let exploring = false
  let startX = 0
  function checkEdge() {
    const range = scale.getVisibleLogicalRange()
    if (exploring && range && range.from < 4 && ready) {
      exploring = false
      onEdge()
    }
  }
  const explore = (event: PointerEvent) => {
    startX = event.clientX
    exploring = true
  }
  const finish = (event: PointerEvent) => {
    // 모든 봉이 이미 보이면 축이 고정돼 범위 이벤트가 발생하지 않는다.
    if (event.clientX > startX + 5) checkEdge()
    exploring = false
  }
  const zoom = (event: WheelEvent) => {
    exploring = true
    if (event.deltaY > 0 || event.deltaX < 0) checkEdge()
  }
  node.addEventListener('pointerdown', explore, true)
  node.addEventListener('pointerup', finish, true)
  node.addEventListener('pointermove', schedule)
  node.addEventListener('dblclick', schedule)
  scale.subscribeSizeChange(schedule)
  node.addEventListener('wheel', zoom, true)
  scale.subscribeVisibleLogicalRangeChange(() => {
    schedule()
    checkEdge()
  })
  return {
    quote(value?: bigint) {
      reference = value
      schedule()
    },
    set(candles: Candle[], start = 0) {
      const previous = data.length ? scale.getVisibleLogicalRange() : null
      // 최신 위치에서만 새 봉을 따라간다. 과거 구간은 중앙 날짜와 가로 축척을 고정한다.
      let offset = candles.length - rows.length
      if (previous && previous.to < rows.length - 1) {
        const center = Math.max(0, Math.round((previous.from + previous.to) / 2))
        const index = candles.findIndex((c) => c.date === rows[center]?.date)
        if (index >= 0) offset = index - center
      }
      rows = candles
      data = rows.map(bar)
      prices.setData(data)
      volume.setData(data.map(hist))
      resize()
      if (previous) scale.setVisibleLogicalRange({ from: previous.from + offset, to: previous.to + offset })
      else scale.setVisibleLogicalRange({ from: start - 0.5, to: rows.length - 0.5 })
    },
    dispose() {
      node.removeEventListener('pointerdown', explore, true)
      node.removeEventListener('pointerup', finish, true)
      node.removeEventListener('wheel', zoom, true)
      node.removeEventListener('pointermove', schedule)
      node.removeEventListener('dblclick', schedule)
      node.querySelectorAll('.extreme').forEach((el) => el.remove())
      cancelAnimationFrame(frame)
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
  onEdge,
  currentPrice,
  start = 0,
}: {
  item: NamedStock
  range: Range
  candles: Candle[]
  onEdge: () => void
  currentPrice?: bigint
  start?: number
}) {
  const node = useRef<HTMLDivElement>(null)
  const api = useRef<ReturnType<typeof mountPlot> | null>(null)
  const [hover, point] = useState<number>()

  const us = item.info.region === 'US'
  const currency = us ? 'USD' : 'KRW'
  const tick = us ? '0.0001' : '1'
  const last = candles[candles.length - 1]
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
    api.current?.quote(currentPrice)
  }, [currentPrice, currency, tick, onEdge])
  const current =
    hover !== undefined && candles[hover] && hover !== candles.length - 1 ? candles[hover] : last
  const format = (price: string) => quoteText(fixed(price), us, 'price', false)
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
        aria-label={item.info.name + ' ' + range + ' 일봉 차트'}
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
      <button onClick={() => show(true)}>{chartName}</button>
      {open && (
        <Modal title={chartName} className="chart-credit" close={() => show(false)}>
          <p>{copyright}</p>
          <ExternalLink href={website} />
        </Modal>
      )}
    </>
  )
}
