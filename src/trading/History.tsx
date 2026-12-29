import { useEffect, useRef, useState } from 'react'
import { accountTraces, accountTraceResponse, listenToAccountTraces, type TraceResponse } from '../desktop'
import { Icon, Modal } from '../shell/Controls'
import { formatAccountNumber } from './model'
import { screens } from './traceScreens'
import { statusGroup, statusLabel } from './httpStatus'
import { accountEntry, type DisplayTrace } from './trace'

function TraceCopy({ entry, raw }: { entry: DisplayTrace; raw?: string }) {
  const [confirm, ask] = useState(false)
  const [notice, setNotice] = useState('')
  const [manual, setManual] = useState('')
  async function copy(text: string, label: string) {
    ask(false)
    setManual('')
    try {
      await navigator.clipboard.writeText(text)
      setNotice(label + ' 복사됨')
    } catch {
      setNotice('⌘C로 복사하세요')
      setManual(text)
    }
  }
  function diagnostic() {
    const { screen, method, status, ms } = entry
    const error = entry.diagnostic
    const diagnostic = error && { source: error.source, code: error.code }
    return JSON.stringify({ screen, method, status, ms, diagnostic }, null, 2)
  }
  return (
    <div className="trace-copy">
      <div className="trace-actions">
        <button onClick={() => copy(diagnostic(), '진단 정보')}>
          <Icon name="copy" size={15} />
          진단 정보 복사
        </button>
        <button
          disabled={!raw}
          onClick={() => {
            setManual('')
            setNotice('')
            ask(true)
          }}
        >
          원문 복사
        </button>
        <span role="status">{notice}</span>
      </div>
      {confirm && raw && (
        <div className="trace-warning" role="alert">
          계좌번호와 잔고가 포함될 수 있어요. 클립보드에 원문을 복사할까요?
          <button onClick={() => ask(false)}>취소</button>
          <button onClick={() => copy(raw, '원문')}>원문 복사 확인</button>
        </div>
      )}
      {manual && (
        <textarea aria-label="직접 복사할 내용" readOnly value={manual} ref={(el) => el?.select()} />
      )}
    </div>
  )
}

const sources = { SERVER: '서버', TRANSPORT: '통신', APP: '앱' }

function Payload({ entry: t, issuedAt }: { entry: DisplayTrace; issuedAt?: number }) {
  const [response, set] = useState<TraceResponse | null>()
  const id = t.id
  useEffect(() => {
    if (issuedAt === undefined) return
    let disposed = false
    void accountTraceResponse(issuedAt, id).then(
      (body) => {
        if (!disposed) set(body)
      },
      () => {
        if (!disposed) set(null)
      },
    )
    return () => {
      disposed = true
    }
  }, [id, issuedAt])
  const diagnostic = t.diagnostic
  const group = statusGroup(t.status)
  const clientError = diagnostic?.source === 'SERVER' && group === '4xx'
  const legacy = !diagnostic && (t.status !== 200 || !!response?.body?.error)
  const copyEntry = legacy ? { ...t, legacyClassification: true } : t
  return (
    <div className="trace-view">
      <div className="row">
        <code>
          {t.method} {t.path}
        </code>
      </div>
      <TraceCopy entry={t} raw={response ? JSON.stringify({ ...copyEntry, response }, null, 2) : undefined} />
      {diagnostic && (
        <div className={clientError ? 'trace-diagnostic client-error' : 'trace-diagnostic'}>
          <strong>{clientError ? '서버 응답 · 요청 오류' : sources[diagnostic.source] + ' 오류'}</strong>
          <span>
            앱 진단 <b>{diagnostic.code}</b>
          </span>
          {response?.body?.error?.code && (
            <span>
              서버 코드 <b>{response.body.error.code}</b>
            </span>
          )}
        </div>
      )}
      {legacy && <div className="trace-diagnostic">이전 기록 · 오류 코드는 앱에서 분류한 값입니다.</div>}
      <div className="payload">
        <div>
          <div className="payload-heading">요청</div>
          <pre>{JSON.stringify(t.request, null, 2)}</pre>
        </div>
        <div>
          <div className="payload-heading">
            응답
            <span className="response-status">
              <strong data-http={group}>{statusLabel(t.status)}</strong>
            </span>
          </div>
          <pre>
            {response
              ? JSON.stringify(response, null, 2)
              : response === null
                ? '응답을 읽을 수 없습니다.'
                : '불러오는 중…'}
          </pre>
        </div>
      </div>
    </div>
  )
}
function TraceTitle({ entry }: { entry: DisplayTrace }) {
  const label = traceLabel(entry)
  return (
    <span>
      {entry.title}
      {label && <small>{label}</small>}
    </span>
  )
}

