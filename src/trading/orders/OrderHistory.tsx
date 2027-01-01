import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { orderDetail } from '../../desktop'
import { useAuthentication } from '../Authentication'
import { koreaDateTime, koreaTime } from '../clock'
import { stockKey, type InstrumentInfo } from '../model'
import { pairOf } from '../quotes'
import { windowHidden } from '../../visibility'
import { AccountSelect, orderError, useAccounts, useVisible } from './shared'
import { accountLabel, currency, format, sideName, supportedCode, type Order } from './model'
import {
  absorb,
  actionName,
  label,
  matches,
  merge,
  nextPage,
  orderDay,
  orderTypeName,
  priceText,
  range,
  start,
  today,
  uncertain,
  type Cache,
  type Filters,
  type HistoryView,
  type Period,
} from './history'

type Props = {
  cache: Cache
  issuedAt: number
  refreshId: number
  view: HistoryView
  change: (v: HistoryView) => void
  origin: string
  back: () => void
  openStock: (o: Order) => void
}
const periods: Period[] = ['최근 내역', '1주', '1개월', '90일', '기간 지정']
const rowHeight = 62
const tone = (row: Order) => (row.order_action === 'CANCEL' ? '' : row.side === 'BUY' ? 'up' : 'down')

export function OrderHistory(props: Props) {
  const { issuedAt, view, change, back, origin } = props
  const { account, filters: f } = view
  const accounts = useAccounts(issuedAt, account)
  const {
    instruments: { directory },
  } = useAuthentication()
  const [term, setTerm] = useState(f.instrument?.symbol ?? f.search)
  const filter = (patch: Partial<Filters>, next = account) =>
    change({
      ...view,
      account: next,
      filters: { ...f, ...patch },
      scroll: 0,
      detailScroll: 0,
      selected: undefined,
      previous: [],
      saved: undefined,
    })
  function search(text: string) {
    const query = text.trim().toUpperCase()
    const exact = query
      ? Object.values(directory).filter(
          ({ info }) => info.symbol === query || info.officialName.toUpperCase() === query,
        )
      : []
    const instrument = exact.length === 1 ? pairOf(exact[0].info) : undefined
    const normalized = instrument?.symbol ?? text.trim()
    setTerm(normalized)
    if (normalized !== (f.instrument?.symbol ?? f.search) || !!instrument !== !!f.instrument)
      filter({ search: instrument ? '' : normalized, instrument })
  }
  useEffect(() => {
    if (term === (f.instrument?.symbol ?? f.search)) return
    const timer = setTimeout(() => search(term), 450)
    return () => clearTimeout(timer)
  }, [term, f, directory])
  const { selected } = accounts
  useLayoutEffect(() => {
    if (selected && selected.accountRef !== account) filter({}, selected.accountRef)
  }, [selected, account])
  const valid =
    f.period !== '기간 지정' ||
    (f.from && f.to && f.from <= f.to && f.to <= today() && f.from >= '1900-01-01')
  return (
    <div className="page history-page">
      <div className="history-heading">
        <button className="order-link" onClick={back}>
          ‹ {origin}
        </button>
        <h1>주문내역</h1>
        <AccountSelect accounts={accounts} change={(id) => filter({}, id)} />
      </div>
      <div className="history-filters">
        <div className="periods">
          {periods.map((period) => (
            <button key={period} aria-pressed={f.period === period} onClick={() => filter({ period })}>
              {period}
            </button>
          ))}
        </div>
        {f.period === '기간 지정' ? (
          <>
            <input
              type="date"
              aria-label="시작 주문일"
              value={f.from}
              max={today()}
              onChange={(e) => filter({ from: e.target.value })}
            />
            –
            <input
              type="date"
              aria-label="종료 주문일"
              value={f.to}
              max={today()}
              onChange={(e) => filter({ to: e.target.value })}
            />
          </>
        ) : (
          <small>시장별 주문일 기준</small>
        )}
        <select aria-label="시장" value={f.region} onChange={(e) => filter({ region: e.target.value })}>
          <option value="">시장 전체</option>
          <option value="KRW">국내주식</option>
          <option value="USD">미국주식</option>
        </select>
        <select aria-label="매매 방향" value={f.side} onChange={(e) => filter({ side: e.target.value })}>
          <option value="">매매 전체</option>
          <option value="BUY">매수</option>
          <option value="SELL">매도</option>
        </select>
        <input
          type="search"
          aria-label="내역 종목 검색"
          placeholder="종목명, 종목코드"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) search(term)
          }}
        />
      </div>
      {!valid ? (
        <section className="history-empty">오늘까지의 올바른 주문일 범위를 선택하세요.</section>
      ) : !selected || selected.accountRef !== account ? (
        <section className="history-empty">{selected ? '계좌 확인 중…' : accounts.unavailable}</section>
      ) : (
        <Results
          key={JSON.stringify([account, f])}
          {...props}
          accountLabel={accountLabel(selected)}
          filter={filter}
          rejected={accounts.rejected}
        />
      )}
    </div>
  )
}

