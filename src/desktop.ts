import { invoke as nativeInvoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { RangeCode } from './trading/model'
import type { Account, Capacity, Input, Order, Orders, Query, Review, Side } from './trading/orders/model'
import type { Id } from './trading/quotes'

export const tradingScope = 'openapi:read openapi:trade'
export const demoMode = import.meta.env.MODE === 'demo'
function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (import.meta.env.MODE === 'demo' && /^(credential_|order_|account_|market_|instrument_)/.test(command)) {
    return import('./demo').then(({ simulate }) => simulate(command, args ?? {}) as T)
  }
  return nativeInvoke<T>(command, args)
}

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
export const connectBroker = (revision: number, allowIssue: boolean) =>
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

export const canRead = (session: TokenSession | null) => session?.scope === tradingScope
export const orderAccounts = (issuedAt: number) => invoke<Account[]>('order_accounts', { issuedAt })
export const orderCapacity = (issuedAt: number, accountRef: string, instrument: Id, side: Side) =>
  invoke<Capacity>('order_capacity', { issuedAt, accountRef, instrument, side })
export const checkOrder = (issuedAt: number, accountRef: string, input: Input) =>
  invoke<Review>('order_check', { issuedAt, accountRef, input })
export const listOrders = (issuedAt: number, accountRef: string, query: Query) =>
  invoke<Orders>('order_list', { issuedAt, accountRef, query })
export const orderDetail = (issuedAt: number, accountRef: string, orderId: string) =>
  invoke<Order>('order_detail', { issuedAt, accountRef, orderId })
