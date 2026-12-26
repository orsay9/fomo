import { useRef, useState } from 'react'
import { Icon, Sheet } from '../shell/Controls'
import { Book, Quote } from './Market'
import { decimal, money, stepValue, validate, type Draft, type Stock } from './model'

interface OrderProps {
  item: Stock
  account: string
  draft: Draft
  update: (draft: Draft) => void
}

export function Order({ item, account, draft, update }: OrderProps) {
  const [preview, show] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { currency } = item
  const { price, validPrice, tick, shares, total, error } = validate(draft, item)

  function field(key: 'price' | 'quantity', label: string, unit: string) {
    function step(direction: 1n | -1n) {
      const next = key === 'price' ? stepValue(price, tick, direction) : stepValue(shares, 1n, direction)
      if (next === null) return
      const text = key === 'price' ? decimal(next, currency) : String(next)
      if (text.split('.')[0].length <= 12) update({ ...draft, [key]: text })
    }
    return (
      <div className="field">
        <span>{label}</span>
        <input
          aria-label={label + ', ' + unit}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={key === 'price' ? !validPrice : !shares}
          value={draft[key]}
          onChange={(event) => update({ ...draft, [key]: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault()
              step(event.key === 'ArrowUp' ? 1n : -1n)
            }
          }}
        />
        <span className="muted">{unit}</span>
        <div className="stepper">
          <button type="button" aria-label={label + ' 증가, ' + unit} onClick={() => step(1n)}>
            <Icon name="up" />
          </button>
          <button type="button" aria-label={label + ' 감소, ' + unit} onClick={() => step(-1n)}>
            <Icon name="down" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="order">
      <div>
        <Quote item={item} />
        <Book item={item} onPrice={(price) => update({ ...draft, price })} />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!error && !preview) {
            trigger.current?.focus()
            show(true)
          }
        }}
      >
        <div className="segments" role="group" aria-label="주문 방향">
          {(['매수', '매도'] as const).map((side) => (
            <button
              key={side}
              type="button"
              aria-pressed={draft.side === side}
              onClick={() => update({ ...draft, side })}
            >
              {side}
            </button>
          ))}
        </div>
        {field('price', '지정가', currency)}
        {field('quantity', '수량', '주')}
        <div className="row">
          <span>주문 금액</span>
          <b className="total">{total}</b>
        </div>
        {error && (
          <div role="alert" className="rise">
            {error}
          </div>
        )}
        <button className="cta" ref={trigger} disabled={!!error} aria-haspopup="dialog">
          주문 미리보기
        </button>
        <small>모의 계좌　·　전송 기능 없음</small>
      </form>
      {preview && (
        <Sheet title="주문 미리보기" close={() => show(false)} button="돌아가기">
          <h2>주문 미리보기</h2>
          <dl>
            {[
              ['계좌', account],
              ['종목', item.name + ' · ' + item.symbol],
              ['시장 · 통화', item.market + ' · ' + currency],
              ['주문 방향', draft.side],
              ['지정가', money(price, currency)],
              ['수량', String(shares) + '주'],
              ['주문 금액', total],
            ].map(([label, value]) => (
              <div className="row" key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">수수료 제외　·　실제 주문은 전송되지 않습니다.</p>
        </Sheet>
      )}
    </div>
  )
}
