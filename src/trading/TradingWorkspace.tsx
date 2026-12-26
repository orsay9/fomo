import { useCallback, useSyncExternalStore } from 'react'
import type { WorkspaceProps } from '../shell/AppShell'
import { getState, reload, subscribe } from './account'
import { Trading } from './Trading'

export function TradingWorkspace(props: WorkspaceProps) {
  const connect = useCallback(
    (notify: () => void) => subscribe(props.workspaceId, notify),
    [props.workspaceId],
  )
  const { account, status, refresh } = useSyncExternalStore(connect, getState)
  const message =
    status === 'failed'
      ? '모의 계좌를 불러올 수 없습니다.'
      : status === 'delayed'
        ? '모의 시세 조회가 지연되고 있습니다.'
        : status === 'loading'
          ? '모의 계좌를 불러오는 중입니다.'
          : ''
  const retry = status === 'delayed' || status === 'failed'
  if (account)
    return (
      <Trading
        {...props}
        account={account}
        refresh={refresh}
        message={message}
        retry={retry}
        loading={status === 'loading'}
      />
    )
  return (
    <main className="center">
      <div role={retry ? 'alert' : 'status'}>{message}</div>
      {retry && (
        <button className="cta" onClick={reload}>
          다시 시도
        </button>
      )}
    </main>
  )
}
