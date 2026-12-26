import {
  useCallback,
  useEffect,
  useRef,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import {
  initialMode,
  listenToMenu,
  restore,
  save,
  type Action,
  type Mode,
  type ViewLocation,
  type SavedTab,
} from '../desktop'
import { Icon, Sheet } from './Controls'

export interface WorkspaceProps {
  workspaceId: string
  active: boolean
  initialView?: ViewLocation
  onNavigate: (id: string, view: ViewLocation) => void
}

export interface WorkspaceModule {
  id: string
  title: string
  persistent?: boolean
  icon: ReactNode
  View: ComponentType<WorkspaceProps>
}
interface Tab {
  id: string
  title: string
  module?: WorkspaceModule
  view?: ViewLocation
}
const makeTab = (module?: WorkspaceModule): Tab => ({
  id: crypto.randomUUID(),
  title: module?.title ?? '새 탭',
  module,
})

const modes = {
  system: { name: '시스템 자동 모드', next: 'light' },
  light: { name: '화이트 모드', next: 'dark' },
  dark: { name: '다크 모드', next: 'system' },
} as const

function savedMode(): Mode | null {
  const value = localStorage.getItem('displayMode')
  return value === 'dark' || value === 'light' || value === 'system' ? value : null
}

function ModeButton() {
  const [initial, setInitial] = useState<Mode>('system')
  const [choice, setChoice] = useState(savedMode)
  const mode = choice ?? initial
  const { name, next } = modes[mode]
  const action = modes[next].name + '로 전환'
  useEffect(() => {
    void initialMode().then(setInitial, () => setInitial('system'))
    const sync = () => setChoice(savedMode())
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  useLayoutEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [mode])
  return (
    <button
      className="mode"
      title={name + ' · ' + action}
      aria-label={name + ' · ' + action}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        localStorage.setItem('displayMode', next)
        setChoice(next)
      }}
    >
      <Icon name={mode} />
    </button>
  )
}

function Wordmark() {
  return (
    <span className="wordmark">
      <span aria-hidden="true">🫧</span> fomo
    </span>
  )
}

function storageMessage(error: unknown) {
  return (error as { code?: string })?.code === 'UNSUPPORTED_VERSION'
    ? '저장된 탭을 열려면 더 최신 버전의 앱이 필요합니다.'
    : '탭을 저장할 수 없습니다. 저장 공간과 권한을 확인하세요.'
}

