import { dashboardFixture, sharedRateFixture } from './accounts'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Icon } from '../src/shell/Controls'
import { AppShell } from '../src/shell/AppShell'
import { TradingWorkspace } from '../src/trading/TradingWorkspace'
import { TradingAuthentication } from '../src/trading/Authentication'
import type { TokenSession } from '../src/desktop'
import { prices } from '../src/trading/quotes'
import { instrumentInfo } from '../src/trading/model'
import { searchIndex } from '../src/trading/Market'
import { marketFixture, savedLists } from './market'
import { liveFixture, traceFixture } from './accounts'
import '../src/style.css'

const commands: string[] = []
const calls: { command: string; args: Record<string, unknown> }[] = []
let keyStatus = {
  registered: location.search === '?token-keychain-error' || location.search.startsWith('?token-'),
  revision: 0,
}
let session: TokenSession | null = null
let issue: unknown = null
let attempts = 0
let firstFetched: number | undefined
const accountLog = traceFixture()
function connect(allowIssue: unknown) {
  const first = ++attempts === 1
  issue = null
  try {
    if (allowIssue !== (!session || session.expiresAt <= Date.now())) throw { reason: 'INVALID_COMMAND' }
    if (location.search === '?token-error' && first) throw { code: 'BROKER', reason: 'IP_NOT_ALLOWED' }
    if (location.search === '?token-client') throw { code: 'BROKER', reason: 'INVALID_CLIENT' }
    if (location.search === '?token-password' && first) throw { reason: 'PASSWORD_REQUIRED' }
    if (location.search === '?token-revoked' && !first) {
      session = null
      throw { code: 'BROKER', reason: 'REVOKED_TOKEN' }
    }
    if (!session || session.expiresAt <= Date.now()) {
      session = {
        scope:
          location.search === '?token-without-trade'
            ? 'openapi:read'
            : location.search === '?token-excess'
              ? 'openapi:read openapi:trade extra'
              : 'openapi:read openapi:trade',
        issuedAt: Date.now(),
        expiresAt:
          Date.now() +
          (location.search === '?token-expiry'
            ? 5000
            : location.search === '?token-daily'
              ? 172800000
              : 86400000),
        accountCount: 2,
        stockCount: 1,
      }
    }
    accountLog.login()
  } catch (error) {
    issue = error
    throw error
  }
}
// SQLite 명령을 흉내 내는 테스트 전용 저장소. 기존 WebView 키와 분리한다.
const settingsKey = 'test-user-db'
window.addEventListener('storage', (event) => {
  if (event.key === settingsKey) void emit('settings-changed')
})
mockWindows('main')
mockIPC(
  async (command, payload) => {
    const args = payload as Record<string, unknown>
    commands.push(command)
    if (command === 'market_read') calls.push({ command, args: { query: args.query } })
    if (location.search === '?token-latency') {
      const kind = command === 'market_read' ? (args.query as { kind: string }).kind : command
      const result = await Reflect.get(window, 'latencyProbe')?.(kind)
      if (result !== undefined) return result
    }
    // 인증 명령의 인자는 테스트 기록에도 보관하지 않는다.
    if (command.startsWith('credential_')) {
      if (command === 'credential_startup') {
        if (location.search === '?token-delay')
          await new Promise<void>((resolve) =>
            window.addEventListener('finish-startup', () => resolve(), { once: true }),
          )
        if (keyStatus.registered && !attempts) {
          try {
            connect(true)
          } catch {
            // 시작 실패는 연결 상태에서 확인하고 자동으로 재시도하지 않는다.
          }
        }
        return
      }
      if (command === 'credential_session') {
        if (session && session.expiresAt <= Date.now()) {
          session = null
          issue = { reason: 'EXPIRED_TOKEN' }
        }
        return { registered: keyStatus.registered, session, error: issue }
      }
      const first = commands.filter((name) => name === command).length === 1
      if (location.search === '?token-invalid-window' && first) throw { reason: 'INVALID_WINDOW' }
      if (location.search === '?token-keychain-error' && first) throw { reason: 'KEYCHAIN_ACCESS' }
      if (command === 'credential_status') return keyStatus
      if (args.revision !== keyStatus.revision || location.search === '?token-keychain-changed')
        throw { reason: 'KEYCHAIN_CHANGED' }
      if (command === 'credential_connect') {
        connect(args.allowIssue)
        return keyStatus
      }
      const save = command === 'credential_set'
      if (save) {
        if (!args.clientId || !args.clientSecret || args.replace !== keyStatus.registered)
          throw { reason: 'CREDENTIALS' }
      } else if (command !== 'credential_delete' || !keyStatus.registered) {
        throw { reason: 'INVALID_COMMAND' }
      }
      issue = null
      accountLog.clear()
      keyStatus = { registered: save, revision: keyStatus.revision + 1 }
      session = null
      if (location.search === '?token-cleanup') return { ...keyStatus, traceCleanupFailed: true }
      return keyStatus
    }
    if (
      command.startsWith('order_') ||
      (location.search === '?token-order-demo' &&
        ['market_read', 'account_snapshot', 'market_rates'].includes(command))
    ) {
      if (!session || args.issuedAt !== session.issuedAt) throw { reason: 'EXPIRED_TOKEN' }
      const test = Reflect.get(window, 'onOrder')
      const result = await test?.(command, args)
      if (result !== undefined) return result
      const { simulate } = await import('../src/demo')
      const demoSession = simulate('credential_session', {}) as { session: TokenSession }
      return simulate(command, { ...args, issuedAt: demoSession.session.issuedAt })
    }
    if (command === 'close_workspace_window') return
    if (command === 'account_traces' || command === 'account_trace_response') {
      if (!session || args.issuedAt !== session.issuedAt || session.expiresAt <= Date.now())
        throw { reason: 'EXPIRED_TOKEN' }
      if (command === 'account_trace_response') return accountLog.response(args.id)
      if (args.clear) {
        accountLog.clear()
        await emit('account-traces-changed')
      }
      return { entries: accountLog.read(), failed: location.search === '?token-storage' }
    }
    if (command === 'instrument_catalog') return Object.values(savedLists())
    if (command === 'market_rates') {
      if (!session || session.issuedAt !== args.issuedAt) throw { reason: 'EXPIRED_TOKEN' }
      const n = commands.filter((name) => name === command).length
      if (location.search === '?token-rates-error' && n === 2) throw { reason: 'NETWORK' }
      const { accounts, baseRate, fetchedAt, receivedAt } = liveFixture()
      const { buyRate, sellRate } = accounts[1]
      return {
        baseRate: location.search === '?token-fallback' ? '1400.50123' : baseRate,
        fetchedAt: location.search === '?token-rates-error' ? fetchedAt - 4000 : fetchedAt,
        receivedAt,
        buyRate: location.search === '?token-fallback' ? null : buyRate,
        sellRate: location.search === '?token-fallback' ? null : sellRate,
      }
    }
    if (command === 'market_read') {
      if (!session || session.issuedAt !== args.issuedAt || session.expiresAt <= Date.now())
        throw { reason: 'EXPIRED_TOKEN' }
      const query = args.query as Parameters<typeof marketFixture>[0]
      const data = await marketFixture(query)
      if (location.search === '?token-traces') {
        const q = query.id && '?symbol=' + query.id.symbol + '&market=' + query.id.market
        const path: Record<string, string> = {
          prices: '/prices',
          list: '?market=' + query.market,
          book: '/orderbook' + q,
          detail: '/detail' + q,
          chart: '/charts' + q + '&interval=1d&size=300',
        }
        accountLog.market(path[query.kind], data, !!args.watch, query.instruments)
        await emit('account-traces-changed')
      }
      return data
    }
    if (command === 'account_snapshot') {
      if (!session || args.issuedAt !== session.issuedAt || session.expiresAt <= Date.now())
        throw { reason: 'EXPIRED_TOKEN' }
      const n = commands.filter((c) => c === command).length
      if (location.search === '?token-retry' && n === 2) {
        accountLog.timeout()
        await emit('account-traces-changed')
        throw { code: 'TRANSPORT', reason: 'REQUEST_TIMEOUT' }
      }
      if (typeof args.reuse !== 'boolean') throw { reason: 'INVALID_COMMAND' }
      if (location.search === '?token-cache' && args.reuse && firstFetched !== undefined) {
        return { ...liveFixture(), fetchedAt: firstFetched }
      }
      if ((location.search === '?token-late' && n === 1) || (location.search === '?token-cache' && n === 2))
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-live', () => resolve(), { once: true }),
        )
      const result =
        location.search === '?token-home'
          ? dashboardFixture()
          : location.search === '?token-large'
            ? dashboardFixture(1150)
            : location.search === '?token-shared-rate'
              ? sharedRateFixture()
              : liveFixture()
      if (location.search === '?token-shared-rate' && n === 3) {
        result.accounts[1].buyRate = null
        result.accounts[1].sellRate = null
      }
      if (location.search === '?token-us-sort') {
        const [a, b] = result.accounts
        const sample = b.positions[0]
        a.isOpenapiOrderable = true
        a.buyRate = '1420'
        a.sellRate = '1410'
        b.sellRate = '1390'
        for (const [account, symbol, price] of [
          [a, 'ONE', '100'],
          [b, 'TWO', '101'],
        ] as const)
          account.positions = [
            { ...sample, symbol, name: symbol, quantity: '1', lastPrice: price, marketValue: price },
          ]
      }
      if (location.search === '?token-empty') result.accounts.forEach((a) => (a.positions = []))
      firstFetched ??= result.fetchedAt
      if (location.search === '?token-missing') {
        result.accounts = []
      }
      if (location.search === '?token-layout') {
        const [general, stock] = result.accounts
        stock.positions = [...general.positions, stock.positions[0]]
        general.positions = []
      }
      if (location.search === '?token-rate' && n === 1) {
        result.accounts[1].buyRate = null
        result.accounts[1].sellRate = null
        result.accounts[1].usd.pop()
      }
      if (location.search === '?token-full' && n === 1) {
        for (let i = 0; i < 250; i++) accountLog.record(result)
      }
      if (args.screen !== 'home' && args.screen !== 'accounts') throw { reason: 'INVALID_COMMAND' }
      accountLog.record(result, args.screen)
      if (location.search === '?token-diagnostics') accountLog.failures()
      if (location.search === '?token-status') accountLog.statuses()
      await emit('account-traces-changed')
      return result
    }
    calls.push({ command, args })
    if (command === 'open_external_link') {
      if (sessionStorage.getItem('link-fail')) throw { reason: 'OPEN_FAILED' }
      return
    }
    if (command === 'settings_read' || command === 'settings_save') {
      if (location.search === '?token-newer') throw { code: 'UNSUPPORTED_VERSION' }
      const db = JSON.parse(localStorage.getItem(settingsKey) ?? '{"mode":null,"watch":null}')
      if (command === 'settings_read') return db
      const { kind, value } = args.setting as { kind: string; value: unknown }
      const revision = db[kind]?.revision ?? 0
      if (args.revision !== revision) throw { code: 'SETTINGS_CONFLICT' }
      db[kind] = { revision: revision + 1, value }
      localStorage.setItem(settingsKey, JSON.stringify(db))
      await emit('settings-changed')
      return revision + 1
    }
    if (command === 'settings_prepare_backup') {
      const prepare = Reflect.get(window, 'preparePeers')
      if (prepare && !(await prepare())) throw { reason: 'UNSAVED_SETTINGS' }
      return
    }
    if (command === 'settings_flushed') return
    if (command === 'settings_backup') {
      if (sessionStorage.getItem('backup-fail')) throw { reason: 'BACKUP' }
      return 'test.sqlite3'
    }
    if (command === 'workspace_restore') {
      if (location.search === '?token-newer') throw { code: 'UNSUPPORTED_VERSION' }
      const saved = sessionStorage.getItem('tabs')
      if (saved) return JSON.parse(saved)
      if (
        location.search === '?gate' ||
        location.search === '?token-fresh' ||
        location.search === '?token-order-demo' ||
        location.search === '?token-readonly'
      )
        return []
      // 기존 시세·탭 회귀 시나리오는 종목을 열어 둔 사용자의 저장 화면에서 출발한다.
      return [
        {
          moduleId: 'trading',
          title: '주식 거래',
          view: {
            page: 'stock',
            selected: 'KOSPI:005930',
            stocks: [
              { market: 'KOSPI', symbol: '005930', range: '3m' },
              { market: 'NASDAQ', symbol: 'QQQ', range: '3m' },
            ],
          },
        },
      ]
    }
    if (command === 'workspace_save') {
      if (sessionStorage.getItem('delay-save')) {
        sessionStorage.removeItem('delay-save')
        await new Promise<void>((_, reject) =>
          window.addEventListener('fail-save', () => reject({ code: 'STORAGE_UNAVAILABLE' }), { once: true }),
        )
      }
      if (location.search === '?token-readonly') throw { code: 'STORAGE_UNAVAILABLE' }
      sessionStorage.setItem('tabs', JSON.stringify(args.tabs))
      return
    }
    if (command === 'initial_display_mode' && location.search !== '?token-mode-error') return 'system'
    throw Error(command)
  },
  { shouldMockEvents: true },
)
Object.assign(window, {
  testBatches: async () => {
    const list = Array.from({ length: 15000 }, (_, i) =>
      instrumentInfo({ name: '합성 종목 ' + i, market: 'NASDAQ', symbol: i === 5 ? 'SAMPLE' : 'S' + i }),
    )
    const search = searchIndex(list.map((info) => ({ id: info.key, info })))
    const response = await prices(session!.issuedAt, [...list.slice(0, 101), list[0]], () => false)
    return {
      length: response.size,
      missing: response.get(list[5].key),
      last: response.get(list[100].key)?.price,
      best: search('s14999')[0].info.symbol,
      limit: search('합성종목').length,
    }
  },
  commands,
  removeRegistration: () => {
    session = null
    keyStatus = { registered: false, revision: keyStatus.revision + 1 }
    return emit('credential-changed')
  },
  renewSession: () => {
    if (session) session = { ...session, issuedAt: session.issuedAt + 1 }
    return emit('credential-changed')
  },
  connectionAttempts: () => attempts,
  calls,
  emit,
  menu: (action: string) => emit('shell-action', action),
})

function Counter() {
  const [n, set] = useState(0)
  return <button onClick={() => set(n + 1)}>값 {n}</button>
}

const production = location.search !== '?counter' && location.search !== '?token-modules'
if (!localStorage.getItem('fomo.watch.v1') && location.search !== '?gate') {
  localStorage.setItem(
    'fomo.watch.v1',
    JSON.stringify({
      favorites: ['KOSPI:005930', 'NASDAQ:QQQ', 'KOSPI:069500'],
      groups: [],
    }),
  )
}
if (production) {
  void import('../src/main')
} else {
  const counter = { id: 'counter', title: '카운터', icon: '#', View: Counter }
  const trading = {
    id: 'trading',
    persistent: true,
    title: '주식 거래',
    icon: <Icon name="chart" size={16} />,
    View: TradingWorkspace,
  }
  const modules = location.search === '?counter' ? [counter] : [trading, counter]
  const shell = <AppShell modules={modules} />
  createRoot(document.getElementById('root')!).render(
    modules.includes(trading) ? <TradingAuthentication>{shell}</TradingAuthentication> : shell,
  )
}