function HistoryInstrument({ row, stock }: { row: Order; stock?: InstrumentInfo }) {
  const name = stock?.name ?? row.symbol
  return (
    <span title={stock?.officialName ?? name}>
      <b>{name}</b>
      <small>{name === row.symbol ? (stock?.listing ?? row.market) : row.symbol}</small>
    </span>
  )
}

function Results({
  cache,
  issuedAt,
  view,
  change,
  refreshId,
  openStock,
  accountLabel,
  filter,
  rejected,
}: Props & {
  filter: (patch: Partial<Filters>) => void
  accountLabel: string
  rejected: (e: unknown) => boolean
}) {
  const { account, filters: f, previous } = view
  const {
    instruments: { directory },
  } = useAuthentication()
  const visible = useVisible()
  const { from, to } = range(f)
  const [rows, display] = useState<Order[]>([])
  const [problem, fail] = useState('')
  const [openProblem, failOpen] = useState('')
  const [busy, loading] = useState(true)
  const [attempt, restart] = useState(0)
  const [checked, mark] = useState(0)
  const [done, finish] = useState(false)
  const [received, stamp] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const more = useRef<() => void>(() => {})
  const saved = useRef(view.saved)
  const restore = useRef(view.scroll)
  const displayed = useRef(rows)
  const anchor = useRef<{ id: string; offset: number } | undefined>(undefined)
  const scroll = useRef(view.scroll)
  const detailScroll = useRef(view.detailScroll)
  const selected = rows.some((row) => row.order_id === view.selected) ? view.selected : rows[0]?.order_id
  const id = previous.at(-1) ?? selected
  const info = (row: Order) => directory[stockKey(row)]?.info
  const accepts = (row: Order) => matches(row, f, info(row)?.officialName ?? row.symbol)

  useLayoutEffect(() => {
    if (!visible) return
    let stopped = false,
      waiting = false
    const cancelled = () => stopped || windowHidden()
    const pastOnly =
      to < today(true) || ((f.region === 'KRW' || f.instrument?.market.startsWith('KOS')) && to < today())
    const instrument = f.instrument && supportedCode(f.instrument) ? f.instrument : undefined
    const within = (row: Order) => {
      const day = orderDay(row)
      return !day || ((!from || day >= from) && day <= to)
    }
    // 보던 행과 새 커서의 방문 기록을 분리한다. 새 페이지에 같은 번호가 있어도 루프가 아니다.
    const prior = saved.current
    const pos = start(to)
    if (prior) {
      pos.retained = new Map([...prior.retained, ...prior.closed].filter(([, row]) => within(row)))
      if (!pastOnly) pos.open = prior.open.filter(within)
    }
    saved.current = pos
    const currentRows = () => merge(pos.open, new Map([...pos.retained, ...pos.closed])).filter(accepts)
    function publish() {
      const next = currentRows()
      const el = list.current
      if (el && el.scrollTop > 0) {
        const i = Math.floor(el.scrollTop / rowHeight)
        const id = displayed.current[i]?.order_id
        if (id) anchor.current = { id, offset: el.scrollTop - i * rowHeight }
      }
      display(next)
      mark(pos.checked)
      finish(pos.done)
      return next.length
    }
    if (prior) publish()
    async function load(first = false) {
      if (waiting || cancelled()) return
      waiting = true
      loading(true)
      fail('')
      try {
        if (first && !pastOnly) {
          failOpen('')
          try {
            const data = await cache.read(account, { scope: 'OPEN', instrument }, true, cancelled)
            if (cancelled()) return
            const open = data.orders.filter(within)
            const ids = new Set(open.map((o) => o.order_id))
            const missing = pos.open.filter((o) => !ids.has(o.order_id))
            pos.open = [...open, ...missing.map((o) => ({ ...o, uncertain: true }))]
          } catch (e) {
            if (cancelled() || rejected(e)) return
            failOpen(orderError(e))
          }
        }
        if (cancelled()) return
        const visibleCount = Math.max(1, Math.ceil((list.current?.clientHeight ?? 420) / rowHeight))
        const target = first ? visibleCount : currentRows().length + visibleCount
        publish()
        for (let budget = 3; budget > 0 && !pos.done && !cancelled(); budget--) {
          const query = nextPage(pos, from, instrument)
          const page = await cache.read(account, query, !pastOnly && query.to === to, cancelled)
          if (cancelled()) return
          absorb(pos, query, page, from)
          stamp(page.data_at)
          if (publish() >= target) break
        }
      } catch (e) {
        if (!cancelled() && !rejected(e))
          fail((e as { reason?: string })?.reason === 'CURSOR' ? 'CURSOR' : orderError(e))
      } finally {
        waiting = false
        if (!cancelled()) loading(false)
      }
    }
    more.current = () => void load()
    void load(true)
    return () => {
      stopped = true
      more.current = () => {}
    }
  }, [account, f, cache, visible, from, to, refreshId, attempt, f.search ? directory : undefined])
  useLayoutEffect(() => {
    displayed.current = rows
    if (list.current && anchor.current) {
      const { id, offset } = anchor.current
      anchor.current = undefined
      const index = rows.findIndex((row) => row.order_id === id)
      if (index >= 0) {
        list.current.scrollTop = index * rowHeight + offset
        scroll.current = list.current.scrollTop
      }
    }
    if (list.current && rows.length && restore.current > 0) {
      list.current.scrollTop = restore.current
      restore.current = 0
    }
  }, [rows])
  function select(next?: string, stack: string[] = []) {
    detailScroll.current = 0
    change({
      ...view,
      selected: next,
      detailScroll: 0,
      previous: stack,
      scroll: scroll.current,
      saved: saved.current,
    })
  }
  function reopen(row: Order) {
    change({
      ...view,
      selected,
      scroll: scroll.current,
      detailScroll: detailScroll.current,
      saved: saved.current,
    })
    openStock(row)
  }
  function retry() {
    if (problem === 'CURSOR') {
      cache.clear()
      saved.current = undefined
      select(undefined)
      restart((n) => n + 1)
    } else if (openProblem) restart((n) => n + 1)
    else more.current()
  }
  const noFilter = !f.filled && !f.side && !f.search && !f.instrument && !f.region
  const none = checked === 270 && !from && noFilter && !saved.current?.closed.size
  return (
    <div className="history-grid">
      <section className="orders-list">
        <div className="history-summary">
          <h2>주문 기록</h2>
          <small>{rows.length}건 불러옴</small>
          <label>
            <input
              type="checkbox"
              checked={f.filled}
              onChange={(e) => filter({ filled: e.target.checked })}
            />{' '}
            체결된 기록만
          </label>
        </div>
        <div className="history-row history-labels">
          {['주문일', '종목', '주문 구분', '주문 가격', '요청 수량', '상태'].map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div
          className="history-scroll"
          ref={list}
          role="listbox"
          aria-label="주문 기록"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
            e.preventDefault()
            const next = rows.findIndex((o) => o.order_id === selected) + (e.key === 'ArrowDown' ? 1 : -1)
            if (rows[next]) {
              select(rows[next].order_id)
              e.currentTarget.children[next]?.scrollIntoView({ block: 'nearest' })
            }
          }}
          onScroll={(e) => {
            const el = e.currentTarget
            const down = el.scrollTop > scroll.current
            scroll.current = el.scrollTop
            if (
              down &&
              !busy &&
              !done &&
              !problem &&
              el.scrollHeight - el.scrollTop - el.clientHeight <= 3 * rowHeight
            )
              more.current()
          }}
        >
          {rows.map((row) => (
            <button
              key={row.order_id}
              className="history-row"
              role="option"
              tabIndex={-1}
              aria-selected={selected === row.order_id}
              onClick={() => select(row.order_id)}
            >
              <span title={orderDay(row)}>{orderDay(row)?.slice(2).replaceAll('-', '.') ?? '미확인'}</span>
              <HistoryInstrument row={row} stock={info(row)} />
              <span>
                <b className={tone(row)}>
                  {sideName(row.side)} {actionName(row)}
                </b>
                <small title={orderTypeName(row.order_type)}>{orderTypeName(row.order_type)}</small>
              </span>
              <span>{priceText(row)}</span>
              <span>{format(row.order_quantity, '주')}</span>
              <span>
                <em data-status={row.status}>{label(row)}</em>
              </span>
            </button>
          ))}
          {!rows.length && !busy && !problem && !openProblem && (
            <p className="history-empty">
              {none
                ? '최근 270일 동안 종료된 주문이 없어요'
                : noFilter
                  ? '확인한 구간에 내역이 없어요.'
                  : '조건에 맞는 주문이 없어요.'}
            </p>
          )}
        </div>
        <div className="history-bottom">
          {problem || openProblem ? (
            <>
              <span role="alert" title={problem || openProblem}>
                {problem === 'CURSOR'
                  ? '이어서 조회할 수 없어요'
                  : openProblem
                    ? '진행 중 조회 실패'
                    : '일부 기간을 불러오지 못했어요'}{' '}
                {(problem || openProblem).includes('한도') ? '· 조회 한도 초과' : ''}
              </span>
              <button className="order-link" onClick={retry} disabled={busy}>
                {problem === 'CURSOR' ? '처음부터 다시 조회' : '다시 시도'}
              </button>
            </>
          ) : (
            <>
              <small>
                {busy
                  ? '조회 중…'
                  : (checked ? checked + '일 확인 · ' : '') +
                    (received ? koreaTime(Date.parse(received)) + ' KST' : '최근 접수순')}
              </small>
              {!done && (
                <button className="order-link" disabled={busy} onClick={() => more.current()}>
                  이전 내역 더 찾기 ↓
                </button>
              )}
            </>
          )}
        </div>
      </section>
      {id && visible ? (
        <Detail
          key={id + ':' + refreshId}
          {...{ id, account, accountLabel, issuedAt, info, rejected }}
          openStock={reopen}
          offset={detailScroll.current}
          scroll={(n) => {
            detailScroll.current = n
          }}
          back={previous.length ? () => select(selected, previous.slice(0, -1)) : undefined}
          follow={(target) => select(selected, [...previous, target])}
        />
      ) : (
        <section className="history-empty">주문을 선택하면 상세 내역이 표시됩니다.</section>
      )}
    </div>
  )
}

