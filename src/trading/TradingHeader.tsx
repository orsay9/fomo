import { useLayoutEffect, useState, useId } from 'react'
import { createPortal } from 'react-dom'
import { Icon, ManagerButton, TabManager } from '../shell/Controls'
import { Search } from './Market'
import { Authentication, useAuthentication } from './Authentication'
import { resumeMinutes } from './dailyHistory'
import { koreaTime } from './clock'
import { fixedPages, terms } from './terms'
import type { useTradingTabs } from './useTradingTabs'
import { InstrumentsButton } from './Instruments'
import { accountInterval, stockInterval, watchInterval, listingInterval } from './quotes'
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
            <dd>{stockInterval / 1000}초</dd>
            <dt>관심 종목 현재가</dt>
            <dd>{watchInterval / 1000}초</dd>
            <dt>
              {fixedPages.home.title} · {fixedPages.accounts.title}
            </dt>
            <dd>{accountInterval / 1000}초</dd>
            <dt>대표 환율</dt>
            <dd>{accountInterval / 1000}초간 공유</dd>
            <dt>당일 진행 중 주문</dt>
            <dd>내역 탭에서 30초</dd>
            <dt>기간별 주문내역</dt>
            <dd>직접 새로고침</dd>
            <dt>일봉 차트</dt>
            <dd>첫 표시 · 과거 구간 탐색</dd>
            <dt>종목 목록</dt>
            <dd>{listingInterval / 3600000}시간</dd>
          </dl>
          <p>
            보고 있는 탭만 갱신하고 조회가 끝나면 다시 시간을 셉니다. 일봉은 새로고침, {resumeMinutes}분 이상
            지난 뒤 복귀, 현지 날짜 변경 때도 갱신해요. 평일 개장 시각에는 미국은 당일 봉이 있어도, 한국은
            없을 때 다시 확인해요.
          </p>
        </div>,
        document.body,
      )}
    </>
  )
}

interface Props {
  draft?: (id: string) => boolean
  toolbar: HTMLElement | null
  navigation: ReturnType<typeof useTradingTabs>
  catalog: Directory
  items: NamedStock[]
  busy: boolean
  failed: boolean
  timestampFailed?: boolean
  received?: number
  intervalMs: number
  nextAt?: number
  reload: () => void
}

export function TradingHeader({
  draft,
  toolbar,
  navigation,
  catalog,
  items,
  busy,
  failed,
  timestampFailed = failed,
  received,
  intervalMs,
  nextAt,
  reload,
}: Props) {
  const auth = useAuthentication()
  const { tabs, page, go, manager, remove, move, limit } = navigation
  return (
    <>
      {toolbar && createPortal(<Search items={items} go={go} />, toolbar)}
      <nav aria-label="주식 거래 화면">
        <div className="fixed-tabs">
          {Object.entries(fixedPages).map(([key, { title, icon }]) => (
            <button
              className="tab"
              key={key}
              data-id={key}
              aria-pressed={page === key}
              onClick={() => go(key)}
            >
              <Icon name={icon} />
              {title}
            </button>
          ))}
        </div>

        <StockTabs
          tabs={tabs}
          page={page}
          catalog={catalog}
          select={go}
          close={(t) => remove(t.id)}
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
          <InstrumentsButton data={auth.instruments} disconnected={auth.disconnected} />
          <Authentication />
          <span className="tool-divider" aria-hidden="true" />
          <div className={'refresh' + (timestampFailed ? ' retry' : '')}>
            <small
              title={navigation.tab ? '현재가 마지막 조회 시각 · 한국 시간' : '마지막 갱신 시각 · 한국 시간'}
            >
              {received === undefined ? '‒‒:‒‒:‒‒' : koreaTime(received)} KST
            </small>
            <RefreshCountdown nextAt={nextAt} intervalMs={intervalMs} busy={busy} />
            <button
              data-action="refresh"
              aria-label={failed ? '다시 시도' : '새로고침'}
              title="현재 탭 새로고침 (⌘R)"
              aria-busy={busy}
              disabled={busy}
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
          closeNote: draft?.(t.id) ? '작성 중인 주문 초안이 삭제됩니다.' : undefined,
        }))}
      />
    </>
  )
}
