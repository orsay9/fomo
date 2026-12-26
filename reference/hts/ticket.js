'use strict'

// 미국 시장가의 현재가 대비 가산·차감 폭. 100bp = 1%다.
const marketRules = { usOffsetBps: 700 }

function usMarketPrice(s, buy) {
  const offset = marketRules.usOffsetBps
  if (!Number.isInteger(offset) || offset < 0 || offset >= 10000 || !(s.price > 0)) return null
  // 주문 여력을 과대평가하지 않도록 모의 매수 비용은 올리고 매도 대금은 내린다.
  const ticks = (s.price * (10000 + (buy ? offset : -offset))) / (10000 * s.tick)
  return (buy ? Math.ceil(ticks) : Math.floor(ticks)) * s.tick
}
function marketBasis(s, buy) {
  if (!s.us) return '상한가'
  return `현재가 ${buy ? '+' : '−'}${num(marketRules.usOffsetBps / 100)}%`
}

// 입력 형식과 호가 단위를 별도로 확인한다. 양의 정수·유효 소수만 증감한다.
function parse(text, usd) {
  const parts = text.split('.')
  if (parts.length > 2 || (parts.length === 2 && (!usd || !/^\d{1,2}$/.test(parts[1])))) return null
  if (!/^(\d+|\d{1,3}(,\d{3})+)$/.test(parts[0])) return null
  const whole = parts[0].replaceAll(',', '')
  if (whole.length > 12) return null
  const n = Number(whole) * (usd ? 100 : 1) + Number((parts[1] ?? '').padEnd(2, '0'))
  return n > 0 ? n : null
}
function edit(key, n) {
  if (!n || n < 1 || (key === 'price' && draft().type === 'MARKET')) return
  const val = key === 'qty' ? num(n) : money(n, current(), false).replace('$', '')
  if (!parse(val, key === 'price' && current().us)) return
  draft()[key] = val
  draft().edited = true
  fillOrder()
}
function step(key, dir) {
  const s = current(),
    value = parse(draft()[key], key === 'price' && s.us)
  if (value === null) return
  const tick = key === 'qty' ? 1 : s.tick
  edit(key, dir > 0 ? value + tick - (value % tick) : value - (value % tick || tick))
}

function field(name, label, unit, disabled = false) {
  const locked = disabled ? 'disabled' : ''
  return `<div class="field ${disabled ? 'locked' : ''}"><span>${label}</span>
    <input name="${name}" aria-label="${label}" autocomplete="off" inputmode="${name === 'price' ? 'decimal' : 'numeric'}" maxlength="20" ${locked}><b>${unit}</b>
    <button type="button" data-action="step" data-id="${name}" data-dir="-1" aria-label="${label} 감소" ${locked}>${icon('minus', 16)}</button>
    <button type="button" data-action="step" data-id="${name}" data-dir="1" aria-label="${label} 증가" ${locked}>${icon('plus', 16)}</button></div>`
}
function orderCapacity(s) {
  const a = account()
  return draft().side === '매수'
    ? `<div class="row capacity"><span>${terms.buyingPower}</span>${s.us ? `<small class="power-won">${orderReference(a.power[1])}</small>` : ''}<b>${money(a.power[+s.us], s)}</b></div>`
    : `<div class="row capacity"><span>${terms.sellable}</span><b>${num(position(s, a)[2])}주</b></div>`
}
function orderPanel(s) {
  const d = draft(),
    market = d.type === 'MARKET'
  const priceLabel = market ? '예상 ' + terms.fillPrice : orderTypes.LIMIT
  const amountLabel = market ? '예상 ' + terms.orderAmount : terms.orderAmount
  return `<section class="ticket">
    <div class="row panel-head"><h2>주문</h2>
      <label class="account-select"><select aria-label="주문 계좌">${accounts.map((a, i) => `<option value="${i}" ${selected().account === i ? 'selected' : ''}>${a.name}</option>`).join('')}</select>${icon('down', 15)}</label>
    </div>
    <form class="${d.side === '매수' ? 'buy' : 'sell'}">
      <div class="sides">${['매수', '매도'].map((label) => `<button type="button" data-action="side" data-id="${label}" aria-pressed="${label === d.side}">${label}</button>`).join('')}</div>
      <div class="types" role="group" aria-label="주문 유형">
        ${Object.entries(orderTypes)
          .map(
            ([type, label]) =>
              `<button type="button" data-action="type" data-id="${type}" aria-pressed="${type === d.type}">${label}</button>`,
          )
          .join('')}
        <small id="holding-change"></small>
      </div>
      ${field('price', priceLabel, s.us ? 'USD' : '원', market)}
      ${field('qty', '수량', '주')}
      <div class="fractions">${[25, 50, 75, 100].map((n) => `<button type="button" data-action="portion" data-id="${n}">${n === 100 ? '최대' : n + '%'}</button>`).join('')}</div>
      ${orderCapacity(s)}
      <div class="projection" role="status" title="입력 수량 전부 체결 및 현재가 유지 가정 · 수수료와 세금 제외"></div>
      <div class="row amount">
        <span>${amountLabel}</span>
        ${market ? `<small class="order-basis">${marketBasis(s, d.side === '매수')}</small>` : ''}
        <strong id="total"></strong>
      </div>
      <button type="submit" class="submit">${d.side} 미리보기</button>
    </form>
  </section>`
}

