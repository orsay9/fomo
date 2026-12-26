import { useId } from 'react'
import { money, quote, trend, units, type Stock, type Range } from './model'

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
      {[2411, 1420, 836, 1058, 2264, 1320].map((size, i) => {
        const price = money(
          units(item.price, currency) + BigInt(3 - i) * units(item.tick, currency),
          currency,
        )
        return (
          <div
            key={i}
            className={'row level ' + (i < 3 ? 'ask' : 'bid')}
            role="group"
            aria-label={(i < 3 ? '매도' : '매수') + ' 호가 ' + price + ', 잔량 ' + size + '주'}
          >
            <strong>{price}</strong>
            {size.toLocaleString('ko-KR')}
          </div>
        )
      })}
    </div>
  )
}

export function Trend({ item, range, asOf }: { item: Stock; range: Range; asOf: string }) {
  const id = useId()
  const { values, labels } = trend(item, range, asOf)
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
