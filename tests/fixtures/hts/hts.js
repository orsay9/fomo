'use strict'
const $ = (selector) => document.querySelector(selector)
const main = $('main')
const query = $('#query')
const results = $('#results')
const modal = $('dialog')
const paths = {
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5M12 7.5v.3',
  home: 'M3 10 12 3l9 7v10H15v-6H9v6H3Z',
  star: 'M12 2.8l2.9 6 6.7.9-4.8 4.7 1.1 6.7-5.9-3.2-5.9 3.2 1.1-6.7-4.8-4.7 6.7-.9Z',
  wallet: 'M20 10V7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15v-5m1-6h-5a3 3 0 0 0 0 6h5Zm-5 3h.1',
  refresh: 'M20 7v5h-5M4 17v-5h5M20 12a8 8 0 0 0-14-5m-2 5a8 8 0 0 0 14 5',
  copy: 'M9 8h11v13H9zM15 5V3H4v13h2',
  log: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
  folder: 'M3 5h7l2 2h9v12H3z',
  sort: 'M8 19V5l-4 4m4-4 4 4m4-4v14l-4-4m4 4 4-4',
  search: 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  close: 'M6 6l12 12M18 6 6 18',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  plus: 'M4 12h16M12 4v16',
  minus: 'M4 12h16',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  chart: 'M6 3v4m0 9v4M3.5 7h5v9h-5ZM17 5v5m0 8v4m-2.5-12h5v8h-5Z',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',
  shrink: 'M4 9h5V4m6 0v5h5m0 6h-5v5M9 20v-5H4',
}
function icon(name, size = 18) {
  return (
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    paths[name] +
    '"/></svg>'
  )
}
const num = (n) => n.toLocaleString('ko-KR')
function money(n, stock, suffix = true) {
  const value = BigInt(n)
  const abs = value < 0n ? -value : value
  const text = stock?.us
    ? '$' + num(abs / 100n) + '.' + String(abs % 100n).padStart(2, '0')
    : num(abs) + (suffix ? '원' : '')
  return (value < 0n ? '−' : '') + text
}
const rate = (x, base) => (x > 0 ? '+' : x < 0 ? '−' : '') + ((Math.abs(x) * 100) / base).toFixed(2) + '%'
const tint = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '')
const pct = (s) => rate(s.change, s.price - s.change)
const signed = (n, s) => (n > 0 ? '+' : '') + money(n, s)
function badge(s) {
  return '<span class="badge" style="background:' + s.color + '" aria-hidden="true">' + s.mark + '</span>'
}
const menu = [
  ['home', '홈', 'home'],
  ['watch', '관심종목', 'star'],
  ['accounts', '내 계좌', 'wallet'],
]
const makeTab = (id, account = 0) => ({ id, account, range: 62, scope: 'open', drafts: {} })
const limits = { space: 8, stock: 12 }
let nextSpace = 1
function makeSpace() {
  const id = nextSpace++
  return {
    id,
    title: '주식 거래' + (id > 1 ? ' ' + id : ''),
    tabs: [],
    active: 'home',
    day: 2,
    updated: new Map(),
    won: false,
    holdingSort: accounts.map(() => ({ sort: '', direction: 1 })),
    filter: '전체',
    group: 'all',
    sort: '',
    direction: 1,
  }
}
let space = makeSpace()
space.tabs = [makeTab('005930'), makeTab('QQQ')]
space.active = '005930'
const spaces = [space]
let tabs = space.tabs
let active = space.active
let dark = false,
  expanded = false
