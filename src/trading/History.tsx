import { useEffect, useRef, useState } from 'react'
import { accountTraces, accountTraceResponse, listenToAccountTraces, type TraceResponse } from '../desktop'
import { Icon, Modal } from '../shell/Controls'
import { formatAccountNumber, money, round, units, type Account, type Order, type Security } from './model'
import { terms } from './terms'
import { screens } from './traceScreens'
import { statusGroup, statusLabel } from './httpStatus'
import { entries, restoreTraces, clear, accountEntry, type DisplayTrace } from './trace'
import { cancelable, confirmCancel } from './simulation'

const actions: Record<string, string> = { NEW_ORDER: '신규', REPLACE: '정정', CANCEL: '취소' }
const statuses: Record<string, string> = {
  NEW: '미체결',
  PARTIAL_FILLED: '부분 체결',
  FILLED: '체결 완료',
  CANCELED: '취소 완료',
  REPLACED: '정정됨',
}
const type = (o: Order) => (o.type === 'LIMIT' ? '지정가' : '시장가')
const side = (o: Order) => (o.side === 'BUY' ? '매수' : '매도')
const color = (o: Order) => (o.side === 'BUY' ? 'up' : 'down')
const price = (o: Order, s: Security) =>
  o.action === 'CANCEL' ? '—' : o.type === 'MARKET' ? '시장가' : money(units(o.price!, s.currency), s)
function Status({ o }: { o: Order }) {
  return (
    <span className={'order-status ' + o.status}>
      {o.status === 'PARTIAL_FILLED' && o.remaining === '0' ? '잔량 종료' : statuses[o.status]}
    </span>
  )
}
function Copy({ text, trace = false }: { text: string; trace?: boolean }) {
  const [result, set] = useState('')
  const label = trace ? '기록 복사' : '주문번호 복사'
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      set('복사됨')
    } catch {
      set('⌘C로 복사')
    }
  }
  return (
    <>
      <button id={trace ? 'copy-trace' : 'copy-order'} aria-label={label} onClick={copy}>
        <Icon name="copy" size={16} />
        {result || (trace ? label : '복사')}
      </button>
      {result === '⌘C로 복사' && (
        <textarea
          aria-label="직접 복사할 내용"
          ref={(el) => {
            el?.select()
          }}
          value={text}
          readOnly
        />
      )}
    </>
  )
}
const sources = { SERVER: '서버', TRANSPORT: '통신', APP: '앱' }

