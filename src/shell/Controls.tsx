import { useLayoutEffect, useRef, type ReactNode } from 'react'

const paths = {
  refresh: 'M20 7v5h-5M4 17v-5h5M20 12a8 8 0 0 0-14-5m-2 5a8 8 0 0 0 14 5',
  stock: 'M3 3v18h18 M4 13l5-5 5 5 7-6 M9 7v2 M14 12v2 M21 6v2',
  wallet: 'M20 10V7H4a2 2 0 0 0-2 2v10h18v-4 M4 7l12-4 1 4 M22 10h-5a2.5 2.5 0 0 0 0 5h5z',
  plus: 'M4 12h16M12 4v16',
  close: 'M6 6l12 12M6 18L18 6',
  system: 'M4 4h16q2 0 2 2v10H2V6q0-2 2-2 M12 16v4m-4 0h8',
  dark: 'M20.5 15.5A9 9 0 0 1 8.5 3.5a9 9 0 1 0 12 12Z',
  light:
    'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  blank: 'M3 3h18v18H3Z',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="17"
      height="17"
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

export function Sheet({
  title,
  children,
  close,
  button = '닫기',
}: {
  title: string
  children: ReactNode
  close: () => void
  button?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      {children}
      <button className="dismiss" onClick={close}>
        {button}
      </button>
    </dialog>
  )
}