let chart, updateLastCandle, pendingRefresh
const selected = () => tabs.find((t) => t.id === active)
const current = () => lookup[active]
const account = () => accounts[selected().account]
const position = (s, a) => a.holdings[s.id] ?? [0, 0, 0]
function draft() {
  const t = selected()
  return (t.drafts[t.account] ??= {
    side: '매수',
    type: 'LIMIT',
    price: money(current().price, current(), false).replace('$', ''),
    qty: '1',
  })
}
function star(s) {
  return `<button class="icon favorite" aria-label="${s.name} 관심종목" title="관심종목 ${favorites.has(s.id) ? '그룹 편집 또는 해제' : '추가'}" data-action="star" data-id="${s.id}" aria-pressed="${favorites.has(s.id)}">${icon('star', 21)}</button>`
}
function navigation() {
  const basic = menu
    .map(
      ([key, label, symbol]) =>
        `<button class="tab" aria-pressed="${active === key}" data-action="goto" data-id="${key}">${icon(symbol, 17)}${label}</button>`,
    )
    .join('')
  const open = tabs
    .map((t) => {
      const { id } = t
      const s = lookup[id]
      return `<div class="stock-tab ${active === id ? 'chosen' : ''}"><button aria-pressed="${active === id}" data-action="goto" data-id="${id}">${badge(s)}${s.us ? s.id : s.name}${dirty(t) ? dot : ''}</button><button class="icon close" aria-label="${s.name} 탭 닫기" data-action="close" data-id="${id}">${icon('close', 15)}</button></div>`
    })
    .join('')
  $('nav').innerHTML = space
    ? basic +
      '<div class="open-tabs">' +
      open +
      '</div>' +
      managerButton('stock', tabs.length) +
      refreshButton()
    : ''
  renderSpaces()
  $('.chosen')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  $('#theme').innerHTML = icon(dark ? 'sun' : 'moon', 19)
  $('#theme').setAttribute('aria-label', dark ? '밝은 모드' : '어두운 모드')
}
function go(id, accountIndex) {
  hideSearch()
  expanded = false
  if (lookup[id]) {
    const existing = tabs.find((t) => t.id === id)
    if (!existing && tabs.length >= limits.stock) return manage('stock', true)
    if (!existing) tabs.push(makeTab(id, accountIndex))
    else if (accountIndex !== undefined) existing.account = accountIndex
  }
  pendingRefresh = undefined
  active = id
  if (space) space.active = id
  render()
  if (current()) traceStock()
  main.scrollTop = 0
}
function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id)
  tabs.splice(i, 1)
  if (!tabs.length) go('home')
  else if (active === id) go((tabs[i] ?? tabs[i - 1]).id)
  else navigation()
}
// 검색 결과는 화면 검토용 종목 안에서만 찾는다.
let matches = [],
  cursor = 0
