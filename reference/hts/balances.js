'use strict'

// 센트 × 달러당 0.01원 단위의 환율. 부호와 관계없이 원 단위에서 한 번만 반올림한다.
function toWon(cents, fx) {
  const scaled = BigInt(cents) * BigInt(fx)
  return (scaled + (scaled < 0n ? -5000n : 5000n)) / 10000n
}
const krw = (n, s, fx = baseRate) => (s.us ? Number(toWon(n, fx)) : n)
const rateLabel = (fx) => num(Math.floor(fx / 100)) + '.' + String(fx % 100).padStart(2, '0') + '원'
const orderReference = (cents) => '약 ' + money(toWon(cents, baseRate))
function balanceValue(n, s, a, profit = false) {
  const format = profit ? signed : money
  const native = format(n, s)
  if (!s.us) return native
  const converted = format(krw(n, s, a.appliedRate))
  const [primary, secondary] = space.won ? [converted, native] : [native, converted]
  return `<span class="dual"><span>${primary}</span><small>${secondary}</small></span>`
}
function balanceToggle() {
  return `<div class="switches unit-switch" role="group" aria-label="잔고 표시 통화">${['기본', '원화환산'].map((text, i) => `<button data-action="unit" data-id="${i}" aria-pressed="${space.won === !!i}">${text}</button>`).join('')}</div>`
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
function holdingSheet(a, index, rows, deposit) {
  const { sort, direction } = space.holdingSort[index]
  if (sort) {
    const key = (r) => (['quantity', 'change'].includes(sort) ? r[sort] : krw(r[sort], r.s, a.appliedRate))
    rows.sort(
      (first, second) =>
        direction *
        (sort === 'name' ? first.name.localeCompare(second.name, 'ko') : key(first) - key(second)),
    )
  }
  return `<section class="sheet positions" aria-label="${a.name}">
    <div class="row panel-head"><h2>${icon('wallet')}${a.name}</h2>
      <div class="account-cash"><span>보유 현금</span><b>${money(a.deposits[0][0])}</b><b>${money(a.deposits[0][1], { us: true })}</b></div>
      <div class="deposit"><span>추정예수금</span><b>${money(deposit)}</b><small>${money(a.deposits[space.day][0])} + ${money(a.deposits[space.day][1], { us: true })}</small></div>
    </div>
    <div class="holding-row labels">${balanceColumns.map(([key, title]) => `<button data-action="sort-positions" data-id="${key}" data-index="${index}" aria-label="${title} 정렬" aria-pressed="${sort === key}">${title} ${sort === key ? (direction === 1 ? '↑' : '↓') : icon('sort', 13)}</button>`).join('')}</div>
    ${rows.map(({ s, quantity, average, value, pnl }) => `<button class="holding-row" data-action="holding" data-id="${s.id}" data-index="${index}"><b>${badge(s)}${s.name}</b><span>${num(quantity)}주</span><span>${balanceValue(average, s, a)}</span><span>${balanceValue(s.price, s, a)}</span><b>${balanceValue(value, s, a)}</b><span class="${tint(pnl)}">${balanceValue(pnl, s, a, true)}</span><b class="${tint(pnl)}">${rate(s.price - average, average)}</b></button>`).join('')}
    <div class="rate-note">${terms.appliedRate}　1 USD = ${rateLabel(a.appliedRate)}　·　원화 평가 추정액</div>
  </section>`
}
function myAccount() {
  const day = space.day
  const deposit = (a) => a.deposits[day][0] + Number(toWon(a.deposits[day][1], baseRate))
  const sum = (fn) => accounts.reduce((n, a) => n + fn(a), 0)
  const cashKRW = sum((a) => a.deposits[0][0]),
    cashUSD = sum((a) => a.deposits[0][1])
  const positions = accounts.map(holdings)
  let domestic = 0,
    overseas = 0,
    foreign = 0
  positions.forEach((rows, i) => {
    for (const { s, value } of rows) {
      if (s.us) {
        overseas += value
        foreign += krw(value, s, accounts[i].appliedRate)
      } else domestic += value
    }
  })
  const balances = [
    ['잔고 ' + terms.valuation, domestic + foreign, '전체 계좌'],
    ['한국 주식', domestic, 'KRW'],
    ['미국 주식', foreign, money(overseas, { us: true })],
    ['추정예수금', sum(deposit), ['오늘', 'D+1', 'D+2'][day] + ' 기준'],
  ]
  return `<div class="page accounts-page"><div class="page-title"><h1>내 계좌</h1><div class="row"><small>예수금 기준</small>
    <div class="switches">${['오늘', 'D+1', 'D+2'].map((name, i) => `<button data-action="day" data-id="${i}" aria-pressed="${day === i}">${name}</button>`).join('')}</div></div></div>
    <section class="sheet account-overview">
      <div class="totals">${balances.map(([k, n, hint]) => `<div><span>${k}</span><strong>${money(n)}</strong><small>${hint}</small></div>`).join('')}</div>
      <div class="cash-total"><b>보유 현금 <small>오늘</small></b>
      <span>원화 <strong>${money(cashKRW)}</strong></span><span>달러 <strong>${money(cashUSD, { us: true })}</strong></span>
      <small>예수금 ${terms.baseRate}　1 USD = ${rateLabel(baseRate)}</small></div>
    </section>
    <div class="row balances-heading"><h2>계좌별 잔고</h2>${balanceToggle()}</div>
    ${accounts.map((a, i) => holdingSheet(a, i, positions[i], deposit(a))).join('')}</div>`
}
