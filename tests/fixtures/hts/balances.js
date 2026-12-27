'use strict'

// 센트 × 달러당 0.01원 단위의 환율. 부호와 관계없이 원 단위에서 한 번만 반올림한다.
function toWon(cents, fx) {
  const scaled = BigInt(cents) * BigInt(fx)
  return (scaled + (scaled < 0n ? -5000n : 5000n)) / 10000n
}
const krw = (n, s, fx = baseRate) => (s.us ? Number(toWon(n, fx)) : n)
const rateLabel = (fx) => num(Math.floor(fx / 100)) + '.' + String(fx % 100).padStart(2, '0') + '원'
const valuationRate = (a) => (a?.isOpenapiOrderable && a.buyRate && a.sellRate ? a.sellRate : baseRate)
function referenceAccount(list) {
  return list.filter((a) => a.isOpenapiOrderable).sort((a, b) => a.accountSequence - b.accountSequence)[0]
}
function infoTip(id, label, content) {
  return `<div class="info-tip">
    <button type="button" aria-label="${label}" aria-describedby="${id}">${icon('info', 14)}</button>
    <div role="tooltip" id="${id}" hidden>${content}</div>
  </div>`
}
function exchangeRates(a, list = []) {
  const unavailable = '조회 불가 · 고시환율 기준'
  const valid = (account) => account?.isOpenapiOrderable && account.buyRate && account.sellRate
  const differs = list.some((other) =>
    valid(other) ? !valid(a) || a.buyRate !== other.buyRate || a.sellRate !== other.sellRate : !!valid(a),
  )
  const comparison = differs
    ? `<table class="rate-compare" aria-label="계좌별 적용환율">
      <thead><tr><th scope="col">계좌</th><th scope="col">달러 매수</th><th scope="col">달러 매도</th></tr></thead>
      <tbody>${list.map((other) => `<tr><th scope="row">${other.name}</th>${valid(other) ? `<td>${rateLabel(other.buyRate)}</td><td>${rateLabel(other.sellRate)}</td>` : `<td colspan="2">${unavailable}</td>`}</tr>`).join('')}</tbody>
    </table><p>원화환산에는 각 계좌의 달러 매도 환율을 사용합니다.</p>`
    : ''
  const source = infoTip(
    'fx-note',
    '환율 안내',
    `<strong>${terms.baseRate}</strong>서울외국환중개 매매기준율입니다.
    <strong class="fx-help">${terms.appliedRate}${a ? `<small>${a.name}${list.length ? ' 기준' : ''}</small>` : ''}</strong>
    달러를 살 때와 팔 때의 예상 환율입니다.<br>실제 환전 시 달라질 수 있습니다.${comparison}`,
  )
  return `<div class="exchange-rates" role="group" aria-label="달러 환율">
    <div class="base-rate"><div class="rate-label">${terms.baseRate}${source}</div><b>${rateLabel(baseRate)}</b></div>
    <div class="${a ? 'fx-pair' : 'fx-missing'}" role="group" aria-label="${terms.appliedRate}">
      <div class="rate-label">달러 매수</div><div class="rate-label">달러 매도</div>
      ${valid(a) ? `<b>${rateLabel(a.buyRate)}</b><b>${rateLabel(a.sellRate)}</b>` : `<span>${unavailable}</span>`}
    </div>
  </div>`
}
for (const event of ['mouseover', 'focusin', 'click', 'mouseout', 'focusout']) {
  document.addEventListener(event, (e) => {
    const help = e.target.closest('.info-tip')
    if (!help || help.contains(e.relatedTarget)) return
    help.querySelector('[role=tooltip]').hidden = event === 'mouseout' || event === 'focusout'
  })
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape')
    document.querySelectorAll('.info-tip [role="tooltip"]').forEach((note) => (note.hidden = true))
})

