import { monitorWindow, onVisibilityChange, onWindowClose, windowHidden } from '../visibility'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import {
  canRead,
  demoMode,
  startConnection,
  credentialStatus,
  credentialSession,
  connectBroker,
  deleteCredentials,
  listenToCredentials,
  setCredentials,
  type Connection,
  type CredentialStatus,
  type TokenSession,
} from '../desktop'
import { Icon, Modal } from '../shell/Controls'
import { useInstruments } from './Instruments'
import { koreaDateTime, koreaTime } from './clock'

function access(session: TokenSession | null) {
  return canRead(session) ? 'trade' : 'none'
}

const accessNames = { none: '토큰 미발급', trade: '조회 + 거래' }

const warningTime = 10 * 60 * 1000
const expired = { reason: 'EXPIRED_TOKEN' }
const unavailable = { registered: null, session: null, error: { reason: 'KEYCHAIN' } }

function useConnection() {
  useEffect(monitorWindow, [])
  const [state, set] = useState<Connection>()
  const [warning, warn] = useState(false)
  const [open, show] = useState(false)
  const sequence = useRef(0)
  const sync = useCallback(async () => {
    const current = ++sequence.current
    const next = await credentialSession().catch(() => unavailable)
    if (current !== sequence.current) return
    const left = next.session ? next.session.expiresAt - Date.now() : Infinity
    warn(left > 0 && left <= warningTime)
    set(left <= 0 ? { ...next, session: null, error: expired } : next)
  }, [])

  useEffect(() => {
    const stop = listenToCredentials(sync)
    // 렌더링과 별개로 시작한다. 새 창과 WebView 재생성은 Rust에서 중복을 막는다.
    void startConnection().then(sync, () => set(unavailable))
    const resume = () => {
      if (!windowHidden()) void sync()
    }
    window.addEventListener('focus', resume)
    const unwatch = onVisibilityChange(resume)
    return () => {
      ++sequence.current
      window.removeEventListener('focus', resume)
      unwatch()
      void stop.then(
        (unlisten) => unlisten(),
        () => {},
      )
    }
  }, [sync])

  const session = state?.registered && canRead(state.session) ? state.session : null
  const [toast, notify] = useState(0)
  const disconnected = useCallback(() => notify((n) => n + 1), [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => notify(0), 3200)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (!session) return
    let timer: number
    function check(expiresAt: number) {
      const left = expiresAt - Date.now()
      if (left <= 0) {
        // 계좌 요청이 진행 중이어도 만료 시점에 화면에서는 즉시 숨긴다.
        set((prev) => (prev?.session === session ? { ...prev, session: null, error: expired } : prev))
        void sync()
        return
      }
      warn(left <= warningTime)
      const delay = left > warningTime ? left - warningTime : left
      timer = window.setTimeout(() => check(expiresAt), Math.min(2147483647, delay))
    }
    check(session.expiresAt)
    return () => clearTimeout(timer)
  }, [session, sync])

  const instruments = useInstruments(canRead(session) ? session?.issuedAt : undefined)
  return {
    instruments,
    toast,
    disconnected,
    session,
    registered: state?.registered,
    problem: state?.error,
    warning,
    open,
    show,
    sync,
  }
}

const AuthenticationContext = createContext<ReturnType<typeof useConnection> | null>(null)
export function useAuthentication() {
  const connection = useContext(AuthenticationContext)
  if (!connection) throw new Error('TradingAuthentication')
  return connection
}

