import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { dot, Icon } from '../shell/Controls'
import { InstrumentLabel } from './InstrumentLabel'
import type { Directory } from './model'
import type { StockTab } from './useTradingTabs'
import { terms } from './terms'

interface Props {
  tabs: StockTab[]
  page: string
  catalog: Directory
  select: (id: string) => void
  close: (tab: StockTab) => void
  move: (id: string, to: number) => void
}

interface Preview {
  from: number
  to: number
  offset: number
  step: number
}

function offsetFor(i: number, { from, to, offset, step }: Preview) {
  if (i === from) return offset
  if (from < i && i <= to) return -step
  if (to <= i && i < from) return step
  return 0
}

export function StockTabs({ tabs, page, catalog, select, close, move }: Props) {
  const strip = useRef<HTMLDivElement>(null)
  const cancel = useRef<() => void>(undefined)
  const dragged = useRef(false)
  const [preview, show] = useState<Preview>()
  useLayoutEffect(() => {
    strip.current?.querySelector('.chosen')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    return () => cancel.current?.()
  }, [page, tabs.length])

  function start(event: PointerEvent<HTMLButtonElement>, from: number) {
    if (!event.isPrimary || event.button !== 0) return
    dragged.current = false
    if (tabs.length < 2) return
    const button: HTMLButtonElement = event.currentTarget
    const { pointerId, clientX, clientY } = event
    const row = strip.current!
    const bounds = row.getBoundingClientRect()
    const scroll = row.scrollLeft
    // 이동 전의 위치로 판정해야 미리보기로 옆 탭이 밀려도 목적지가 흔들리지 않는다.
    const boxes = Array.from(row.children, (el) => el.getBoundingClientRect())
    const gap = boxes[1].left - boxes[0].right
    const source = boxes[from]
    const controller = new AbortController()
    const options = { signal: controller.signal }
    let x = clientX
    let y = clientY
    let frame = 0
    const inside = () => bounds.left <= x && x <= bounds.right && bounds.top <= y && y <= bounds.bottom

    function position() {
      const pointer = x + row.scrollLeft - scroll
      const offset = Math.max(
        boxes[0].left - source.left,
        Math.min(boxes[boxes.length - 1].right - source.right, pointer - clientX),
      )
      const to = boxes.findIndex((box) => pointer < box.right + gap / 2)
      return { from, to: to < 0 ? boxes.length - 1 : to, offset, step: source.width + gap }
    }
    function draw() {
      cancelAnimationFrame(frame)
      if (!inside()) return show(undefined)
      const speed = Math.max(0, x - bounds.right + 32) - Math.max(0, bounds.left + 32 - x)
      const before = row.scrollLeft
      if (speed) row.scrollLeft += speed / 2
      show(position())
      if (row.scrollLeft !== before) frame = requestAnimationFrame(draw)
    }
    function stop(commit = false) {
      controller.abort()
      cancelAnimationFrame(frame)
      cancel.current = undefined
      show(undefined)
      if (commit && dragged.current && inside()) move(tabs[from].id, position().to)
      else row.scrollLeft = scroll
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
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') stop()
      },
      options,
    )
  }

  return (
    <div className="open-tabs" ref={strip}>
      {tabs.map((tab, i) => {
        const s = catalog[tab.id]
        const active = page === tab.id
        return (
          <div
            key={tab.id}
            className={'stock-tab' + (active ? ' chosen' : '') + (preview?.from === i ? ' dragging' : '')}
            style={preview && { transform: 'translateX(' + offsetFor(i, preview) + 'px)' }}
          >
            <button
              aria-pressed={active}
              aria-description={s.info.listing}
              data-id={tab.id}
              onPointerDown={(event) => start(event, i)}
              onClick={(event) => {
                if (!event.detail || !dragged.current) select(tab.id)
              }}
            >
              <InstrumentLabel info={s.info} layout="tab" />
              {tab.dirty && dot}
            </button>
            <button
              className="icon close"
              title={terms.stockTab + ' 닫기' + (active ? ' (⌘W)' : '')}
              aria-label={s.info.name + ' 탭 닫기'}
              onClick={() => close(tab)}
            >
              <Icon name="close" size={15} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