export function AppShell({ modules }: { modules: WorkspaceModule[] }) {
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, select] = useState('')
  const [sheet, setSheet] = useState<'about' | 'settings' | null>(null)
  const [storageError, setStorageError] = useState('')
  const [writable, setWritable] = useState(false)
  const hasStorage = modules.some((module) => module.persistent)
  const writes = useRef(Promise.resolve())
  const previous = useRef('')

  useEffect(() => {
    let disposed = false
    function start(saved: SavedTab[], error?: string) {
      if (disposed) return
      const loaded = saved.flatMap((record) => {
        const module = modules.find((m) => m.id === record.moduleId)
        return module ? [{ ...makeTab(module), title: record.title, view: record.view ?? undefined }] : []
      })
      const initial = loaded.length ? loaded : [makeTab(modules[0])]
      setTabs((existing) => [...initial, ...existing])
      select((id) => id || initial[0].id)
      previous.current = JSON.stringify(saved)
      if (error) setStorageError(error)
      else setWritable(hasStorage)
    }
    if (!hasStorage) start([])
    else
      void restore().then(
        (rows) => start(rows),
        (error) => start([], storageMessage(error)),
      )
    return () => {
      disposed = true
    }
  }, [modules, hasStorage])

  useEffect(() => {
    if (!writable) return
    const saved = tabs.flatMap(({ module, title, view }) =>
      module?.persistent ? [{ moduleId: module.id, title, view: view ?? null }] : [],
    )
    const key = JSON.stringify(saved)
    if (previous.current === key) return
    previous.current = key
    // 순서대로 기록해 늦게 끝난 이전 화면이 마지막 위치를 덮어쓰지 않게 한다.
    writes.current = writes.current
      .then(() => save(saved))
      .then(
        () => setStorageError(''),
        (error) => setStorageError(storageMessage(error)),
      )
  }, [tabs, writable])

  const onNavigate = useCallback((id: string, view: ViewLocation) => {
    setTabs((current) => current.map((tab) => (tab.id === id ? { ...tab, view } : tab)))
  }, [])

  function choose(module: WorkspaceModule) {
    const titles = new Set(tabs.map((tab) => tab.title))
    let title = module.title
    for (let count = 2; titles.has(title); count++) title = module.title + ' ' + count
    setTabs(tabs.map((tab) => (tab.id === active && !tab.module ? { ...tab, module, title } : tab)))
  }

  function close(id: string) {
    const index = tabs.findIndex((tab) => tab.id === id)
    const remaining = tabs.filter((tab) => tab.id !== id)
    if (!remaining.length) remaining.push(makeTab())
    setTabs(remaining)
    if (id === active) select(remaining[Math.min(index, remaining.length - 1)].id)
  }

  function handle(action: Action) {
    if (document.querySelector('dialog[open]')) return
    if (action === 'new-tab') {
      const tab = makeTab()
      setTabs([...tabs, tab])
      select(tab.id)
    } else if (action === 'close-tab' && active) close(active)
    else if (action === 'settings' || action === 'about') setSheet(action)
  }

  const onMenu = useEffectEvent(handle)
  useEffect(() => {
    const subscription = listenToMenu((action) => onMenu(action))
    return () => {
      void subscription.then((unlisten) => unlisten())
    }
  }, [])
  useLayoutEffect(() => {
    document.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return (
    <>
      <header className="top" data-tauri-drag-region>
        <button
          aria-label="fomo 정보"
          aria-haspopup="dialog"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => handle('about')}
        >
          <Wordmark />
        </button>
        <nav aria-label="작업 공간" className="tabs" data-tauri-drag-region>
          {tabs.map((tab) => (
            <div key={tab.id} className={'tab' + (tab.id === active ? ' active' : '')}>
              <button
                aria-label={'작업 공간 ' + tab.title}
                aria-pressed={tab.id === active}
                onClick={() => select(tab.id)}
              >
                {tab.module?.icon ?? <Icon name="blank" />}
                {tab.title}
              </button>
              <button title="탭 닫기" aria-label={tab.title + ' 닫기'} onClick={() => close(tab.id)}>
                <Icon name="close" />
              </button>
            </div>
          ))}
        </nav>
        <ModeButton />
        <button title="새 작업 공간 (⌘T)" aria-label="새 탭" onClick={() => handle('new-tab')}>
          <Icon name="plus" />
        </button>
      </header>
      {storageError && (
        <div className="storage-error" role="alert">
          {storageError}
        </div>
      )}
      {tabs.map(({ id, module, view }) => (
        <div key={id} className="workspace" hidden={id !== active}>
          {module ? (
            <module.View workspaceId={id} active={id === active} initialView={view} onNavigate={onNavigate} />
          ) : (
            <div className="center">
              <h2>새 작업 공간</h2>
              {modules.map((item) => (
                <button className="choose" key={item.id} aria-label={item.title} onClick={() => choose(item)}>
                  {item.icon}
                  {item.title}
                  <span aria-hidden="true">›</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {sheet === 'about' && (
        <Sheet title="fomo 정보" close={() => setSheet(null)}>
          <div className="about" lang="en">
            <h1>
              <Wordmark />
            </h1>
            <h2>Freedom of Missing Out.</h2>
            <p>A local-first, extensible personal finance platform for macOS.</p>
            <i>You don’t have to catch every opportunity.</i>
            <div>
              {['Tauri', 'React', 'TypeScript', 'Rust', 'SQLite', 'Keychain'].map((t) => (
                <code key={t}>{t}</code>
              ))}
            </div>
          </div>
        </Sheet>
      )}
      {sheet === 'settings' && (
        <Sheet title="설정" close={() => setSheet(null)}>
          <h2>증권사 연결</h2>
          <p>모의 계좌 · 외부 연결 없음</p>
        </Sheet>
      )}
    </>
  )
}
