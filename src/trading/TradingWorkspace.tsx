import { useSyncExternalStore } from 'react'
import { snapshot } from '../desktop'
import { Trading } from './Trading'
import type { Snapshot } from './model'

type AccountState =
  | { status: 'idle' | 'loading' | 'failed' }
  | { status: 'ready'; account: Snapshot }

// M0은 창마다 WebView가 하나다. 마지막 거래 탭을 닫아도 창의 조회 결과는 유지한다.
let state: AccountState = { status: 'idle' }
const listeners = new Set<() => void>()

function publish(next: AccountState) {
  state = next
  for (const notify of listeners) notify()
}

function load() {
  if (state.status !== 'idle' && state.status !== 'failed') return
  publish({ status: 'loading' })
  void snapshot().then(
    (account) => publish({ status: 'ready', account }),
    () => publish({ status: 'failed' }),
  )
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  if (state.status === 'idle') load()
  return () => {
    listeners.delete(notify)
  }
}

export function TradingWorkspace() {
  const current = useSyncExternalStore(subscribe, () => state)
  if (current.status === 'ready') return <Trading account={current.account} />
  if (current.status === 'failed') {
    return (
      <main className="center">
        <div role="alert">모의 계좌를 불러올 수 없습니다.</div>
        <button className="cta" onClick={load}>
          다시 시도
        </button>
      </main>
    )
  }
  return (
    <main className="center">
      <div role="status">모의 계좌를 불러오는 중입니다.</div>
    </main>
  )
}
