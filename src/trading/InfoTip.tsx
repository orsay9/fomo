import { useEffect, useLayoutEffect, useRef, useId, useState, type ReactNode } from 'react'
import { Icon } from '../shell/Controls'

export function InfoTip({
  label,
  children,
  autoFlip,
}: {
  label: string
  autoFlip?: boolean
  children: ReactNode
}) {
  const id = useId()
  const tip = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const el = tip.current
    if (!open || !el || !autoFlip) return
    const update = () => {
      const rect = el.parentElement!.getBoundingClientRect()
      el.classList.toggle(
        'above',
        rect.bottom + el.offsetHeight + 44 > innerHeight && rect.top > el.offsetHeight + 8,
      )
    }
    update()
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [open, autoFlip])
  useEffect(() => {
    if (!open) return
    function close(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [open])
  return (
    <div className="info-tip" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
      >
        <Icon name="info" size={14} />
      </button>
      <div ref={tip} role="tooltip" id={id} hidden={!open}>
        {children}
      </div>
    </div>
  )
}
