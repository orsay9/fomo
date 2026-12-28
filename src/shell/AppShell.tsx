import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
} from 'react'
import {
  closeWorkspaceWindow,
  listenToMenu,
  restore,
  save,
  type Action,
  type ViewLocation,
  type SavedTab,
} from '../desktop'
import { backupPreferences, flushPreferences, preparePreferences, syncPreferences, theme } from '../preferences'
import { workspaceWrites } from './workspaceWrites'
import { listenToFlush, reportFlush } from '../desktop'
import { Icon, Modal, TabManager, ManagerButton, useManager, dot } from './Controls'

const Licenses = lazy(() => import('./Licenses'))

interface WorkspaceMenu {
  closeTab?: () => void
  refresh?: () => void
}

interface WorkspaceStatus {
  dirty: boolean
  info: string
  closeNote?: string
}

export interface WorkspaceProps {
  workspaceId: string
  active: boolean
  toolbar: HTMLElement | null
  first: boolean
  menuRef?: Ref<WorkspaceMenu>
  onStatus: (id: string, status: WorkspaceStatus) => void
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
interface Tab extends Partial<WorkspaceStatus> {
  id: string
  title: string
  first?: boolean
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

function ModeButton({ ready }: { ready: boolean }) {
  const { value: mode } = theme.useValue()
  const { name, next } = modes[mode]
  const action = modes[next].name + '로 전환'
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
      className="icon mode"
      id="theme"
      title={name + ' · ' + action}
      aria-label={name + ' · ' + action}
      onMouseDown={(e) => e.preventDefault()}
      disabled={!ready}
      onClick={() => theme.save(next)}
    >
      <Icon name={mode} />
    </button>
  )
}

function BackupPanel({ flush }: { flush: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'done' | 'failed'>()
  async function backup() {
    setBusy(true)
    setResult(undefined)
    try {
      await flush()
      await backupPreferences()
      setResult('done')
    } catch {
      setResult('failed')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="backup-panel">
      <div className="row">
        <h3>
          <Icon name="database" size={16} />
          사용자 데이터
        </h3>
        <button className="return" onClick={backup} disabled={busy}>
          {busy ? '백업 중' : '지금 백업'}
        </button>
      </div>
      <p>관심 종목과 그룹, 화면 모드, 기본 창의 열린 탭을 이 Mac에 백업해요. 최근 백업 3개를 보관해요.</p>
      {result === 'failed' && (
        <p role="alert">백업하지 못했어요. 설정 저장 상태와 디스크 공간을 확인해 주세요.</p>
      )}
      {result === 'done' && <p role="status">백업을 완료했어요.</p>}
      <code>~/Library/Application Support/local.fomo.macos/backups/</code>
    </div>
  )
}

function Wordmark() {
  return (
    <span className="wordmark">
      <span aria-hidden="true">🫧</span> <span>fomo</span>
    </span>
  )
}

function storageMessage(error: unknown) {
  if ((error as { reason?: string })?.reason === 'BACKUP')
    return '이전 버전을 백업할 수 없어 저장을 중단했어요. 디스크 공간과 권한을 확인해 주세요.'
  return (error as { code?: string })?.code === 'UNSUPPORTED_VERSION'
    ? '저장된 탭을 열려면 더 최신 버전의 앱이 필요합니다.'
    : '탭을 저장할 수 없습니다. 저장 공간과 권한을 확인하세요.'
}

export function AppShell({ modules }: { modules: WorkspaceModule[] }) {
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const manager = useManager()
  const moduleMenu = useRef<WorkspaceMenu>(null)
  const limit = 8
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, select] = useState('')
  // 마지막 탭을 닫은 뒤 남는 모듈 선택기는 작업 공간 수에 포함하지 않는다.
  const spaces = tabs.length === 1 && !tabs[0].module ? [] : tabs
  const [sheet, setSheet] = useState<'about' | 'licenses' | 'settings' | null>(null)
  const [ready, setReady] = useState(false)
  const { error: themeError } = theme.useValue()
  useEffect(syncPreferences, [])
  const [storageError, setStorageError] = useState('')
  const [writable, setWritable] = useState(false)
  const hasStorage = modules.some((module) => module.persistent)
  const [writes] = useState(() =>
    workspaceWrites(save, (error) => setStorageError(error === undefined ? '' : storageMessage(error))),
  )

  useEffect(() => {
    let disposed = false
    function start(saved: SavedTab[], error?: string) {
      if (disposed) return
      setReady(true)
      const loaded = saved.flatMap((record) => {
        const module = modules.find((m) => m.id === record.moduleId)
        return module ? [{ ...makeTab(module), title: record.title, view: record.view ?? undefined }] : []
      })
      const initial = loaded.length ? loaded : [{ ...makeTab(modules[0]), first: true }]
      setTabs((existing) => [...initial, ...existing])
      select((id) => id || initial[0].id)
      writes.restore(saved)
      if (error) setStorageError(error)
      else setWritable(hasStorage)
    }
    void preparePreferences().then(async () => {
      if (disposed) return
      try {
        start(hasStorage ? await restore() : [])
      } catch (error) {
        start([], storageMessage(error))
      }
    })
    return () => {
      disposed = true
    }
  }, [modules, hasStorage, writes])

  useEffect(() => {
    if (!writable) return
    const saved = tabs.flatMap(({ module, title, view }) =>
      module?.persistent ? [{ moduleId: module.id, title, view: view ?? null }] : [],
    )
    writes.enqueue(saved)
  }, [tabs, writable, writes])

  async function flush() {
    if (!ready || (hasStorage && !writable)) throw Error('UNSAVED_WORKSPACE')
    await Promise.all([writes.flush(), flushPreferences()])
  }
  const onFlush = useEffectEvent(async (id: string) => {
    const ok = await flush().then(() => true, () => false)
    await reportFlush(id, ok)
  })
  useEffect(() => {
    const stop = listenToFlush((id) => void onFlush(id).catch(() => {}))
    return () => { void stop.then((off) => off()) }
  }, [])

  const onNavigate = useCallback((id: string, view: ViewLocation) => {
    setTabs((current) => {
      const tab = current.find((t) => t.id === id)
      if (!tab || JSON.stringify(tab.view) === JSON.stringify(view)) return current
      return current.map((t) => (t === tab ? { ...tab, view } : t))
    })
  }, [])

  const onStatus = useCallback((id: string, status: WorkspaceStatus) => {
    setTabs((tabs) => tabs.map((tab) => (tab.id === id ? { ...tab, ...status } : tab)))
  }, [])
  function named(module: WorkspaceModule) {
    const titles = new Set(tabs.map((tab) => tab.title))
    let title = module.title
    for (let count = 2; titles.has(title); count++) title = module.title + ' ' + count
    return { ...makeTab(module), title }
  }
  function choose(module: WorkspaceModule) {
    const tab = named(module)
    setTabs(tabs.map((item) => (item.id === active ? tab : item)))
    select(tab.id)
  }

  function close(id: string) {
    const index = tabs.findIndex((tab) => tab.id === id)
    const remaining = tabs.filter((tab) => tab.id !== id)
    if (!remaining.length) {
      manager.show(null)
      remaining.push(makeTab())
    }
    setTabs(remaining)
    if (id === active) select(remaining[Math.min(index, remaining.length - 1)].id)
  }

  function requestClose(id: string) {
    if (tabs.find((t) => t.id === id)?.dirty) manager.ask(id)
    else close(id)
  }
  function handle(action: Action) {
    if (document.querySelector('dialog[open]')) return
    if (action === 'new-tab') {
      if (!tabs.length) return
      if (modules.length === 1 && tabs.length === 1 && !tabs[0].module) return choose(modules[0])
      if (tabs.length >= limit) return manager.show('full')
      const tab = modules.length === 1 ? named(modules[0]) : makeTab()
      setTabs([...tabs, tab])
      select(tab.id)
    } else if (action === 'settings' || action === 'about') setSheet(action)
    else if (action === 'close-tab' && ready && !spaces.length) {
      void closeWorkspaceWindow().catch(() => setStorageError('창을 닫을 수 없습니다.'))
    } else if (spaces.length && !toolbar?.querySelector('[role="combobox"][aria-expanded="true"]')) {
      const menu = moduleMenu.current
      if (action === 'refresh') menu?.refresh?.()
      else if (action === 'close-tab') {
        if (menu?.closeTab) menu.closeTab()
        else manager.ask(active)
      }
    }
  }

  const onMenu = useEffectEvent(handle)
  useEffect(() => {
    const subscription = listenToMenu((action) => onMenu(action))
    return () => {
      void subscription.then((unlisten) => unlisten())
    }
  }, [])
  useLayoutEffect(() => {
    document.querySelector('.space.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return (
    <>
      <header className="mast" data-tauri-drag-region>
        <button
          className="brand"
          aria-label="fomo 정보"
          aria-haspopup="dialog"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => handle('about')}
        >
          <Wordmark />
        </button>
        <div id="spaces" aria-label="작업 공간" data-tauri-drag-region>
          {spaces.map((tab) => (
            <div key={tab.id} className={'space' + (tab.id === active ? ' current' : '')}>
              <button
                aria-label={'작업 공간 ' + tab.title}
                aria-pressed={tab.id === active}
                onClick={() => select(tab.id)}
              >
                {tab.module?.icon ?? <Icon name="blank" />}
                {tab.title}
                {tab.dirty && dot}
              </button>
              <button
                className="icon close"
                title="작업 공간 닫기"
                aria-label={tab.title + ' 닫기'}
                onClick={() => requestClose(tab.id)}
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
        </div>
        <div className="tools" id="space-tools">
          <button
            className="icon"
            title="새 작업 공간 (⌘T)"
            aria-label="새 작업 공간"
            onClick={() => handle('new-tab')}
          >
            <Icon name="plus" />
          </button>
          <ManagerButton
            name="작업 공간"
            count={spaces.length}
            limit={limit}
            open={() => manager.show('list')}
          />
        </div>
        <div id="toolbar" ref={setToolbar} />
        <ModeButton ready={ready} />
      </header>
      <TabManager
        manager={manager}
        name="작업 공간"
        limit={limit}
        current={active}
        select={select}
        remove={close}
        entries={spaces.map((t) => ({
          id: t.id,
          title: t.title,
          icon: t.module?.icon,
          dirty: t.dirty,
          info: t.info ?? '',
          closeNote: t.closeNote,
        }))}
      />
      {(storageError || themeError) && (
        <div className="storage-error" role="alert">
          {storageError ||
            (themeError === 'conflict'
              ? '다른 창에서 저장한 화면 모드를 적용했어요.'
              : themeError === 'backup'
                ? '설정은 이전했지만 백업하지 못했어요. 설정에서 다시 백업해 주세요.'
                : '설정을 저장할 수 없어 변경 사항은 현재 창에만 반영돼요.')}
        </div>
      )}
      {tabs.map(({ id, module, view, first }) => (
        <div key={id} className="workspace" hidden={id !== active}>
          {module ? (
            <module.View
              first={!!first}
              toolbar={id === active ? toolbar : null}
              menuRef={id === active ? moduleMenu : undefined}
              onStatus={onStatus}
              workspaceId={id}
              active={id === active}
              initialView={view}
              onNavigate={onNavigate}
            />
          ) : (
            <div className="center">
              <h2>새 작업 공간</h2>
              {modules.map((item) => (
                <button
                  className="choose"
                  key={item.id}
                  aria-label={item.title + ' 열기'}
                  onClick={() => choose(item)}
                >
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
        <Modal title="fomo 정보" close={() => setSheet(null)}>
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
          <button className="license-entry" onClick={() => setSheet('licenses')}>
            오픈소스 라이선스 <Icon name="right" size={14} />
          </button>
        </Modal>
      )}
      {sheet === 'licenses' && (
        <Modal title="오픈소스 라이선스" className="licenses" close={() => setSheet(null)}>
          <Suspense fallback={<p>라이선스 불러오는 중…</p>}>
            <Licenses back={() => setSheet('about')} />
          </Suspense>
        </Modal>
      )}
      {sheet === 'settings' && (
        <Modal title="설정" className="settings-panel" close={() => setSheet(null)}>
          <h3>
            <Icon name="key" size={16} />
            증권사 연결
          </h3>
          <p>
            앱을 열면 등록한 키로 자동 연결해요. 만료되면 주식 거래 상단의 인증에서 조회 연결을 눌러 주세요.
          </p>
          <BackupPanel flush={flush} />
        </Modal>
      )}
    </>
  )
}