export function TradingAuthentication({ children }: { children: ReactNode }) {
  const auth = useConnection()
  const { session, problem, warning, open, show, sync } = auth
  const connected = canRead(session)
  const [entered, allow] = useState(false)
  useEffect(() => {
    if (connected) allow(true)
  }, [connected])
  const required = !entered && !connected
  const [dismissed, dismiss] = useState('')
  const alert = problem ? connectionMessage(problem) : ''
  const upcoming =
    session && warning ? '조회·거래 연결이 ' + koreaTime(session.expiresAt) + ' KST에 만료됩니다.' : ''
  const message = alert || upcoming
  const id = message + ':' + (session?.issuedAt ?? '')
  useEffect(() => {
    if (!message) dismiss('')
  }, [message])
  return (
    <AuthenticationContext value={auth}>
      {required ? (
        <div className="connection-start">
          <Icon name="chart" size={28} /> fomo
        </div>
      ) : (
        children
      )}
      {auth.toast > 0 && !connected && !open && (
        <aside role="alert" key={auth.toast} className="query-toast">
          <Icon name="key" size={16} />
          조회할 수 없습니다. 인증에서 다시 연결해 주세요.
        </aside>
      )}
      {demoMode && open ? (
        <Modal className="auth" title="데모 권한 안내" close={() => show(false)}>
          <dl className="token-details">
            <dt>권한 예시</dt>
            <dd data-access="trade">
              조회 + 거래 <small>{session?.scope}</small>
            </dd>
          </dl>
          <p className="auth-note" data-access="trade">
            거래 권한은 주문내역 조회에 필요합니다. 데모는 키체인과 증권사에 연결하지 않으며 실제 토큰을
            발급하지 않습니다.
          </p>
        </Modal>
      ) : open || (required && auth.registered !== undefined) ? (
        <KeyDialog
          required={required}
          close={() => show(false)}
          session={session}
          sync={sync}
          alert={message}
        />
      ) : (
        message &&
        dismissed !== id && (
          <aside className="connection-notice" role={alert ? 'alert' : 'status'}>
            <Icon name={alert ? 'key' : 'history'} size={18} />
            <span>{message}</span>
            <button className="connection-action" onClick={() => show(true)}>
              {alert ? '인증 열기' : '상세 보기'}
            </button>
            <button className="icon" aria-label="연결 알림 닫기" onClick={() => dismiss(id)}>
              <Icon name="close" size={15} />
            </button>
          </aside>
        )
      )}
    </AuthenticationContext>
  )
}

export function Authentication() {
  const { session, registered, show } = useAuthentication()
  const level = access(session)
  const pending = registered === undefined
  return (
    <button
      className="auth-button"
      data-access={level}
      disabled={pending}
      aria-busy={pending}
      aria-haspopup="dialog"
      title={pending ? '조회·거래 연결 확인 중' : '인증 · ' + accessNames[level]}
      onClick={() => show(true)}
    >
      <Icon name="key" size={16} />
      {demoMode ? '데모 인증' : '인증'}
    </button>
  )
}

function TokenDetails({ session }: { session: TokenSession }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  const seconds = Math.max(0, Math.ceil((session.expiresAt - now) / 1000))
  const remaining = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  return (
    <dl className="token-details">
      <dt>권한</dt>
      <dd data-access={access(session)}>
        {accessNames[access(session)]} <small>{session.scope}</small>
      </dd>
      <dt>발급 시각</dt>
      <dd title="토큰 응답을 받은 한국 시각">{koreaDateTime(session.issuedAt)}</dd>
      <dt>남은 시간</dt>
      <dd title={'만료 ' + koreaDateTime(session.expiresAt)}>{remaining}</dd>
      <dt>계좌 조회</dt>
      <dd>
        {session.accountCount === null
          ? '확인 필요'
          : '전체 ' + session.accountCount + '개 · 주식계좌 ' + session.stockCount + '개'}
      </dd>
    </dl>
  )
}

