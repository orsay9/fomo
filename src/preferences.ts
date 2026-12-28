import { useSyncExternalStore } from 'react'
import {
  backupSettings,
  flushOtherWindows,
  initialMode,
  listenToSettings,
  readSettings,
  saveSetting,
  type Mode,
  type PreferenceValues,
  type SavedPreference,
  type WatchPreferences,
} from './desktop'

type Problem = 'read' | 'write' | 'conflict' | 'backup'
type Snapshot<T> = { value: T; error?: Problem }

const conflict = (e: unknown) => (e as { code?: string })?.code === 'SETTINGS_CONFLICT'

function preference<K extends keyof PreferenceValues>(kind: K, fallback: PreferenceValues[K]) {
  type Value = PreferenceValues[K]
  let state: Snapshot<Value> = { value: fallback }
  let revision = 0
  let writes = Promise.resolve()
  let generation = 0
  const listeners = new Set<() => void>()
  function publish(value: Value, error?: Problem) {
    state = { value, error }
    listeners.forEach((listener) => listener())
  }
  const snapshot = () => state
  function subscribe(fn: () => void) {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }

  async function apply(record: SavedPreference<Value>) {
    // 자기 창의 변경 알림도 저장 응답보다 먼저 도착할 수 있다.
    await writes
    if (record && record.revision > revision) {
      revision = record.revision
      publish(record.value)
    }
  }

  async function initialize(record: SavedPreference<Value>, legacy: () => Value | null) {
    if (record) {
      await apply(record)
      return false
    }
    try {
      const previous = legacy()
      if (previous === null) return false
      const next = await saveSetting(kind, previous, 0)
      revision = next
      publish(previous)
      return true
    } catch (err) {
      if (conflict(err)) {
        const latest = (await readSettings())[kind]
        await apply(latest)
      } else publish(fallback, 'read')
      return false
    }
  }

  function save(value: Value) {
    if (state.error === 'read') return publish(value, 'read')
    publish(value)
    const current = generation
    writes = writes.then(async () => {
      if (generation !== current) return
      try {
        revision = await saveSetting(kind, value, revision)
        if (value === state.value && state.error) publish(value)
      } catch (err) {
        if (!conflict(err)) {
          publish(state.value, 'write')
          return
        }
        // 다른 창의 변경을 보지 못한 동안 쌓인 편집도 덮어쓰지 않는다.
        generation++
        try {
          const latest = (await readSettings())[kind]
          if (latest) {
            revision = latest.revision
            publish(latest.value, 'conflict')
            return
          }
        } catch {
          /* 원본을 확인하지 못하면 이후 쓰기를 차단한다. */
        }
        publish(state.value, 'read')
      }
    })
  }

  return {
    snapshot,
    initialize,
    save,
    apply,
    publish,
    flush: () => writes,
    useValue: () => useSyncExternalStore(subscribe, snapshot),
  }
}

export const theme = preference('mode', 'system')
export const watchList = preference('watch', { favorites: [], groups: [], sort: { key: '', dir: 1 } })

function legacyWatch(): WatchPreferences | null {
  const raw = localStorage.getItem('fomo.watch.v1')
  if (raw === null) return null
  const saved = JSON.parse(raw)
  if (!Array.isArray(saved?.favorites) || !Array.isArray(saved.groups)) throw Error('INVALID_WATCH')
  return { ...saved, sort: saved.sort ?? { key: '', dir: 1 } }
}

function legacyMode(): Mode | null {
  const mode = localStorage.getItem('displayMode')
  if (mode === null || mode === 'system' || mode === 'light' || mode === 'dark') return mode
  throw Error('INVALID_MODE')
}

async function initialize() {
  try {
    const [saved, initial] = await Promise.all([readSettings(), initialMode().catch(() => 'system' as const)])
    theme.publish(initial)
    const imported = await Promise.all([
      theme.initialize(saved.mode, legacyMode),
      watchList.initialize(saved.watch, legacyWatch),
    ])
    if (imported.some(Boolean)) {
      await backupSettings().catch(() => {
        if (!theme.snapshot().error) theme.publish(theme.snapshot().value, 'backup')
      })
    }
  } catch {
    theme.publish(theme.snapshot().value, 'read')
    watchList.publish(watchList.snapshot().value, 'read')
  }
}

let ready: Promise<void> | undefined
export function preparePreferences() {
  return (ready ??= initialize())
}

export function syncPreferences() {
  const sync = async () => {
    await preparePreferences()
    try {
      const saved = await readSettings()
      await Promise.all([theme.apply(saved.mode), watchList.apply(saved.watch)])
    } catch {
      // 이미 읽은 설정은 유지한다. 쓰기 시 변경 번호로 충돌을 확인한다.
    }
  }
  const stop = listenToSettings(sync)
  window.addEventListener('focus', sync)
  return () => {
    window.removeEventListener('focus', sync)
    void stop.then((off) => off())
  }
}

export async function flushPreferences() {
  await Promise.all([theme.flush(), watchList.flush()])
  for (const item of [theme, watchList]) {
    const error = item.snapshot().error
    if (error === 'read' || error === 'write') throw Error('UNSAVED_SETTINGS')
  }
}

export async function backupPreferences() {
  await flushOtherWindows()
  const filename = await backupSettings()
  if (theme.snapshot().error === 'backup') theme.publish(theme.snapshot().value)
  return filename
}
