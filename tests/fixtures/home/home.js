// 앱의 선 아이콘을 오프라인 시안에서도 같은 크기로 표시한다.
const icons = {
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z',
  chart: 'M6 3v4m0 9v4M3.5 7h5v9h-5ZM17 5v5m0 8v4m-2.5-12h5v8h-5Z',
  close: 'M6 6l12 12M18 6 6 18',
  plus: 'M4 12h16M12 4v16',
  down: 'M6 9l6 6 6-6',
  search: 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  home: 'M3 10 12 3l9 7v10H15v-6H9v6H3Z',
  wallet: 'M20 10V7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15v-5m1-6h-5a3 3 0 0 0 0 6h5Zm-5 3h.1',
  star: 'M12 2.8l2.9 6 6.7.9-4.8 4.7 1.1 6.7-5.9-3.2-5.9 3.2 1.1-6.7-4.8-4.7 6.7-.9Z',
  database: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0m0 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  key: 'M13.5 13.5A6 6 0 1 0 10.5 10.5L3 18v3h4v-3h3v-1.5ZM17 7h.1',
  refresh: 'M20 7v5h-5M4 17v-5h5M20 12a8 8 0 0 0-14-5m-2 5a8 8 0 0 0 14 5',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5M12 7.5v.3',
  log: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
  right: 'M9 6l6 6-6 6',
  sort: 'M8 19V5l-4 4m4-4 4 4m4-4v14l-4-4m4 4 4-4',
  up: 'M6 15l6-6 6 6',
  arrow: 'M3 12h18m-6-6 6 6-6 6',
  back: 'M20 12H4m6 6-6-6 6-6',
  trend: 'M3 18 10 11l4 4 7-9m-6 0h6v6',
}

const $ = (selector) => document.querySelector(selector)
const all = (selector) => document.querySelectorAll(selector)
function icon(name, size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" fill="none"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="${icons[name]}"></path></svg>`
}
for (const el of all('[data-icon]')) {
  const name = el.dataset.icon
  el.outerHTML = icon(name, ['info', 'down', 'close'].includes(name) ? 14 : 16)
}

// 모든 금액은 합성 자료다. 미국 종목의 가격은 센트 단위다.
const markets = {
  kr: { name: '한국', color: 'var(--kr)' },
  us: { name: '미국', color: 'var(--us)' },
}
const fx = 1400
const samples = [
  // 종목명, 거래소, 코드, 현재가, 수량, 평균 단가, 종목별 색상
  ['삼성전자', 'KOSPI', '005930', 82600, 265, 71600, 'var(--kr)'],
  ['KODEX 200', 'KOSPI', '069500', 72480, 200, 64520, '#29b2b1'],
  ['SK하이닉스', 'KOSPI', '000660', 214500, 33, 172400, '#9783e9'],
  ['NAVER', 'KOSPI', '035420', 219000, 17, 226500, '#e7a545'],
  ['현대차', 'KOSPI', '005380', 223000, 11, 203000, '#6aa7dc'],
  ['인베스코 QQQ', 'NASDAQ', 'QQQ', 54000, 21, 50750, 'var(--us)'],
  ['애플', 'NASDAQ', 'AAPL', 22256, 31, 23110, '#4579ec'],
  ['엔비디아', 'NASDAQ', 'NVDA', 13612, 35, 10830, '#25b5a3'],
  ['마이크로소프트', 'NASDAQ', 'MSFT', 42730, 6, 40270, '#e7a545'],
  ['테슬라', 'NASDAQ', 'TSLA', 32325, 5, 33800, '#cf80b1'],
]
function portfolio(multiplier) {
  const cash = { kr: 3485200 * multiplier, us: 128045 * multiplier }
  const deposits = [5277830, 5097830, 4949430].map((amount) => amount * multiplier)
  const holdings = samples.map(([name, exchange, id, price, count, average, color]) => {
    const market = exchange === 'KOSPI' ? 'kr' : 'us'
    const quantity = count * multiplier
    const value = quantity * price
    return {
      name,
      exchange,
      id,
      market,
      price,
      quantity,
      value,
      color,
      won: toWon(value, market),
      originalCost: quantity * average,
      cost: toWon(quantity * average, market),
      rate: (price - average) / average,
    }
  })
  const valuation = sum(holdings, 'won')
  const cost = sum(holdings, 'cost')
  const countries = Object.entries(markets).map(([id, { name, color }]) => {
    const positions = holdings.filter((row) => row.market === id)
    return {
      id,
      market: id,
      name,
      color,
      value: sum(positions, 'value'),
      won: sum(positions, 'won'),
      originalCost: sum(positions, 'originalCost'),
    }
  })
  return { holdings, valuation, cost, countries, cash, deposits }
}
function toWon(n, market) {
  return market === 'us' ? Math.round((n * fx) / 100) : n
}
const sum = (items, key) => items.reduce((acc, item) => acc + item[key], 0)
let snapshot = portfolio(1)
const commas = new Intl.NumberFormat('ko-KR')
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const won = (n) => commas.format(n) + '원'
const percent = (n) => (n * 100).toFixed(2) + '%'
const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '')
const tint = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '')
const columns = [
  ['name', '종목명'],
  ['weight', '비중'],
  ['quantity', '보유 수량'],
  ['price', '현재가'],
  ['value', '평가 금액'],
  ['rate', '수익률'],
]
const ui = {
  scope: 'all',
  converted: false,
  sort: 'weight',
  dir: -1,
  pinned: null,
  hover: null,
}
function money(n, market) {
  return market === 'us' && !ui.converted ? dollars.format(n / 100) : won(toWon(n, market))
}
// 도넛에만 적용한다. 단위 미만을 버렸을 때 원본과 다른 경우만 '약'으로 구분한다.
function chartMoney(value, market) {
  const usd = market === 'us' && !ui.converted
  const n = usd ? value : toWon(value, market)
  // 1억 원 또는 100만 달러(1억 센트) 미만은 원래 금액이 들어간다.
  if (n < 1e8) return money(value, market)
  const [unit, suffix] = usd
    ? n >= 1e10
      ? [1e10, '억 달러']
      : [1e6, '만 달러']
    : n >= 1e12
      ? [1e12, '조 원']
      : [1e8, '억 원']
  const step = unit / 100
  return (n % step ? '약 ' : '') + commas.format(Math.trunc(n / step) / 100) + suffix
}
function allocation() {
  const { holdings, countries } = snapshot
  const whole = ui.scope === 'all'
  const rows = holdings.filter((row) => whole || row.market === ui.scope)
  const total = sum(rows, 'won')
  const segments = whole ? countries : rows.slice().sort((a, b) => b.won - a.won)
  return { rows, total, segments, whole }
}

