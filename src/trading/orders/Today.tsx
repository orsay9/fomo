import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useAuthentication } from '../Authentication'
import { koreaTime } from '../clock'
import { listingInterval, markets, pairOf, type Id } from '../quotes'
import { stockKey, type InstrumentInfo } from '../model'
import {
  actionName,
  calendar,
  label,
  merge,
  orderDay,
  orderTypeName,
  priceText,
  today,
  type Cache,
} from './history'
import { format, sideName, supportedCode, type Order } from './model'
import { orderError, type CardState } from './shared'

function orderSize(order: Order) {
  const quantity = format(order.order_quantity, '주')
  const price = priceText(order)
  return price === '—' ? quantity : price + ' × ' + quantity
}

type Group = { rows?: Order[]; error?: string; cursor?: string; busy?: boolean; pendingFirst?: string }
export function Today({
  ref,
  rejected,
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
  ref: Ref<() => void>
  rejected: (e: unknown) => boolean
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
  const [openAttempt, refreshOpen] = useState(0)
  const [closedAttempt, refreshClosed] = useState(0)
  const [continuation, more] = useState<{ key: string; cursor: string }>()
  const seen = useRef(new Set<string>())
  const us = info.region === 'US'
  const verified = verifiedDay?.local === calendar() ? verifiedDay.value : undefined
  const krDay = (!us && verified) || today(),
    usDay = (us && verified) || today(true)
  const days = [today(), today(true), krDay, usDay].sort()
  const pageKey = JSON.stringify([account, info.key, all, days, refreshId, closedAttempt])
  const cursor = continuation?.key === pageKey ? continuation.cursor : undefined
  const from = days[0],
    to = days[days.length - 1]
  const selected = closed ? done : open
  // 기간 조회와 원본 페이지를 공유한다. 당일 표시만 현재 종목 목록과 대조한다.
  const now = Date.now()
  const known = (market: string) => lists[market] && now - lists[market].fetched_at < listingInterval
  const orderable = (id: Id) => known(id.market) && !!directory[stockKey(id)] && supportedCode(id)
  const missing = (all ? Object.values(markets).flat() : [info.market]).filter((m) => !known(m))
  const canQuery = !!account && (all || orderable(info))
  // 진행 중으로 잠시 이동해도 동일 조건의 완료 첫 페이지는 응답까지 한 번만 읽는다.
  const readClosed = closed || done.pendingFirst === pageKey
  function select(nextClosed: boolean) {
    showClosed(nextClosed)
    if (!nextClosed) {
      if (!open.busy) refreshOpen((n) => n + 1)
    } else if (done.pendingFirst !== pageKey) {
      more(undefined)
      refreshClosed((n) => n + 1)
    }
  }
  useImperativeHandle(ref, () => () => select(closed))
  useLayoutEffect(() => {
    if (!visible || !readClosed || !canQuery) {
      more(undefined)
      setDone({})
      seen.current.clear()
    }
  }, [visible, readClosed, canQuery])
  const openRows = canQuery ? open.rows?.filter(orderable) : undefined
  const rows = closed && canQuery ? done.rows?.filter(orderable) : openRows
  const confirmed = openRows?.filter((o) => !o.uncertain)
  const badge = orderable(info)
    ? confirmed?.filter((o) => stockKey(o) === info.key && ['NEW_ORDER', 'REPLACE'].includes(o.order_action))
        .length
    : undefined
  useLayoutEffect(() => {
    setBadge(badge)
  }, [badge, setBadge])
  useLayoutEffect(() => {
    if (!visible || !account || open.busy) return
    const timer = setInterval(() => refreshOpen((n) => n + 1), 30000)
    return () => clearInterval(timer)
  }, [visible, account, open.busy])
  useLayoutEffect(() => {
    if (!visible || !canQuery) return
    let stop = false
    setOpen({ busy: true })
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
          if (!stop && !rejected(e)) setOpen({ error: orderError(e) })
        },
      )
    return () => {
      stop = true
    }
  }, [visible, canQuery, account, all, openAttempt, refreshId, cache, info.key])
  useLayoutEffect(() => {
    if (!visible || !canQuery || !readClosed) return
    let stop = false
    if (!cursor) seen.current.clear()
    setDone((prev) =>
      cursor ? { ...prev, busy: true, error: undefined } : { busy: true, pendingFirst: pageKey },
    )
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
            return !d || (row.market.startsWith('KOS') ? d === krDay : d >= from && d <= to)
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
          if (!stop && !rejected(e))
            setDone((prev) => ({ ...prev, error: orderError(e), busy: false, pendingFirst: undefined }))
        },
      )
    return () => {
      stop = true
    }
  }, [
    pageKey,
    visible,
    canQuery,
    account,
    all,
    readClosed,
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
        <button disabled={!account} aria-pressed={!closed} onClick={() => select(false)}>
          진행 중 {canQuery && !missing.length ? confirmed?.length : undefined}
        </button>
        <button disabled={!account} aria-pressed={closed} onClick={() => select(true)}>
          완료
        </button>
      </div>
      <small>
        주문일 · {all ? '국내 ' + krDay + ' / 미국 ' : ''}
        {all || us ? (from === to ? to : from + ' ~ ' + to) : krDay}
      </small>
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
                    : format(o.execution?.filled_quantity ?? (o.uncertain ? undefined : '0'), '주') +
                      ' 체결 · 잔량 ' +
                      format(o.open_quantity, '주')}
                </div>
                <small>
                  {orderDay(o) ?? '주문일 미확인'} ·{' '}
                  {!o.uncertain && o.status === 'CANCEL_PENDING' ? '취소 확인 중' : label(o)}{' '}
                  {o.rejection_reason}
                </small>
              </article>
            ))}
            {!canQuery ? null : selected.error ? (
              <p role="alert">
                {selected.error} <button onClick={() => select(closed)}>다시 조회</button>
              </p>
            ) : !rows || selected.busy ? (
              <p>조회 중…</p>
            ) : !rows.length && !missing.length ? (
              <p>조건에 맞는 당일 내역이 없어요.</p>
            ) : null}
            {canQuery && selected.cursor && !selected.busy && !selected.error && (
              <button onClick={() => more({ key: pageKey, cursor: selected.cursor! })}>
                이전 내역 더 찾기
              </button>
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
