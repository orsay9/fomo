import { useState, useLayoutEffect } from 'react'
import { accountSnapshot, type AccountScreen, type TokenSession } from '../desktop'
import type { LiveSnapshot } from './live'
import { connectionErrors } from './Authentication'
import { accountInterval } from './quotes'
import { usePolling } from './usePolling'

interface State {
  issuedAt: number
  view?: LiveSnapshot
  error?: string
}

export function useLiveAccounts(
  screen: AccountScreen | undefined,
  session: TokenSession | null,
  sync: () => Promise<void>,
) {
  const issuedAt = session?.scope === 'openapi:read' ? session.issuedAt : undefined
  const [state, set] = useState<State>()
  useLayoutEffect(() => {
    set(undefined)
  }, [issuedAt])
  const timer = usePolling(
    screen && issuedAt !== undefined ? `${screen}:${issuedAt}` : undefined,
    accountInterval,
    async (stopped) => {
      if (!screen || issuedAt === undefined) return
      try {
        const view = await accountSnapshot(issuedAt, false, screen)
        if (!stopped()) set({ issuedAt, view })
      } catch (e) {
        if (stopped()) return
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
          issuedAt,
          error,
          view: reason !== 'ACCOUNT_UNAVAILABLE' && prev?.issuedAt === issuedAt ? prev.view : undefined,
        }))
      }
    },
  )
  const current = state?.issuedAt === issuedAt ? state : undefined
  return {
    ...timer,
    enabled: issuedAt !== undefined,
    error: current?.error,
    view: current?.view,
    receivedAt: current?.view?.fetchedAt,
  }
}
