import { useLayoutEffect, useState, useId } from 'react'
import { createPortal } from 'react-dom'
import { Icon, ManagerButton, TabManager } from '../shell/Controls'
import { Search } from './Market'
import { Authentication, useAuthentication } from './Authentication'
import { koreaTime } from './clock'
import { fixedPages, terms } from './terms'
import type { useTradingTabs } from './useTradingTabs'
import { InstrumentsButton } from './Instruments'
import { accountInterval, quoteInterval, listingInterval } from './quotes'
import type { Directory, NamedStock } from './model'
import { StockTabs } from './StockTabs'

function RefreshCountdown({ nextAt, intervalMs, busy }: Pick<Props, 'nextAt' | 'intervalMs' | 'busy'>) {
  const id = useId()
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
    <>
      <button
        className="refresh-countdown"
        aria-label="갱신 주기 안내"
        popoverTarget={id}
        title="갱신 주기 안내"
      >
        <span role="timer" title={paused ? '자동 갱신 대기' : '다음 자동 갱신까지 남은 시간'}>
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
      </button>
      {createPortal(
        <div className="poll-help" id={id} popover="auto">
          <h3>
            <Icon name="history" size={16} />
            자동 갱신
          </h3>
          <dl>
            <dt>현재가 · 호가 · 종목 상세</dt>
            <dd>{quoteInterval / 1000}초</dd>
            <dt>관심 종목 현재가</dt>
            <dd>{quoteInterval / 1000}초</dd>
            <dt>보유 자산</dt>
            <dd>{accountInterval / 1000}초</dd>
            <dt>대표 환율</dt>
            <dd>{accountInterval / 1000}초간 공유</dd>
            <dt>일봉 차트</dt>
            <dd>첫 표시 · 과거 구간 탐색</dd>
            <dt>종목 목록</dt>
            <dd>{listingInterval / 3600000}시간</dd>
          </dl>
          <p>
            조회 연결 시 보고 있는 탭만 갱신해요. 탭으로 돌아오면 바로 조회하고, 완료 후 다시 시간을 셉니다.
          </p>
          <p>홈은 표시할 데이터가 생길 때까지 대기해요.</p>
        </div>,
        document.body,
      )}
    </>
  )
}

interface Props {
  toolbar: HTMLElement | null
  navigation: ReturnType<typeof useTradingTabs>
  catalog: Directory
  items: NamedStock[]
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
  const auth = useAuthentication()
  const { tabs, page, go, manager, remove, move, limit } = navigation
  return (
    <>
      {toolbar &&
        createPortal(
          <>
            <span className="mock">
              {realAccounts
                ? '실계좌 조회'
                : auth.registered
                  ? auth.session?.scope === 'openapi:read'
                    ? '시세 조회'
                    : '미연결'
                  : '모의투자'}
            </span>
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
          <InstrumentsButton data={auth.instruments} />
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
