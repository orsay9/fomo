import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from '../src/shell/AppShell'
import { TradingWorkspace } from '../src/trading/TradingWorkspace'
import daily from '../fixtures/daily.json'
import examples from '../contracts/m1.jsonl?raw'
import type { Snapshot } from '../src/trading/model'
import '../src/style.css'

const demo: Snapshot = JSON.parse(examples.split('\n')[0]).result
const commands: string[] = []
const calls: { command: string; args: Record<string, unknown> }[] = []
let revision = 1
mockWindows('main')
mockIPC(
  async (command, payload) => {
    const args = payload as Record<string, unknown>
    commands.push(command)
    calls.push({ command, args })
    if (command === 'workspace_restore') {
      if (location.search === '?newer') throw { code: 'UNSUPPORTED_VERSION' }
      return JSON.parse(sessionStorage.getItem('tabs') ?? '[]')
    }
    if (command === 'workspace_save') {
      if (location.search === '?readonly') throw { code: 'STORAGE_UNAVAILABLE' }
      sessionStorage.setItem('tabs', JSON.stringify(args.tabs))
      return
    }
    if (command === 'market_watch' || command === 'market_unwatch') return
    if (command === 'market_chart') {
      if (location.search === '?late' && args.symbol === 'QQQ' && args.range === '3m') {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-chart', () => resolve(), { once: true }),
        )
      }
      const count = { '1m': 21, '3m': 62, '6m': 126, '1y': 250 }[String(args.range)]!
      const offset = Number(args.nextKey)
      const key = String(args.market) + ':' + args.symbol
      const candles = daily.slice(-count).map((row: Record<string, string>) => ({
        date: row.date,
        close: row[key],
      }))
      return {
        candles: candles.slice(offset, offset + 100),
        nextKey: offset + 100 < count ? String(offset + 100) : null,
      }
    }
    if (command === 'initial_display_mode' && location.search !== '?mode-error') return 'system'
    if (command === 'workspace_snapshot' && location.search !== '?error') {
      const snapshot = { ...demo, workspaceId: args.workspaceId, revision }
      if (location.search === '?empty' && commands.filter((name) => name === command).length === 1) {
        return { ...snapshot, instruments: demo.instruments.map((s) => ({ ...s, book: [] })) }
      }
      if (location.search === '?timeout' && commands.filter((name) => name === command).length === 1) {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-first', () => resolve(), { once: true }),
        )
        return { ...snapshot, summary: { ...snapshot.summary, total: '1000' } }
      }
      if (location.search === '?recover') {
        const attempt = commands.filter((name) => name === command).length
        await new Promise<void>((resolve) => {
          window.addEventListener('respond', () => resolve(), { once: true })
        })
        if (attempt === 1) throw Error('INVALID_SNAPSHOT')
      }
      if (location.search === '?fractional-rate') {
        return {
          ...snapshot,
          baseRate: '1400.50',
          summary: { stocks: '17912300', cash: '3090400', total: '21002700' },
        }
      }
      return snapshot
    }
    throw Error(command)
  },
  { shouldMockEvents: true },
)
Object.assign(window, {
  commands,
  calls,
  emit,
  setRevision: (n: number) => {
    revision = n
  },
  menu: (action: string) => emit('shell-action', action),
})

function Counter() {
  const [n, set] = useState(0)
  return <button onClick={() => set(n + 1)}>값 {n}</button>
}

if (location.search === '?counter' || location.search === '?recover') {
  const counter = { id: 'counter', title: '카운터', icon: '#', View: Counter }
  const trading = { id: 'trading', persistent: true, title: '주식 거래', icon: '$', View: TradingWorkspace }
  const modules = location.search === '?counter' ? [counter] : [trading, counter]
  createRoot(document.getElementById('root')!).render(<AppShell modules={modules} />)
} else {
  void import('../src/main')
}
