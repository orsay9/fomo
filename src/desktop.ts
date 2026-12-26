import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { AccountUpdate, Candle, MarketUpdate, RangeCode, Snapshot, Stock } from './trading/model'

export type Action = 'about' | 'settings' | 'new-tab' | 'close-tab' | 'refresh'
export type Mode = 'light' | 'dark' | 'system'
export type ViewLocation = {
  page: string
  selected: string | null
  stocks: { market: string; symbol: string; range: RangeCode }[]
}
export type SavedTab = { moduleId: string; title: string; view?: ViewLocation | null }

function listen<T>(name: string, handle: (value: T) => void) {
  return getCurrentWebviewWindow().listen<T>(name, (event) => handle(event.payload))
}

export const initialMode = () => invoke<Mode>('initial_display_mode')
export const listenToMenu = (handle: (action: Action) => void) => listen('shell-action', handle)
export const restore = () => invoke<SavedTab[]>('workspace_restore')
export const save = (tabs: SavedTab[]) => invoke<void>('workspace_save', { tabs })

export type CredentialStatus = { registered: boolean; revision: number }
export type TokenSession = {
  scope: string
  issuedAt: number
  expiresAt: number
  accountCount: number | null
  stockCount: number | null
}
export const credentialSession = () => invoke<TokenSession | null>('credential_session')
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
