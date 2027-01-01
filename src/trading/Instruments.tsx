import { onVisibilityChange, windowHidden } from '../visibility'
import { useEffect, useMemo, useRef, useState } from 'react'
import { instrumentCatalog, marketRead } from '../desktop'
import { Icon, Modal } from '../shell/Controls'
import { koreaDateTime } from './clock'
import { instrumentInfo, num, type Directory } from './model'
import { listingInterval, markets, type Listing } from './quotes'

const all = Object.values(markets).flat()
const firstRetry = 10_000
const maxRetry = 300_000
type Lists = Record<string, Listing>
type Progress = Record<string, 'loading' | 'failed' | 'ready'>

// 창당 한 번 로드한다. 다른 창과의 중복 조회는 Rust가 DB의 성공 시각으로 걸러낸다.
export function useInstruments(issuedAt?: number) {
  const [lists, set] = useState<Lists>({})
  const [status, change] = useState<Progress>({})
  const [loaded, ready] = useState(false)
  const manual = useRef<(group: readonly string[]) => void>(() => {})
  useEffect(() => {
    let disposed = false
    void instrumentCatalog()
      .then((rows) => {
        if (!disposed) set(Object.fromEntries(rows.map((list) => [list.market, list])))
      })
      .catch(() => {})
      .finally(() => {
        if (!disposed) ready(true)
      })
    return () => {
      disposed = true
    }
  }, [])
  useEffect(() => {
    change({})
    if (!loaded || issuedAt === undefined) return
    let disposed = false
    const timers = new Map<string, number>()
    const pending = new Set<string>()
    const deadlines = new Map<string, number>()
    const retries = new Map<string, { delay: number; force: boolean }>()
    // 서버의 실제 Retry-After는 Rust가 모든 창에 공통으로 적용한다.
    let limitedUntil = 0
    for (const m of all) deadlines.set(m, lists[m] ? lists[m].fetched_at + listingInterval : 0)
    function schedule(market: string, manual = false) {
      if (manual && limitedUntil > Date.now()) return
      clearTimeout(timers.get(market))
      if (disposed || pending.has(market) || windowHidden()) return
      const delay = Math.max(deadlines.get(market)!, limitedUntil) - Date.now()
      if (!manual && delay > 0) {
        timers.set(
          market,
          window.setTimeout(() => schedule(market), Math.min(delay, listingInterval)),
        )
        return
      }
      pending.add(market)
      const retry = retries.get(market)
      const force = manual || !!retry?.force
      change((s) => ({ ...s, [market]: 'loading' }))
      void marketRead(issuedAt!, 'list', { market, force })
        .then((list) => {
          if (disposed) return
          retries.delete(market)
          deadlines.set(market, list.fetched_at + listingInterval)
          set((s) => ({ ...s, [market]: list }))
          change((s) => ({ ...s, [market]: 'ready' }))
        })
        .catch((error) => {
          if (disposed) return
          const delay = retry ? Math.min(retry.delay * 2, maxRetry) : firstRetry
          const next = Date.now() + delay
          retries.set(market, { delay, force })
          deadlines.set(market, next)
          if (error?.reason === 'RATE_LIMITED') limitedUntil = Math.max(limitedUntil, next)
          change((s) => ({ ...s, [market]: 'failed' }))
        })
        .finally(() => {
          pending.delete(market)
          if (!disposed) schedule(market)
        })
    }
    const resume = () => all.forEach((m) => schedule(m))
    manual.current = (group) => group.forEach((m) => schedule(m, true))
    const unwatch = onVisibilityChange(resume)
    window.addEventListener('online', resume)
    resume()
    return () => {
      disposed = true
      manual.current = () => {}
      unwatch()
      window.removeEventListener('online', resume)
      timers.forEach((id) => clearTimeout(id))
    }
  }, [issuedAt, loaded])
  const directory = useDirectory(lists)
  return {
    directory,
    lists,
    loaded,
    status,
    enabled: issuedAt !== undefined,
    refresh: (group: readonly string[]) => manual.current(group),
  }
}
type Instruments = ReturnType<typeof useInstruments>

function useDirectory(lists: Lists) {
  return useMemo(() => {
    const directory: Directory = Object.create(null)
    for (const list of Object.values(lists))
      for (const entry of list.stocks) {
        const info = instrumentInfo({ ...entry, securityType: entry.security_type })
        directory[info.key] = { id: info.key, info }
      }
    return directory
  }, [lists])
}

export function InstrumentsButton({ data, disconnected }: { data: Instruments; disconnected: () => void }) {
  const [open, show] = useState(false)
  const { lists, loaded, status, enabled, refresh } = data
  return (
    <>
      <button
        className="instruments-button"
        aria-label="종목 데이터"
        title="종목 데이터"
        onClick={() => show(true)}
      >
        <Icon name="database" size={16} />
        종목
      </button>
      {open && (
        <Modal className="instruments-panel" title="종목 데이터" close={() => show(false)}>
          <div className="catalog-summary">
            <Icon name="database" size={21} />
            <div>
              <small>저장된 종목</small>
              <strong>{num(Object.values(lists).reduce((n, l) => n + l.stocks.length, 0))}개</strong>
            </div>
            <span>24시간마다 자동 갱신</span>
          </div>
          {Object.entries(markets).map(([region, group]) => {
            const busy = enabled && group.some((m) => status[m] === 'loading')
            return (
              <div key={region} className="market-group">
                <div className="row">
                  <h3>{region}</h3>
                  <button
                    disabled={busy || !loaded}
                    onClick={() => {
                      if (enabled) refresh(group)
                      else {
                        show(false)
                        disconnected()
                      }
                    }}
                    aria-label={region + ' 종목 갱신'}
                  >
                    <Icon name="refresh" size={14} />
                    {busy ? '갱신 중' : '지금 갱신'}
                  </button>
                </div>
                <div className="market-line headings">
                  <span>거래소</span>
                  <span>종목 수</span>
                  <span>기준일</span>
                  <span>최근 갱신 (KST)</span>
                </div>
                {group.map((m) => {
                  const row = lists[m]
                  return (
                    <div className="market-line" key={m}>
                      <b>{m}</b>
                      <span>{row ? num(row.stocks.length) : '—'}</span>
                      <span>{row ? row.list_date.replaceAll('-', '.') : '—'}</span>
                      <span>{row ? koreaDateTime(row.fetched_at).replace(' KST', '') : '—'}</span>
                    </div>
                  )
                })}
                {enabled && group.some((m) => status[m] === 'failed') && (
                  <p role="alert">
                    {group.filter((m) => status[m] === 'failed').join(' · ')} 갱신 실패 · 저장된 목록을 유지하고
                    자동으로 다시 시도합니다.
                  </p>
                )}
              </div>
            )
          })}
          <small className="market-note">
            <Icon name="info" size={15} />
            {enabled
              ? '기준일은 거래소 현지 영업일이에요. 휴장일에는 바뀌지 않을 수 있어요.'
              : '조회·거래 연결 후 종목 목록을 갱신할 수 있어요.'}
          </small>
        </Modal>
      )}
    </>
  )
}