function showSearch() {
  const key = query.value.trim().toLowerCase()
  matches = universe.filter((s) => [s.name, s.id, s.alias].some((k) => k.toLowerCase().includes(key)))
  cursor = 0
  results.hidden = false
  query.setAttribute('aria-expanded', 'true')
  results.innerHTML =
    matches
      .map(
        (s, i) =>
          `<button id="result-${i}" role="option" aria-selected="${!i}" data-action="goto" data-id="${s.id}">${badge(s)}<b>${s.name}</b><small>${s.id} · ${s.market}</small><strong>${money(s.price, s)}</strong></button>`,
      )
      .join('') || '<p class="empty">검색 결과가 없습니다</p>'
  query.setAttribute('aria-activedescendant', matches.length ? 'result-0' : '')
}
function hideSearch() {
  results.hidden = true
  query.value = ''
  query.setAttribute('aria-expanded', 'false')
  query.removeAttribute('aria-activedescendant')
  query.blur()
}
$('#magnifier').innerHTML = icon('search')
query.addEventListener('focus', showSearch)
query.addEventListener('input', showSearch)
query.addEventListener('keydown', (e) => {
  if (e.isComposing) return
  if (e.key === 'Escape') {
    e.preventDefault()
    hideSearch()
  }
  if (e.key === 'Enter' && matches[cursor]) go(matches[cursor].id)
  if (['ArrowDown', 'ArrowUp'].includes(e.key) && matches.length) {
    e.preventDefault()
    cursor = (cursor + (e.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length
    results
      .querySelectorAll('button')
      .forEach((b, i) => b.setAttribute('aria-selected', String(i === cursor)))
    query.setAttribute('aria-activedescendant', 'result-' + cursor)
    $('#result-' + cursor).scrollIntoView({ block: 'nearest' })
  }
})
document.addEventListener('pointerdown', (e) => {
  if (!results.hidden && !e.target.closest('.search')) hideSearch()
})
document.addEventListener('keydown', (e) => {
  if (modal.open) return
  if (space && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    query.focus()
    query.select()
  }
  if (e.key === 'Escape' && expanded && results.hidden) {
    expanded = false
    render()
  }
})

const dot = '<i class="draft-dot" title="주문 작성 중" aria-label="주문 작성 중"></i>'
const dirty = (t) => Object.values(t.drafts).some((d) => d.edited)
const changed = (w) => w.tabs.some(dirty)
function managerButton(kind, n) {
  const name = kind === 'space' ? '작업 공간' : '종목 탭'
  return `<button class="manager" data-action="manage" data-id="${kind}" title="${name} 목록 · ${n}/${limits[kind]}" aria-label="${name} 목록">${n}/${limits[kind]} ${icon('down', 15)}</button>`
}
function renderSpaces() {
  $('#spaces').innerHTML = spaces
    .map(
      (w) =>
        `<div class="space ${space === w ? 'current' : ''}"><button data-action="switch" data-id="${w.id}" aria-pressed="${space === w}">${icon('chart', 16)}${w.title}${changed(w) ? dot : ''}</button><button data-action="close-space" data-id="${w.id}" aria-label="${w.title} 닫기" class="icon close">${icon('close', 15)}</button></div>`,
    )
    .join('')
  $('.current')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  $('#space-tools').innerHTML =
    `<button class="icon" title="새 작업 공간" aria-label="새 작업 공간" data-action="new-space">${icon('plus', 17)}</button>${managerButton('space', spaces.length)}`
  $('.mock').hidden = $('.search').hidden = !space
}
function switchTo(w) {
  space = w
  tabs = w?.tabs ?? []
  go(w?.active ?? 'pick')
}
function addSpace() {
  if (spaces.length >= limits.space) return manage('space', true)
  const w = makeSpace()
  spaces.push(w)
  switchTo(w)
}
function dialog(title, content, style = '') {
  if (modal.open) modal.close()
  modal.className = style
  modal.innerHTML = `<div class="row"><h2 id="dialog-title">${title}</h2><button class="icon" aria-label="닫기" data-action="dismiss">${icon('close')}</button></div>${content}`
  modal.showModal()
}
function manage(kind, full = false) {
  const outer = kind === 'space'
  const name = outer ? '작업 공간' : '종목 탭'
  const list = outer ? spaces : tabs
  const rows = list
    .map((t) => {
      const s = lookup[t.id]
      const edited = outer ? changed(t) : dirty(t)
      const title = outer ? t.title : s.name
      const info = outer
        ? '종목 ' + t.tabs.length + '개' + (lookup[t.active] ? ' · ' + lookup[t.active].name : '')
        : s.market + ' · ' + s.id
      return `<div class="manage-row ${(outer ? t === space : t === selected()) ? 'here' : ''}">
      <button data-action="${outer ? 'switch' : 'goto'}" data-id="${t.id}">${outer ? icon('chart') : badge(s)}<b>${title}</b><small>${info}</small>${edited ? '<em>주문 작성 중</em>' : ''}</button>
      <button class="icon" data-action="${outer ? 'close-space' : 'close'}" data-id="${t.id}" aria-label="${title} 닫기">${icon('close', 16)}</button>
    </div>`
    })
    .join('')
  dialog(
    name + ' 목록　' + list.length + ' / ' + limits[kind],
    `
    ${full ? `<p role="alert">${name}을 최대 ${limits[kind]}개까지 열 수 있습니다. 탭을 정리한 뒤 다시 열어주세요.</p>` : ''}
    <input id="find-tab" type="search" placeholder="열린 탭 검색" aria-label="열린 탭 검색">
    <div class="manage-list">${rows}</div><p class="empty" id="none" ${list.length ? 'hidden' : ''}>열린 탭이 없습니다</p>`,
  )
  const find = $('#find-tab')
  find.focus()
  find.oninput = () => {
    for (const item of modal.querySelectorAll('.manage-row')) {
      item.hidden = !item.textContent.toLowerCase().includes(find.value.trim().toLowerCase())
    }
    $('#none').hidden = !!modal.querySelector('.manage-row:not([hidden])')
  }
}
function askClose(outer, id) {
  const w = outer ? spaces.find((w) => w.id === Number(id)) : null
  const t = outer ? null : tabs.find((t) => t.id === id)
  const fromList = modal.open
  if (modal.open) modal.close()
  const remove = () => {
    if (outer) {
      const index = spaces.indexOf(w)
      spaces.splice(index, 1)
      if (space === w) switchTo(spaces[index] ?? spaces[index - 1])
      else renderSpaces()
    } else closeTab(id)
    if (fromList && space) manage(outer ? 'space' : 'stock')
  }
  if (!(outer ? changed(w) : dirty(t))) return remove()
  dialog(
    (outer ? w.title + ' 작업 공간' : lookup[id].name + ' 종목 탭') + '을 닫을까요?',
    `<p>${outer ? `열려 있는 종목 탭 ${w.tabs.length}개가 함께 닫힙니다.<br>` : ''}작성 중인 주문 초안이 사라집니다.</p>
    <div class="actions"><button class="keep-tab" data-action="dismiss">계속 작성</button><button class="danger" id="discard">초안 버리고 닫기</button></div>`,
  )
  modal.querySelector('.keep-tab').focus()
  $('#discard').onclick = () => {
    modal.close()
    remove()
  }
}
function stockSummary(s) {
  const last = s.days.at(-1)
  const metrics = [
    ['시가', money(last.open, s)],
    ['고가', money(last.high, s), 'up'],
    ['저가', money(last.low, s), 'down'],
    ['거래량', num(last.volume) + '주'],
  ]
  return `<div class="identity"><div class="instrument-summary">
    ${badge(s)}<div class="instrument-name"><h1>${s.name} ${star(s)}</h1><small>${s.market}　${s.id}</small></div>
    <div class="price"><strong>${money(s.price, s)}</strong><span class="${tint(s.change)}">전일 대비　${signed(s.change, s)} (${pct(s)})</span></div>
    </div><div class="metrics">${metrics.map(([k, v, c]) => `<div><small>${k}</small><b class="${c || ''}">${v}</b></div>`).join('')}</div>
    ${exchangeRates(account())}
  </div>`
}
function chartPanel() {
  const range = selected().range
  return `<section class="chart ${expanded ? 'expanded' : ''}">
    <div class="row panel-head"><h2>${icon('chart', 17)} 일봉</h2>
      <div class="ranges">${[
        [21, '1개월'],
        [62, '3개월'],
        [126, '6개월'],
        [250, '1년'],
      ]
        .map(
          ([n, label]) =>
            `<button data-action="range" data-id="${n}" aria-pressed="${range === n}">${label}</button>`,
        )
        .join('')}</div>
      <button class="icon" aria-label="${expanded ? '차트 축소' : '차트 확대'}" data-action="expand">${icon(expanded ? 'shrink' : 'expand', 16)}</button>
    </div>
    <div class="plot" role="img" aria-label="${current().name} 일봉과 거래량"></div>
    <div class="legend"></div>
  </section>`
}
function drawChart() {
  chart?.remove()
  const s = current()
  const { createChart, CandlestickSeries, HistogramSeries } = LightweightCharts
  const css = getComputedStyle(document.documentElement)
  const color = (name) => css.getPropertyValue('--' + name).trim()
  const rise = color('rise'),
    fall = color('fall')
  const data = s.days.slice(-selected().range)
  const scale = s.us ? 100 : 1
  const format = (n) => num(Math.round(n))
  chart = createChart($('.plot'), {
    autoSize: true,
    layout: {
      background: { color: color('panel') },
      textColor: color('muted'),
      fontSize: 11,
      fontFamily: '-apple-system,BlinkMacSystemFont,sans-serif',
      attributionLogo: true,
    },
    grid: { horzLines: { color: color('line') }, vertLines: { visible: false } },
    localization: {
      locale: 'ko-KR',
      dateFormat: 'yyyy.MM.dd',
      priceFormatter: s.us ? (n) => '$' + n.toFixed(2) : format,
    },
    timeScale: {
      borderColor: color('line'),
      rightOffset: 2,
      lockVisibleTimeRangeOnResize: true,
      minBarSpacing: 0.5,
      fixLeftEdge: true,
      tickMarkFormatter: (time, kind) =>
        kind === 0
          ? time.slice(0, 4)
          : kind === 1
            ? Number(time.slice(5, 7)) + '월'
            : time.slice(5).replace('-', '.'),
    },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.13, bottom: 0.29 } },
    crosshair: { vertLine: { color: color('muted') }, horzLine: { color: color('muted') } },
  })
  const series = chart.addSeries(CandlestickSeries, {
    upColor: rise,
    downColor: fall,
    wickUpColor: rise,
    wickDownColor: fall,
    borderVisible: false,
    priceFormat: { type: 'price', precision: s.us ? 2 : 0, minMove: s.tick / scale },
  })
  const candle = (d) => ({
    time: d.time,
    open: d.open / scale,
    high: d.high / scale,
    low: d.low / scale,
    close: d.close / scale,
  })
  series.setData(data.map(candle))
  const vol = chart.addSeries(HistogramSeries, {
    priceFormat: { type: 'volume' },
    priceScaleId: 'vol',
    priceLineVisible: false,
    lastValueVisible: false,
  })
  vol.priceScale().applyOptions({ scaleMargins: { top: 0.81, bottom: 0.01 } })
  const histogram = (d) => ({
    time: d.time,
    value: d.volume,
    color: (d.close >= d.open ? rise : fall) + '75',
  })
  vol.setData(data.map(histogram))
  updateLastCandle = () => {
    const last = data.at(-1)
    series.update(candle(last))
    vol.update(histogram(last))
    legend(last)
  }
  chart.timeScale().fitContent()
  function legend(d) {
    $('.legend').innerHTML =
      `<span>${d.time.slice(5).replace('-', '.')}</span> ` +
      [
        ['시', d.open],
        ['고', d.high],
        ['저', d.low],
        ['종', d.close],
      ]
        .map(
          ([label, n]) =>
            `<span>${label} <b class="${tint(d.close - d.open)}">${money(n, s, false)}</b></span>`,
        )
        .join('') +
      `<span>거래량 ${num(d.volume)}</span>`
  }
  legend(data.at(-1))
  chart.subscribeCrosshairMove((e) => legend(data.find((d) => d.time === e.time) ?? data.at(-1)))
}
function bookPanel(s) {
  const asks = s.book.asks.slice(0, 10).reverse(),
    bids = s.book.bids.slice(0, 10)
  const max = Math.max(1, ...[...asks, ...bids].map((level) => level.size))
  const sum = (levels) => num(levels.reduce((n, l) => n + l.size, 0))
  function levels(rows, ask) {
    return rows
      .map(({ price, size }) => {
        const bar = `<span class="depth" style="--fill:${(size / max) * 100}%">${num(size)}</span>`
        return `<button class="book-row level ${ask ? 'ask' : 'bid'} ${price === s.price ? 'last' : ''}" data-action="price" data-id="${price}" ${draft().type === 'MARKET' ? 'disabled title="시장가는 가격을 지정할 수 없습니다"' : 'title="지정가에 반영"'}>
      ${ask ? bar : '<span></span>'}<strong class="${tint(price - s.price + s.change)}">${money(price, s, false)}</strong>${ask ? '<span></span>' : bar}</button>`
      })
      .join('')
  }
  return `<section class="book">
    <div class="row panel-head"><h2>호가</h2><small>단위　주</small></div>
    <div class="book-row book-label"><span>매도 잔량</span><span>가격 (${s.us ? 'USD' : '원'})</span><span>매수 잔량</span></div>
    <div class="levels">${levels(asks, true) + levels(bids, false) || '<p class="empty">호가가 없습니다</p>'}</div>
    <div class="book-row book-total"><b class="down">${sum(asks)}</b><small>잔량 합계</small><b class="up">${sum(bids)}</b></div>
  </section>`
}

