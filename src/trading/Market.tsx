import { useMemo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon } from '../shell/Controls'
import {
  money,
  num,
  pct,
  type Account,
  signed,
  tint,
  units,
  type Candle,
  type NamedStock,
  type Security,
} from './model'
import { ExchangeRates } from './Exchange'
import { terms } from './terms'
import { amount, quoteText } from './quotes'
import { InstrumentLabel } from './InstrumentLabel'

const normalized = (s: string) => s.replace(/\s+/g, '').toUpperCase()
export function searchIndex(items: NamedStock[]) {
  const index = items.map((item) => ({
    item,
    fields: [item.info.symbol, item.info.name, item.alias ?? ''].map(normalized),
  }))
  return (query: string) => {
    const q = normalized(query)
    if (!q) return items.slice(0, 12)
    const ranked: NamedStock[][] = [[], [], []]
    for (const { item, fields } of index) {
      let rank = 3
      for (const field of fields) {
        const pos = field.indexOf(q)
        if (pos === 0) rank = Math.min(rank, field.length === q.length ? 0 : 1)
        else if (pos > 0) rank = Math.min(rank, 2)
      }
      if (rank < 3 && ranked[rank].length < 12) ranked[rank].push(item)
    }
    return ranked.flat().slice(0, 12)
  }
}
export function Search({ items, go }: { items: NamedStock[]; go: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [query, set] = useState('')
  const [open, show] = useState(false)
  const [cursor, point] = useState(0)
  const search = useMemo(() => searchIndex(items), [items])
  const matches = useMemo(() => (open ? search(query) : []), [open, query, search])
  function hide() {
    show(false)
    set('')
    point(0)
    input.current?.blur()
  }
  function choose(id: string) {
    hide()
    go(id)
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    function outside(e: PointerEvent) {
      if (!(e.target as Element).closest('.search')) hide()
    }
    document.addEventListener('keydown', shortcut)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', shortcut)
      document.removeEventListener('pointerdown', outside)
    }
  }, [])
  useEffect(() => {
    if (open) document.getElementById('result-' + cursor)?.scrollIntoView({ block: 'nearest' })
  }, [cursor, open, query])
  return (
    <div
      className="search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) hide()
      }}
    >
      <label>
        <Icon name="search" size={18} />
        <input
          id="query"
          type="search"
          role="combobox"
          aria-label="종목 검색"
          placeholder={terms.searchPlaceholder}
          autoComplete="off"
          spellCheck={false}
          aria-controls="results"
          aria-expanded={open}
          aria-activedescendant={open && matches[cursor] ? 'result-' + cursor : undefined}
          ref={input}
          value={query}
          onFocus={() => show(true)}
          onChange={(e) => {
            set(e.target.value)
            show(true)
            point(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              hide()
            }
            if (e.key === 'Enter' && matches[cursor]) choose(matches[cursor].id)
            if (['ArrowDown', 'ArrowUp'].includes(e.key) && matches.length) {
              e.preventDefault()
              point((cursor + (e.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length)
            }
          }}
        />
        <kbd>⌘ K</kbd>
      </label>
      <div id="results" role="listbox" aria-label="종목 검색 결과" hidden={!open}>
        {open &&
          matches.map((s, i) => (
            <button
              tabIndex={-1}
              key={s.id}
              role="option"
              id={'result-' + i}
              aria-selected={cursor === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s.id)}
            >
              <InstrumentLabel info={s.info} layout="inline" />
              {'price' in s ? (
                <strong>{money((s as Security).price, s as Security)}</strong>
              ) : (
                <small>{s.info.securityType === 'STOCK' ? '주식' : s.info.securityType}</small>
              )}
            </button>
          ))}
        {!matches.length && <p className="empty">검색 결과가 없습니다</p>}
      </div>
    </div>
  )
}