function Payload({ entry: t, issuedAt }: { entry: DisplayTrace; issuedAt?: number }) {
  const [loaded, set] = useState<TraceResponse | null>()
  const id = t.mock ? undefined : t.id
  useEffect(() => {
    if (id === undefined || issuedAt === undefined) return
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
  const response = t.mock ? t.response : loaded
  const diagnostic = t.mock ? undefined : t.diagnostic
  const group = statusGroup(t.status)
  const clientError = diagnostic?.source === 'SERVER' && group === '4xx'
  const legacy = !t.mock && !diagnostic && (t.status !== 200 || !!loaded?.body?.error)
  const copyEntry = legacy ? { ...t, legacyClassification: true } : t
  return (
    <div className="trace-view">
      <div className="row">
        <code>
          {t.method} {t.path}
        </code>
        {response && <Copy trace text={JSON.stringify({ ...copyEntry, response }, null, 2)} />}
      </div>
      {diagnostic && (
        <div className={clientError ? 'trace-diagnostic client-error' : 'trace-diagnostic'}>
          <strong>{clientError ? '서버 응답 · 요청 오류' : sources[diagnostic.source] + ' 오류'}</strong>
          <span>
            앱 진단 <b>{diagnostic.code}</b>
          </span>
          {loaded?.body?.error?.code && (
            <span>
              서버 코드 <b>{loaded.body.error.code}</b>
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
  if (!entry.mock) {
    if (entry.accountNumber) return formatAccountNumber(entry.accountNumber)
    if (sequence) return '실계좌 · 순번 ' + sequence
    const batch = entry.request.body?.instruments
    if (batch?.length) return batch[0].symbol + (batch.length > 1 ? ' 외 ' + (batch.length - 1) + '개' : '')
    const params = new URLSearchParams(entry.path.split('?')[1])
    if (params.has('market')) return [params.get('market'), params.get('symbol')].filter(Boolean).join(' · ')
    return null
  }
  const detail =
    entry.request.body?.symbol ??
    entry.request.query?.symbol ??
    entry.request.query?.currency ??
    String(entry.response.body.result.original_order_id).slice(-10)
  return '모의 ' + sequence + ' · ' + detail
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

export function Traces({
  close,
  id,
  back,
  sequence,
  orders,
}: {
  close: () => void
  id?: string
  back?: () => void
  sequence?: number
  orders?: Order[]
}) {
  const [mockList, setMock] = useState<ReturnType<typeof entries>>()
  const [mockFailed, setMockFailed] = useState(false)
  const mockRevision = useRef(0)
  useEffect(() => {
    const current = ++mockRevision.current
    void restoreTraces().then(
      () => {
        if (current === mockRevision.current) setMock(entries(id, sequence, orders))
      },
      () => {
        if (current !== mockRevision.current) return
        setMockFailed(true)
        setMock(entries(id, sequence, orders))
      },
    )
    return () => {
      ++mockRevision.current
    }
  }, [id, sequence, orders])
  function empty() {
    ++mockRevision.current
    clear()
    void restoreTraces().then(
      () => {
        setMockFailed(false)
        setMock([])
      },
      () => setMockFailed(true),
    )
  }
  return (
    <TraceDrawer
      {...{ close, id, back, empty }}
      records={mockList}
      failed={mockFailed}
      privacy="인증 정보 제외　·　모의 계좌 순번, 주문번호, 멱등키와 금액이 포함됩니다."
    />
  )
}

export function AccountTraces({ close, issuedAt }: { close: () => void; issuedAt?: number }) {
  const traces = useAccountTraces(issuedAt)
  return (
    <TraceDrawer
      live
      {...traces}
      {...{ close, issuedAt }}
      privacy="이 Mac에 암호화해 저장　·　인증 정보 제외"
    />
  )
}

function TraceDrawer({
  close,
  id,
  back,
  live,
  issuedAt,
  records,
  failed,
  empty,
  privacy,
}: {
  close: () => void
  id?: string
  back?: () => void
  live?: boolean
  issuedAt?: number
  records?: DisplayTrace[]
  failed: boolean
  empty: () => void
  privacy: string
}) {
  const [screen, filter] = useState('all')
  const all: DisplayTrace[] = records ?? []
  const list = screen === 'all' ? all : all.filter((entry) => entry.screen === screen)
  const [selected, choose] = useState<string>()
  const key = (t: DisplayTrace, i: number) => (t.mock ? 'mock-' + i : 'live-' + t.id)
  const index = Math.max(
    0,
    list.findIndex((t, i) => key(t, i) === selected),
  )
  const active = list[index]
  function emptyText() {
    if (live && issuedAt === undefined) return '실계좌 연결 후 확인할 수 있습니다.'
    if (live && failed) return '기록을 읽을 수 없습니다.'
    if (!records) return '기록을 불러오고 있습니다.'
    if (screen !== 'all') return '선택한 화면의 기록이 없습니다.'
    if (id) return '이 주문과 연결된 신규·취소 기록이 없습니다.'
    return live
      ? '기록이 없습니다. 시세나 보유 자산을 조회하면 기록이 표시됩니다.'
      : '기록이 없습니다. 종목이나 주문 계좌를 선택하면 주문 가능 금액·매도 가능 수량 조회가 표시됩니다.'
  }
  const clearRecords = () => {
    void empty()
    choose(undefined)
  }
  return (
    <Modal title={id ? '주문 트레이스' : 'API 트레이스'} className="trace-drawer" close={close}>
      <div className="trace-tools">
        {live && issuedAt !== undefined && (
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
          {id ??
            (issuedAt !== undefined ? '' : live ? '실계좌 · ' : '모의 API · ') +
              'KST · ' +
              list.length.toLocaleString('ko-KR') +
              (screen === 'all' ? ' / 1,000건' : ' / ' + all.length.toLocaleString('ko-KR') + '건')}
        </span>
        {id ? (
          <button onClick={back}>주문 상세로</button>
        ) : (
          <button
            id="clear-traces"
            disabled={screen !== 'all' || (!list.length && !(live && failed))}
            title={screen !== 'all' ? '전체 화면을 선택하면 기록을 비울 수 있습니다.' : undefined}
            onClick={clearRecords}
          >
            비우기
          </button>
        )}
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
              <button
                key={key(t, i)}
                data-entry={i}
                aria-pressed={i === index}
                onClick={() => choose(key(t, i))}
              >
                <span className={'trace-screen ' + t.screen}>{screens[t.screen]}</span>
                <time>
                  <span>{t.date}</span>
                  {t.time}
                </time>
                <TraceTitle entry={t} />
                <strong data-http={statusGroup(t.status)}>
                  {t.status ?? '실패'}
                  {!t.mock && t.diagnostic && <small>{sources[t.diagnostic.source]}</small>}
                </strong>
                <small>{t.ms} ms</small>
              </button>
            ))}
          </div>
          <Payload entry={active} issuedAt={issuedAt} key={key(active, index)} />
        </div>
      ) : (
        <p className="empty">{emptyText()} </p>
      )}
      <small className="privacy">{privacy}</small>
    </Modal>
  )
}

interface Props {
  a: Account
  s: Security
  time: string
  open: boolean
  scope: (open: boolean) => void
}
type Detail = { id: string; mode: 'detail' | 'trace' | 'confirm'; remaining?: string }
export function History({ a, s, time, open, scope }: Props) {
  const [detail, show] = useState<Detail>()
  const close = () => show(undefined)
  const select = (id: string) => show({ id, mode: 'detail' })
  const orders = a.orders.filter((o) => o.symbol === s.id)
  const pending = orders.filter((o) => o.remaining !== '0')
  const closed = orders.filter((o) => o.remaining === '0')
  const rows = open ? pending : closed
  const o = orders.find((o) => o.id === detail?.id)
  function panel(o: Order) {
    if (detail?.mode === 'trace')
      return (
        <Traces
          id={o.id}
          sequence={a.accountSequence}
          orders={orders}
          close={close}
          back={() => select(o.id)}
        />
      )
    if (detail?.mode === 'confirm') {
      const allowed = cancelable(o) && detail.remaining === o.remaining
      return (
        <Modal key="confirm" title="주문 취소 확인" close={close}>
          <div className="review">
            <h3>
              {s.info.name} · {side(o)} {type(o)}
            </h3>
            <p>
              {a.name}　·　{o.id}
            </p>
            <div className="row">
              <span>
                체결 {o.filled} / {o.quantity}주
              </span>
              <strong>잔량 {o.remaining}주</strong>
            </div>
          </div>
          <p>
            {allowed
              ? '미체결 잔량 전부를 취소합니다. 이미 체결된 수량은 유지됩니다.'
              : '주문 상태가 변경되었습니다. 잔량을 다시 확인하세요.'}
            <br />
            모의 계좌에서만 처리됩니다.
          </p>
          <div className="actions">
            <button onClick={() => select(o.id)}>돌아가기</button>
            <button
              className="danger"
              disabled={!allowed}
              onClick={() => {
                const id = confirmCancel(a.accountSequence, s, o, time)
                if (id) {
                  scope(false)
                  select(id)
                }
              }}
            >
              {o.remaining}주 취소 확정
            </button>
          </div>
        </Modal>
      )
    }
    const linked = orders.filter((other) => other.id === o.original || other.original === o.id)
    const amount = o.fills.reduce((total, f) => total + BigInt(f.quantity) * units(f.price, s.currency), 0n)
    const filled = BigInt(o.filled)
    const progress = Number(round(filled * 1000n, BigInt(o.quantity))) / 10
    const summary = [
      ['주문 계좌', a.name],
      ['주문 일시', '2026.12.23　' + o.time + ' KST'],
      ['주문 구분', actions[o.action] + ' · ' + type(o)],
      [terms.orderPrice, price(o, s)],
      [o.action === 'CANCEL' ? '취소 수량' : '주문 수량', o.quantity + '주'],
    ]
    if (o.action !== 'CANCEL') summary.push(['미체결 잔량', o.remaining + '주'])
    if (filled)
      summary.push(
        ['평균 ' + terms.fillPrice, money(round(amount, filled), s)],
        [terms.fillAmount, money(amount, s)],
      )
    return (
      <Modal key={o.id} className="order-drawer" title="주문 상세" close={close}>
        <div className="detail-main">
          <div className="detail-name">
            <div>
              <h3>
                {s.info.name} <b className={color(o)}>{side(o)}</b>
              </h3>
              <small>{s.info.listing}</small>
            </div>
            <Status o={o} />
          </div>
          <div className="order-identifiers">
            <small>주문번호</small>
            <div className="row">
              <b>{o.id}</b>
              <Copy text={o.id} />
            </div>
            {linked.map((l) => (
              <div key={l.id}>
                <small>{l.id === o.original ? '원주문' : actions[l.action] + ' 주문'}번호</small>
                <button className="linked-order" onClick={() => select(l.id)}>
                  {l.id}
                  <Icon name="right" size={15} />
                </button>
              </div>
            ))}
          </div>
          {o.action !== 'CANCEL' && (
            <>
              <div className="row progress-text">
                <span>
                  체결{' '}
                  <b>
                    {o.filled} / {o.quantity}주
                  </b>
                </span>
                <strong>{progress}%</strong>
              </div>
              <div className="progress-track">
                <i style={{ width: progress + '%' }} />
              </div>
            </>
          )}
          <dl>
            {summary.map(([k, v]) => (
              <div className="row" key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <h3>체결 내역 {o.fills.length > 0 && <span>{o.fills.length}</span>}</h3>
          {o.fills.length ? (
            <div className="fills">
              {o.fills.map((f, i) => (
                <div className="row" key={i}>
                  <span>
                    {f.time}　<small>{f.venue}</small>
                  </span>
                  <b>
                    {f.quantity}주　×　{money(units(f.price, s.currency), s)}
                  </b>
                </div>
              ))}
            </div>
          ) : (
            <p>
              {o.action === 'CANCEL'
                ? '체결 내역은 위 원주문번호를 눌러 확인하세요.'
                : '체결된 내역이 없습니다.'}
            </p>
          )}
        </div>
        <div className="detail-bottom">
          <button onClick={() => show({ id: o.id, mode: 'trace' })}>
            <Icon name="log" size={16} />
            주문 트레이스
          </button>
          {cancelable(o) && (
            <button
              id="request-cancel"
              onClick={() => show({ id: o.id, mode: 'confirm', remaining: o.remaining })}
            >
              주문 취소
            </button>
          )}
        </div>
      </Modal>
    )
  }
  return (
    <section className="history">
      <div className="row panel-head">
        <h2>
          <Icon name="history" />
          당일 주문 내역
        </h2>
        <div className="scope">
          <button data-id="open" aria-pressed={open} onClick={() => scope(true)}>
            진행 중 <b>{pending.length}</b>
          </button>
          <button data-id="closed" aria-pressed={!open} onClick={() => scope(false)}>
            완료 <b>{closed.length}</b>
          </button>
        </div>
        <small>{a.name}</small>
      </div>
      <div className="table-wrap" key={open ? 'open' : 'closed'}>
        <table>
          <thead>
            <tr>
              <th>시간 (KST)</th>
              <th>구분</th>
              <th>{terms.orderPrice}</th>
              <th>체결 / 주문</th>
              <th>잔량</th>
              <th>상태</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id} data-action="detail" data-id={o.id} onClick={() => select(o.id)}>
                <td>
                  <button title={o.id} aria-label={o.id + ' 주문 상세'}>
                    {o.time}
                  </button>
                </td>
                <td>
                  <b className={color(o)}>{side(o)}</b> {actions[o.action]}
                </td>
                <td>{price(o, s)}</td>
                <td>
                  {o.action === 'CANCEL' ? '—' : o.filled} / {o.quantity}주
                </td>
                <td>{o.remaining === '0' ? '—' : o.remaining + '주'}</td>
                <td>
                  <Status o={o} />
                </td>
                <td>
                  <Icon name="right" size={14} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="empty">해당하는 주문이 없습니다</p>}
      {o && panel(o)}
    </section>
  )
}
