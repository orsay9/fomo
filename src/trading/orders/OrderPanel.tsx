import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { checkOrder, orderCapacity } from '../../desktop'
import { Book, type BookData } from '../Market'
import { koreaDateTime } from '../clock'
import { fixed, pairOf } from '../quotes'
import { num, type InstrumentInfo } from '../model'
import type { useLiveMarket } from '../useLiveMarket'
import { AccountSelect, orderError, useAccounts, useVisible, type PanelProps } from './shared'
import {
  accountLabel,
  amounts,
  amountText,
  currency,
  emptyDraft,
  format,
  priceFromQuote,
  quantityLimit,
  sideName,
  supportedCode,
  tick,
  type Capacity,
  type Draft,
  type Review,
} from './model'
import { calendar } from './history'
import { NumberInput } from './NumberInput'
import { Today } from './Today'

type Props = PanelProps & {
  s: BookData
  empty: ReactNode
  updated?: string
  info: InstrumentInfo
  issuedAt: number
  market: ReturnType<typeof useLiveMarket>
}
function fresh(reading?: { at?: number; failed: boolean }) {
  return !reading?.failed && reading?.at !== undefined && Date.now() - reading.at < 30000
}
const tabs = ['호가', '주문', '당일 내역'] as const
export function OrderPanel({
  s,
  empty,
  updated,
  state,
  save,
  market,
  issuedAt,
  info,
  cache,
  history,
  refreshId,
}: Props) {
  const { sides, tab, drafts } = state
  const visible = useVisible()
  const accounts = useAccounts(issuedAt, state.account, {
    enabled: visible && tab !== '호가',
    review: tab === '주문',
  })
  const { selected } = accounts
  const account = selected?.accountRef ?? ''
  const side = sides.get(account) ?? 'BUY'
  const [pickedPrice, pickPrice] = useState<string>()
  const key = account + ':' + side
  const draft = drafts.get(key) ?? emptyDraft()
  const { price, quantity, orderType, priceInvalid, quantityInvalid } = draft
  const isMarket = orderType === 'MARKET'
  const instrument = pairOf(info)
  const input = {
    ...instrument,
    securityType: info.securityType,
    side,
    price: isMarket ? '0' : priceInvalid ? '' : price,
    quantity: quantityInvalid ? '' : quantity,
    orderType,
  }
  const value = amounts(input)
  const unit = currency(info)
  const [loaded, setCapacity] = useState<{ key: string; data: Capacity }>()
  const capacity = loaded?.key === key ? loaded.data : undefined
  const [capacityError, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [review, show] = useState<Review>()
  const [notice, say] = useState('')
  const [busy, setBusy] = useState(false)
  const [badge, setBadge] = useState<number>()
  const refreshToday = useRef<() => void>(null)
  const box = useRef<HTMLElement>(null)
  const generation = useRef(0)
  const latest = useRef(new Map<string, number>())
  function acceptCapacity(data: Capacity) {
    const at = Date.parse(data.data_at)
    if (!Number.isFinite(at) || at < (latest.current.get(key) ?? 0)) {
      fail('이전 시점의 응답이에요. 가용값을 다시 조회하세요.')
      return false
    }
    latest.current.set(key, at)
    setCapacity({ key, data })
    return true
  }
  const buying = side === 'BUY'
  const active = supportedCode(info) && selected?.orderable && !accounts.error && visible && tab === '주문'
  const stats = market.data?.stats?.value
  const bid = s.book?.find((row) => row.side === 'BID' && row.price > 0n)?.price
  const ask = s.book?.filter((row) => row.side === 'ASK' && row.price > 0n).at(-1)?.price
  const first = fresh(market.data?.depth) && priceFromQuote((buying ? bid : ask) ?? 0n, s.us)
  const upper = !s.us && stats?.upperLimit ? fixed(stats.upperLimit) : 0n
  const marketPrice = (buying ? upper || ask : bid) || s.price || 0n
  const reference = isMarket ? marketPrice : value.price
  const allowed = quantityLimit(capacity, side, s.us, reference)
  const aboveLimit = allowed !== undefined && value.quantity > allowed
  const outside =
    !isMarket &&
    value.price > 0n &&
    ((stats?.lowerLimit && fixed(stats.lowerLimit) > value.price) ||
      (stats?.upperLimit && fixed(stats.upperLimit) > 0n && fixed(stats.upperLimit) < value.price))
  const limit = outside ? '상한가·하한가 범위를 확인하세요.' : value.error
  function inputHint() {
    if (!supportedCode(info)) return '주문 검토를 지원하지 않는 종목코드예요.'
    if (notice || capacityError) return notice || capacityError
    if (!account) return accounts.unavailable
    if (!isMarket && priceInvalid)
      return s.us
        ? '지우고 다시 입력하세요. 1달러 미만은 소수 4자리, 이상은 2자리까지예요.'
        : '가격을 지우고 숫자만 다시 입력하세요.'
    if (quantityInvalid) return '수량을 지우고 숫자만 다시 입력하세요.'
    if (limit && (value.quantity || (!isMarket && !value.price))) return limit
    if (!capacity) return '가능 수량을 확인하고 있어요.'
    if (allowed === undefined) return '기준 가격을 확인하세요.'
    const label = isMarket ? '시장가 예상 최대 ' : '지정가 기준 최대 '
    return label + num(allowed) + '주'
  }
  const available =
    active && capacity && allowed !== undefined && !aboveLimit && !capacityError && !limit && !busy
  // 가용값 응답을 기다리는 동안 자동 시세 갱신이 끝날 수 있다.
  const latestMarket = useRef({ data: market.data, price: s.price, reference, limit })
  useLayoutEffect(() => {
    latestMarket.current = { data: market.data, price: s.price, reference, limit }
  })
  const subCent = s.us && value.price % 100n !== 0n
  function invalidate() {
    generation.current++
    show(undefined)
    say('')
    setBusy(false)
  }
  function change(next: Partial<typeof state>) {
    invalidate()
    save({ ...state, ...next })
  }
  function edit(patch: Partial<Draft>) {
    if (!active) return
    const next = new Map(drafts)
    next.set(key, { ...draft, ...patch, modified: true })
    change({ account, orderDay: state.account === account ? state.orderDay : undefined, drafts: next })
  }
  useLayoutEffect(() => {
    if (!active || !first || pickedPrice || drafts.has(key)) return
    const next = new Map(drafts)
    next.set(key, { ...emptyDraft(), price: first, modified: false })
    save({ ...state, drafts: next })
  }, [active, first, pickedPrice, drafts, key])
  useLayoutEffect(() => {
    if (!active || !aboveLimit || pickedPrice) return
    edit({ quantity: String(allowed) })
    say('가능 수량 ' + num(allowed) + '주로 조정했어요.')
  }, [active, aboveLimit, allowed, pickedPrice, key])
  function choose(n: bigint) {
    const next = priceFromQuote(n, s.us)
    if (!next) return
    pickPrice(next)
    if (tab === '호가') change({ tab: '주문' })
  }
  // 전체 호가에서 넘어올 때 계좌가 확정된 후 해당 초안의 가격만 바꾼다.
  useLayoutEffect(() => {
    if (!pickedPrice) return
    if (tab !== '주문' || accounts.error || !visible) {
      pickPrice(undefined)
      return
    }
    if (!accounts.rows) return
    pickPrice(undefined)
    if (active) {
      edit({ price: pickedPrice, priceInvalid: false, orderType: 'LIMIT' })
      if (isMarket) say('선택한 가격으로 지정가로 변경했어요.')
    }
  }, [pickedPrice, tab, accounts.rows, accounts.error, visible, active])
  function switchAccount(next: string) {
    change({ account: next, orderDay: undefined })
    setBadge(undefined)
  }
  function step(delta: 1 | -1) {
    const amount = value.price
    const step = tick(amount + (delta === 1 ? 0n : -1n), info)
    if (!step || !amount) return
    const next = delta === 1 ? (amount / step + 1n) * step : ((amount - 1n) / step) * step
    if (next > 0n) choose(next)
  }
  useLayoutEffect(() => {
    if (!visible) invalidate()
    return () => {
      generation.current++
    }
  }, [visible, account, side, tab])
  useLayoutEffect(() => {
    if (account && state.account && account !== state.account) setBadge(undefined)
  }, [account, state.account])
  useEffect(() => {
    if (badge === undefined) return
    const timer = setTimeout(() => setBadge(undefined), 60000)
    return () => clearTimeout(timer)
  }, [badge, tab, refreshId])
  useLayoutEffect(() => {
    invalidate()
    setCapacity(undefined)
    fail('')
    if (!active) return
    let stopped = false
    void orderCapacity(issuedAt, account, pairOf(info), side).then(
      (data) => {
        if (!stopped) acceptCapacity(data)
      },
      (e) => {
        if (!stopped && !accounts.rejected(e)) fail(orderError(e))
      },
    )
    return () => {
      stopped = true
    }
  }, [issuedAt, active, account, side, attempt, refreshId, info.key])
  useEffect(() => {
    if (!review) return
    const day = calendar()
    const timer = setInterval(() => {
      if (day !== calendar()) invalidate()
    }, 1000)
    return () => clearInterval(timer)
  }, [review, s.us])
  async function verify() {
    if (!available) return
    function ready() {
      const { data, price, limit } = latestMarket.current
      const { quotes, depth } = data ?? {}
      return !limit && price && fresh(quotes) && (isMarket || fresh(depth))
    }
    if (!ready()) {
      market.refresh()
      say('최신 시세를 확인한 뒤 다시 검토하세요.')
      return
    }
    const seq = ++generation.current
    const day = calendar()
    setBusy(true)
    say('')
    try {
      if (Date.now() - Date.parse(capacity.data_at) > 60000) {
        const next = await orderCapacity(issuedAt, account, instrument, side)
        if (seq !== generation.current) return
        if (!acceptCapacity(next)) return
        if (Date.now() - Date.parse(next.data_at) > 60000) {
          fail('가용값이 오래됐어요. 다시 조회하세요.')
          return
        }
        const maximum = quantityLimit(next, side, s.us, latestMarket.current.reference)
        if (maximum === undefined || value.quantity > maximum) return
      }
      if (day !== calendar() || !ready()) {
        say('최신 시세를 확인한 뒤 다시 검토하세요.')
        return
      }
      const result = await checkOrder(issuedAt, account, input)
      if (seq === generation.current && day === calendar()) {
        save({ ...state, account, orderDay: { local: day, value: result.order_date } })
        show(result)
      }
    } catch (error) {
      if (seq === generation.current) {
        if (accounts.rejected(error)) return
        const reason = (error as { reason?: string })?.reason ?? ''
        say(
          subCent &&
            ['ORDER_INPUT', 'PRICE_OUT_OF_RANGE', 'REQUEST_REJECTED', 'INVALID_RESPONSE'].includes(reason)
            ? '소수 3~4자리 가격을 증권사에서 검증하지 못했어요.'
            : orderError(error),
        )
      }
    } finally {
      if (seq === generation.current) setBusy(false)
    }
  }
  const accountSelect = <AccountSelect accounts={accounts} change={switchAccount} />
  return (
    <section
      ref={box}
      className={'book order-panel ' + (tab === '주문' ? 'editing' : '')}
      aria-label={tab}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          if (review) {
            invalidate()
            box.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus()
          } else {
            change({ tab: '호가' })
            box.current?.querySelector<HTMLButtonElement>('[role=tab]')?.focus()
          }
          e.preventDefault()
        }
      }}
    >
      <div role="tablist" aria-label="종목 주문과 내역" className="order-tabs">
        {tabs.map((name, i) => (
          <button
            key={name}
            role="tab"
            aria-label={name}
            aria-selected={tab === name}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => {
              if (name !== tab) change({ tab: name })
              else if (name === '당일 내역') refreshToday.current?.()
            }}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
                e.preventDefault()
                const next = (i + (e.key === 'ArrowRight' ? 1 : 2)) % 3
                change({ tab: tabs[next] })
                ;(e.currentTarget.parentElement!.children[next] as HTMLElement).focus()
              }
            }}
          >
            {name}
            {i === 2 && badge !== undefined && <i>{badge}</i>}
          </button>
        ))}
      </div>
      {tab === '당일 내역' ? (
        <Today
          key={account}
          ref={refreshToday}
          rejected={accounts.rejected}
          verifiedDay={state.account === account ? state.orderDay : undefined}
          unavailable={accounts.unavailable}
          {...{ cache, account, accountSelect, info, refreshId, visible, setBadge }}
          history={() => history(account)}
        />
      ) : review ? (
        <div className="review-result">
          <div className="review-body">
            <strong>검증 완료 · 미접수</strong>
            <p>주문이 접수되거나 잔고가 예약되지 않았어요.</p>
            <h2>
              {info.name} · {sideName(side)}
            </h2>
            <p>
              {info.listing} · {unit}
            </p>
            <dl>
              <dt>계좌</dt>
              <dd>{selected && accountLabel(selected)}</dd>
              <dt>주문일</dt>
              <dd>{review.order_date}</dd>
              <dt>{isMarket ? '유형 · 수량' : '지정가 · 수량'}</dt>
              <dd>
                {isMarket ? '시장가' : format(price, unit)} × {format(quantity, '주')}
              </dd>
              <dt>예상 주문 금액</dt>
              <dd>{format(review.expected_order_amount, unit)}</dd>
              <dt>예상 수수료</dt>
              <dd>{format(review.expected_fee, unit)}</dd>
              <dt>예상 세금</dt>
              <dd>{format(review.expected_tax, unit)}</dd>
            </dl>
            <small>{koreaDateTime(Date.parse(review.data_at))} 기준</small>
            {buying && (
              <p className={review.warnings.length ? 'order-warning' : ''}>
                매수 유의사항 · {review.warnings.join(', ') || (s.us ? '미국 종목은 미제공' : '없음')}
              </p>
            )}
            {isMarket && !s.us && <p>국내 시장가의 예상 금액은 상한가 기준일 수 있어요.</p>}
            {s.us && (
              <p>
                {!buying && '예상 세금에 거래활동수수료는 포함되지 않아요. '}원화 결제 금액은 결제일 환율에
                따라 달라질 수 있어요.
              </p>
            )}
          </div>
          <button autoFocus className="order-primary" onClick={invalidate}>
            입력으로 돌아가기
          </button>
        </div>
      ) : (
        <>
          <Book {...{ s, empty, updated, choose }} compact={tab === '주문'} />
          {tab === '주문' && (
            <div className="order-form">
              <div className="order-line">
                {accountSelect}
                {capacityError ? (
                  <button title={capacityError} onClick={() => retry((n) => n + 1)}>
                    가용값 다시 조회
                  </button>
                ) : (
                  <small title={capacity && koreaDateTime(Date.parse(capacity.data_at))}>
                    {selected
                      ? capacity
                        ? '가능 ' +
                          (buying
                            ? format(capacity.buying_power, unit)
                            : format(capacity.sellable_quantity, '주'))
                        : '조회 중'
                      : ''}
                  </small>
                )}
              </div>
              <div className="side-options">
                {(['BUY', 'SELL'] as const).map((option) => (
                  <button
                    key={option}
                    disabled={!active}
                    className={option}
                    aria-pressed={option === side}
                    onClick={() => change({ sides: new Map(sides).set(account, option) })}
                  >
                    {sideName(option)}
                  </button>
                ))}
              </div>
              <div className="order-line">
                <span>주문 유형</span>
                <div className="type-options">
                  {(['LIMIT', 'MARKET'] as const).map((type) => (
                    <button
                      key={type}
                      disabled={!active}
                      aria-pressed={orderType === type}
                      onClick={() => edit({ orderType: type })}
                    >
                      {type === 'LIMIT' ? '지정가' : '시장가'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="order-line">
                <span>가격({s.us ? '$' : '원'})</span>
                <div className="step-input">
                  <button
                    disabled={isMarket || !value.price || !tick(value.price, info)}
                    aria-label="가격 내리기"
                    onClick={() => step(-1)}
                  >
                    −
                  </button>
                  <NumberInput
                    kind="price"
                    us={s.us}
                    market={isMarket}
                    disabled={!active || isMarket}
                    value={price}
                    invalid={priceInvalid}
                    change={(price, priceInvalid) => edit({ price, priceInvalid })}
                    warn={say}
                  />
                  <button
                    disabled={isMarket || !value.price || !tick(value.price, info)}
                    aria-label="가격 올리기"
                    onClick={() => step(1)}
                  >
                    +
                  </button>
                </div>
              </div>
              <div className="order-line">
                <span>수량</span>
                <div className="step-input">
                  <button
                    aria-label="수량 줄이기"
                    disabled={!active || !value.quantity}
                    onClick={() => edit({ quantity: String(value.quantity - 1n) })}
                  >
                    −
                  </button>
                  <NumberInput
                    kind="quantity"
                    maximum={allowed}
                    disabled={!active || allowed === undefined}
                    value={quantity}
                    invalid={quantityInvalid}
                    change={(quantity, quantityInvalid) => edit({ quantity, quantityInvalid })}
                    warn={say}
                  />
                  <button
                    disabled={
                      !active || quantityInvalid || allowed === undefined || value.quantity >= allowed
                    }
                    aria-label="수량 늘리기"
                    onClick={() => edit({ quantity: String(value.quantity + 1n) })}
                  >
                    +
                  </button>
                </div>
              </div>
              <small className="order-note" role="status">
                {inputHint()}
                {subCent && !notice && !capacityError && ' · 소수 3~4자리는 검증이 거절될 수 있어요.'}
              </small>
              <div className="order-line estimated">
                <span>예상 주문 금액</span>
                <b>
                  {isMarket
                    ? '검토 시 확인'
                    : value.total
                      ? format(amountText(value.total, s.us), unit)
                      : '—'}
                </b>
              </div>
              <button className={'order-primary ' + side} disabled={!available} onClick={verify}>
                {busy ? '검증 중…' : sideName(side) + ' 주문 검토'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