export const connectionErrors: Record<string, string> = {
  KEYCHAIN_CHANGED: '다른 창에서 키가 변경되었습니다. 등록 상태를 다시 확인해 주세요.',
  INVALID_WINDOW: '이 화면에서는 인증 키를 관리할 수 없습니다. fomo 앱의 주식 거래에서 다시 열어 주세요.',
  PASSWORD_REQUIRED: 'Mac 암호 확인을 완료하지 못했습니다. 조회·거래 연결을 다시 시도해 주세요.',
  KEYCHAIN_ACCESS: '키체인 접근이 거절되었습니다. 잠금과 접근 권한을 확인해 주세요.',
  INVALID_CLIENT: '증권사에서 키를 확인하지 못했습니다. 키의 발급 상태를 확인해 주세요.',
  KEY_FORMAT: '저장된 키 형식을 확인할 수 없습니다. 두 값을 다시 등록해 주세요.',
  ACCOUNT_UNAVAILABLE: '계좌 상태가 변경되었습니다. 다시 조회해 주세요.',
  INVALID_SCOPE: '조회·거래 권한을 확인할 수 없습니다. 카카오페이 앱에서 권한을 확인해 주세요.',
  IP_NOT_ALLOWED: '허용되지 않은 IP입니다. 커넥트에서 현재 공인 IP 등록을 확인해 주세요.',
  REVOKED_TOKEN: '토큰이 무효화되었습니다. 다른 곳에서 재발급했거나 키 상태가 바뀌었는지 확인해 주세요.',
  EXPIRED_TOKEN: '토큰이 만료되었습니다. 다시 연결해 주세요.',
  INVALID_TOKEN: '증권사에서 토큰을 거부했습니다. 다시 연결해 주세요.',
  RATE_LIMITED: '호출 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
  TIMEOUT: '증권사 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.',
  CLIENT_SETUP_FAILED: '앱에서 통신을 준비하지 못했습니다.',
  INVALID_REQUEST: '앱에서 조회 요청을 구성하지 못했습니다.',
  DNS_FAILED: '증권사 서버 주소를 찾지 못했습니다.',
  CONNECT_TIMEOUT: '증권사 서버에 연결하는 시간이 초과되었습니다.',
  REQUEST_TIMEOUT: '증권사 응답 대기 시간이 초과되었습니다.',
  RESPONSE_TIMEOUT: '응답을 읽는 시간이 초과되었습니다.',
  CONNECTION_REFUSED: '서버 연결이 거부되었습니다.',
  CONNECTION_RESET: '통신 중 연결이 끊어졌습니다.',
  CONNECTION_CLOSED: '통신 중 연결이 종료되었습니다.',
  INCOMPLETE_RESPONSE: '응답을 끝까지 받지 못했습니다.',
  NETWORK_UNREACHABLE: '네트워크에 연결할 수 없습니다.',
  TLS_FAILED: '서버와 보안 연결을 맺지 못했습니다.',
  HTTP_PROTOCOL_ERROR: 'HTTP 응답을 해석할 수 없습니다.',
  CONNECT_FAILED: '증권사 서버에 연결하지 못했습니다.',
  SEND_FAILED: '조회 요청을 전송하지 못했습니다.',
  RESPONSE_READ_FAILED: '서버 응답을 읽지 못했습니다.',
  INVALID_RESPONSE: '증권사 응답 형식을 확인할 수 없습니다.',
  DENIED: '증권사에서 조회를 거절했습니다. 조회 권한을 확인해 주세요.',
}

function connectionMessage(error: unknown) {
  const { reason, code } = (error ?? {}) as { reason?: string; code?: string }
  if (reason && Object.hasOwn(connectionErrors, reason)) return connectionErrors[reason]
  if (code === 'BROKER') return '증권사 조회에 실패했습니다. 잠시 후 다시 확인해 주세요.'
  return '키체인 요청을 완료하지 못했습니다. 다시 시도해 주세요.'
}

function KeyDialog({
  required,
  close,
  session,
  sync,
  alert,
}: {
  required: boolean
  alert: string
  close: () => void
  session: TokenSession | null
  sync: () => Promise<void>
}) {
  const [status, setStatus] = useState<CredentialStatus>()
  const [mode, setMode] = useState<'overview' | 'replace' | 'delete'>('overview')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function show(next: typeof mode) {
    setMode(next)
    setError('')
    setNotice('')
  }

  async function run(request: Promise<CredentialStatus>, success = '') {
    setPending(true)
    setError('')
    setNotice('')
    try {
      const result = await request
      setStatus(result)
      if (result.traceCleanupFailed) setError('이 Mac에서 이전 실계좌 트레이스를 삭제하지 못했습니다.')
      setMode('overview')
      setNotice(success)
    } catch (e) {
      if ((e as { reason?: string } | null)?.reason === 'KEYCHAIN_CHANGED') setStatus(undefined)
      setError(connectionMessage(e))
    } finally {
      await sync()
      setPending(false)
    }
  }

  useEffect(() => {
    void run(credentialStatus())
  }, [])

  const registered = status?.registered
  const state = status ? (registered ? '등록됨' : '미등록') : error ? '확인 실패' : '확인 중'
  return (
    <Modal
      required={required}
      className="auth"
      title="카카오페이증권 인증"
      close={() => {
        if (!pending || !status) close()
      }}
    >
      <div className="key-summary">
        <span>
          <Icon name="key" size={21} />
        </span>
        <div>
          <b>OpenAPI 키</b>
          <small>macOS 키체인</small>
        </div>
        <strong className={registered ? 'registered' : ''}>{state}</strong>
      </div>
      {(error || (mode === 'overview' && !pending && alert)) && <p role="alert">{error || alert}</p>}
      {notice && <p role="status">{notice}</p>}
      {!status ? (
        error && (
          <button className="return" onClick={() => run(credentialStatus())}>
            다시 시도
          </button>
        )
      ) : !registered || mode === 'replace' ? (
        <KeyForm
          status={status}
          pending={pending}
          cancel={registered ? () => show('overview') : required ? undefined : close}
          submit={(request) => run(request, registered ? '키를 재설정했습니다.' : '키를 등록했습니다.')}
        />
      ) : mode === 'delete' ? (
        <>
          <h3>키체인에서 키를 삭제할까요?</h3>
          <p>
            이 Mac에서 인증 키와 실계좌 트레이스를 삭제합니다. 카카오페이증권에서 발급받은 키는 폐기되지
            않습니다.
          </p>
          <div className="actions">
            <button autoFocus className="keep-tab" disabled={pending} onClick={() => show('overview')}>
              취소
            </button>
            <button
              className="danger"
              disabled={pending}
              onClick={() => run(deleteCredentials(status.revision), '키체인에서 키를 삭제했습니다.')}
            >
              {pending ? '삭제 중' : '키 삭제'}
            </button>
          </div>
        </>
      ) : (
        <>
          {session ? (
            <TokenDetails session={session} />
          ) : (
            <div className="token-empty">
              <b>액세스 토큰 미발급</b>
              <p>조회·거래 권한을 한 토큰으로 요청합니다. 거래 권한은 주문내역 조회에 필요합니다.</p>
            </div>
          )}
          <button
            disabled={pending}
            className="return"
            onClick={() => run(connectBroker(status.revision, !session))}
          >
            {pending ? '연결 확인 중' : session ? '계좌 조회 다시 확인' : '조회·거래 연결'}
          </button>
          <div className="key-actions">
            <button disabled={pending} className="remove-key" onClick={() => show('delete')}>
              <Icon name="trash" size={15} />
              삭제
            </button>
            <button disabled={pending} onClick={() => show('replace')}>
              <Icon name="refresh" size={15} />
              재설정
            </button>
          </div>
        </>
      )}
      <small className="auth-note" data-access={access(session)}>
        <Icon name="info" size={15} />
        {session
          ? '거래 권한은 주문내역 조회에 사용합니다. 주문 검토는 접수되지 않으며 실제 매매·취소·환전은 지원하지 않습니다.'
          : '키를 저장하면 다음 실행부터 조회·거래 권한으로 연결을 시도합니다. 새 토큰을 발급하면 기존 토큰은 만료됩니다.'}
      </small>
    </Modal>
  )
}

