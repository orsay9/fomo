import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useAuthentication } from '../Authentication'
import { koreaTime } from '../clock'
import { listingInterval, markets, pairOf, type Id } from '../quotes'
import { stockKey, type InstrumentInfo } from '../model'
import { actionName, label, merge, orderDay, orderTypeName, priceText, today, type Cache } from './history'
import { format, sideName, type Order } from './model'
import { orderError, type CardState } from './shared'

function orderSize(order: Order) {
  const quantity = format(order.order_quantity, '주')
  const price = priceText(order)
  return price === '—' ? quantity : price + ' × ' + quantity
}

type Group = { rows?: Order[]; error?: string; cursor?: string; busy?: boolean }
export function Today({
  verifiedDay,
  account,
  accountSelect,
  unavailable,
  info,
  cache,
  history,
  visible,
  refreshId,
  setBadge,
}: {
  verifiedDay?: CardState['orderDay']
  account: string
  accountSelect: ReactNode
  unavailable: string
  info: InstrumentInfo
  cache: Cache
  history: () => void
  visible: boolean
  refreshId: number
  setBadge: (n?: number) => void
}) {
  const {
    instruments: { directory, lists, status },
  } = useAuthentication()
  const [all, showAll] = useState(false)
  const [closed, showClosed] = useState(false)
  const [open, setOpen] = useState<Group>({})
  const [done, setDone] = useState<Group>({})
  const [attempt, retry] = useState(0)
  const [cursor, more] = useState<string>()
  const seen = useRef(new Set<string>())
  const us = info.region === 'US'
  const verified = verifiedDay?.local === today(us) ? verifiedDay.value : undefined
  const krDay = (!us && verified) || today(),
    usDay = (us && verified) || today(true)
  const days = [today(), today(true), krDay, usDay].sort()
  const from = days[0],
    to = days[days.length - 1]
  const selected = closed ? done : open
  // 기간 조회와 원본 페이지를 공유한다. 당일 표시만 현재 종목 목록과 대조한다.
  const now = Date.now()
  const known = (market: string) => lists[market] && now - lists[market].fetched_at < listingInterval
  const orderable = (id: Id) =>
    known(id.market) &&
    !!directory[stockKey(id)] &&
    (!id.market.startsWith('KOS') || /^\d{6}$/.test(id.symbol))
  const missing = (all ? Object.values(markets).flat() : [info.market]).filter((m) => !known(m))
  const canQuery = !!account && (all || orderable(info))
  const openRows = canQuery ? open.rows?.filter(orderable) : undefined
  const rows = closed && canQuery ? done.rows?.filter(orderable) : openRows
  const badge = orderable(info)
    ? openRows?.filter((o) => stockKey(o) === info.key && ['NEW_ORDER', 'REPLACE'].includes(o.order_action))
        .length
    : undefined
  useLayoutEffect(() => {
    setBadge(badge)
  }, [badge, setBadge])
  const [day, changeDay] = useState(0)
  useLayoutEffect(() => {
    if (!visible || !account) return
    const timer = setInterval(() => changeDay((n) => n + 1), 30000)
    return () => clearInterval(timer)
  }, [visible, account])
  useLayoutEffect(() => {
    if (!visible || !canQuery) return
    let stop = false
    setOpen({})
    void cache
      .read(account, { scope: 'OPEN', instrument: all ? undefined : pairOf(info) }, true, () => stop)
      .then(
        (data) => {
          if (stop) return
          const pending = new Set(
            data.orders
              .filter((o) => o.order_action === 'CANCEL' && o.status === 'PENDING')
              .map((o) => o.original_order_id),
          )
          const rows = data.orders.filter((o) => o.order_action !== 'CANCEL')
          setOpen({
            rows: rows.map((o) => (pending.has(o.order_id) ? { ...o, status: 'CANCEL_PENDING' } : o)),
          })
        },
        (e) => {
          if (!stop) setOpen({ error: orderError(e) })
        },
      )
    return () => {
      stop = true
    }
  }, [visible, canQuery, account, all, attempt, refreshId, cache, day, info.key])
  useLayoutEffect(() => {
    if (!visible || !canQuery || !closed) return
    let stop = false
    if (!cursor) seen.current.clear()
    setDone((prev) => (cursor ? { ...prev, busy: true, error: undefined } : { busy: true }))
    void cache
      .read(
        account,
        { scope: 'CLOSED', from, to, cursor, instrument: all ? undefined : pairOf(info) },
        true,
        () => stop,
      )
      .then(
        (data) => {
          if (stop) return
          const rows = data.orders.filter((row) => {
            const d = orderDay(row)
            return !d || d === (row.market.startsWith('KOS') ? krDay : usDay)
          })
          const loop = data.has_next && (!data.next_cursor || seen.current.has(data.next_cursor))
          if (data.next_cursor) seen.current.add(data.next_cursor)
          setDone((prev) => ({
            rows: merge(cursor ? (prev.rows ?? []) : [], new Map(rows.map((r) => [r.order_id, r]))),
            cursor: data.has_next && !loop ? data.next_cursor : undefined,
            error: loop ? orderError({ reason: 'CURSOR' }) : undefined,
          }))
        },
        (e) => {
          if (!stop) setDone((prev) => ({ ...prev, error: orderError(e), busy: false }))
        },
      )
    return () => {
      stop = true
    }
  }, [
    visible,
    canQuery,
    account,
    all,
    closed,
    attempt,
    cursor,
    cache,
    from,
    to,
    usDay,
    krDay,
    info.key,
    refreshId,
  ])
  return (
    <div className="today">
      <div className="order-line">
        {accountSelect}
        <select
          aria-label="당일 종목"
          disabled={!account}
          value={all ? 'all' : 'stock'}
          onChange={(e) => {
            showAll(e.target.value === 'all')
            more(undefined)
          }}
        >
          <option value="stock">현재 종목</option>
          <option value="all">전체 종목</option>
        </select>
      </div>
      <div className="side-options">
        <button disabled={!account} aria-pressed={!closed} onClick={() => showClosed(false)}>
          진행 중 {canQuery && !missing.length ? openRows?.length : undefined}
        </button>
        <button
          disabled={!account}
          aria-pressed={closed}
          onClick={() => {
            more(undefined)
            showClosed(true)
          }}
        >
          완료
        </button>
      </div>
      <small>주문일 · {all ? '국내 ' + krDay + ' / 미국 ' + usDay : us ? usDay : krDay}</small>
      <div className="today-list">
        {!account ? (
          <p>{unavailable}</p>
        ) : !canQuery && !missing.length ? (
          <p>Open API 주문 가능 종목이 아니에요.</p>
        ) : (
          <>
            {!!missing.length && (
              <p role="status">
                {missing.join(' · ')}{' '}
                {missing.some((m) => status[m] === 'failed')
                  ? '종목 목록을 확인할 수 없어요. 상단 종목에서 갱신하세요.'
                  : '종목 목록 확인 중…'}
              </p>
            )}
            {rows?.map((o) => (
              <article key={o.order_id}>
                <div className="order-line">
                  <b>{directory[stockKey(o)]?.info.name ?? o.symbol}</b>
                  <small>{koreaTime(Date.parse(o.ordered_at))} KST</small>
                </div>
                <div className="order-line">
                  <b className={o.side === 'BUY' ? 'up' : 'down'}>
                    {sideName(o.side)} {actionName(o)} · {orderTypeName(o.order_type)}
                  </b>
                  <span>{orderSize(o)}</span>
                </div>
                <div>
                  {o.order_action === 'CANCEL'
                    ? '취소 요청 수량 ' + format(o.order_quantity, '주')
                    : format(o.execution?.filled_quantity ?? '0', '주') +
                      ' 체결 · 잔량 ' +
                      format(o.open_quantity, '주')}
                </div>
                <small>
                  {orderDay(o) ?? '주문일 미확인'} ·{' '}
                  {o.status === 'CANCEL_PENDING' ? '취소 확인 중' : label(o)} {o.rejection_reason}
                </small>
              </article>
            ))}
            {!canQuery ? null : selected.error ? (
              <p role="alert">
                {selected.error}{' '}
                <button
                  onClick={() => {
                    more(undefined)
                    retry((n) => n + 1)
                  }}
                >
                  다시 조회
                </button>
              </p>
            ) : !rows || selected.busy ? (
              <p>조회 중…</p>
            ) : !rows.length && !missing.length ? (
              <p>조건에 맞는 당일 내역이 없어요.</p>
            ) : null}
            {canQuery && selected.cursor && !selected.busy && (
              <button onClick={() => more(selected.cursor)}>이전 내역 더 찾기</button>
            )}
          </>
        )}
      </div>
      <button className="history-link" onClick={history}>
        이 종목 기간 조회 ›
      </button>
    </div>
  )
}