function renderSummary() {
  const { valuation, cost, cash, deposits } = snapshot
  const gain = valuation - cost
  $('#total').textContent = won(valuation)
  $('#profit').className = tint(gain)
  $('#profit').textContent = `${sign(gain)}${won(Math.abs(gain))} (${sign(gain)}${percent(Math.abs(gain / cost))})`
  $('#cash').innerHTML = `<span><small>원화</small>${won(cash.kr)}</span>
    <span><small>${ui.converted ? '달러 환산' : '달러'}</small>${money(cash.us, 'us')}</span>`
  const minimum = Math.min(...deposits)
  $('#deposit').textContent = won(minimum)
  $('#daily dl').innerHTML = deposits
    .map((v, day) => `<div class="${v === minimum ? 'minimum' : ''}"><dt>D+${day}</dt><dd>${won(v)}</dd></div>`)
    .join('')
}

// SVG 조각의 안쪽과 바깥쪽 모서리를 둥글게 하고, 조각 사이에 같은 간격을 둔다.
function sector(start, end) {
  const outer = 122,
    inner = 86
  const radius = Math.min(4, ((end - start) * inner) / 5)
  const a = start + 0.016,
    b = end - 0.016
  const outerInset = radius / outer,
    innerInset = radius / inner
  const point = (angle, r) => [Math.sin(angle) * r, -Math.cos(angle) * r].join(' ')
  const arc = (r, inset, sweep) =>
    `A ${r} ${r} 0 ${Number(b - a - 2 * inset > Math.PI)} ${sweep} ${point(sweep ? b - inset : a + inset, r)}`
  return [
    'M',
    point(a + outerInset, outer),
    arc(outer, outerInset, 1),
    'Q',
    point(b, outer),
    point(b, outer - radius),
    'L',
    point(b, inner + radius),
    'Q',
    point(b, inner),
    point(b - innerInset, inner),
    arc(inner, innerInset, 0),
    'Q',
    point(a, inner),
    point(a, inner + radius),
    'L',
    point(a, outer - radius),
    'Q',
    point(a, outer),
    point(a + outerInset, outer),
    'Z',
  ].join(' ')
}

