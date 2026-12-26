import { useEffect, useId, useState } from 'react'
import { chart } from '../desktop'
import { reload } from './account'
import { money, quote, rangeCodes, trend, units, type Stock, type Range, type Candle } from './model'

export function Quote({ item }: { item: Stock }) {
  const { price, tint, delta, percent } = quote(item)
  return (
    <div className="quote">
      <div>
        <strong>{item.name}</strong>{' '}
        <span className="muted">{item.currency === 'USD' ? item.market : item.symbol}</span>
      </div>
      <b>{price}</b>
      <span className={tint} aria-label={'전일 대비 ' + delta + ', ' + percent}>
        {delta} ({percent})
      </span>
    </div>
  )
}

export function Book({ item }: { item: Stock }) {
  const { currency } = item
  return (
    <div className="book">
      <div className="row">
        <strong>호가</strong>
        <span className="muted">잔량 (주)</span>
      </div>
      {!item.book && <div className="muted">호가를 불러오는 중입니다.</div>}
      {item.book?.length === 0 && (
        <div className="muted">
          호가가 없습니다.{' '}
          <button className="link" onClick={reload}>
            다시 조회
          </button>
        </div>
      )}
      {item.book?.map((level, i) => {
        const price = money(units(level.price, currency), currency)
        const size = BigInt(level.quantity)
        const ask = level.side === 'ASK'
        return (
          <div
            key={i}
            className={'row level ' + (ask ? 'ask' : 'bid')}
            role="group"
            aria-label={(ask ? '매도' : '매수') + ' 호가 ' + price + ', 잔량 ' + size + '주'}
          >
            <strong>{price}</strong>
            {size.toLocaleString('ko-KR')}
          </div>
        )
      })}
    </div>
  )
}

type TrendProps = { item: Stock; range: Range; refresh: number }

export function Trend(props: TrendProps) {
  const { item, range, refresh } = props
  return <Series key={[item.market, item.symbol, range, refresh].join(':')} {...props} />
}

function Series({ item, range }: TrendProps) {
  const id = useId()
  const [candles, setCandles] = useState<Candle[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const { market, symbol } = item
  useEffect(() => {
    const controller = new AbortController()
    void chart({ market, symbol }, rangeCodes[range], controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted) setCandles(rows)
      },
      () => {
        if (!controller.signal.aborted) setFailed(true)
      },
    )
    return () => controller.abort()
  }, [market, symbol, range, attempt])
  if (failed || (candles && candles.length < 2)) {
    return (
      <div className="center">
        {failed ? '차트를 불러올 수 없습니다.' : '표시할 일봉이 없습니다.'}
        <button
          className="link"
          onClick={() => {
            setCandles(undefined)
            setFailed(false)
            retry(attempt + 1)
          }}
        >
          다시 조회
        </button>
      </div>
    )
  }
  if (!candles) return <div className="center muted">차트를 불러오는 중입니다.</div>
  const { values, labels } = trend(candles, range, item.price)
  const low = Math.min(...values)
  const span = Math.max(0.01, Math.max(...values) - low)
  const line =
    'M' +
    values.map((v, i) => [(100 * i) / (values.length - 1), 93 - (87 * (v - low)) / span].join(',')).join(' L')
  return (
    <div
      className={'trend ' + quote(item).tint}
      role="img"
      aria-label={item.name + ' ' + range + ' 합성 일봉 차트'}
    >
      <div className="plot">
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id={id} x2="0" y2="100%">
              <stop stopColor="currentColor" stopOpacity=".16" />
              <stop offset=".5" stopColor="var(--lilac)" stopOpacity=".24" />
              <stop offset="1" stopColor="var(--lilac)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0 6H100 M0 35H100 M0 64H100 M0 93H100"
            stroke="var(--muted)"
            strokeOpacity=".17"
            vectorEffect="non-scaling-stroke"
          />
          <path d={line + ' L100 100H0Z'} fill={'url(#' + id + ')'} />
          <path
            d={line}
            vectorEffect="non-scaling-stroke"
            stroke="currentColor"
            strokeWidth="2"
            strokeOpacity=".83"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
      </div>
      <div className="row muted">
        {labels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </div>
  )
}
