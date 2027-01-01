import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { num } from '../model'
import { validPrice } from './model'

function grouped(text: string) {
  const [whole, fraction] = text.split('.')
  return (whole ? num(BigInt(whole)) : '') + (fraction === undefined ? '' : '.' + fraction)
}

function ungroup(text: string) {
  return text.replaceAll(',', '')
}
function validGrouping(text: string) {
  return !text.includes(',') || /^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(text)
}

type Props = {
  value: string
  disabled: boolean
  invalid?: boolean
  change: (text: string, invalid: boolean) => void
  warn: (text: string) => void
} & ({ kind: 'price'; us: boolean; market: boolean } | { kind: 'quantity'; maximum?: bigint })

export function NumberInput(props: Props) {
  const input = useRef<HTMLInputElement>(null)
  const caret = useRef<number | undefined>(undefined)
  const interrupted = useRef<{ value: string; start: number; end: number } | null>(null)
  const price = props.kind === 'price'
  const decimal = price && props.us
  const invalid = !!props.invalid && !(price && props.market)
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

  function endSequence() {
    interrupted.current = null
  }

  function reject() {
    // 직전 숫자만 표시하되 계산에서는 제외한다. 이어지는 키가 전체 선택을 덮어쓰지 않게 한다.
    caret.current = props.value.length
    props.change(props.value, true)
  }

  function accept(raw: string, pos: number) {
    const text = raw.replace(/^0+(?=\d)/, '').replace(/^\./, '0.')
    const valid = price
      ? !text || validPrice(text, props.us) || (props.us && /^\d{1,12}\.$/.test(text))
      : /^\d{0,12}$/.test(text)
    if (!valid) return reject()
    caret.current = Math.max(price ? 0 : 1, pos + text.length - raw.length)
    if (!price && props.maximum !== undefined && BigInt(text) > props.maximum) {
      caret.current = String(props.maximum).length
      props.change(String(props.maximum), false)
      props.warn('가능 수량 ' + num(props.maximum) + '주로 조정했어요.')
    } else {
      props.change(price ? text : text || '0', false)
    }
  }

  // WebKit은 키를 거치지 않는 문자 삽입에도 네이티브 beforeinput을 보낸다.
  const beforeInput = useEffectEvent((event: InputEvent) => {
    const prev = interrupted.current
    endSequence()
    const { data } = event
    if (!event.cancelable || event.isComposing || event.inputType !== 'insertText' || !data) return
    const el = input.current!
    const start = el.selectionStart ?? display.length
    const end = el.selectionEnd ?? start
    const remaining = display.slice(0, start) + display.slice(end)
    const point = decimal && data === '.' && !remaining.includes('.')
    const samePosition = prev?.value === display && prev.start === start && prev.end === end
    if (/^\D$/u.test(data) && !point) {
      // 한 글자 오타는 값이나 선택 범위를 바꾸지 않는다.
      event.preventDefault()
      if (remaining || samePosition || /[+.,−-]/.test(data))
        interrupted.current = { value: display, start, end }
    } else if (samePosition && (point || /^\d+$/.test(data))) {
      // 같은 위치에 바로 숫자가 이어져도 1e2, 1.5 등을 12, 15로 합치지 않는다.
      event.preventDefault()
      reject()
    }
  })
  useLayoutEffect(() => {
    const el = input.current!
    el.addEventListener('beforeinput', beforeInput)
    return () => el.removeEventListener('beforeinput', beforeInput)
  }, [])

  return (
    <input
      ref={input}
      aria-label={price ? '지정 가격' : '주문 수량'}
      aria-invalid={invalid}
      inputMode={decimal ? 'decimal' : 'numeric'}
      placeholder={price ? (props.us ? 'USD' : '원') : '주'}
      disabled={props.disabled}
      value={display}
      onFocus={(e) => {
        if (invalid || (!price && props.value === '0')) e.currentTarget.select()
      }}
      onBlur={endSequence}
      onPointerDown={endSequence}
      onKeyDown={(e) => {
        const el = e.currentTarget
        const pos = el.selectionStart
        if (e.nativeEvent.isComposing) return
        if ((e.key.length > 1 && e.key !== 'Shift') || e.metaKey || e.ctrlKey) endSequence()
        if (invalid && (e.key === 'Backspace' || e.key === 'Delete')) {
          e.preventDefault()
          accept('', 0)
          return
        }
        if (pos == null || el.selectionEnd !== pos) return
        if (e.key === 'Backspace' && el.value[pos - 1] === ',') el.setSelectionRange(pos - 1, pos - 1)
        if (e.key === 'Delete' && el.value[pos] === ',') el.setSelectionRange(pos + 1, pos + 1)
      }}
      onPaste={(e) => {
        // 한 줄 입력창에서 브라우저가 줄바꿈을 제거하기 전에 원문 전체를 검사한다.
        e.preventDefault()
        endSequence()
        const el = e.currentTarget
        const pasted = e.clipboardData.getData('text/plain')
        const start = el.selectionStart ?? display.length
        const end = el.selectionEnd ?? start
        const left = display.slice(0, start) + pasted
        const next = left + display.slice(end)
        if (!pasted || (invalid && (start !== 0 || end !== display.length))) return reject()
        if (pasted.includes(',') && (!validGrouping(pasted) || !validGrouping(next))) return reject()
        accept(ungroup(next), ungroup(left).length)
      }}
      onInput={(e) => {
        endSequence()
        const el = e.currentTarget
        const event = e.nativeEvent as InputEvent
        // 1.5를 15로 바꾸지 않는다. 오류 후에는 전체 교체나 삭제만 받는다.
        const replace = event.data === el.value
        if (invalid && el.value && (!replace || !display)) return reject()
        // 기존 쉼표는 자릿수에 따라 다시 배치하고 외부에서 들어온 구분자만 검사한다.
        if (event.data?.includes(',') && !replace) return reject()
        const regroup =
          display.includes(',') &&
          (event.inputType?.startsWith('delete') || /^[\d.]+$/.test(event.data ?? ''))
        if (!regroup && !validGrouping(el.value)) return reject()
        const before = el.value.slice(0, el.selectionStart ?? el.value.length)
        accept(ungroup(el.value), ungroup(before).length)
      }}
    />
  )
}
