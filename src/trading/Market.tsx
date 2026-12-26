import { useLayoutEffect, useRef } from 'react'
import { reload } from './account'
import { money, quote, units, type Stock } from './model'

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

interface BookProps {
  item: Stock
  onPrice?: (value: string) => void
}

export function Book({ item, onPrice }: BookProps) {
  const { currency, book } = item
  const body = useRef<HTMLDivElement>(null)
  const asks = book?.filter((level) => level.side === 'ASK').slice(-10) ?? []
  const bids = book?.filter((level) => level.side === 'BID').slice(0, 10) ?? []
  const total = (levels: typeof asks) =>
    levels.reduce((sum, l) => sum + BigInt(l.quantity), 0n).toLocaleString('ko-KR')
  const peak = Math.max(1, ...asks.concat(bids).map((l) => Number(l.quantity)))
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const center = () => {
      const firstBid = el.querySelector<HTMLElement>('.bid')
      if (firstBid && el.clientHeight) el.scrollTop = firstBid.offsetTop - el.clientHeight / 2
    }
    center()
    const observer = new ResizeObserver(center)
    observer.observe(el)
    return () => observer.disconnect()
  }, [item.market, item.symbol, asks.length, bids.length])
  if (!book) return <div className="book muted">호가를 불러오는 중입니다.</div>
  if (!book.length)
    return (
      <div className="book muted">
        호가가 없습니다.{' '}
        <button className="link" onClick={reload}>
          다시 조회
        </button>
      </div>
    )
  return (
    <section className="book" aria-label="호가">
      <div className="book-line book-head muted">
        <span>매도 잔량</span>
        <strong>호가 ({currency === 'USD' ? 'USD' : '원'})</strong>
        <span>매수 잔량</span>
      </div>
      <div className="book-levels" ref={body}>
        {asks.concat(bids).map((level) => {
          const ask = level.side === 'ASK'
          const price = money(units(level.price, currency), currency)
          const size = BigInt(level.quantity).toLocaleString('ko-KR')
          const label = (ask ? '매도' : '매수') + ' 호가 ' + price + ', 잔량 ' + size + '주'
          const className =
            'book-line level ' + (ask ? 'ask' : 'bid') + (level.price === item.price ? ' current' : '')
          const depth = (
            <span className="depth-size">
              <i style={{ width: (Number(level.quantity) / peak) * 100 + '%' }} />
              {size}
            </span>
          )
          const cells = (
            <>
              {ask ? depth : <span />}
              <strong>{price.replace(/[$원]/g, '')}</strong>
              {ask ? <span /> : depth}
            </>
          )
          const key = level.side + level.price
          return onPrice ? (
            <button
              className={className}
              key={key}
              aria-label={label}
              title="지정가에 반영"
              onClick={() => onPrice(level.price)}
            >
              {cells}
            </button>
          ) : (
            <div key={key} className={className} role="group" aria-label={label}>
              {cells}
            </div>
          )
        })}
      </div>
      <div className="book-line book-sum">
        <strong className="fall">{total(asks)}</strong>
        <span>합계 (주)</span>
        <strong className="rise">{total(bids)}</strong>
      </div>
    </section>
  )
}
