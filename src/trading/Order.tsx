import { useEffect, useRef, useState } from 'react'
import { Icon, Modal } from '../shell/Controls'
import {
  money,
  num,
  rate,
  round,
  tint,
  signed,
  orderTypes,
  priceText,
  type Account,
  type Security,
  type Draft,
} from './model'
import { marketBasis, noEstimate, step, validate, type Estimate } from './ticket'
import { InfoTip } from './InfoTip'
import { terms } from './terms'

function Projection({ order: o }: { order: Estimate }) {
  const { position: p, qty, buy, amount, error } = o
  if (error)
    return (
      <small id="error" role="alert">
        {error}
      </small>
    )
  if (!amount || !o.fill) return <small>{noEstimate}</small>
  const s = p.s
  if (!buy) {
    const profit = (o.fill - p.average) * qty
    return (
      <div className="row">
        <span>예상 실현손익</span>
        <strong className={tint(profit)}>{signed(profit, s)}</strong>
      </div>
    )
  }
  const next = p.quantity + qty
  const before = p.quantity ? rate(s.price - p.average, p.average) : '—'
  const delta = (label: string, from: string, to: string, style = '') => (
    <div className="row">
      <span>{label}</span>
      <b>
        <small>{from}</small>
        <Icon name="right" size={13} />
        <strong className={style}>{to}</strong>
      </b>
    </div>
  )
  const cost = p.quantity * p.average + amount
  const gain = s.price * next - cost
  return (
    <>
      {delta(
        '예상 ' + terms.averagePrice,
        p.quantity ? money(p.average, s) : '—',
        money(round(cost, next), s),
      )}
      {delta('예상 ' + terms.returnRate, before, rate(gain, cost), tint(gain))}
    </>
  )
}
function Preview({ o, a, close }: { o: Estimate; a: Account; close: () => void }) {
  const s = o.position.s
  const row = (price: bigint, amount: bigint) => (
    <div className="row">
      <span>
        {money(price, s)} × {num(o.qty)}주
      </span>
      <strong>{money(amount, s)}</strong>
    </div>
  )
  return (
    <Modal title="주문 미리보기" close={close}>
      <div className="review">
        <h3>
          {s.info.name} · {o.buy ? '매수' : '매도'} · {o.market ? '시장가' : '지정가'}
        </h3>
        <p>
          {a.name} · {s.info.market} · {s.currency} · {s.info.symbol}
        </p>
        {o.market && (
          <p className="basis">
            {marketBasis(s, o.buy)} 기준 예상 {terms.orderAmount}
          </p>
        )}
        {row(o.price, o.total)}
        {o.market && (
          <>
            {o.fill && o.amount ? (
              <>
                <p className="basis">
                  최우선 {o.buy ? '매도' : '매수'}호가 기준 예상 {terms.fillAmount}
                </p>
                {row(o.fill, o.amount)}
              </>
            ) : (
              <p>{noEstimate}</p>
            )}
            <p className="caution">
              실제 주문 금액과 체결 금액은 달라질 수 있습니다.
              <br />
              일부 또는 전부가 체결되지 않을 수 있습니다.
            </p>
          </>
        )}
      </div>
      {s.us && <p>자동환전은 결제일 환율이 적용됩니다.</p>}
      <p>
        전량 체결 및 현재가 유지 가정 · 수수료와 세금 제외
        <br />
        모의 계좌로 실제 주문은 전송되지 않습니다.
      </p>
      <button className="return" onClick={close}>
        돌아가기
      </button>
    </Modal>
  )
}

