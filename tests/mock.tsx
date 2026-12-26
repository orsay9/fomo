import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from '../src/shell/AppShell'
import { TradingWorkspace } from '../src/trading/TradingWorkspace'
import { marketRules } from '../src/trading/ticket'
import { reload } from '../src/trading/account'
import daily from '../fixtures/daily.json'
import examples from '../contracts/m1.jsonl?raw'
import type { Snapshot } from '../src/trading/model'
import type { TokenSession } from '../src/desktop'
import '../src/style.css'

const demo: Snapshot = JSON.parse(examples.split('\n')[0]).result
const commands: string[] = []
const calls: { command: string; args: Record<string, unknown> }[] = []
let revision = 1
let keyStatus = {
  registered: location.search === '?keychain-error' || location.search.startsWith('?token-'),
  revision: 0,
}
let session: TokenSession | null = null
mockWindows('main')
mockIPC(
  async (command, payload) => {
    const args = payload as Record<string, unknown>
    commands.push(command)
    // 인증 명령의 인자는 테스트 기록에도 보관하지 않는다.
    if (command.startsWith('credential_')) {
      if (command === 'credential_session') return session
      const first = commands.filter((name) => name === command).length === 1
      if (location.search === '?invalid-window' && first) throw { reason: 'INVALID_WINDOW' }
      if (location.search === '?keychain-error' && first) throw { reason: 'KEYCHAIN_ACCESS' }
      if (command === 'credential_status') return keyStatus
      if (args.revision !== keyStatus.revision || location.search === '?keychain-changed')
        throw { reason: 'KEYCHAIN_CHANGED' }
      if (command === 'credential_connect') {
        if (args.allowIssue !== (!session || session.expiresAt <= Date.now()))
          throw { reason: 'INVALID_COMMAND' }
        if (location.search === '?token-error' && first) throw { code: 'BROKER', reason: 'IP_NOT_ALLOWED' }
        if (location.search === '?token-client') throw { code: 'BROKER', reason: 'INVALID_CLIENT' }
        if (location.search === '?token-password' && first) throw { reason: 'PASSWORD_REQUIRED' }
        if (location.search === '?token-revoked' && !first) {
          session = null
          throw { code: 'BROKER', reason: 'REVOKED_TOKEN' }
        }
        if (!session || session.expiresAt <= Date.now()) {
          session = {
            scope: location.search === '?token-trade' ? 'openapi:read openapi:trade' : 'openapi:read',
            issuedAt: Date.now(),
            expiresAt: Date.now() + (location.search === '?token-expiry' ? 5000 : 86400000),
            accountCount: 2,
            stockCount: 1,
          }
        }
        return keyStatus
      }
      const save = command === 'credential_set'
      if (save) {
        if (!args.clientId || !args.clientSecret || args.replace !== keyStatus.registered)
          throw { reason: 'CREDENTIALS' }
      } else if (command !== 'credential_delete' || !keyStatus.registered) {
        throw { reason: 'INVALID_COMMAND' }
      }
      keyStatus = { registered: save, revision: keyStatus.revision + 1 }
      session = null
      return keyStatus
    }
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
      if (location.search === '?chart-error' && commands.filter((name) => name === command).length === 2)
        throw Error('CHART_UNAVAILABLE')
      if (location.search === '?late' && args.symbol === 'QQQ' && args.range === '3m') {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-chart', () => resolve(), { once: true }),
        )
      }
      const count = { '1m': 21, '3m': 62, '6m': 126, '1y': 250 }[String(args.range)]!
      const offset = Number(args.nextKey)
      const key = String(args.market) + ':' + args.symbol
      const candles = daily[key as keyof typeof daily].slice(-count)
      return {
        candles: candles.slice(offset, offset + 100),
        nextKey: offset + 100 < count ? String(offset + 100) : null,
      }
    }
    if (command === 'initial_display_mode' && location.search !== '?mode-error') return 'system'
    if (command === 'workspace_snapshot' && location.search !== '?error') {
      const snapshot = { ...structuredClone(demo), workspaceId: args.workspaceId, revision }
      const attempt = commands.filter((name) => name === command).length
      if (location.search === '?fx-sequence') snapshot.portfolios[0].accountSequence = 10
      if (location.search === '?fx-failed' && attempt === 1) {
        snapshot.portfolios[0].buyRate = null
        snapshot.portfolios[0].sellRate = null
      }
      if (location.search === '?fx-cash') {
        snapshot.portfolios[0].deposits[0] = ['0', '74.9134']
        snapshot.portfolios[0].deposits[1] = ['-100', '-283.3072']
        snapshot.portfolios[1].deposits[0] = ['0', '-0.0034']
      }
      if (location.search === '?fx-mixed' || location.search === '?fx-unavailable') {
        snapshot.portfolios.forEach((a, i) => {
          if (i === 0 || location.search === '?fx-unavailable') {
            a.isOpenapiOrderable = false
            a.buyRate = null
            a.sellRate = null
          }
        })
      }
      if (location.search === '?manual' && attempt === 2) {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-refresh', () => resolve(), { once: true }),
        )
        return { ...snapshot, dataAt: '2026-12-23T15:21:24+09:00' }
      }
      if (location.search === '?refresh-error' && attempt === 2) throw Error('INVALID_SNAPSHOT')
      if (location.search === '?shallow')
        return {
          ...snapshot,
          instruments: demo.instruments.map((s) => ({ ...s, book: s.book?.slice(9, 12) })),
        }
      if (location.search === '?empty' && attempt === 1) {
        return { ...snapshot, instruments: demo.instruments.map((s) => ({ ...s, book: [] })) }
      }
      if (location.search === '?timeout' && attempt === 1) {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-first', () => resolve(), { once: true }),
        )
        return {
          ...snapshot,
          instruments: demo.instruments.map((i) => ({ ...i, price: '1000' })),
          summary: { ...snapshot.summary, total: '1000' },
        }
      }
      if (location.search === '?recover') {
        await new Promise<void>((resolve) => {
          window.addEventListener('respond', () => resolve(), { once: true })
        })
        if (attempt === 1) throw Error('INVALID_SNAPSHOT')
      }
      if (location.search === '?hts' && attempt > 1) {
        if (attempt === 2) shiftQQQ()
        return { ...snapshot, instruments: demo.instruments.map((i) => ({ ...i })) }
      }
      return snapshot
    }
    throw Error(command)
  },
  { shouldMockEvents: true },
)
Object.assign(window, {
  removeBids: () => {
    const s = demo.instruments.find((i) => i.symbol === 'QQQ')!
    s.book = s.book?.filter((l) => l.side === 'ASK')
    reload()
  },
  changeOffset: (bps: number) => {
    marketRules.usOffsetBps = bps
    reload()
  },
  commands,
  calls,
  emit,
  setRevision: (n: number) => {
    revision = n
  },
  menu: (action: string) => emit('shell-action', action),
})

function shiftQQQ() {
  const s = demo.instruments.find((i) => i.symbol === 'QQQ')!
  s.price = '540.01'
  s.change = '-3.39'
  s.book = s.book?.map((l) => ({ ...l, price: (Number(l.price) + 0.01).toFixed(2) }))
}
function Counter() {
  const [n, set] = useState(0)
  return <button onClick={() => set(n + 1)}>값 {n}</button>
}

if (['?counter', '?recover', '?modules'].includes(location.search)) {
  const counter = { id: 'counter', title: '카운터', icon: '#', View: Counter }
  const trading = { id: 'trading', persistent: true, title: '주식 거래', icon: '$', View: TradingWorkspace }
  const modules = location.search === '?counter' ? [counter] : [trading, counter]
  createRoot(document.getElementById('root')!).render(<AppShell modules={modules} />)
} else {
  void import('../src/main')
}
