import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Icon, Modal } from '../shell/Controls'
import { CurrencySwitch, ExchangeRates, MarketExchange, displayAmount, type Unit } from './Exchange'
import { fixedPages } from './terms'
import { InstrumentLabel } from './InstrumentLabel'
import {
  compare,
  krw,
  pct,
  valuationRate,
  type Account,
  tint,
  toggle,
  unsorted,
  type Catalog,
  type Directory,
  type NamedStock,
  type Security,
  type Sort,
} from './model'

import { fixed, percent, quoteText, exchange, type MarketRates, type Quote } from './quotes'

const watchTitle = fixedPages.watch.title

interface Group {
  id: string
  name: string
  members: string[]
}
let watch = {
  favorites: ['005930', 'QQQ', '069500', 'AAPL', '000660', 'NVDA'],
  groups: [
    { id: 'g1', name: '반도체', members: ['005930', '000660', 'NVDA'] },
    { id: 'g2', name: '장기 투자', members: ['005930', 'QQQ', '069500'] },
    { id: 'g3', name: '미국 기술주', members: ['AAPL', 'NVDA'] },
  ],
}
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function useWatch() {
  return useSyncExternalStore(subscribe, () => watch)
}
function save(groups: Group[], favorites: string[]) {
  watch = { groups, favorites }
  listeners.forEach((fn) => fn())
}
function Editor({ s, close }: { s?: NamedStock; close: () => void }) {
  const { groups, favorites } = useWatch()
  const [pending, change] = useState(groups)
  const existing = s && favorites.includes(s.id)
  const [name, set] = useState('')
  const [error, warn] = useState('')
  const list = useRef<HTMLDivElement>(null)
  function add() {
    const value = name.trim()
    if (!value || ['미분류', '모든 종목'].includes(value) || pending.some((g) => g.name.trim() === value)) {
      warn('비어 있지 않은 새 그룹 이름을 입력하세요.')
      return
    }
    const next = pending.concat({ id: crypto.randomUUID(), name: value, members: s ? [s.id] : [] })
    change(next)
    set('')
    warn('')
    requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }))
    return next
  }
  function finish() {
    const next = name.trim() ? add() : pending
    if (!next) return
    const names = next.map((g) => g.name.trim())
    if (
      names.some((n) => !n || ['미분류', '모든 종목'].includes(n)) ||
      new Set(names).size !== names.length
    ) {
      warn('그룹 이름은 중복되거나 비어 있을 수 없어요.')
      return
    }
    save(
      next.map((g, i) => ({ ...g, name: names[i] })),
      s && !existing ? [...favorites, s.id] : favorites,
    )
    close()
  }
  function remove() {
    save(
      groups.map((g) => ({ ...g, members: g.members.filter((id) => id !== s?.id) })),
      favorites.filter((id) => id !== s?.id),
    )
    close()
  }
  return (
    <Modal
      title={s ? watchTitle + (existing ? ' 편집' : ' 추가') : '그룹 관리'}
      close={close}
      className="group-editor"
    >
      {s && (
        <div className="group-stock">
          <InstrumentLabel info={s.info} layout="inline" />
        </div>
      )}
      <p>
        {s
          ? '여러 그룹을 선택할 수 있어요. 선택하지 않으면 미분류에 담겨요.'
          : '그룹을 삭제해도 ' + watchTitle + '은 유지돼요.'}
      </p>
      <div className="group-list" ref={list}>
        {pending.map((g, i) => {
          const update = (value: Partial<Group>) =>
            change(pending.map((old) => (old.id === g.id ? { ...old, ...value } : old)))
          return s ? (
            <label className="group-option" key={g.id}>
              <input
                type="checkbox"
                checked={g.members.includes(s.id)}
                onChange={(e) =>
                  update({
                    members: e.target.checked ? [...g.members, s.id] : g.members.filter((x) => x !== s.id),
                  })
                }
              />
              <span>{g.name}</span>
              <small>{g.members.length}종목</small>
            </label>
          ) : (
            <div className="group-option" key={g.id}>
              <input
                type="text"
                aria-label={'그룹 ' + (i + 1) + ' 이름'}
                maxLength={24}
                value={g.name}
                onChange={(e) => update({ name: e.target.value })}
              />
              <small>{g.members.length}종목</small>
              <button
                className="icon"
                aria-label={'그룹 ' + (i + 1) + ' 삭제'}
                onClick={() => change(pending.filter((x) => x.id !== g.id))}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )
        })}
      </div>
      <div className="new-group row">
        <input
          value={name}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              add()
            }
          }}
          maxLength={24}
          aria-label="새 그룹 이름"
          placeholder="새 그룹 이름"
        />
        <button onClick={add}>
          <Icon name="plus" size={15} />
          그룹 추가
        </button>
      </div>
      <small id="group-error" role={error ? 'alert' : undefined}>
        {error}
      </small>
      <div className="group-actions row">
        {existing && (
          <button id="unstar" onClick={remove}>
            관심 해제
          </button>
        )}
        <button onClick={close}>취소</button>
        <button id="save-groups" onClick={finish}>
          {s && !existing ? watchTitle + ' 추가' : '저장'}
        </button>
      </div>
    </Modal>
  )
}

