import { listenToAccount, listenToMarket, snapshot } from '../desktop'
import { stockKey, type AccountUpdate, type MarketUpdate, type Snapshot } from './model'

interface State {
  status: 'idle' | 'loading' | 'ready' | 'delayed' | 'failed'
  account?: Snapshot & { receivedAt: number }
  refresh: number
}

// WebView마다 모의 계좌와 시세를 공유한다. 초안과 화면 선택은 이 저장소에 넣지 않는다.
let state: State = { status: 'idle', refresh: 0 }
const listeners = new Map<string, () => void>()
const revisions = new Map<string, number>()
let registration: Promise<(() => void)[]> | undefined
let pending = false
const responseGraceMs = 5000
let requestStarted = 0
let timer: number | undefined
let generation = 0

export const getState = () => state
function publish(next: State) {
  state = next
  for (const notify of listeners.values()) notify()
}

function unregister() {
  void registration?.then(
    (remove) => remove.forEach((off) => off()),
    () => {},
  )
  registration = undefined
}

function receive(event: AccountUpdate | MarketUpdate) {
  const account = state.account
  if (!account || !listeners.size || pending || event.sessionId !== account.sessionId) return
  const key = 'accountRef' in event ? event.accountRef : stockKey(event)
  if (
    'accountRef' in event ? key !== account.accountRef : !account.instruments.some((s) => stockKey(s) === key)
  )
    return
  const revision = revisions.get(key) ?? account.revision
  if (event.revision <= revision) return
  if (event.revision > revision + 1) {
    reload()
    return
  }
  revisions.set(key, event.revision)
  if ('accountRef' in event) {
    const quotes = new Map(event.exchangeRates.map((q) => [q.accountSequence, q]))
    if (
      quotes.size !== event.exchangeRates.length ||
      quotes.size !== account.portfolios.length ||
      account.portfolios.some((a) => !quotes.has(a.accountSequence))
    ) {
      reload()
      return
    }
    let portfolios = account.portfolios
    account.portfolios.forEach((a, i) => {
      const { buyRate, sellRate, isOpenapiOrderable } = quotes.get(a.accountSequence)!
      if (a.buyRate === buyRate && a.sellRate === sellRate && a.isOpenapiOrderable === isOpenapiOrderable)
        return
      if (portfolios === account.portfolios) portfolios = portfolios.slice()
      portfolios[i] = { ...a, buyRate, sellRate, isOpenapiOrderable }
    })
    scheduleDelay(account.pollIntervalMs)
    publish({
      ...state,
      status: state.status === 'delayed' ? 'ready' : state.status,
      account: {
        ...account,
        portfolios,
        baseRate: event.baseRate,
        dataAt: event.dataAt,
        receivedAt: Date.now(),
        nextPollInMs: account.pollIntervalMs,
        summary: event.summary,
      },
    })
  } else {
    const instruments = account.instruments.map((item) =>
      stockKey(item) !== key
        ? item
        : {
            ...item,
            price: event.price,
            change: event.change,
            book: event.book ?? (item.price === event.price ? item.book : undefined),
          },
    )
    publish({ ...state, account: { ...account, instruments } })
  }
}

async function register() {
  const market = await listenToMarket(receive)
  try {
    return [market, await listenToAccount(receive)]
  } catch (error) {
    market()
    throw error
  }
}

export function reload() {
  requestSnapshot(listeners.keys().next().value)
}

export function requestSnapshot(id?: string) {
  const previous = state.status
  if (pending || !id) return
  const request = ++generation
  pending = true
  requestStarted = Date.now()
  scheduleDelay(0)
  publish({ ...state, status: 'loading' })
  registration ??= register()
  void registration
    .then(() => snapshot(id))
    .then(
      (account) => {
        if (request !== generation) return
        pending = false
        const current = state.account
        if (
          account.workspaceId !== id ||
          (current &&
            current.sessionId === account.sessionId &&
            account.revision < Math.max(current.revision, ...revisions.values()))
        ) {
          publish({ ...state, status: 'failed' })
          return
        }
        revisions.clear()
        scheduleDelay(account.pollIntervalMs)
        publish({
          status: 'ready',
          account: { ...account, receivedAt: Date.now() },
          refresh: state.refresh + 1,
        })
      },
      () => {
        if (request !== generation) return
        pending = false
        unregister()
        publish({ ...state, status: 'failed' })
      },
    )
  // 수동 조회를 시작한 종목이나 계좌가 바뀌면 이 요청만 무효화한다.
  return () => {
    if (request !== generation || !pending) return
    ++generation
    pending = false
    scheduleDelay(state.account?.pollIntervalMs ?? 0)
    publish({ ...state, status: previous })
  }
}

export function watchFailed() {
  if (!pending && listeners.size) publish({ ...state, status: 'failed' })
}

function pageShown(event: PageTransitionEvent) {
  if (event.persisted) resume()
}

function resume() {
  if (document.visibilityState !== 'visible') return
  if (pending && Date.now() - requestStarted >= responseGraceMs) pending = false
  reload()
}

// 스냅샷은 바로, 구독 이벤트는 다음 예정 시각부터 응답 지연을 판단한다.
function scheduleDelay(interval: number) {
  clearTimeout(timer)
  const delay = interval + responseGraceMs
  const deadline = Date.now() + delay
  timer = window.setTimeout(() => {
    if (Date.now() - deadline > responseGraceMs && document.visibilityState === 'visible') {
      resume()
      return
    }
    if (state.status !== 'loading' && state.status !== 'ready') return
    if (pending) {
      generation++
      pending = false
    }
    publish({ ...state, status: 'delayed' })
  }, delay)
}

export function subscribe(id: string, notify: () => void) {
  listeners.set(id, notify)
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', pageShown)
    if (state.status === 'idle') reload()
    else if (state.status === 'ready') {
      scheduleDelay(state.account!.pollIntervalMs)
      registration = register()
      void registration.catch(() => {
        unregister()
        watchFailed()
      })
    }
  }
  return () => {
    listeners.delete(id)
    if (listeners.size) return
    generation++
    pending = false
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pageshow', pageShown)
    unregister()
    if (state.status !== 'ready') state = { status: 'idle', refresh: state.refresh }
  }
}
