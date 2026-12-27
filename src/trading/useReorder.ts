import { useLayoutEffect, useRef, type PointerEvent } from 'react'

export function useReorder(axis: 'x' | 'y', ids: string[]) {
  const cancel = useRef<() => void>(undefined)
  const dragged = useRef(false)
  const settling = useRef<Animation | undefined>(undefined)
  // 시세 정렬이나 다른 창의 변경이 드래그 중에 행의 순서를 바꾸면 저장하지 않는다.
  const order = JSON.stringify(ids)
  useLayoutEffect(() => () => cancel.current?.(), [order])

  function start(event: PointerEvent<HTMLButtonElement>, from: number, move: (to: number) => void) {
    if (!event.isPrimary || event.button !== 0) return
    dragged.current = false
    if (ids.length < 2) return
    const button: HTMLButtonElement = event.currentTarget
    const list = button.closest<HTMLElement>('[data-reorder]')!.parentElement!
    const items = Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-reorder]'))
    const horizontal = axis === 'x'
    const viewport = horizontal ? list : list.closest('main')!
    const scroll = horizontal ? 'scrollLeft' : 'scrollTop'
    const begin = horizontal ? 'left' : 'top'
    const end = horizontal ? 'right' : 'bottom'
    const translate = (pixels: number) => (horizontal ? 'translateX(' : 'translateY(') + pixels + 'px)'
    const { pointerId, clientX, clientY } = event
    const bounds = viewport.getBoundingClientRect()
    const initial = viewport[scroll]
    // 이동 전 좌표로 판정해야 옆 항목의 애니메이션 때문에 목적지가 흔들리지 않는다.
    settling.current?.cancel()
    const boxes = items.map((el) => el.getBoundingClientRect())
    const source = boxes[from]
    const gap = boxes[1][begin] - boxes[0][end]
    const step = source[end] - source[begin] + gap
    const controller = new AbortController()
    const options = { signal: controller.signal }
    let x = clientX,
      y = clientY,
      frame = 0,
      to = from,
      offset = 0
    const inside = () => {
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return false
      if (horizontal) return true
      const delta = viewport[scroll] - initial
      return (
        x >= source.left &&
        x <= source.right &&
        y + delta >= boxes[0].top &&
        y + delta <= boxes.at(-1)!.bottom
      )
    }

    function shift(next: number) {
      for (let i = Math.min(to, next); i <= Math.max(to, next); i++) {
        if (i === from) continue
        const displaced = i < from ? i >= next : i <= next
        items[i].style.transform = displaced ? translate(i < from ? step : -step) : ''
      }
      to = next
    }
    function clear() {
      list.classList.remove('reordering')
      items[from].classList.remove('dragging')
      items[from].style.transform = ''
      shift(from)
    }
    function draw(autoScroll = true) {
      cancelAnimationFrame(frame)
      if (!inside()) return clear()
      const position = horizontal ? x : y
      const edge = horizontal ? 32 : 42
      const speed = Math.max(0, position - bounds[end] + edge) - Math.max(0, bounds[begin] + edge - position)
      const before = viewport[scroll]
      if (autoScroll && speed) viewport[scroll] += speed / (horizontal ? 2 : 3)
      const pointer = position + viewport[scroll] - initial
      offset = Math.max(
        boxes[0][begin] - source[begin],
        Math.min(boxes.at(-1)![end] - source[end], pointer - (horizontal ? clientX : clientY)),
      )
      list.classList.add('reordering')
      items[from].classList.add('dragging')
      items[from].style.transform = translate(offset)
      const next = boxes.findIndex((box) => pointer < box[end] + gap / 2)
      shift(next < 0 ? items.length - 1 : next)
      if (viewport[scroll] !== before) frame = requestAnimationFrame(() => draw())
    }
    function stop(commit = false) {
      controller.abort()
      cancelAnimationFrame(frame)
      cancel.current = undefined
      const drop = commit && dragged.current && inside()
      if (drop) draw(false)
      const target = to
      clear()
      if (!drop) {
        viewport[scroll] = initial
        return
      }
      const side = target > from ? end : begin
      const remaining = offset - (boxes[target][side] - source[side])
      if (remaining && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        settling.current = items[from].animate([{ transform: translate(remaining) }, { transform: 'none' }], {
          duration: 140,
          easing: 'ease-out',
        })
      if (target !== from) move(target)
    }
    cancel.current = () => stop()
    button.setPointerCapture(pointerId)
    button.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== pointerId) return
        x = e.clientX
        y = e.clientY
        if (!dragged.current && Math.hypot(x - clientX, y - clientY) < 5) return
        dragged.current = true
        draw()
      },
      options,
    )
    button.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId !== pointerId) return
        x = e.clientX
        y = e.clientY
        stop(true)
      },
      options,
    )
    button.addEventListener('lostpointercapture', cancel.current, options)
    button.addEventListener('pointercancel', cancel.current, options)
    window.addEventListener('blur', cancel.current, options)
    window.addEventListener('resize', cancel.current, options)
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') stop()
      },
      options,
    )
  }
  return { start, dragged }
}