export function Star({ s }: { s: NamedStock }) {
  const { favorites } = useWatch()
  const [open, show] = useState(false)
  const saved = favorites.includes(s.id)
  return (
    <>
      <button
        className="icon favorite"
        data-id={s.id}
        title={watchTitle + (saved ? ' 그룹 편집 또는 해제' : ' 추가')}
        aria-label={s.info.name + ' ' + watchTitle}
        aria-pressed={saved}
        onClick={() => show(true)}
      >
        <Icon name="star" size={21} />
      </button>
      {open && <Editor s={s} close={() => show(false)} />}
    </>
  )
}
export function SortHeader({
  columns,
  sort,
  change,
  children,
}: {
  columns: string[][]
  sort: Sort
  change: (s: Sort) => void
  children?: ReactNode
}) {
  return (
    <>
      {children}
      {columns.map(([key, title]) => (
        <button
          key={key}
          data-id={key}
          aria-label={title + ' 정렬'}
          aria-pressed={sort.key === key}
          onClick={() => change(toggle(sort, key, !['name', 'market', 'id'].includes(key)))}
        >
          {title} {sort.key === key ? sort.dir === 1 ? '↑' : '↓' : <Icon name="sort" size={13} />}
        </button>
      ))}
    </>
  )
}
const columns = [
  ['name', '종목명'],
  ['market', '거래소'],
  ['id', '종목코드 / 티커'],
  ['price', '현재가'],
  ['change', '전일 대비'],
  ['rate', '등락률'],
]
export const watchDefaults = { market: '전체', group: 'all', sort: unsorted }
export function Watchlist({
  catalog,
  live,
  go,
  fx,
  account,
  state,
  change,
  ...unit
}: Unit & {
  account?: Account
  catalog: Catalog
  live?: { directory: Directory; quotes?: Map<string, Quote | null>; rates?: MarketRates }
  go: (id: string) => void
  fx: bigint
  state: typeof watchDefaults
  change: (value: typeof watchDefaults) => void
}) {
  const { groups, favorites } = useWatch()
  const [open, show] = useState(false)
  const { market, sort } = state
  const applied = valuationRate(account, fx)
  const rates = live?.rates
  const rate = rates && exchange(rates.sellRate ?? rates.baseRate)
  const directory: Directory = live?.directory ?? catalog
  const membership = (id: string) => groups.filter((g) => g.members.includes(id))
  const listed = favorites.map((id) => directory[id]).filter(Boolean)
  const items = listed.filter((s) => market === '전체' || (s.info.region === 'US') === (market === '미국'))
  const filters = [
    { id: 'all', name: '모든 종목', members: favorites },
    ...groups,
    { id: 'none', name: '미분류', members: favorites.filter((id) => !membership(id).length) },
  ]
  const group = filters.find((g) => g.id === state.group) ?? filters[0]
  const rows = items.filter((s) => group.members.includes(s.id))
  function value(entry: NamedStock) {
    if (live) {
      const quote = live.quotes?.get(entry.info.key)
      const us = entry.info.region === 'US'
      switch (sort.key) {
        case 'price':
        case 'change': {
          if (!quote) return null
          const n = fixed(quote[sort.key])
          return rate ? rate.compare(n, us) : us ? null : n
        }
        case 'rate':
          return quote ? fixed(quote.rate) : null
        case 'id':
          return entry.info.symbol
        case 'market':
          return entry.info.market
        default:
          return entry.info.name
      }
    }
    const s = catalog[entry.id]
    switch (sort.key) {
      case 'price':
        return krw(s.price, s, applied)
      case 'change':
        return krw(s.change, s, applied)
      case 'rate':
        return (s.change * 1000000000n) / (s.price - s.change)
      case 'id':
        return s.info.symbol
      case 'market':
        return s.info.market
      default:
        return s.info.name
    }
  }
  if (sort.key)
    rows.sort((a, b) => {
      const l = value(a),
        r = value(b)
      return l === null || r === null ? Number(l === null) - Number(r === null) : compare(l, r, sort)
    })
  function cells(entry: NamedStock) {
    if (!live) {
      const s = catalog[entry.id]
      return (
        <>
          <b>{displayAmount(s.price, s, applied, unit.converted)}</b>
          <span className={tint(s.change)}>{displayAmount(s.change, s, applied, unit.converted, true)}</span>
          <b className={tint(s.change)}>{pct(s)}</b>
        </>
      )
    }
    const quote = live.quotes?.get(entry.info.key)
    if (!quote)
      return (
        <>
          <b>{quote === null ? '시세 없음' : '—'}</b>
          <span>—</span>
          <b>—</b>
        </>
      )
    const us = entry.info.region === 'US'
    const label = (n: bigint, signed = false) =>
      us && unit.converted && rate ? quoteText(rate.asWon(n), false, signed) : quoteText(n, us, signed)
    const diff = fixed(quote.change)
    return (
      <>
        <b>{label(fixed(quote.price))}</b>
        <span className={tint(diff)}>{label(diff, true)}</span>
        <b className={tint(diff)}>{percent(quote.rate)}</b>
      </>
    )
  }
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    bar.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [group.id])
  return (
    <div className="page watch-page">
      <div className="page-title">
        <h1>
          {watchTitle} <span>{listed.length}</span>
        </h1>
        {live ? (
          rates ? (
            <MarketExchange rates={rates} />
          ) : null
        ) : (
          <ExchangeRates base={fx} account={account} />
        )}
        <div className="row">
          <div className="switches">
            {['전체', '한국', '미국'].map((m) => (
              <button key={m} aria-pressed={m === market} onClick={() => change({ ...state, market: m })}>
                {m}
              </button>
            ))}
          </div>
          {(!live || rates) && <CurrencySwitch {...unit} />}
        </div>
      </div>
      <div className="group-bar row">
        <div className="group-tabs" ref={bar}>
          {filters.map((g) => (
            <button
              key={g.id}
              aria-pressed={group.id === g.id}
              onClick={() => change({ ...state, group: g.id })}
            >
              {g.name} <span>{items.filter((s) => g.members.includes(s.id)).length}</span>
            </button>
          ))}
        </div>
        <button onClick={() => show(true)}>
          <Icon name="folder" size={16} />
          그룹 관리
        </button>
      </div>
      <section className="sheet">
        <div className="watch-row labels">
          <SortHeader columns={columns} sort={sort} change={(sort) => change({ ...state, sort })}>
            <span />
          </SortHeader>
        </div>
        {rows.map((s) => (
          <div className="watch-row" key={s.id}>
            <Star s={s} />
            <button data-id={s.id} onClick={() => go(s.id)}>
              <InstrumentLabel
                info={s.info}
                layout="watch"
                groups={
                  membership(s.id)
                    .map((g) => g.name)
                    .join(' · ') || '미분류'
                }
              />
              {cells(s)}
            </button>
          </div>
        ))}
        {!rows.length && (
          <p className="empty">이 조건에 맞는 종목이 없습니다. 종목명 옆의 별을 눌러 추가하세요.</p>
        )}
      </section>
      <div className="sorting-hint row">
        <span>{['price', 'change'].includes(sort.key) && (!live || rate) ? '원화 환산 기준 정렬' : ''}</span>
        {sort.key && <button onClick={() => change({ ...state, sort: unsorted })}>등록순으로 보기</button>}
      </div>
      {open && <Editor close={() => show(false)} />}
    </div>
  )
}
