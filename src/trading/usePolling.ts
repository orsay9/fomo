import { onVisibilityChange, windowHidden } from '../visibility'
import { useLayoutEffect, useRef, useState, useEffectEvent } from 'react'

// 활성 화면을 떠나면 타이머를 해제하고 아직 도착하지 않은 응답을 무시한다.
export function usePolling(
  key: string | undefined,
  interval: number,
  read: (stopped: () => boolean) => Promise<void>,
) {
  const [state, set] = useState<{ key: string; nextAt?: number }>()
  const reload = useRef(() => {})
  const run = useEffectEvent(read)
  useLayoutEffect(() => {
    if (!key) {
      set(undefined)
      return
    }
    let generation = 0
    let pending = false
    let timer: number
    function cancel() {
      generation++
      clearTimeout(timer)
      pending = false
    }
    async function refresh() {
      if (!key || pending || windowHidden()) return
      pending = true
      clearTimeout(timer)
      const id = generation
      const stopped = () => id !== generation || windowHidden()
      set({ key })
      try {
        await run(stopped)
      } finally {
        if (!stopped()) {
          pending = false
          set({ key, nextAt: Date.now() + interval })
          timer = window.setTimeout(refresh, interval)
        }
      }
    }
    const visibility = () => {
      if (windowHidden()) cancel()
      else void refresh()
    }
    reload.current = () => void refresh()
    const unwatch = onVisibilityChange(visibility)
    void refresh()
    return () => {
      cancel()
      unwatch()
      reload.current = () => {}
    }
  }, [key, interval])
  const nextAt = key && key === state?.key ? state.nextAt : undefined
  return { intervalMs: interval, nextAt, busy: !!key && !nextAt, refresh: () => reload.current() }
}