function renderChart({ whole, total, segments }) {
  const { valuation, countries } = snapshot
  $('#mix-title').textContent = whole ? '국가별 비중' : '종목별 비중'
  $('#reset').hidden = whole
  $('#center').setAttribute('aria-disabled', String(whole))
  let theta = 0
  $('#donut').innerHTML = segments
    .map((item) => {
      const start = theta
      theta += (Math.PI * 2 * item.won) / total
      const name =
        (whole ? item.name : item.market === 'us' ? item.id : item.name) + ' ' + percent(item.won / total)
      return `<path tabindex="0" role="button" data-slice="${item.id}" aria-label="${name}"
      fill="${item.color}" stroke="${item.color}" d="${sector(start, theta)}"></path>`
    })
    .join('')
  if (!whole) {
    const country = countries.find((c) => c.id === ui.scope)
    const profit = country.value - country.originalCost
    $('#legend').innerHTML = `
      <div class="scope-metric"><span>전체 주식 중 비중</span><strong>${percent(total / valuation)}</strong></div>
      <div class="scope-metric"><span>평가손익</span>
        <strong class="${tint(profit)}">${sign(profit)}${money(Math.abs(profit), country.market)}
          <span>${sign(profit)}${percent(Math.abs(profit) / country.originalCost)}</span></strong>
      </div>`
    return
  }
  $('#legend').innerHTML = countries
    .map(
      (c) => `
    <button style="--tone:${c.color}" data-country="${c.id}">
      <i class="marker"></i><b>${c.name}</b><strong>${money(c.value, c.market)}</strong>
      <span class="portion">${percent(c.won / valuation)}</span>${icon('right', 14)}
    </button>`,
    )
    .join('')
}

function renderCenter(data, selected) {
  const { valuation, countries } = snapshot
  const item = data.segments.find((s) => s.id === selected)
  const country = countries.find((c) => c.id === ui.scope)
  const { value, market } = item ?? country ?? { value: valuation, market: 'kr' }
  const label = item?.name ?? (country ? country.name + ' 주식' : '전체 주식')
  const exact = money(value, market)
  const amount = chartMoney(value, market)
  const center = $('#center')
  center.setAttribute('aria-label', [label, exact, country && '전체 보기'].filter(Boolean).join(', '))
  if (amount !== exact) center.dataset.exact = exact
  else delete center.dataset.exact
  center.innerHTML = `<small class="name">${label}</small>
    <strong class="${item ? 'share' : ''}">${item ? percent(item.won / data.total) : amount}</strong>
    <span class="extra">${item ? amount : data.rows.length + '개 종목'}</span>`
}

function renderTable({ rows, whole, total }) {
  $('.positions').classList.toggle('filtered', !whole)
  const key = (item) => {
    if (ui.sort === 'price') return toWon(item.price, item.market)
    if (ui.sort === 'value' || ui.sort === 'weight') return item.won
    return item[ui.sort]
  }
  rows.sort((a, b) => ui.dir * (ui.sort === 'name' ? a.name.localeCompare(b.name, 'ko') : key(a) - key(b)))
  $('thead tr').innerHTML = columns
    .map(([key, label]) => {
      const active = ui.sort === key
      const order = ui.dir === 1 ? 'ascending' : 'descending'
      return `<th scope="col" ${active ? 'aria-sort="' + order + '"' : ''}>
      <button data-sort="${key}">${label}${icon(active ? (ui.dir === 1 ? 'up' : 'down') : 'sort', 13)}</button>
    </th>`
    })
    .join('')
  $('tbody').innerHTML = rows
    .map((item) => {
      const weight = item.won / total
      const tone = whole ? markets[item.market].color : item.color
      return `<tr data-stock="${item.id}" data-key="${whole ? item.market : item.id}" style="--tone:${tone}" tabindex="0">
      <td><div class="entry"><span class="marker"></span><span>${item.name}
        <small>${item.exchange} · ${item.id}</small></span></div></td>
      <td><span class="weight">${percent(weight)}</span></td>
      <td>${commas.format(item.quantity)}주</td>
      <td>${money(item.price, item.market)}</td>
      <td>${money(item.value, item.market)}</td>
      <td class="${tint(item.rate)}">${sign(item.rate)}${percent(Math.abs(item.rate))}</td>
    </tr>`
    })
    .join('')
}

const hit = (el) => el.closest('[data-slice],[data-key],[data-country]')
function key(item) {
  const d = item?.dataset
  return d?.slice ?? d?.key ?? d?.country ?? null
}
function highlight(item) {
  ui.hover = item
  const current = key(item) ?? ui.pinned
  const stock = item?.dataset.stock
  for (const el of all('[data-slice]')) {
    el.classList.toggle('lit', current === el.dataset.slice)
    el.classList.toggle('dim', !!current && current !== el.dataset.slice)
    el.setAttribute('aria-pressed', String(ui.pinned === el.dataset.slice))
  }
  for (const row of all('tbody tr')) {
    row.classList.toggle('marked', stock ? row === item : current === row.dataset.key)
    row.classList.toggle('pinned', ui.pinned === row.dataset.stock)
  }
  for (const el of all('[data-country]')) el.classList.toggle('marked', current === el.dataset.country)
  renderCenter(allocation(), current)
}

