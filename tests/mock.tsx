import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from '../src/shell/AppShell'
import { TradingWorkspace } from '../src/trading/TradingWorkspace'
import demo from '../fixtures/workspace.json'
import '../src/style.css'

const commands: string[] = []
mockWindows('main')
mockIPC(
  async (command) => {
    commands.push(command)
    if (command === 'initial_display_mode' && location.search !== '?mode-error') return 'system'
    if (command === 'workspace_snapshot' && location.search !== '?error') {
      if (location.search === '?recover') {
        const attempt = commands.filter((name) => name === command).length
        await new Promise<void>((resolve) => {
          window.addEventListener('respond', () => resolve(), { once: true })
        })
        if (attempt === 1) throw Error('INVALID_SNAPSHOT')
      }
      if (location.search === '?fractional-rate') {
        return {
          ...demo,
          baseRate: '1400.50',
          summary: { stocks: '17912300', cash: '3090400', total: '21002700' },
        }
      }
      return { ...demo, summary: { stocks: '17909600', cash: '3090400', total: '21000000' } }
    }
    throw Error(command)
  },
  { shouldMockEvents: true },
)
Object.assign(window, { commands, menu: (action: string) => emit('shell-action', action) })

function Counter() {
  const [n, set] = useState(0)
  return <button onClick={() => set(n + 1)}>값 {n}</button>
}

if (location.search === '?counter' || location.search === '?recover') {
  const counter = { id: 'counter', title: '카운터', icon: '#', View: Counter }
  const trading = { id: 'trading', title: '주식 거래', icon: '$', View: TradingWorkspace }
  const modules = location.search === '?counter' ? [counter] : [trading, counter]
  createRoot(document.getElementById('root')!).render(<AppShell modules={modules} />)
} else {
  void import('../src/main')
}
