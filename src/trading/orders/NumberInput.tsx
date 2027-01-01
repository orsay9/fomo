import { useLayoutEffect, useRef } from 'react'
import { num } from '../model'
import { validPrice } from './model'

function grouped(text: string) {
  const [whole, fraction] = text.split('.')
  return (whole ? num(BigInt(whole)) : '') + (fraction === undefined ? '' : '.' + fraction)
}

type Props = {
  value: string
  disabled: boolean
  change: (text: string) => void
  warn: (text: string) => void
} & ({ kind: 'price'; us: boolean; market: boolean } | { kind: 'quantity'; maximum?: bigint })

export function NumberInput(props: Props) {
  const input = useRef<HTMLInputElement>(null)
  const caret = useRef<number | undefined>(undefined)
  const price = props.kind === 'price'
  const display = price && props.market ? '시장가' : grouped(props.value)
  // 쉼표를 제외한 입력 문자 개수로 편집하던 위치를 복원한다.
  useLayoutEffect(() => {
    if (caret.current === undefined || !input.current) return
    let offset = 0
    let count = caret.current
    while (count > 0 && offset < display.length) {
      if (display[offset++] !== ',') count--
    }
    input.current.setSelectionRange(offset, offset)
    caret.current = undefined
  })
  return (
    <input
      ref={input}
      aria-label={price ? '지정 가격' : '주문 수량'}
      inputMode={price && props.us ? 'decimal' : 'numeric'}
      placeholder={price ? (props.us ? 'USD' : '원') : '주'}
      disabled={props.disabled}
      value={display}
      onFocus={(e) => {
        if (!price && props.value === '0') e.currentTarget.select()
      }}
      onKeyDown={(e) => {
        const el = e.currentTarget
        const pos = el.selectionStart
        if (pos == null || el.selectionEnd !== pos || e.nativeEvent.isComposing) return
        if (e.key === 'Backspace' && el.value[pos - 1] === ',') el.setSelectionRange(pos - 1, pos - 1)
        if (e.key === 'Delete' && el.value[pos] === ',') el.setSelectionRange(pos + 1, pos + 1)
      }}
      onChange={(e) => {
        const el = e.currentTarget
        const before = el.value.slice(0, el.selectionStart ?? el.value.length).replaceAll(',', '')
        const raw = el.value.replaceAll(',', '')
        const text = raw.replace(/^0+(?=\d)/, '').replace(/^\./, '0.')
        if (price) {
          const partial = props.us && /^\d{1,12}\.$/.test(text)
          if (text && !partial && !validPrice(text, props.us)) {
            props.warn(props.us ? '1달러 미만은 소수 4자리, 이상은 2자리까지예요.' : '원 단위로 입력하세요.')
            return
          }
        } else if (!/^\d{0,12}$/.test(text)) {
          props.warn('수량은 0 이상의 정수로 입력하세요.')
          return
        }
        caret.current = Math.max(price ? 0 : 1, before.length + text.length - raw.length)
        if (!price && props.maximum !== undefined && BigInt(text) > props.maximum) {
          caret.current = String(props.maximum).length
          props.change(String(props.maximum))
          props.warn('가능 수량 ' + num(props.maximum) + '주로 조정했어요.')
        } else {
          props.change(price ? text : text || '0')
        }
      }}
    />
  )
}
