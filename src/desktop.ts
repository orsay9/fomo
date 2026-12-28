import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { AccountUpdate, Candle, MarketUpdate, RangeCode, Snapshot, Stock } from './trading/model'

export type Action = 'about' | 'settings' | 'new-tab' | 'close-tab' | 'refresh'
export type Mode = 'light' | 'dark' | 'system'
export type WatchGroup = { id: string; name: string; members: string[] }
export type WatchPreferences = {
  favorites: string[]
  groups: WatchGroup[]
  sort: import('./trading/model').Sort
}
export type PreferenceValues = { mode: Mode; watch: WatchPreferences }
export type SavedPreference<T> = { revision: number; value: T } | null
type Settings = { [K in keyof PreferenceValues]: SavedPreference<PreferenceValues[K]> }
export const readSettings = () => invoke<Settings>('settings_read')
export const saveSetting = <K extends keyof PreferenceValues>(
  kind: K,
  value: PreferenceValues[K],
  revision: number,
) => invoke<number>('settings_save', { setting: { kind, value }, revision })
export const listenToSettings = (handle: () => void) => listen('settings-changed', handle)
export const listenToFlush = (handle: (id: string) => void) => listen('settings-flush', handle)
export const reportFlush = (id: string, ok: boolean) => invoke<void>('settings_flushed', { id, ok })
export const flushOtherWindows = () => invoke<void>('settings_prepare_backup')
export const backupSettings = () => invoke<string>('settings_backup')
export const openExternalLink = (url: string) => invoke<void>('open_external_link', { url })

export type ViewLocation = {
  page: string
  selected: string | null
  stocks: { market: string; symbol: string; range: RangeCode }[]
}
export type SavedTab = { moduleId: string; title: string; view?: ViewLocation | null }

function listen<T>(name: string, handle: (value: T) => void) {
  return getCurrentWebviewWindow().listen<T>(name, (event) => handle(event.payload))
}

export const closeWorkspaceWindow = () => invoke<void>('close_workspace_window')
export const listenToWindowHidden = (handle: (hidden: boolean) => void) => listen('workspace-hidden', handle)
export const initialMode = () => invoke<Mode>('initial_display_mode')
export const listenToMenu = (handle: (action: Action) => void) => listen('shell-action', handle)
export const restore = () => invoke<SavedTab[]>('workspace_restore')
export const save = (tabs: SavedTab[]) => invoke<void>('workspace_save', { tabs })

export type CredentialStatus = { registered: boolean; revision: number; traceCleanupFailed?: boolean }
export type TokenSession = {
  scope: string
  issuedAt: number
  expiresAt: number
  accountCount: number | null
  stockCount: number | null
}
type MockSample = import('./trading/trace').MockSample
export const mockTraces = (action: 'seed' | 'append' | 'read' | 'clear', samples: MockSample[] = []) =>
  invoke<MockSample[]>('mock_traces', { action, samples })

export interface AccountTrace {
  id: number
  startedAt: number
  ms: number
  screen: keyof typeof import('./trading/traceScreens').screens
  accountNumber?: string
  path: string
  diagnostic?: { source: 'SERVER' | 'TRANSPORT' | 'APP'; code: string }
  status: number | null
  request: { headers: Record<string, string>; body?: { instruments: { market: string; symbol: string }[] } }
}
export interface TraceResponse {
  headers: Record<string, string>
  body: { result?: unknown; error?: { code?: string; request_id?: string } } | null
}
export const accountTraces = (issuedAt: number, clear = false) =>
  invoke<{ entries: AccountTrace[]; failed: boolean }>('account_traces', { issuedAt, clear })
export const accountTraceResponse = (issuedAt: number, id: number) =>
  invoke<TraceResponse>('account_trace_response', { issuedAt, id })
export const listenToAccountTraces = (handle: () => void) => listen('account-traces-changed', handle)

export type AccountScreen = 'home' | 'accounts'
export const accountSnapshot = (issuedAt: number, reuse: boolean, screen: AccountScreen) =>
  invoke<import('./trading/live').LiveSnapshot>('account_snapshot', { issuedAt, reuse, screen })
export type Connection = {
  registered: boolean | null
  session: TokenSession | null
  error: { reason: string; code?: string } | null
}
export const startConnection = () => invoke<void>('credential_startup')
export const credentialSession = () => invoke<Connection>('credential_session')
export const listenToCredentials = (handle: () => void) => listen('credential-changed', handle)
export const connectReadOnly = (revision: number, allowIssue: boolean) =>
  invoke<CredentialStatus>('credential_connect', { revision, allowIssue })
export const credentialStatus = () => invoke<CredentialStatus>('credential_status')
export const setCredentials = (clientId: string, clientSecret: string, status: CredentialStatus) =>
  invoke<CredentialStatus>('credential_set', {
    clientId,
    clientSecret,
    replace: status.registered,
    revision: status.revision,
  })
export const deleteCredentials = (revision: number) =>
  invoke<CredentialStatus>('credential_delete', { revision })

export const listenToMarket = (handle: (event: MarketUpdate) => void) => listen('market-updated', handle)
export const listenToAccount = (handle: (event: AccountUpdate) => void) => listen('account-updated', handle)
export const snapshot = (workspaceId: string) =>
  invoke<Snapshot>('workspace_snapshot', { workspaceId, accountRef: 'demo-01' })

type Instrument = Pick<Stock, 'market' | 'symbol'>
const instrument = ({ market, symbol }: Instrument) => ({ market, symbol })
export const watch = (workspaceId: string, items: Stock[], active?: Stock) =>
  invoke('market_watch', {
    workspaceId,
    instruments: items.map(instrument),
    activeBook: active ? instrument(active) : null,
  })
export const unwatch = (workspaceId: string) => invoke('market_unwatch', { workspaceId })

export async function chart(item: Instrument, range: RangeCode, signal: AbortSignal) {
  const candles: Candle[] = []
  let nextKey: string | null = null
  do {
    const result: { candles: Candle[]; nextKey: string | null } = await invoke('market_chart', {
      ...instrument(item),
      interval: '1d',
      range,
      nextKey,
    })
    signal.throwIfAborted()
    candles.push(...result.candles)
    nextKey = result.nextKey
  } while (nextKey)
  return candles
}

type Reads = import('./trading/quotes').Reads
export const instrumentCatalog = () => invoke<import('./trading/quotes').Listing[]>('instrument_catalog')
export const marketRead = <K extends keyof Reads>(
  issuedAt: number,
  kind: K,
  params: Reads[K][0],
  watch = false,
) => invoke<Reads[K][1]>('market_read', { issuedAt, watch, query: { kind, ...params } })

export const marketRates = (issuedAt: number) =>
  invoke<import('./trading/quotes').MarketRates>('market_rates', { issuedAt })
