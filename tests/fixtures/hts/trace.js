'use strict'

// 합성 계좌로 만든 요청만 기록한다. 헤더와 본문은 작업별로 필요한 필드만 구성한다.
const traces = []
const routes = {
  buyable: [terms.buyingPower, 'GET', '/buyable-amount', 37],
  sellable: [terms.sellable, 'GET', '/sellable-quantity', 31],
  order: ['신규 주문', 'POST', '', 64],
  cancel: ['주문 취소', 'POST', '', 52],
}
const traceKeys = {
  buyable: [['currency'], ['currency', 'buying_power']],
  sellable: [
    ['symbol', 'market'],
    ['symbol', 'market', 'sellable_quantity'],
  ],
  order: [
    ['symbol', 'market', 'side', 'order_type', 'price', 'quantity'],
    [
      'order_id',
      'order_date',
      'ordered_at',
      'currency',
      'expected_order_price',
      'expected_order_amount',
      'expected_fee',
      'expected_tax',
    ],
  ],
  cancel: [[], ['order_id', 'original_order_id']],
}
function traceFields(fields, source) {
  const data = {}
  for (const key of fields) {
    const value = source?.[key]
    if (['order_id', 'original_order_id'].includes(key)) {
      if (typeof value !== 'string' || !/^(KR|US)-\d{8}-\d{3}-\d{10}$/.test(value)) return
    } else if (key === 'symbol') {
      if (typeof value !== 'string' || !Object.hasOwn(lookup, value)) return
    } else if (key === 'market') {
      if (!universe.some((s) => s.market === value)) return
    } else if (key === 'order_date' || key === 'ordered_at') {
      if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d\.\d\d\d\+09:00)?$/.test(value))
        return
    } else if (key === 'side' || key === 'currency' || key === 'order_type') {
      if (!['BUY', 'SELL', 'USD', 'KRW', 'MARKET', 'LIMIT'].includes(value)) return
    } else if (!Number.isFinite(value) || value < 0) return
    data[key] = value
  }
  return data
}
const clockStart = Date.now()
function mockTime() {
  return new Date(Date.parse('2026-12-23T14:27:00Z') + Date.now() - clockStart).toISOString().slice(11, 19)
}
function recordTrace(kind, a, input, output, time = mockTime()) {
  if (!Object.hasOwn(routes, kind) || !accounts.includes(a)) return
  const request = traceFields(traceKeys[kind][0], input)
  const result = traceFields(traceKeys[kind][1], output)
  if (!request || !result || typeof time !== 'string' || !/^\d\d:\d\d:\d\d$/.test(time)) return
  const [title, method, suffix, ms] = routes[kind]
  const headers = { 'account-sequence': String(a.accountSequence) }
  if (kind === 'order') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = crypto.randomUUID()
  }
  let path = '/api/v1/orders' + suffix
  if (method === 'GET') path += '?' + new URLSearchParams(request)
  if (kind === 'cancel') path += '/' + encodeURIComponent(result.original_order_id) + '/cancel'
  const data_at = '2026-12-23T' + time + '+09:00'
  traces.unshift({
    time,
    title,
    method,
    path,
    status: 200,
    ms,
    request: {
      headers,
      ...(method === 'GET' ? { query: request } : kind === 'order' ? { body: request } : {}),
    },
    response: { headers: { 'Content-Type': 'application/json' }, body: { result: { data_at, ...result } } },
  })
  if (traces.length > 100) traces.pop()
}
function traceStock() {
  const s = current(),
    a = account()
  const currency = s.us ? 'USD' : 'KRW'
  recordTrace('buyable', a, { currency }, { currency, buying_power: a.power[+s.us] / (s.us ? 100 : 1) })
  const instrument = { symbol: s.id, market: s.market }
  recordTrace('sellable', a, instrument, { ...instrument, sellable_quantity: position(s, a)[2] })
}
function traceOrder(a, o) {
  const s = lookup[o.symbol]
  if (o.action === 'CANCEL') {
    recordTrace('cancel', a, null, { order_id: o.id, original_order_id: o.original }, o.time)
    return
  }
  if (o.action !== 'NEW_ORDER') return
  const price = (o.price ?? 0) / (s.us ? 100 : 1)
  recordTrace(
    'order',
    a,
    {
      symbol: s.id,
      market: s.market,
      side: o.side,
      order_type: o.type,
      price,
      quantity: o.quantity,
    },
    {
      order_id: o.id,
      order_date: s.us ? '2026-12-22' : '2026-12-23',
      ordered_at: '2026-12-23T' + o.time + '.000+09:00',
      currency: s.us ? 'USD' : 'KRW',
      expected_order_price: price,
      expected_order_amount: (o.expectedAmount ?? o.price * o.quantity) / (s.us ? 100 : 1),
      expected_fee: 0,
      expected_tax: 0,
    },
    o.time,
  )
}
// 저장된 요청 예시다. 주문 내역을 열거나 다시 읽을 때 키를 발급하지 않는다.
function seedOrderTraces() {
  const examples = accounts.flatMap((a) => a.orders.map((o) => ({ a, o })))
  examples.sort((x, y) => x.o.time.localeCompare(y.o.time)).forEach(({ a, o }) => traceOrder(a, o))
}
function relatedTraces(id) {
  const orders = bySymbol()
  const root = orders.find((o) => o.id === id)
  if (!root) return []
  const ids = new Set([id])
  // 정정 전후 원주문과 취소 주문은 같은 계좌 안에서만 연결한다.
  let before
  do {
    before = ids.size
    for (const o of orders) {
      if (!o.original) continue
      if (ids.has(o.original) || ids.has(o.id)) {
        ids.add(o.original)
        ids.add(o.id)
      }
    }
  } while (ids.size !== before)
  return traces.filter(
    (t) =>
      t.request.headers['account-sequence'] === String(account().accountSequence) &&
      ids.has(t.response.body.result.order_id),
  )
}
async function copyText(button, text) {
  const original = button.innerHTML
  button.disabled = true
  try {
    await navigator.clipboard.writeText(text)
    button.textContent = '복사됨'
  } catch {
    const fallback = document.createElement('textarea')
    fallback.value = text
    fallback.setAttribute('aria-label', '직접 복사할 내용')
    button.parentElement.after(fallback)
    fallback.select()
    if (document.execCommand('copy')) {
      fallback.remove()
      button.textContent = '복사됨'
    } else {
      button.textContent = '⌘C로 복사'
      fallback.onblur = () => fallback.remove()
    }
  }
  setTimeout(() => {
    button.innerHTML = original
    button.disabled = false
  }, 1500)
}