function KeyForm({
  status,
  pending,
  cancel,
  submit,
}: {
  status: CredentialStatus
  pending: boolean
  cancel?: () => void
  submit: (request: Promise<CredentialStatus>) => void
}) {
  const id = useRef<HTMLInputElement>(null)
  const secret = useRef<HTMLInputElement>(null)
  const [visible, setVisible] = useState<Record<string, boolean>>({})
  const [ready, setReady] = useState(false)
  const [invalid, setInvalid] = useState(false)

  useEffect(
    () =>
      onWindowClose(() => {
        id.current?.form?.reset()
        setVisible({})
        setInvalid(false)
        setReady(false)
      }),
    [],
  )

  function validate() {
    const values = [id.current!.value, secret.current!.value]
    const invalid = values.some((value) => /[\s\p{Cc}]/u.test(value))
    setInvalid(invalid)
    setReady(!invalid && values.every(Boolean))
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || pending) return
    const request = setCredentials(id.current!.value, secret.current!.value, status)
    event.currentTarget.reset()
    setVisible({})
    setReady(false)
    submit(request)
  }

  return (
    <form autoComplete="off" onSubmit={save} onInput={validate}>
      {status.registered && <p>새 키를 저장하면 기존 키를 교체하고 실계좌 트레이스를 삭제합니다.</p>}
      {['Client ID', 'Client Secret'].map((label, i) => {
        const action = label + (visible[label] ? ' 숨기기' : ' 보기')
        return (
          <div className="key-field" key={label}>
            <label>
              {label}
              <input
                autoFocus={i === 0}
                ref={i === 0 ? id : secret}
                type={visible[label] ? 'text' : 'password'}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={label + ' 입력'}
                required
                disabled={pending}
              />
            </label>
            <button
              className="icon"
              type="button"
              aria-label={action}
              title={action}
              disabled={pending}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setVisible((prev) => ({ ...prev, [label]: !prev[label] }))}
            >
              <Icon name={visible[label] ? 'eyeOff' : 'eye'} size={18} />
            </button>
          </div>
        )
      })}
      {invalid && <p role="alert">공백과 제어 문자를 제거해 주세요.</p>}
      <div className="actions">
        {cancel && (
          <button type="button" className="keep-tab" disabled={pending} onClick={cancel}>
            취소
          </button>
        )}
        <button type="submit" className="return" disabled={!ready || pending}>
          {pending ? '저장 중' : status.registered ? '새 키 저장' : '키체인에 저장'}
        </button>
      </div>
    </form>
  )
}