// 주문 여력과 예상 주문 금액에는 주문 기준 가격을, 예상 손익에는 체결 추정 가격을 쓴다.
function validate() {
  const s = current(),
    d = draft(),
    a = account()
  const market = d.type === 'MARKET',
    buy = d.side === '매수'
  const qty = parse(d.qty, false)
  const fillPrice = market ? (buy ? s.book.asks : s.book.bids)[0]?.price : parse(d.price, s.us)
  const orderPrice = !market ? fillPrice : s.us ? usMarketPrice(s, buy) : upperLimits[s.id]
  const total = orderPrice && qty ? BigInt(orderPrice) * BigInt(qty) : 0n
  const power = a.power[+s.us],
    sellable = position(s, a)[2]
  const validPrice = fillPrice > 0 && orderPrice > 0 && fillPrice % s.tick === 0
  const max = !validPrice ? 0 : buy ? Math.floor(power / orderPrice) : sellable
  let error = ''
  if (!validPrice)
    error = market
      ? '현재가와 호가를 확인할 수 없어 시장가를 추정할 수 없습니다.'
      : '지정가를 ' + money(s.tick, s) + ' 단위로 입력하세요.'
  else if (!qty) error = '수량은 1주 이상 정수로 입력하세요.'
  else if (!buy && qty > sellable) error = terms.sellable + '을 초과했습니다.'
  else if (buy && qty > max)
    error = market
      ? marketBasis(s, buy) + ' 기준 주문 가능 수량은 ' + num(max) + '주입니다.'
      : terms.buyingPower + '을 초과했습니다.'
  else if (total > (s.us ? 10000000n : 100000000n)) error = '1회 주문 한도를 초과했습니다.'
  const outside = market && s.us && (buy ? fillPrice > orderPrice : fillPrice < orderPrice)
  const estimate = validPrice && !outside ? fillPrice : null
  const fillAmount = error || estimate === null ? null : estimate * qty
  return { orderPrice, fillPrice: estimate, fillAmount, qty, market, buy, total, max, error }
}

