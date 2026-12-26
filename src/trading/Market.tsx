import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon } from '../shell/Controls'
import { money, num, pct, type Account, signed, tint, units, type Candle, type Security } from './model'
import { ExchangeRates } from './Exchange'
import { reload } from './account'

export function Badge({ s }: { s: Security }) {
  return (
    <span className="badge" style={{ background: s.color }} aria-hidden="true">
      {s.mark}
    </span>
  )
}

export function Search({ items, go, live }: { live?: boolean; items: Security[]; go: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [query, set] = useState('')
  const [open, show] = useState(false)
  const [cursor, point] = useState(0)
  const matches = items.filter((s) =>
    [s.name, s.id, s.alias].some((x) => x.toLowerCase().includes(query.trim().toLowerCase())),
  )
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
    <>
      <span className="mock">{live ? '실계좌 조회' : '모의투자'}</span>
      <div
        className="search"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) hide()
        }}
      >
        <Icon name="search" size={18} />
        <input
          id="query"
          type="search"
          role="combobox"
          aria-label="종목 검색"
          placeholder={live ? '모의 종목 검색' : '종목명, 종목코드, 티커 검색'}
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
                <Badge s={s} />
                <b>{s.name}</b>
                <small>
                  {s.id} · {s.market}
                </small>
                <strong>{money(s.price, s)}</strong>
              </button>
            ))}
          {!matches.length && <p className="empty">검색 결과가 없습니다</p>}
        </div>
      </div>
    </>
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
        <Badge s={s} />
        <div className="instrument-name">
          <h1>
            {s.name}
            {star}
          </h1>
          <small>
            {s.market}　{s.id}
          </small>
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

export function Book({ s, locked, choose }: { s: Security; locked: boolean; choose: (n: bigint) => void }) {
  const asks = s.book?.filter((l) => l.side === 'ASK').slice(-10) ?? []
  const bids = s.book?.filter((l) => l.side === 'BID').slice(0, 10) ?? []
  const levels = [...asks, ...bids]
  const max = levels.reduce((m, l) => (l.size > m ? l.size : m), 1n)
  const sum = (rows: typeof asks) => num(rows.reduce((v, l) => v + l.size, 0n))
  return (
    <section className="book" aria-label="호가">
      <div className="row panel-head">
        <h2>
          <Icon name="book" />
          호가
        </h2>
        <small>잔량 (주)</small>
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
              {num(l.size)}
            </span>
          )
          return (
            <button
              key={l.side + l.price}
              className={'book-row level ' + (ask ? 'ask' : 'bid') + (s.price === l.price ? ' last' : '')}
              style={{ gridRowStart: 11 - asks.length + index }}
              data-action="price"
              disabled={locked}
              aria-label={
                (ask ? '매도' : '매수') + ' 호가 ' + money(l.price, s) + ', 잔량 ' + num(l.size) + '주'
              }
              title={locked ? '시장가는 가격을 지정할 수 없습니다' : '지정가에 반영'}
              onClick={() => choose(l.price)}
            >
              {ask ? bar : <span />}
              <strong className={tint(l.price - s.price + s.change)}>{money(l.price, s, false)}</strong>
              {ask ? <span /> : bar}
            </button>
          )
        })}
        {!levels.length && (
          <p className="empty">
            {s.book ? (
              <>
                호가가 없습니다. <button onClick={reload}>다시 조회</button>
              </>
            ) : (
              '호가를 불러오는 중입니다.'
            )}
          </p>
        )}
      </div>
      <div className="book-row book-total">
        <b className="down">{sum(asks)}</b>
        <small>잔량 합계</small>
        <b className="up">{sum(bids)}</b>
      </div>
    </section>
  )
}
