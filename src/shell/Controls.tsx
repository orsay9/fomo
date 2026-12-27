import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { createPortal } from 'react-dom'
import { openExternalLink } from '../desktop'

const paths = {
  arrow: 'M3 12h18m-6-6 6 6-6 6',
  external: 'M14 4h6v6m0-6L10 14M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  back: 'M20 12H4m6 6-6-6 6-6',
  trend: 'M3 18 10 11l4 4 7-9m-6 0h6v6',
  database: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0m0 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5M12 7.5v.3',
  home: 'M3 10 12 3l9 7v10H15v-6H9v6H3Z',
  key: 'M13.5 13.5A6 6 0 1 0 10.5 10.5L3 18v3h4v-3h3v-1.5ZM17 7h.1',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  eyeOff:
    'M3 3l18 18M6.5 6.5C3.5 8.5 2 12 2 12s3.5 7 10 7c2 0 3.8-.6 5.4-1.6M10 5.2Q11 5 12 5c6.5 0 10 7 10 7s-.8 1.7-2.5 3.5M10 10a3 3 0 0 0 4 4',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  star: 'M12 2.8l2.9 6 6.7.9-4.8 4.7 1.1 6.7-5.9-3.2-5.9 3.2 1.1-6.7-4.8-4.7 6.7-.9Z',
  wallet: 'M20 10V7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15v-5m1-6h-5a3 3 0 0 0 0 6h5Zm-5 3h.1',
  refresh: 'M20 7v5h-5M4 17v-5h5M20 12a8 8 0 0 0-14-5m-2 5a8 8 0 0 0 14 5',
  copy: 'M9 8h11v13H9zM15 5V3H4v13h2',
  log: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
  folder: 'M3 5h7l2 2h9v12H3z',
  sort: 'M8 19V5l-4 4m4-4 4 4m4-4v14l-4-4m4 4 4-4',
  search: 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  close: 'M6 6l12 12M18 6 6 18',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  plus: 'M4 12h16M12 4v16',
  minus: 'M4 12h16',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  chart: 'M6 3v4m0 9v4M3.5 7h5v9h-5ZM17 5v5m0 8v4m-2.5-12h5v8h-5Z',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',
  shrink: 'M4 9h5V4m6 0v5h5m0 6h-5v5M9 20v-5H4',
  book: 'M3 4h18M3 8h11M3 12h15M3 16h8M3 20h13',
  trade: 'M4 7h16m-4-4 4 4-4 4m4 6H4m4-4-4 4 4 4',
  history: 'M3 10a9 9 0 1 1 1.9 8M3 4v6h6m3-3v5l3 2',
  stock: 'M3 3v18h18 M4 13l5-5 5 5 7-6 M9 7v2 M14 12v2 M21 6v2',
  system: 'M4 4h16q2 0 2 2v10H2V6q0-2 2-2 M12 16v4m-4 0h8',
  dark: 'M20.5 15.5A9 9 0 0 1 8.5 3.5a9 9 0 1 0 12 12Z',
  light:
    'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  blank: 'M3 3h18v18H3Z',
  up: 'M6 15l6-6 6 6',
}

export function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function ExternalLink({ href }: { href: string }) {
  const [failed, fail] = useState(false)
  return (
    <>
      <a
        className="external-link"
        href={href}
        rel="noopener noreferrer"
        title="기본 브라우저에서 열기"
        onClick={async (event) => {
          event.preventDefault()
          fail(false)
          try {
            await openExternalLink(href)
          } catch {
            fail(true)
          }
        }}
      >
        {href}
        <Icon name="external" size={15} />
      </a>
      {failed && <p role="alert">브라우저를 열지 못했어요. 다시 시도하거나 주소를 복사해 주세요.</p>}
    </>
  )
}