const noFillEstimate = '최우선 호가가 예상 주문 가격 범위를 벗어나 체결 금액을 추정할 수 없습니다.'
function projection(s, order) {
  const { fillPrice, fillAmount, qty, buy, error } = order
  const [held, average] = position(s, account())
  const next = buy ? held + qty : held - qty
  $('#holding-change').textContent =
    `${terms.holdings} ${num(held)}주` + (fillAmount === null ? '' : ` → ${num(next)}주`)
  if (error) return `<small id="error">${error}</small>`
  if (fillAmount === null) return `<small>${noFillEstimate}</small>`
  const before = held ? rate(s.price - average, average) : '—'
  const line = (label, value) => `<div class="row"><span>${label}</span><b>${value}</b></div>`
  const delta = (from, to, style = '') =>
    `<small>${from}</small>${icon('right', 13)}<strong class="${style}">${to}</strong>`
  if (buy) {
    const cost = held * average + fillAmount
    const gain = s.price * next - cost
    return (
      line(
        '예상 ' + terms.averagePrice,
        delta(held ? money(average, s) : '—', money(Math.round(cost / next), s)),
      ) + line('예상 ' + terms.returnRate, delta(before, rate(gain, cost), tint(gain)))
    )
  }
  const realized = (fillPrice - average) * qty
  return (
    line(
      '잔여 주식 ' + terms.returnRate,
      delta(before, next ? before : '전량 매도', next ? tint(s.price - average) : ''),
    ) +
    line(
      '예상 실현손익',
      `<strong class="${tint(realized)}">${signed(realized, s)} (${rate(fillPrice - average, average)})</strong>`,
    )
  )
}
function updateOrder() {
  const s = current(),
    order = validate()
  const { fillPrice, total, market, max, error } = order
  if (market) $('[name=price]').value = fillPrice ? money(fillPrice, s, false).replace('$', '') : '—'
  for (const button of document.querySelectorAll('.fractions button')) {
    button.disabled = !max
    button.title = max ? num(Math.max(1, Math.floor((max * Number(button.dataset.id)) / 100))) + '주' : ''
  }
  const amount = $('#total')
  amount.textContent = error ? '—' : money(total, s)
  if (s.us && !error) amount.title = orderReference(total)
  else amount.removeAttribute('title')
  $('.projection').innerHTML = projection(s, order)
  $('.submit').disabled = !!error
  if (dirty(selected()) !== !!$('.chosen .draft-dot')) navigation()
}
function previewAmounts(s, order) {
  const { qty, orderPrice, fillPrice, fillAmount, total, market, buy } = order
  const row = (price, amount) =>
    `<div class="row"><span>${money(price, s)} × ${num(qty)}주</span><strong>${money(amount, s)}</strong></div>`
  if (!market) {
    const converted = s.us ? `<p class="basis">한 주당 ${orderReference(orderPrice)}</p>` : ''
    return row(orderPrice, total) + converted
  }
  const basis = marketBasis(s, buy)
  const estimate =
    fillAmount === null
      ? `<p>${noFillEstimate}</p>`
      : `<p class="basis">최우선 ${buy ? '매도' : '매수'}호가 기준 예상 ${terms.fillAmount}</p>${row(fillPrice, fillAmount)}`
  return `<p class="basis">${basis} 기준 예상 ${terms.orderAmount}</p>${row(orderPrice, total)}
    ${estimate}
    <p class="caution">실제 주문 금액과 체결 금액은 달라질 수 있습니다.<br>일부 또는 전부가 체결되지 않을 수 있습니다.</p>`
}
function fillOrder() {
  for (const key of ['price', 'qty']) {
    const input = $('[name="' + key + '"]')
    if (input.disabled) continue
    input.value = draft()[key]
    input.oninput = () => {
      draft()[key] = input.value
      draft().edited = true
      updateOrder()
    }
    input.onkeydown = (e) => {
      if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        step(key, e.key === 'ArrowUp' ? 1 : -1)
      }
    }
  }
  updateOrder()
  $('form').onsubmit = (e) => {
    e.preventDefault()
    const order = validate()
    if (order.error) return
    const s = current(),
      d = draft()
    dialog(
      '주문 미리보기',
      `<div class="review"><h3>${s.name} · ${d.side} · ${orderTypes[d.type]}</h3>
      <p>${account().name} · ${s.market} · ${s.id}</p>
      ${previewAmounts(s, order)}
      </div>
      ${s.us ? `<p>${terms.baseRate} ${rateLabel(baseRate)} · ${terms.orderAmount} ${orderReference(order.total)}<br>자동환전은 결제일 환율이 적용됩니다.</p>` : ''}
      <p>전량 체결 및 현재가 유지 가정 · 수수료와 세금 제외<br>모의 계좌로 실제 주문은 전송되지 않습니다.</p>
      <button class="return" data-action="dismiss">돌아가기</button>`,
    )
  }
}
