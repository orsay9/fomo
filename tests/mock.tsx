import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from '../src/shell/AppShell'
import demo from '../fixtures/workspace.json'
import '../src/style.css'

const commands: string[] = []
mockWindows('main')
mockIPC(
  (command) => {
    commands.push(command)
    if (command === 'initial_display_mode') return 'system'
    if (command === 'workspace_snapshot' && location.search !== '?error') {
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

if (location.search === '?counter') {
  createRoot(document.getElementById('root')!).render(
    <AppShell
      initialMode="system"
      modules={[{ id: 'counter', title: '카운터', icon: '#', View: Counter }]}
    />,
  )
} else {
  void import('../src/main')
}