function traceLabel(entry: DisplayTrace) {
  const sequence = entry.request.headers['account-sequence']
  if (entry.accountNumber) return formatAccountNumber(entry.accountNumber)
  if (sequence) return '실계좌 · 순번 ' + sequence
  const batch = entry.request.body?.instruments
  if (batch?.length) return batch[0].symbol + (batch.length > 1 ? ' 외 ' + (batch.length - 1) + '개' : '')
  const params = new URLSearchParams(entry.path.split('?')[1])
  if (params.has('market')) return [params.get('market'), params.get('symbol')].filter(Boolean).join(' · ')
  return null
}

function useAccountTraces(issuedAt: number | undefined) {
  const [records, set] = useState<ReturnType<typeof accountEntry>[]>()
  const [failed, fail] = useState(false)
  const counter = useRef(0)
  useEffect(() => {
    if (issuedAt === undefined) return
    let disposed = false
    const load = async () => {
      if (disposed) return
      const request = ++counter.current
      try {
        const list = await accountTraces(issuedAt)
        if (disposed || request !== counter.current) return
        set(list.entries.map(accountEntry))
        fail(list.failed)
      } catch {
        if (!disposed && request === counter.current) {
          set([])
          fail(true)
        }
      }
    }
    const stop = listenToAccountTraces(load)
    void stop.then(load, load)
    return () => {
      disposed = true
      void stop.then(
        (off) => off(),
        () => {},
      )
    }
  }, [issuedAt])
  async function empty() {
    if (issuedAt === undefined) return
    const request = ++counter.current
    try {
      await accountTraces(issuedAt, true)
      if (request === counter.current) {
        set([])
        fail(false)
      }
    } catch {
      if (request === counter.current) fail(true)
    }
  }
  return { records, failed, empty }
}

export function AccountTraces({ close, issuedAt }: { close: () => void; issuedAt?: number }) {
  const { records, failed, empty } = useAccountTraces(issuedAt)
  const [screen, filter] = useState('all')
  const all: DisplayTrace[] = records ?? []
  const list = screen === 'all' ? all : all.filter((entry) => entry.screen === screen)
  const [selected, choose] = useState<number>()
  const active = list.find((t) => t.id === selected) ?? list[0]
  function emptyText() {
    if (issuedAt === undefined) return '실계좌 연결 후 확인할 수 있습니다.'
    if (failed) return '기록을 읽을 수 없습니다.'
    if (!records) return '기록을 불러오고 있습니다.'
    if (screen !== 'all') return '선택한 화면의 기록이 없습니다.'
    return '기록이 없습니다. 시세나 보유 자산을 조회하면 기록이 표시됩니다.'
  }
  const clearRecords = () => {
    void empty()
    choose(undefined)
  }
  return (
    <Modal title="API 트레이스" className="trace-drawer" close={close}>
      <div className="trace-tools">
        {issuedAt !== undefined && (
          <label className="account-select trace-filter">
            <select
              aria-label="화면 필터"
              value={screen}
              onChange={(event) => {
                filter(event.target.value)
                choose(undefined)
              }}
            >
              <option value="all">전체 화면</option>
              {Object.entries(screens).map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
            <Icon name="down" size={14} />
          </label>
        )}
        <span>
          {(issuedAt !== undefined ? '' : '실계좌 · ') +
            'KST · ' +
            list.length.toLocaleString('ko-KR') +
            (screen === 'all' ? ' / 1,000건' : ' / ' + all.length.toLocaleString('ko-KR') + '건')}
        </span>
        <button
          id="clear-traces"
          disabled={screen !== 'all' || (!list.length && !failed)}
          title={screen !== 'all' ? '전체 화면을 선택하면 기록을 비울 수 있습니다.' : undefined}
          onClick={clearRecords}
        >
          비우기
        </button>
      </div>
      {failed && (
        <p className="trace-error" role="alert">
          일부 기록을 저장하거나 읽지 못했습니다.
        </p>
      )}
      {active ? (
        <div className="trace-body">
          <div className="trace-index">
            {list.map((t, i) => (
              <button key={t.id} data-entry={i} aria-pressed={t === active} onClick={() => choose(t.id)}>
                <span className={'trace-screen ' + t.screen}>{screens[t.screen]}</span>
                <time>
                  <span>{t.date}</span>
                  {t.time}
                </time>
                <TraceTitle entry={t} />
                <strong data-http={statusGroup(t.status)}>
                  {t.status ?? '실패'}
                  {t.diagnostic && <small>{sources[t.diagnostic.source]}</small>}
                </strong>
                <small>{t.ms} ms</small>
              </button>
            ))}
          </div>
          <Payload entry={active} issuedAt={issuedAt} key={active.id} />
        </div>
      ) : (
        <p className="empty">{emptyText()} </p>
      )}
      <small className="privacy">이 Mac에 암호화해 저장　·　인증 정보 제외</small>
    </Modal>
  )
}