function balanceValue(n, s, a, profit = false) {
  const format = profit ? signed : money
  return s.us && space.won ? format(krw(n, s, valuationRate(a))) : format(n, s)
}
function balanceToggle() {
  return `<div class="switches unit-switch" role="group" aria-label="표시 통화">${['기본', '원화환산'].map((text, i) => `<button data-action="unit" data-id="${i}" aria-pressed="${space.won === !!i}">${text}</button>`).join('')}</div>`
}
function accountPosition(s) {
  const a = account()
  const [count, average] = position(s, a)
  const pnl = count * (s.price - average)
  const rows = [
    [terms.holdings, num(count) + '주'],
    [terms.averagePrice, balanceValue(average, s, a)],
    [terms.valuation, balanceValue(s.price * count, s, a)],
    [terms.unrealized, balanceValue(pnl, s, a, true), tint(pnl)],
    [terms.returnRate, count ? rate(s.price - average, average) : '—', tint(pnl)],
  ]
  return `<section class="position ${s.us ? 'overseas' : ''}"><div class="row panel-head"><h2>보유 잔고</h2>${s.us && count ? balanceToggle() : `<small>${a.name}</small>`}</div>
    ${count ? rows.map(([k, v, c]) => `<div class="row"><span>${k}</span><b class="${c || ''}">${v}</b></div>`).join('') : '<p class="empty">이 계좌에 보유한 수량이 없습니다</p>'}
    </section>`
}
const balanceColumns = [
  ['name', '보유 종목'],
  ['quantity', terms.holdings],
  ['average', terms.averagePrice],
  ['price', '현재가'],
  ['value', terms.valuation],
  ['pnl', terms.unrealized],
  ['change', terms.returnRate],
]
function holdings(a) {
  return Object.entries(a.holdings).map(([id, [quantity, average]]) => {
    const s = lookup[id]
    return {
      s,
      name: s.name,
      quantity,
      average,
      price: s.price,
      value: s.price * quantity,
      pnl: (s.price - average) * quantity,
      change: (s.price - average) / average,
    }
  })
}
const dollarValue = (a) => (space.won ? Number(toWon(a.deposits[0][1], valuationRate(a))) : a.deposits[0][1])
function funds(krwCash, usdCash, deposit) {
  return `<div class="funds">
    <div class="cash"><span>보유 현금</span><div class="cash-unit"><span>원화</span><b>${money(krwCash)}</b></div><div class="cash-unit dollars"><span>${space.won ? '달러 환산' : '달러'}</span><b>${money(usdCash, { us: !space.won })}</b></div></div>
    <div class="deposit"><span>추정예수금</span><b>${money(deposit)}</b></div>
  </div>`
}
function holdingSheet(a, index, rows, deposit) {
  const { sort, direction } = space.holdingSort[index]
  if (sort) {
    const key = (r) => (['quantity', 'change'].includes(sort) ? r[sort] : krw(r[sort], r.s, valuationRate(a)))
    rows.sort(
      (first, second) =>
        direction *
        (sort === 'name' ? first.name.localeCompare(second.name, 'ko') : key(first) - key(second)),
    )
  }
  return `<section class="sheet positions" aria-label="${a.name}">
    <div class="row panel-head"><h2>${icon('wallet')}${a.name}</h2>
      ${funds(a.deposits[0][0], dollarValue(a), deposit)}
    </div>
    <div class="holding-row labels">${balanceColumns.map(([key, title]) => `<button data-action="sort-positions" data-id="${key}" data-index="${index}" aria-label="${title} 정렬" aria-pressed="${sort === key}">${title} ${sort === key ? (direction === 1 ? '↑' : '↓') : icon('sort', 13)}</button>`).join('')}</div>
    ${rows.map(({ s, quantity, average, value, pnl }) => `<button class="holding-row" data-action="holding" data-id="${s.id}" data-index="${index}"><b>${badge(s)}${s.name}</b><span>${num(quantity)}주</span><span>${balanceValue(average, s, a)}</span><span>${balanceValue(s.price, s, a)}</span><b>${balanceValue(value, s, a)}</b><span class="${tint(pnl)}">${balanceValue(pnl, s, a, true)}</span><b class="${tint(pnl)}">${rate(s.price - average, average)}</b></button>`).join('')}
  </section>`
}
function myAccount() {
  const day = space.day
  const deposit = (a) => a.deposits[day][0] + Number(toWon(a.deposits[day][1], baseRate))
  const sum = (fn) => accounts.reduce((n, a) => n + fn(a), 0)
  const cashKRW = sum((a) => a.deposits[0][0]),
    cashUSD = sum(dollarValue)
  const positions = accounts.map(holdings)
  let domestic = 0,
    overseas = 0,
    foreign = 0
  positions.forEach((rows, i) => {
    for (const { s, value } of rows) {
      if (s.us) {
        overseas += value
        foreign += krw(value, s, valuationRate(accounts[i]))
      } else domestic += value
    }
  })
  const balances = [
    ['잔고 ' + terms.valuation, money(domestic + foreign)],
    ['한국 주식', money(domestic)],
    ['미국 주식', space.won ? money(foreign) : money(overseas, { us: true })],
  ]
  return `<div class="page accounts-page"><div class="page-title"><h1>내 계좌</h1>${exchangeRates(referenceAccount(accounts), accounts)}<div class="row"><small>예수금 기준</small>
    <div class="switches" role="group" aria-label="예수금 기준">${['오늘', 'D+1', 'D+2'].map((name, i) => `<button data-action="day" data-id="${i}" aria-pressed="${day === i}">${name}</button>`).join('')}</div>${balanceToggle()}</div></div>
    <section class="sheet account-overview">
      <div class="totals">${balances.map(([k, amount]) => `<div class="valuation"><span>${k}</span><strong>${amount}</strong></div>`).join('')}
        ${funds(cashKRW, cashUSD, sum(deposit))}
      </div>
    </section>
    <h2 class="balances-heading">계좌별 잔고</h2>
    ${accounts.map((a, i) => holdingSheet(a, i, positions[i], deposit(a))).join('')}</div>`
}