function render() {
  const data = allocation()
  $('#count').textContent = data.rows.length
  for (const el of all('[data-scope]')) el.setAttribute('aria-pressed', String(ui.scope === el.dataset.scope))
  renderSummary()
  renderChart(data)
  renderTable(data)
  highlight(null)
}
function switchCountry(scope) {
  if (scope === ui.scope && !ui.pinned) return
  ui.scope = scope
  ui.pinned = null
  render()
  $('.positions').scrollTop = 0
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $('#donut').animate(
      [
        { opacity: 0.45, transform: 'scale(.96)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 210, easing: 'ease-out' },
    )
    $('tbody').animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 170 })
  }
}
function selectItem(id, stock) {
  if (ui.scope === 'all') {
    switchCountry(id)
    if (stock) selectItem(stock)
    return
  }
  ui.pinned = ui.pinned === id ? null : id
  highlight(null)
  if (ui.pinned) {
    const row = $('[data-stock="' + id + '"]')
    row.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }
}

for (const container of [$('#donut'), $('tbody'), $('#legend')]) {
  function preview(e) {
    const item = hit(e.target)
    if (item !== ui.hover) highlight(item)
  }
  container.addEventListener('pointerover', preview)
  container.addEventListener('pointerleave', () => highlight(null))
  container.addEventListener('focusin', preview)
  container.addEventListener('focusout', (e) => {
    if (!container.contains(e.relatedTarget)) highlight(null)
  })
  container.addEventListener('click', (e) => {
    const item = hit(e.target)
    if (!item) return
    if (item.dataset.country) switchCountry(item.dataset.country)
    else selectItem(key(item), item.dataset.stock)
  })
  container.addEventListener('keydown', (e) => {
    if (!['Enter', ' '].includes(e.key) || container.id === 'legend') return
    e.preventDefault()
    const first = ui.scope === 'all'
    const item = hit(e.target)
    selectItem(key(item), item.dataset.stock)
    if (first) $('#reset').focus()
  })
}
for (const button of all('[data-scope]')) button.onclick = () => switchCountry(button.dataset.scope)
for (const button of all('[data-scale]'))
  button.onclick = () => {
    for (const el of all('[data-scale]')) el.setAttribute('aria-pressed', String(el === button))
    snapshot = portfolio(Number(button.dataset.scale))
    render()
  }
$('#center').onclick = $('#reset').onclick = () => switchCountry('all')
$('thead').onclick = (e) => {
  const field = e.target.closest('[data-sort]')?.dataset.sort
  if (!field) return
  ui.dir = ui.sort === field ? -ui.dir : field === 'name' ? 1 : -1
  ui.sort = field
  renderTable(allocation())
  highlight(null)
  $('.positions').scrollTop = 0
  if (e.detail === 0) $('[data-sort="' + field + '"]').focus()
}
$('#currency').onclick = () => {
  ui.converted = !ui.converted
  $('#currency').setAttribute('aria-pressed', String(ui.converted))
  $('#currency').title = ui.converted ? '원래 통화로 보기' : '원화로 환산해 보기'
  render()
}
$('#theme').onclick = () => {
  const dark = document.documentElement.dataset.theme !== 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  $('#theme').innerHTML = icon(dark ? 'moon' : 'sun')
  $('#theme').title = dark ? '밝은 모드로 보기' : '다크 모드로 보기'
  $('#theme').setAttribute('aria-pressed', String(dark))
}

const info = $('#cash-info')
const details = $('#daily')
let closeDelay
let kept = false
function displayInfo(visible, pinned = false) {
  clearTimeout(closeDelay)
  kept = pinned
  details.hidden = !visible
  info.setAttribute('aria-expanded', String(visible))
}
for (const target of [info, details]) {
  target.onpointerenter = () => displayInfo(true, kept)
  target.onpointerleave = () => {
    if (!kept) closeDelay = setTimeout(() => displayInfo(false), 120)
  }
}
info.onfocus = () => displayInfo(true)
info.onblur = () => {
  if (!kept) displayInfo(false)
}
info.onclick = () => displayInfo(!kept, !kept)
document.addEventListener('pointerdown', (e) => {
  if (!info.contains(e.target) && !details.contains(e.target)) displayInfo(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (!details.hidden) displayInfo(false)
  else if (ui.pinned) {
    ui.pinned = null
    highlight(null)
  } else switchCountry('all')
})

render()
