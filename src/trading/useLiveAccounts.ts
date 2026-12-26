import { useLayoutEffect, useRef, useState } from 'react'
import { accountSnapshot, type TokenSession } from '../desktop'
import type { LiveSnapshot } from './live'
import { connectionErrors } from './Authentication'

export const accountInterval = 60_000

interface State {
  issuedAt: number
  view?: LiveSnapshot
  nextAt?: number
  busy: boolean
  error?: string
}

export function useLiveAccounts(active: boolean, session: TokenSession | null, sync: () => Promise<void>) {
  const issuedAt = active && session?.scope === 'openapi:read' ? session.issuedAt : undefined
  const [state, set] = useState<State>()
  const reload = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    if (issuedAt === undefined) {
      set(undefined)
      return
    }
    let disposed = false
    let pending = false
    let timer: number
    const refresh = async (reuse = false) => {
      clearTimeout(timer)
      if (disposed || pending || document.hidden) return
      pending = true
      let delay = accountInterval
      set((prev) => ({
        ...(prev?.issuedAt === issuedAt ? prev : {}),
        issuedAt,
        busy: true,
        error: prev?.issuedAt === issuedAt ? prev.error : undefined,
      }))
      try {
        const view = await accountSnapshot(issuedAt, reuse)
        if (disposed) return
        if (reuse) delay = Math.max(0, accountInterval - Math.max(0, Date.now() - view.fetchedAt))
        set({ issuedAt, view, busy: delay === 0, nextAt: Date.now() + delay })
      } catch (e) {
        if (disposed) return
        const reason = (e as { reason?: string })?.reason ?? ''
        if (['EXPIRED_TOKEN', 'REVOKED_TOKEN', 'INVALID_TOKEN'].includes(reason)) {
          set(undefined)
          void sync()
          return
        }
        const error = Object.hasOwn(connectionErrors, reason)
          ? connectionErrors[reason]
          : '실계좌를 조회하지 못했습니다.'
        set((prev) => ({
          ...(reason === 'ACCOUNT_UNAVAILABLE' ? {} : prev),
          issuedAt,
          busy: false,
          nextAt: Date.now() + delay,
          error,
        }))
      } finally {
        pending = false
        if (!disposed && !document.hidden) timer = window.setTimeout(refresh, delay)
      }
    }
    const resume = () => void refresh(true)
    reload.current = refresh
    document.addEventListener('visibilitychange', resume)
    resume()
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
      reload.current = () => {}
    }
  }, [active, issuedAt, sync])
  const current = state?.issuedAt === issuedAt ? state : undefined
  return {
    enabled: issuedAt !== undefined,
    busy: current?.busy ?? true,
    nextAt: current?.busy ? undefined : current?.nextAt,
    error: current?.error,
    view: current?.view,
    receivedAt: current?.view?.fetchedAt,
    refresh: () => reload.current(),
  }
}