function showTraces(id) {
  const list = id ? relatedTraces(id) : traces
  dialog(
    id ? '주문 트레이스' : 'API 트레이스',
    `
    <div class="trace-tools"><span>${id ? htmlText(id) : '모의 API · KST · 최근 100건'}</span>
    ${id ? `<button data-action="detail" data-id="${id}">주문 상세로</button>` : '<button id="clear-traces">비우기</button>'}</div>
    <div class="trace-body">
      <div class="trace-index">
        ${list.map((t, i) => `<button data-entry="${i}"><time>${t.time}</time><b class="${t.method}">${t.method}</b><span>${t.title}<small>모의 ${t.request.headers['account-sequence']} · ${t.request.body?.symbol ?? t.request.query?.symbol ?? t.request.query?.currency ?? t.response.body.result.original_order_id?.slice(-10)}</small></span><strong>${t.status}</strong><small>${t.ms} ms</small></button>`).join('')}
      </div>
      <div class="trace-view">
        <div class="row"><code></code><button id="copy-trace">${icon('copy', 15)}기록 복사</button></div>
        <div class="payload"><div><b>요청</b><pre></pre></div><div><b>응답</b><pre></pre></div></div>
      </div>
    </div>
    <p class="empty" hidden>${id ? '이 주문과 연결된 신규·취소 기록이 없습니다.' : `기록이 없습니다. 종목이나 주문 계좌를 선택하면 ${terms.buyingPower}·${terms.sellable} 조회가 표시됩니다.`}</p>
    <small class="privacy">인증 정보 제외　·　모의 계좌 순번, 주문번호, 멱등키와 금액이 포함됩니다.</small>`,
    'trace-drawer',
  )
  function choose(i) {
    const entry = list[i]
    $('.trace-body').hidden = !entry
    $('.trace-drawer .empty').hidden = !!entry
    if (!id) $('#clear-traces').disabled = !entry
    if (!entry) {
      $('.trace-body').replaceChildren()
      return
    }
    for (const el of modal.querySelectorAll('[data-entry]'))
      el.setAttribute('aria-pressed', el.dataset.entry === String(i))
    $('.trace-view code').textContent = entry.method + ' ' + entry.path
    const [request, response] = modal.querySelectorAll('pre')
    request.textContent = JSON.stringify(entry.request, null, 2)
    response.textContent = JSON.stringify(entry.response, null, 2)
    request.scrollTop = response.scrollTop = 0
    $('#copy-trace').onclick = (e) =>
      copyText(e.currentTarget, JSON.stringify({ mock: true, ...entry }, null, 2))
  }
  $('.trace-index').onclick = (e) => {
    const target = e.target.closest('[data-entry]')
    if (target) choose(Number(target.dataset.entry))
  }
  if (!id)
    $('#clear-traces').onclick = () => {
      traces.length = 0
      choose(0)
    }
  choose(0)
}
