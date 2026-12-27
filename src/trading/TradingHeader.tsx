import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon, ManagerButton, TabManager } from '../shell/Controls'
import { Search } from './Market'
import { Authentication } from './Authentication'
import { koreaTime } from './clock'
import { fixedPages, terms } from './terms'
import type { useTradingTabs } from './useTradingTabs'
import type { Catalog, Security } from './model'
import { StockTabs } from './StockTabs'

function RefreshCountdown({ nextAt, intervalMs, busy }: Pick<Props, 'nextAt' | 'intervalMs' | 'busy'>) {
  const [now, tick] = useState(Date.now)
  useLayoutEffect(() => {
    if (nextAt === undefined) return
    let timer: number
    const update = () => {
      const time = Date.now()
      tick(time)
      const left = nextAt - time
      if (left > 0) timer = window.setTimeout(update, left % 1000 || 1000)
    }
    update()
    return () => clearTimeout(timer)
  }, [nextAt])
  const period = Math.ceil(intervalMs / 1000)
  const seconds = Math.min(period, Math.max(0, Math.ceil(((nextAt ?? now) - now) / 1000)))
  const paused = nextAt === undefined && !busy
  return (
    <span
      className="refresh-countdown"
      role="timer"
      title={paused ? '자동 갱신 대기' : '다음 자동 갱신까지 남은 시간'}
    >
      {seconds ? (
        <>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" opacity="0.18" />
            <circle
              cx="8"
              cy="8"
              r="6"
              transform="rotate(-90 8 8)"
              pathLength={period}
              strokeDasharray={seconds + ' ' + period}
              strokeLinecap="round"
            />
          </svg>
          {seconds}s
        </>
      ) : paused ? (
        '—'
      ) : (
        '갱신 중'
      )}
    </span>
  )
}

interface Props {
  toolbar: HTMLElement | null
  navigation: ReturnType<typeof useTradingTabs>
  catalog: Catalog
  items: Security[]
  realAccounts: boolean
  busy: boolean
  locked: boolean
  failed: boolean
  received?: number
  intervalMs: number
  nextAt?: number
  reload: () => void
}

export function TradingHeader({
  toolbar,
  navigation,
  catalog,
  items,
  realAccounts,
  busy,
  locked,
  failed,
  received,
  intervalMs,
  nextAt,
  reload,
}: Props) {
  const { tabs, page, go, manager, remove, move, limit } = navigation
  return (
    <>
      {toolbar &&
        createPortal(
          <>
            <span className="mock">{realAccounts ? '실계좌 조회' : '모의투자'}</span>
            <Search items={items} go={go} />
          </>,
          toolbar,
        )}
      <nav aria-label="주식 거래 화면">
        {Object.entries(fixedPages).map(([key, { title, icon }]) => (
          <button className="tab" key={key} data-id={key} aria-pressed={page === key} onClick={() => go(key)}>
            <Icon name={icon} />
            {title}
          </button>
        ))}

        <StockTabs
          tabs={tabs}
          page={page}
          catalog={catalog}
          select={go}
          close={(t) => (t.dirty ? manager.ask(t.id) : remove(t.id))}
          move={move}
        />
        <div className="trading-tools">
          <ManagerButton
            name={terms.stockTab}
            limit={limit}
            count={tabs.length}
            open={() => manager.show('list')}
          />
          <span className="tool-divider" aria-hidden="true" />
          <Authentication />
          <span className="tool-divider" aria-hidden="true" />
          <div className={'refresh' + (failed ? ' retry' : '')}>
            <small title="마지막 갱신 시각 · 한국 시간">
              {received === undefined ? '‒‒:‒‒:‒‒' : koreaTime(received)} KST
            </small>
            <RefreshCountdown nextAt={nextAt} intervalMs={intervalMs} busy={busy} />
            <button
              data-action="refresh"
              aria-label={failed ? '다시 시도' : '새로고침'}
              title="현재 탭 새로고침 (⌘R)"
              aria-busy={busy}
              disabled={busy || locked}
              onClick={reload}
            >
              <Icon name="refresh" />
              {failed ? '다시 시도' : ''}
            </button>
          </div>
        </div>
      </nav>
      <TabManager
        manager={manager}
        name={terms.stockTab}
        current={page}
        limit={limit}
        select={go}
        remove={remove}
        entries={tabs.map((t) => ({
          id: t.id,
          title: catalog[t.id].info.name,
          info: catalog[t.id].info.listing,
          dirty: t.dirty,
        }))}
      />
    </>
  )
}