export function Modal({
  title,
  close,
  children,
  className = '',
  required = false,
}: {
  required?: boolean
  title: string
  close: () => void
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      className={className}
      onKeyDown={(event) => {
        if (required && event.key === 'Escape') event.preventDefault()
      }}
      onClose={(event) => {
        const node = event.currentTarget
        if (required && node.isConnected && !node.open) node.showModal()
      }}
      onCancel={(e) => {
        e.preventDefault()
        if (!required) close()
      }}
      onClick={(e) => {
        if (required || e.target !== e.currentTarget) return
        const rect = e.currentTarget.getBoundingClientRect()
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
          close()
      }}
    >
      <div className="row">
        <h2>{title}</h2>
        {!required && (
          <button className="icon" aria-label="닫기" onClick={close}>
            <Icon name="close" />
          </button>
        )}
      </div>
      {children}
    </dialog>,
    document.body,
  )
}
export const dot = <i className="draft-dot" title="주문 작성 중" aria-label="주문 작성 중" />
type TabEntry = {
  id: string
  title: string
  info: string
  icon?: ReactNode
  dirty?: boolean
  closeNote?: string
}
type Group = { name: string; limit: number; count: number }
export function ManagerButton({ name, limit, count, open }: Group & { open: () => void }) {
  return (
    <button
      className="manager"
      title={name + ' 목록 · ' + count + '/' + limit}
      aria-label={name + ' 목록'}
      onClick={open}
    >
      {count}/{limit}
      <Icon name="down" size={15} />
    </button>
  )
}
export function useManager() {
  const [open, show] = useState<'list' | 'full' | null>(null)
  const [removing, ask] = useState<string>()
  return { open, show, removing, ask }
}
export function TabManager({
  name,
  limit,
  entries,
  current,
  select,
  remove,
  manager,
}: {
  name: string
  limit: number
  entries: TabEntry[]
  current: string
  select: (id: string) => void
  remove: (id: string) => void
  manager: ReturnType<typeof useManager>
}) {
  const { open, show, removing, ask } = manager
  const [filter, search] = useState('')
  function dismiss() {
    show(null)
    ask(undefined)
    search('')
  }
  const entry = entries.find((t) => t.id === removing)
  const visible = entries.filter((t) =>
    (t.title + ' ' + t.info).toLowerCase().includes(filter.trim().toLowerCase()),
  )
  if (entry)
    return (
      <Modal key="confirm" title={entry.title + ' ' + name + '을 닫을까요?'} close={dismiss}>
        {(entry.closeNote || entry.dirty) && (
          <p>
            {entry.closeNote}
            {entry.closeNote && entry.dirty && <br />}
            {entry.dirty && '작성 중인 주문 초안이 사라집니다.'}
          </p>
        )}
        <div className="actions">
          <button className="keep-tab" data-focus onClick={dismiss}>
            {entry.dirty ? '계속 작성' : '취소'}
          </button>
          <button
            className="danger"
            onClick={() => {
              ask(undefined)
              remove(entry.id)
            }}
          >
            {entry.dirty ? '초안 버리고 닫기' : name + ' 닫기'}
          </button>
        </div>
      </Modal>
    )
  if (!open) return null
  return (
    <Modal key="list" title={name + ' 목록　' + entries.length + ' / ' + limit} close={dismiss}>
      {open === 'full' && entries.length >= limit && (
        <p role="alert">
          {name}을 최대 {limit}개까지 열 수 있습니다. 탭을 정리한 뒤 다시 열어주세요.
        </p>
      )}
      <input
        id="find-tab"
        data-focus
        type="search"
        placeholder="열린 탭 검색"
        aria-label="열린 탭 검색"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      <div className="manage-list">
        {visible.map((t) => (
          <div key={t.id} className={'manage-row ' + (t.id === current ? 'here' : '')}>
            <button
              onClick={() => {
                dismiss()
                select(t.id)
              }}
            >
              {t.icon}
              <b>{t.title}</b>
              <small>{t.info}</small>
              {t.dirty && <em>주문 작성 중</em>}
            </button>
            <button
              className="icon"
              aria-label={t.title + ' 닫기'}
              onClick={() => (t.dirty ? ask(t.id) : remove(t.id))}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
      </div>
      {!visible.length && <p className="empty">열린 탭이 없습니다</p>}
    </Modal>
  )
}