export function Summary({
  s,
  account,
  fx,
  day,
  star,
}: {
  s: Security
  account: Account
  fx: bigint
  day?: Candle
  star: ReactNode
}) {
  const metrics = [
    ['시가', day ? money(units(day.open, s.currency), s) : '—', ''],
    ['고가', day ? money(units(day.high, s.currency), s) : '—', 'up'],
    ['저가', day ? money(units(day.low, s.currency), s) : '—', 'down'],
    ['거래량', day ? num(BigInt(day.volume)) + '주' : '—', ''],
  ]
  return (
    <div className="identity">
      <div className="instrument-summary">
        <div className="instrument-name">
          <h1>
            {s.info.name}
            {star}
          </h1>
          <small>{s.info.listing}</small>
        </div>
        <div className="price">
          <strong>{money(s.price, s)}</strong>
          <span className={tint(s.change)}>
            전일 대비　{signed(s.change, s)} ({pct(s)})
          </span>
        </div>
      </div>
      <div className="metrics">
        {metrics.map(([label, value, style]) => (
          <div key={label}>
            <small>{label}</small>
            <b className={style}>{value}</b>
          </div>
        ))}
      </div>
      <ExchangeRates base={fx} account={account} />
    </div>
  )
}

type BookData = Pick<Security, 'book' | 'us'> & { price?: bigint; change?: bigint }
export function Book({
  s,
  locked,
  choose,
  reload,
  empty,
  updated,
}: {
  updated?: string
  s: BookData
  locked?: boolean
  choose?: (n: bigint) => void
  reload?: () => void
  empty?: ReactNode
}) {
  const qty = (n: bigint) => (choose ? num(n) : amount(n))
  const format = (n: bigint, suffix = true) =>
    choose ? money(n, s, suffix) : quoteText(n, s.us, 'price', suffix)
  const base = s.price !== undefined && s.change !== undefined ? s.price - s.change : undefined
  const asks = s.book?.filter((l) => l.side === 'ASK').slice(-10) ?? []
  const bids = s.book?.filter((l) => l.side === 'BID').slice(0, 10) ?? []
  const levels = [...asks, ...bids]
  const max = levels.reduce((m, l) => (l.size > m ? l.size : m), 1n)
  const sum = (rows: typeof asks) =>
    !levels.length && !choose ? '—' : qty(rows.reduce((v, l) => v + l.size, 0n))
  return (
    <section className="book" aria-label="호가">
      <div className="row panel-head">
        <h2>
          <Icon name="book" />
          호가
        </h2>
        <small title={updated}>잔량 (주)</small>
      </div>
      <div className="book-row book-label">
        <span>매도 잔량</span>
        <span>가격 ({s.us ? 'USD' : '원'})</span>
        <span>매수 잔량</span>
      </div>
      <div className="levels">
        {levels.map((l, index) => {
          const ask = l.side === 'ASK'
          const bar = (
            <span
              className="depth"
              style={{ '--fill': Number((l.size * 10000n) / max) / 100 + '%' } as CSSProperties}
            >
              {qty(l.size)}
            </span>
          )
          return (
            <button
              key={l.side + l.price}
              className={'book-row level ' + (ask ? 'ask' : 'bid') + (s.price === l.price ? ' last' : '')}
              style={{ gridRowStart: 11 - asks.length + index }}
              data-action={choose ? 'price' : undefined}
              disabled={!choose || locked}
              aria-label={
                (ask ? '매도' : '매수') + ' 호가 ' + format(l.price) + ', 잔량 ' + qty(l.size) + '주'
              }
              title={!choose ? undefined : locked ? '시장가는 가격을 지정할 수 없습니다' : '지정가에 반영'}
              onClick={choose && (() => choose(l.price))}
            >
              {ask ? bar : <span />}
              <strong className={base === undefined ? '' : tint(l.price - base)}>
                {format(l.price, false)}
              </strong>
              {ask ? <span /> : bar}
            </button>
          )
        })}
        {!levels.length &&
          (empty ?? (
            <p className="empty">
              {s.book ? (
                <>
                  <Icon name="moon" size={18} /> 호가가 없습니다. <button onClick={reload}>다시 조회</button>
                </>
              ) : (
                '호가를 불러오는 중입니다.'
              )}
            </p>
          ))}
      </div>
      <div className="book-row book-total">
        <b className="down">{sum(asks)}</b>
        <small>잔량 합계</small>
        <b className="up">{sum(bids)}</b>
      </div>
    </section>
  )
}
