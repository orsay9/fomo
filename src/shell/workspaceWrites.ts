import type { SavedTab } from '../desktop'

// UI에 표시하는 오류와 별개로 마지막 쓰기 결과를 백업 요청자에게 전달한다.
export function workspaceWrites(
  write: (tabs: SavedTab[]) => Promise<void>,
  report: (error?: unknown) => void,
) {
  let committed = ''
  let latest: { key: string; tabs: SavedTab[]; failed: boolean } | undefined
  let pending = false
  let tail = Promise.resolve(true)

  function enqueue(tabs: SavedTab[], retry = false) {
    const key = JSON.stringify(tabs)
    if (!retry && latest?.key === key) return
    if (!retry && !pending && committed === key) {
      latest = undefined
      tail = Promise.resolve(true)
      report()
      return
    }
    const entry = { key, tabs, failed: false }
    latest = entry
    pending = true
    tail = tail.then(async () => {
      try {
        await write(tabs)
        committed = key
        report()
        return true
      } catch (error) {
        entry.failed = true
        report(error)
        return false
      } finally {
        if (latest === entry) pending = false
      }
    })
  }

  return {
    restore(tabs: SavedTab[]) {
      committed = JSON.stringify(tabs)
    },
    enqueue,
    async flush() {
      // 이미 실패한 마지막 상태는 다음 백업 요청에서 재시도한다.
      if (!pending && latest?.failed) enqueue(latest.tabs, true)
      for (;;) {
        const current = tail
        const saved = await current
        if (current !== tail) continue
        if (!saved) throw Error('UNSAVED_WORKSPACE')
        return
      }
    },
  }
}
