import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { Snapshot } from './trading/model'

export type Action = 'about' | 'settings' | 'new-tab' | 'close-tab'
export type Mode = 'light' | 'dark' | 'system'

export const snapshot = () => invoke<Snapshot>('workspace_snapshot')
export const initialMode = () => invoke<Mode>('initial_display_mode')
export const listenToMenu = (handle: (action: Action) => void) =>
  getCurrentWebviewWindow().listen<Action>('shell-action', (event) => handle(event.payload))
