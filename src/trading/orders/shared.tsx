import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { orderAccounts } from '../../desktop'
import { windowHidden, onVisibilityChange } from '../../visibility'
import { accountLabel, type Account, type Draft, type Side } from './model'
import type { Cache } from './history'

export type CardState = {
  account: string
  orderDay?: { local: string; value: string }
  sides: Map<string, Side>
  drafts: Map<string, Draft & { modified: boolean }>
  tab: '호가' | '주문' | '당일 내역'
}
export const newCard = (): CardState => ({ account: '', sides: new Map(), drafts: new Map(), tab: '호가' })
export interface PanelProps {
  state: CardState
  save: (state: CardState) => void
  cache: Cache
  history: (account: string) => void
  refreshId: number
}
export const dirty = (card?: CardState) => !!card && [...card.drafts.values()].some((v) => v.modified)
export function useVisible() {
  const [visible, set] = useState(!windowHidden())
  useEffect(() => onVisibilityChange(() => set(!windowHidden())), [])
  return visible
}
export function useAccounts(issuedAt: number, preferred: string, { enabled = true, review = false } = {}) {
  const [list, set] = useState<Account[]>()
  const [error, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const [blocked, block] = useState(false)
  const rejected = useCallback((e: unknown) => {
    const reason = (e as { reason?: string })?.reason
    if (reason !== 'ACCOUNT_UNAVAILABLE' && reason !== 'ORDER_ACCOUNT') return false
    block(true)
    set(undefined)
    retry((n) => n + 1)
    return true
  }, [])
  useLayoutEffect(() => {
    set(undefined)
    if (!enabled) return
    let stopped = false
    fail(false)
    void orderAccounts(issuedAt).then(
      (accounts) => {
        if (!stopped) set(accounts)
      },
      () => {
        if (!stopped) fail(true)
      },
    )
    return () => {
      stopped = true
    }
  }, [issuedAt, enabled, attempt])
  // Rust가 계좌 순번순으로 전달한다. 화면용 이름이나 임시 참조로 정렬하지 않는다.
  const rows = useMemo(() => (review ? list?.filter((a) => a.orderable) : list), [list, review])
  const selected = blocked
    ? undefined
    : (rows?.find((a) => a.accountRef === preferred) ?? rows?.find((a) => a.orderable) ?? rows?.[0])
  const unavailable = error
    ? '계좌를 다시 조회하세요.'
    : !rows
      ? '계좌 확인 중…'
      : blocked && rows.length
        ? '계좌를 다시 선택하세요.'
        : review
          ? 'Open API 주문 가능 계좌가 없어요.'
          : '조회 가능한 계좌가 없어요.'
  return {
    rows,
    selected,
    error,
    unavailable,
    rejected,
    confirm: () => block(false),
    retry: () => retry((n) => n + 1),
  }
}
export function AccountSelect({
  accounts,
  change,
}: {
  accounts: ReturnType<typeof useAccounts>
  change: (next: string) => void
}) {
  if (accounts.error) return <button onClick={accounts.retry}>계좌 다시 조회</button>
  return (
    <select
      aria-label="주문 계좌"
      value={accounts.selected?.accountRef ?? ''}
      onChange={(e) => {
        accounts.confirm()
        change(e.target.value)
      }}
      disabled={!accounts.rows?.length}
    >
      {!accounts.selected && (
        <option disabled value="">
          {!accounts.rows ? '계좌 확인 중…' : accounts.rows.length ? '계좌 다시 선택' : '계좌 없음'}
        </option>
      )}
      {accounts.rows?.map((a) => (
        <option key={a.accountRef} value={a.accountRef}>
          {accountLabel(a)}
        </option>
      ))}
    </select>
  )
}
export function orderError(e: unknown) {
  const code = (e as { reason?: string })?.reason ?? ''
  const messages: Record<string, string> = {
    ORDER_HOURS_CLOSED: '지금은 주문을 검증할 수 없어요. 거래 시간을 확인하세요.',
    ORDER_WARNINGS: '매수 유의사항을 조회하지 못했어요. 다시 검토하세요.',
    INSUFFICIENT: '가능 금액이나 수량이 부족해요.',
    ORDER_ACCOUNT: '계좌를 다시 선택하세요.',
    ORDER_QUANTITY_LIMIT: '주문 수량 한도를 초과했어요.',
    ORDER_EXCHANGE: '증권사 앱의 한국주식 거래소를 통합(SOR)으로 설정하세요.',
    ORDER_MARKET: '현재 이 종목은 시장가 주문을 검토할 수 없어요.',
    ACCOUNT_UNAVAILABLE: '이 계좌는 사용할 수 없어요. 계좌를 다시 선택하세요.',
    ORDER_LIMIT: '1회 주문 금액 한도를 초과했어요.',
    PRICE_OUT_OF_RANGE: '가격 범위와 호가 단위를 확인하세요.',
    ORDER_RESTRICTED: '종목·계좌의 주문 제한 또는 거래 조건을 확인하세요.',
    RATE_LIMITED: '조회 한도에 도달했어요. 잠시 후 다시 시도하세요.',
    EXPIRED_TOKEN: '연결이 만료됐어요.',
    CURSOR: '페이지를 이어 볼 수 없어요. 처음부터 다시 조회하세요.',
    INVALID_RESPONSE: '응답을 확인할 수 없어요.',
    ORDER_INPUT: '가격·수량과 종목 정보를 확인하세요.',
  }
  return Object.hasOwn(messages, code) ? messages[code] : '조회하지 못했어요. 잠시 후 다시 시도하세요.'
}
