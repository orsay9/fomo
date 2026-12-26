import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  credentialStatus,
  credentialSession,
  connectReadOnly,
  deleteCredentials,
  listenToCredentials,
  setCredentials,
  type CredentialStatus,
  type TokenSession,
} from '../desktop'
import { Icon, Modal } from '../shell/Controls'
import { koreaDateTime } from './clock'

function access(session: TokenSession | null) {
  const scopes = session?.scope.split(' ') ?? []
  if (scopes.includes('openapi:trade')) return 'trade'
  return scopes.includes('openapi:read') ? 'read' : 'none'
}

const accessNames = { none: '토큰 미발급', read: '조회 전용', trade: '거래 권한' }

export function Authentication() {
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState<TokenSession | null>(null)
  const sequence = useRef(0)
  const sync = useCallback(async () => {
    const current = ++sequence.current
    const next = await credentialSession().catch(() => null)
    if (current === sequence.current) setSession(next && next.expiresAt > Date.now() ? next : null)
  }, [])
  useEffect(() => {
    const stop = listenToCredentials(sync)
    void stop.then(sync, sync)
    window.addEventListener('focus', sync)
    return () => {
      window.removeEventListener('focus', sync)
      void stop.then(
        (unlisten) => unlisten(),
        () => {},
      )
    }
  }, [sync])
  useEffect(() => {
    if (!session) return
    const timer = window.setTimeout(
      () => {
        if (session.expiresAt <= Date.now()) setSession(null)
        void sync()
      },
      Math.min(2147483647, session.expiresAt - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [session, sync])
  const level = access(session)
  return (
    <>
      <button
        className="auth-button"
        data-access={level}
        aria-haspopup="dialog"
        title={'인증 · ' + accessNames[level]}
        onClick={() => setOpen(true)}
      >
        <Icon name="key" size={16} />
        인증
      </button>
      {open && <KeyDialog close={() => setOpen(false)} session={session} sync={sync} />}
    </>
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

const connectionErrors: Record<string, string> = {
  INVALID_CLIENT: '증권사에서 키를 확인하지 못했습니다. 키의 발급 상태를 확인해 주세요.',
  KEY_FORMAT: '저장된 키 형식을 확인할 수 없습니다. 두 값을 다시 등록해 주세요.',
  INVALID_SCOPE: '조회 전용 권한을 확인할 수 없습니다. 카카오페이 앱에서 권한을 확인해 주세요.',
  IP_NOT_ALLOWED: '허용되지 않은 IP입니다. 커넥트에서 현재 공인 IP 등록을 확인해 주세요.',
  REVOKED_TOKEN: '토큰이 무효화되었습니다. 다른 곳에서 재발급했거나 키 상태가 바뀌었는지 확인해 주세요.',
  EXPIRED_TOKEN: '토큰이 만료되었습니다. 다시 연결해 주세요.',
  INVALID_TOKEN: '증권사에서 토큰을 거부했습니다. 다시 연결해 주세요.',
  RATE_LIMITED: '호출 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
  TIMEOUT: '증권사 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.',
  NETWORK: '증권사에 연결하지 못했습니다. 네트워크 연결을 확인해 주세요.',
  INVALID_RESPONSE: '증권사 응답 형식을 확인할 수 없습니다.',
  DENIED: '증권사에서 조회를 거절했습니다. 조회 권한을 확인해 주세요.',
}

function KeyDialog({
  close,
  session,
  sync,
}: {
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
      setStatus(await request)
      setMode('overview')
      setNotice(success)
    } catch (e) {
      const reason = (e as { reason?: string } | null)?.reason
      if (reason && Object.hasOwn(connectionErrors, reason)) {
        setError(connectionErrors[reason])
      } else if ((e as { code?: string } | null)?.code === 'BROKER') {
        setError('증권사 조회에 실패했습니다. 잠시 후 다시 확인해 주세요.')
      } else if (reason === 'KEYCHAIN_CHANGED') {
        setStatus(undefined)
        setError('다른 창에서 키가 변경되었습니다. 등록 상태를 다시 확인해 주세요.')
      } else if (reason === 'INVALID_WINDOW') {
        setError('이 화면에서는 인증 키를 관리할 수 없습니다. fomo 앱의 주식 거래에서 다시 열어 주세요.')
      } else if (reason === 'PASSWORD_REQUIRED') {
        setError('Mac 암호 확인을 완료하지 못했습니다. 조회 연결을 다시 시도해 주세요.')
      } else if (reason === 'KEYCHAIN_ACCESS') {
        setError('키체인 접근이 거절되었습니다. 잠금과 접근 권한을 확인해 주세요.')
      } else {
        setError('키체인 요청을 완료하지 못했습니다. 다시 시도해 주세요.')
      }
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
      {error && <p role="alert">{error}</p>}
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
          cancel={registered ? () => show('overview') : close}
          submit={(request) => run(request, registered ? '키를 재설정했습니다.' : '키를 등록했습니다.')}
        />
      ) : mode === 'delete' ? (
        <>
          <h3>키체인에서 키를 삭제할까요?</h3>
          <p>이 Mac의 키체인에서 두 값을 삭제합니다. 카카오페이증권에서 발급받은 키는 폐기되지 않습니다.</p>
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
              <p>
                조회 전용 토큰을 발급하고 계좌 목록을 확인합니다. 같은 키로 발급받은 기존 토큰은 즉시
                만료됩니다.
              </p>
            </div>
          )}
          <button
            disabled={pending}
            className="return"
            onClick={() => run(connectReadOnly(status.revision, !session))}
          >
            {pending ? '연결 확인 중' : session ? '계좌 조회 다시 확인' : '조회 연결'}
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
      <small className="auth-note">
        <Icon name="info" size={15} />
        시세·잔고·주문 화면에는 모의 데이터가 표시됩니다.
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
  cancel: () => void
  submit: (request: Promise<CredentialStatus>) => void
}) {
  const id = useRef<HTMLInputElement>(null)
  const secret = useRef<HTMLInputElement>(null)
  const [visible, setVisible] = useState<Record<string, boolean>>({})
  const [ready, setReady] = useState(false)
  const [invalid, setInvalid] = useState(false)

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
      {status.registered && <p>새 키를 저장하면 기존 두 값을 모두 교체합니다.</p>}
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
        <button type="button" className="keep-tab" disabled={pending} onClick={cancel}>
          취소
        </button>
        <button type="submit" className="return" disabled={!ready || pending}>
          {pending ? '저장 중' : status.registered ? '새 키 저장' : '키체인에 저장'}
        </button>
      </div>
    </form>
  )
}
