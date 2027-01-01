import {
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { Icon } from '../shell/Controls'
import { tint, type NamedStock } from './model'
import { terms } from './terms'
import { amount, quoteText } from './quotes'
import { priceFromQuote } from './orders/model'
import { InstrumentLabel } from './InstrumentLabel'

const normalized = (s: string) => s.replace(/\s+/g, '').toUpperCase()
export function searchIndex(items: NamedStock[]) {
  const index = items.map((item) => ({
    item,
    fields: [item.info.symbol, item.info.officialName, item.alias ?? ''].map(normalized),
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
              <small>{s.info.securityType === 'STOCK' ? '주식' : s.info.securityType}</small>
            </button>
          ))}
        {!matches.length && <p className="empty">검색 결과가 없습니다</p>}
      </div>
    </div>
  )
}

export interface BookData {
  us: boolean
  price?: bigint
  change?: bigint
  book?: { side: 'ASK' | 'BID'; price: bigint; size: bigint }[]
}

export function Book({
  s,
  empty,
  updated,
  compact,
  choose,
}: {
  s: BookData
  empty: ReactNode
  updated?: string
  compact: boolean
  choose: (n: bigint) => void
}) {
  const format = (n: bigint, suffix = true) => quoteText(n, s.us, 'price', suffix)
  const base = s.price !== undefined && s.change !== undefined ? s.price - s.change : undefined
  const asks = s.book?.filter((l) => l.side === 'ASK').slice(-10) ?? []
  const bids = s.book?.filter((l) => l.side === 'BID').slice(0, 10) ?? []
  const levels = [...asks, ...bids]
  const half = compact ? 3 : 10
  const above = Math.max(half, asks.length)
  const rows = above + Math.max(half, bids.length)
  const viewport = useRef<HTMLDivElement>(null)
  const distance = useRef(0)
  // 최우선 매도·매수 사이를 기준으로 스크롤한다. 가격·잔량이 바뀌어도 위치를 유지한다.
  useLayoutEffect(() => {
    const element = viewport.current!
    if (!compact || !levels.length) {
      distance.current = 0
      element.scrollTop = 0
      return
    }
    const center = above - half
    const place = () => {
      element.scrollTop = ((center + distance.current) * element.clientHeight) / (2 * half)
    }
    const remember = () => {
      if (element.clientHeight)
        distance.current = (element.scrollTop * 2 * half) / element.clientHeight - center
    }
    place()
    element.addEventListener('scroll', remember)
    const observer = new ResizeObserver(place)
    observer.observe(element)
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', remember)
    }
  }, [compact, above, half, !!levels.length])
  const max = levels.reduce((m, l) => (l.size > m ? l.size : m), 1n)
  const sum = (rows: typeof asks) => (!levels.length ? '—' : amount(rows.reduce((v, l) => v + l.size, 0n)))
  return (
    <>
      <div className="book-row book-label" title={updated}>
        <span>매도 잔량</span>
        <span>
          가격 ({s.us ? 'USD' : '원'})
          {compact && rows > 6 && <span title="스크롤해서 최대 10호가 보기"> ↕</span>}
        </span>
        <span>매수 잔량</span>
      </div>
      <div
        ref={viewport}
        className="levels"
        style={compact ? { gridTemplateRows: `repeat(${rows}, calc(100% / 6))` } : undefined}
      >
        {levels.map((l, index) => {
          const ask = l.side === 'ASK'
          const selectable = priceFromQuote(l.price, s.us) !== undefined
          const bar = (
            <span
              className="depth"
              style={{ '--fill': Number((l.size * 10000n) / max) / 100 + '%' } as CSSProperties}
            >
              {amount(l.size)}
            </span>
          )
          return (
            <button
              key={l.side + l.price}
              className={'book-row level ' + (ask ? 'ask' : 'bid') + (s.price === l.price ? ' last' : '')}
              style={{ gridRowStart: above + 1 - asks.length + index }}
              disabled={!selectable}
              title={
                !selectable
                  ? '주문 단위와 달라 자동 입력할 수 없어요. 가격을 직접 입력하세요.'
                  : '지정가로 입력'
              }
              onClick={() => choose(l.price)}
              aria-label={
                (ask ? '매도' : '매수') + ' 호가 ' + format(l.price) + ', 잔량 ' + amount(l.size) + '주'
              }
            >
              {ask ? bar : <span />}
              <strong className={base === undefined ? '' : tint(l.price - base)}>
                {format(l.price, false)}
              </strong>
              {ask ? <span /> : bar}
            </button>
          )
        })}
        {!levels.length && empty}
      </div>
      {!compact && (
        <div className="book-row book-total">
          <b className="down">{sum(asks)}</b>
          <small>잔량 합계</small>
          <b className="up">{sum(bids)}</b>
        </div>
      )}
    </>
  )
}