interface Props {
  interrupted: boolean
  s: Security
  accounts: Account[]
  index: number
  select: (index: number) => void
  draft: Draft
  edit: (d: Partial<Draft>) => void
}
export function Order({ s, interrupted, accounts, index, select, draft: d, edit }: Props) {
  const a = accounts[index]
  const o = validate(s, a, d)
  const { position: p, market, buy, error } = o
  const [preview, show] = useState<Estimate>()
  useEffect(() => {
    if (interrupted) show(undefined)
  }, [interrupted])
  const submit = useRef<HTMLButtonElement>(null)
  function field(key: 'price' | 'qty', label: string, unit: string) {
    const price = key === 'price',
      locked = market && price
    const change = (value: string) => {
      if (!locked && d[key] !== value) edit({ [key]: value })
    }
    const move = (dir: 1n | -1n) => change(step(d[key], s, price, dir))
    return (
      <div className={'field' + (locked ? ' locked' : '')}>
        <label>
          <span>{label}</span>
          <input
            name={key}
            aria-label={label}
            aria-description={unit}
            aria-invalid={price ? !o.valid : !o.qty}
            autoComplete="off"
            inputMode={price ? 'decimal' : 'numeric'}
            maxLength={20}
            disabled={locked}
            value={locked ? (o.fill ? priceText(o.fill, s) : '—') : d[key]}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
                e.preventDefault()
                move(e.key === 'ArrowUp' ? 1n : -1n)
              }
            }}
          />
          <b>{unit}</b>
        </label>
        {([-1n, 1n] as const).map((dir) => (
          <button
            key={String(dir)}
            type="button"
            data-action="step"
            data-id={key}
            data-dir={String(dir)}
            disabled={locked}
            aria-label={label + (dir < 0 ? ' 감소' : ' 증가')}
            onClick={() => move(dir)}
          >
            <Icon name={dir < 0 ? 'minus' : 'plus'} size={16} />
          </button>
        ))}
      </div>
    )
  }
  return (
    <section className="ticket">
      <div className="row panel-head">
        <h2>
          <Icon name="trade" />
          주문
        </h2>
        <label className="account-select">
          <select aria-label="주문 계좌" value={index} onChange={(e) => select(Number(e.target.value))}>
            {accounts.map((a, i) => (
              <option key={a.name} value={i}>
                {a.name}
              </option>
            ))}
          </select>
          <Icon name="down" size={15} />
        </label>
      </div>
      <form
        className={buy ? 'buy' : 'sell'}
        onSubmit={(e) => {
          e.preventDefault()
          if (!o.error && !preview) {
            submit.current?.focus()
            show(o)
          }
        }}
      >
        <div className="sides">
          {(['매수', '매도'] as const).map((side) => (
            <button
              type="button"
              data-action="side"
              key={side}
              aria-pressed={side === d.side}
              onClick={() => side !== d.side && edit({ side })}
            >
              {side}
            </button>
          ))}
        </div>
        <div className="types" role="group" aria-label="주문 유형">
          {(['LIMIT', 'MARKET'] as const).map((type) => (
            <button
              key={type}
              type="button"
              data-action="type"
              data-id={type}
              aria-pressed={type === d.type}
              onClick={() => type !== d.type && edit({ type })}
            >
              {orderTypes[type]}
            </button>
          ))}
        </div>
        {field('price', market ? '예상 ' + terms.fillPrice : '지정가', s.us ? 'USD' : '원')}
        {field('qty', '수량', '주')}
        <div className="fractions">
          {[25, 50, 75, 100].map((n) => {
            const amount = (o.max * BigInt(n)) / 100n || 1n
            return (
              <button
                key={n}
                type="button"
                data-action="portion"
                data-id={n}
                disabled={!o.max}
                title={o.max ? num(amount) + '주' : ''}
                onClick={() => edit({ qty: num(amount) })}
              >
                {n === 100 ? '최대' : n + '%'}
              </button>
            )
          })}
        </div>
        <div className="row capacity">
          <div className="capacity-label">
            {buy ? terms.buyingPower : terms.sellable}
            {buy && (
              <InfoTip label="주문 가능 금액 안내">
                <strong>통합증거금</strong>
                원화와 달러를 합산한 매수 한도입니다.
                <br />
                국내 주식은 원화, 미국 주식은 달러로 표시합니다.
              </InfoTip>
            )}
          </div>
          <b>{buy ? money(o.power, s) : num(p.sellable) + '주'}</b>
        </div>
        <div
          className="projection"
          role="status"
          title="입력 수량 전부 체결 및 현재가 유지 가정 · 수수료와 세금 제외"
        >
          <Projection order={o} />
        </div>
        <div className="row amount">
          <span>
            {market ? '예상 ' : ''}
            {terms.orderAmount}
          </span>
          {market && <small className="order-basis">{marketBasis(s, buy)}</small>}
          <strong id="total">{error ? '—' : money(o.total, s)}</strong>
        </div>
        <button type="submit" ref={submit} className="submit" aria-haspopup="dialog" disabled={!!error}>
          {d.side} 미리보기
        </button>
      </form>
      {preview && <Preview o={preview} a={a} close={() => show(undefined)} />}
    </section>
  )
}