function refreshOrderControls(s) {
  $('.book').outerHTML = bookPanel(s)
  $('.ticket').outerHTML = orderPanel(s)
  fillOrder()
}
function changeTicket() {
  const s = current()
  $('.identity').outerHTML = stockSummary(s)
  refreshOrderControls(s)
  $('.position').outerHTML = accountPosition(s)
  $('.history').outerHTML = historyPanel(s)
  navigation()
}
function render() {
  chart?.remove()
  chart = undefined
  updateLastCandle = undefined
  navigation()
  const s = current()
  if (active === 'pick')
    main.innerHTML =
      '<div class="blank"><button class="return" data-action="new-space">주식 거래 열기</button></div>'
  if (active === 'home') main.innerHTML = '<div class="blank">' + icon('home', 42) + '<h1>홈</h1></div>'
  if (active === 'watch') {
    main.innerHTML = watchlist()
    $('.group-tabs [aria-pressed="true"]').scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }
  if (active === 'accounts') main.innerHTML = myAccount()
  if (!s) return
  main.innerHTML =
    stockSummary(s) +
    '<div class="desk">' +
    chartPanel() +
    bookPanel(s) +
    orderPanel(s) +
    historyPanel(s) +
    accountPosition(s) +
    '</div>'
  fillOrder()
  drawChart()
}
document.addEventListener('change', (e) => {
  if (e.target.matches('.account-select select')) {
    pendingRefresh = undefined
    selected().account = Number(e.target.value)
    selected().scope = 'open'
    changeTicket()
    traceStock()
  }
})
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-action]')
  if (!button) return
  const { action, id, dir, index } = button.dataset
  const s = current()
  switch (action) {
    case 'new-space':
      addSpace()
      break
    case 'manage':
      manage(id)
      break
    case 'switch':
      modal.close()
      switchTo(spaces.find((w) => w.id === Number(id)))
      break
    case 'goto':
      modal.close()
      go(id)
      break
    case 'holding':
      go(id, Number(index))
      break
    case 'close-space':
    case 'close':
      askClose(action === 'close-space', id)
      break
    case 'theme':
      dark = !dark
      document.documentElement.dataset.mode = dark ? 'dark' : 'light'
      render()
      break
    case 'star':
      editGroups(id)
      break
    case 'groups':
      editGroups()
      break
    case 'group':
      space.group = id
      render()
      break
    case 'sort':
      toggleSort(space, id, ['price', 'change', 'rate'].includes(id))
      break
    case 'sort-positions':
      toggleSort(space.holdingSort[index], id, id !== 'name')
      break
    case 'unit':
      space.won = id === '1'
      if (s) $('.position').outerHTML = accountPosition(s)
      else render()
      break
    case 'detail':
      showOrder(id)
      break
    case 'refresh':
      refreshScreen()
      break
    case 'traces':
      showTraces(id)
      break
    case 'scope':
      selected().scope = id
      $('.history').outerHTML = historyPanel(s)
      break
    case 'range':
      selected().range = Number(id)
      render()
      break
    case 'expand':
      expanded = !expanded
      render()
      break
    case 'side':
    case 'type': {
      const d = draft()
      if (d[action] === id) break
      d[action] = id
      d.edited = true
      refreshOrderControls(s)
      $('.ticket [data-action="' + action + '"][aria-pressed=true]').focus({ preventScroll: true })
      break
    }
    case 'step':
      step(id, Number(dir))
      break
    case 'price':
      edit('price', Number(id))
      break
    case 'portion': {
      const { max } = validate()
      if (max) edit('qty', Math.max(1, Math.floor((max * Number(id)) / 100)))
      break
    }
    case 'filter':
      space.filter = id
      render()
      break
    case 'day':
      space.day = Number(id)
      render()
      break
    case 'dismiss':
      modal.close()
      break
    case 'about':
      dialog(
        '🫧 fomo',
        '<h3>Freedom of Missing Out.</h3><p>A local-first, extensible personal finance platform for macOS.</p><p><i>You don’t have to catch every opportunity.</i></p><small>Tauri　React　TypeScript　Rust　SQLite　Keychain</small>',
      )
      break
    case 'credits':
      dialog(
        'TradingView Lightweight Charts™',
        '<p>Copyright (с) 2025 TradingView, Inc. <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">https://www.tradingview.com/</a></p><p>v5.4.0 · <a href="vendor/LICENSE" target="_blank">Apache License 2.0</a></p>',
      )
      break
  }
})
modal.addEventListener('click', (e) => {
  if (e.target !== modal) return
  const r = modal.getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close()
})
function refreshKey() {
  return current() ? active + '-' + selected().account : active
}
function refreshButton() {
  if (!space || active === 'home') return ''
  const state = space.updated.get(refreshKey())
  const label = pendingRefresh
    ? '갱신 중'
    : state?.error
      ? '갱신 실패'
      : (state?.time ?? '14:26:59') + ' 기준'
  return `<div class="refresh ${state?.error ? 'retry' : ''}">
    <small aria-live="polite">${label}</small><button data-action="refresh" aria-label="${state?.error ? '다시 시도' : '새로고침'}" title="현재 탭 새로고침" ${pendingRefresh ? 'disabled' : ''}>${icon('refresh', 17)}${state?.error ? '다시 시도' : ''}</button>
  </div>`
}
async function refreshScreen() {
  if (pendingRefresh || !space || active === 'home') return
  const key = refreshKey(),
    s = current()
  const ids = s
    ? [s.id]
    : active === 'watch'
      ? [...favorites]
      : [...new Set(accounts.flatMap((a) => Object.keys(a.holdings)))]
  const job = readQuotes(ids)
  pendingRefresh = job
  $('.refresh').outerHTML = refreshButton()
  let updates
  try {
    updates = await job
  } catch {
    if (job === pendingRefresh) {
      pendingRefresh = undefined
      space.updated.set(key, { error: true })
      $('.refresh').outerHTML = refreshButton()
    }
    return
  }
  if (job !== pendingRefresh) return
  pendingRefresh = undefined
  for (const { s, price, last, book } of updates) {
    s.change = price - s.days.at(-2).close
    s.price = price
    s.book = book
    Object.assign(s.days.at(-1), last)
  }
  space.updated.set(key, { time: mockTime() })
  if (!s) {
    const top = main.scrollTop
    render()
    main.scrollTop = top
    return
  }
  // 차트와 주문 입력 요소는 그대로 두어 확대 범위와 편집 중인 커서를 지킨다.
  const top = $('.table-wrap').scrollTop
  $('.refresh').outerHTML = refreshButton()
  $('.identity').outerHTML = stockSummary(s)
  $('.book').outerHTML = bookPanel(s)
  $('.position').outerHTML = accountPosition(s)
  $('.history').outerHTML = historyPanel(s)
  $('.table-wrap').scrollTop = top
  $('.capacity').outerHTML = orderCapacity(s)
  updateOrder()
  updateLastCandle()
  traceStock()
}

$('.log-toggle').insertAdjacentHTML('afterbegin', icon('log', 15))
seedOrderTraces()
render()
traceStock()