function Detail({
  rejected,
  issuedAt,
  account,
  accountLabel,
  id,
  info,
  openStock,
  back,
  follow,
  offset,
  scroll,
}: {
  issuedAt: number
  account: string
  accountLabel: string
  id: string
  rejected: (e: unknown) => boolean
  info: (r: Order) => InstrumentInfo | undefined
  openStock: (r: Order) => void
  back?: () => void
  follow: (id: string) => void
  offset: number
  scroll: (n: number) => void
}) {
  const [row, set] = useState<Order>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const el = useRef<HTMLElement>(null)
  useEffect(() => {
    let stopped = false
    const timer = setTimeout(() => {
      void orderDetail(issuedAt, account, id).then(
        (r) => {
          if (!stopped) {
            if (r.order_id === id) set(r)
            else fail(orderError({ reason: 'INVALID_RESPONSE' }))
          }
        },
        (e) => {
          if (!stopped && !rejected(e)) fail(orderError(e))
        },
      )
    }, 170)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [issuedAt, account, id, attempt])
  useLayoutEffect(() => {
    if (row && el.current) el.current.scrollTop = offset
  }, [row])
  const stock = row && info(row)
  const cancel = row?.order_action === 'CANCEL'
  const execution = cancel ? undefined : row?.execution
  const unit = row && currency(row)
  return (
    <section ref={el} className="order-detail" onScroll={(e) => scroll(e.currentTarget.scrollTop)}>
      {back && (
        <button className="order-link" onClick={back}>
          ‹ 이전 상세로
        </button>
      )}
      {error ? (
        <p role="alert">
          상세 조회 실패 · {error}{' '}
          <button
            className="order-link"
            onClick={() => {
              fail('')
              retry((n) => n + 1)
            }}
          >
            다시 시도
          </button>
        </p>
      ) : !row ? (
        <p>상세 조회 중…</p>
      ) : (
        <>
          <div className="order-line">
            <h2 title={stock?.officialName}>{stock?.name ?? row.symbol}</h2>
            <button className="order-link" onClick={() => openStock(row)}>
              종목 보기 ↗
            </button>
          </div>
          <div className="order-line">
            <small>
              {stock?.listing ?? row.market} · {orderTypeName(row.order_type)}
            </small>
            <b className={tone(row)}>
              {sideName(row.side)} {actionName(row)} · {label(row)}
            </b>
          </div>
          {row.rejection_reason && <p className="up">{row.rejection_reason}</p>}
          <div className="order-line execution-amount">
            <span>{cancel ? '취소 요청 수량' : '이 주문의 체결 금액'}</span>
            <strong>
              {cancel ? format(row.order_quantity, '주') : format(execution?.filled_amount, unit)}
            </strong>
          </div>
          <dl className="execution-summary">
            <dt>주문 가격</dt>
            <dd>{priceText(row)}</dd>
            <dt>주문일</dt>
            <dd>{orderDay(row) ?? '미확인'}</dd>
            {!cancel && (
              <>
                <dt>주문 수량</dt>
                <dd>{format(row.order_quantity, '주')}</dd>
                <dt>잔량</dt>
                <dd>{format(row.open_quantity, '주')}</dd>
                <dt>체결 수량</dt>
                <dd>{format(execution?.filled_quantity ?? (uncertain(row) ? undefined : '0'), '주')}</dd>
                <dt>평균 체결가</dt>
                <dd>{format(execution?.filled_price, unit)}</dd>
                <dt>수수료</dt>
                <dd>{format(execution?.fee, unit)}</dd>
                <dt>세금</dt>
                <dd>{format(execution?.tax, unit)}</dd>
              </>
            )}
          </dl>
          {!cancel && (
            <>
              <h3>개별 체결</h3>
              {row.executions?.length ? (
                [...row.executions]
                  .sort((a, b) => Date.parse(b.filled_at) - Date.parse(a.filled_at))
                  .map((v, i) => (
                    <div className="order-line fill-row" key={i}>
                      <small>{koreaDateTime(Date.parse(v.filled_at)).slice(5)}</small>
                      <small>{unit === 'KRW' && v.destination}</small>
                      <b>
                        {format(v.filled_price, unit)} × {format(v.filled_quantity, '주')}
                      </b>
                    </div>
                  ))
              ) : (
                <p>{execution ? '개별 체결 정보 없음' : '체결 내역 없음'}</p>
              )}
            </>
          )}
          <dl>
            <dt>계좌</dt>
            <dd>{accountLabel}</dd>
            <dt>접수 시각</dt>
            <dd>{koreaDateTime(Date.parse(row.ordered_at))}</dd>
            <dt>{cancel ? '취소번호' : '주문번호'}</dt>
            <dd>{row.order_id}</dd>
            {row.original_order_id && (
              <>
                <dt>직전 주문</dt>
                <dd>
                  <button
                    className="order-link"
                    aria-label="직전 주문 보기"
                    onClick={() => follow(row.original_order_id!)}
                  >
                    {row.original_order_id} ›
                  </button>
                </dd>
              </>
            )}
          </dl>
        </>
      )}
    </section>
  )
}
