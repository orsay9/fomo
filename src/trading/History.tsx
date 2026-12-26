import { useState } from 'react'
import { Icon, Modal } from '../shell/Controls'
import { Badge } from './Market'
import { money, round, units, type Account, type Order, type Security } from './model'
import { terms } from './terms'
import { entries, clear, type Trace } from './trace'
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
function Payload({ entry: t }: { entry: Trace }) {
  return (
    <div className="trace-view">
      <div className="row">
        <code>
          {t.method} {t.path}
        </code>
        <Copy trace text={JSON.stringify({ mock: true, ...t }, null, 2)} />
      </div>
      <div className="payload">
        <div>
          <b>요청</b>
          <pre>{JSON.stringify(t.request, null, 2)}</pre>
        </div>
        <div>
          <b>응답</b>
          <pre>{JSON.stringify(t.response, null, 2)}</pre>
        </div>
      </div>
    </div>
  )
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
  const [list, set] = useState(() => entries(id, sequence, orders))
  const [selected, choose] = useState(0)
  return (
    <Modal title={id ? '주문 트레이스' : 'API 트레이스'} className="trace-drawer" close={close}>
      <div className="trace-tools">
        <span>{id ?? '모의 API · KST · 최근 100건'}</span>
        {id ? (
          <button onClick={back}>주문 상세로</button>
        ) : (
          <button
            id="clear-traces"
            disabled={!list.length}
            onClick={() => {
              clear()
              set([])
            }}
          >
            비우기
          </button>
        )}
      </div>
      {list.length ? (
        <div className="trace-body">
          <div className="trace-index">
            {list.map((t, i) => (
              <button key={i} data-entry={i} aria-pressed={i === selected} onClick={() => choose(i)}>
                <time>{t.time}</time>
                <b className={t.method}>{t.method}</b>
                <span>
                  {t.title}
                  <small>
                    모의 {t.request.headers['account-sequence']} ·{' '}
                    {t.request.body?.symbol ??
                      t.request.query?.symbol ??
                      t.request.query?.currency ??
                      String(t.response.body.result.original_order_id).slice(-10)}
                  </small>
                </span>
                <strong>{t.status}</strong>
                <small>{t.ms} ms</small>
              </button>
            ))}
          </div>
          <Payload entry={list[selected]} key={selected} />
        </div>
      ) : (
        <p className="empty">
          {id
            ? '이 주문과 연결된 신규·취소 기록이 없습니다.'
            : '기록이 없습니다. 종목이나 주문 계좌를 선택하면 주문 가능 금액·매도 가능 수량 조회가 표시됩니다.'}
        </p>
      )}
      <small className="privacy">
        인증 정보 제외　·　모의 계좌 순번, 주문번호, 멱등키와 금액이 포함됩니다.
      </small>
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
              {s.name} · {side(o)} {type(o)}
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
            <Badge s={s} />
            <div>
              <h3>
                {s.name} <b className={color(o)}>{side(o)}</b>
              </h3>
              <small>
                {s.market} · {s.id}
              </small>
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
