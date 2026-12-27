'use strict'

// 그룹 필터와 정렬은 작업 공간별로, 관심종목과 그룹은 공통으로 유지한다.
const favorites = new Set(universe.slice(0, 6).map((s) => s.id))
let groups = [
  { id: 'g1', name: '반도체', members: ['005930', '000660', 'NVDA'] },
  { id: 'g2', name: '장기 투자', members: ['005930', 'QQQ', '069500'] },
  { id: 'g3', name: '미국 기술주', members: ['AAPL', 'NVDA'] },
]
let nextGroup = 4
const memberships = (id) => groups.filter((g) => g.members.includes(id))
const watchColumns = [
  ['name', '종목명', (s) => s.name],
  ['market', '거래소', (s) => s.market],
  ['id', '종목코드 / 티커', (s) => s.id],
  ['price', '현재가', (s, fx) => krw(s.price, s, fx)],
  ['change', '전일 대비', (s, fx) => krw(s.change, s, fx)],
  ['rate', '등락률', (s) => s.change / (s.price - s.change)],
]
function htmlText(value) {
  const el = document.createElement('span')
  el.textContent = value
  return el.innerHTML
}
function toggleSort(state, key, numeric) {
  const start = numeric ? -1 : 1
  if (state.sort !== key) {
    state.sort = key
    state.direction = start
  } else if (state.direction === start) state.direction = -start
  else state.sort = ''
  render()
}
function watchlist() {
  const first = referenceAccount(accounts)
  const applied = valuationRate(first)
  const markets = Array.from(favorites, (id) => lookup[id]).filter(
    (s) => space.filter === '전체' || s.us === (space.filter === '미국'),
  )
  const filters = [
    { id: 'all', name: '모든 종목', members: [...favorites] },
    ...groups,
    { id: 'none', name: '미분류', members: [...favorites].filter((id) => !memberships(id).length) },
  ]
  const selectedGroup = filters.find((g) => g.id === space.group)
  const list = markets.filter((s) => selectedGroup.members.includes(s.id))
  const sortBy = watchColumns.find(([key]) => key === space.sort)?.[2]
  if (sortBy)
    list.sort((a, b) => {
      const first = sortBy(a, applied),
        second = sortBy(b, applied)
      return (
        space.direction * (typeof first === 'number' ? first - second : first.localeCompare(second, 'ko'))
      )
    })
  return `<div class="page watch-page"><div class="page-title"><h1>관심종목 <span>${favorites.size}</span></h1>
    ${exchangeRates(first)}<div class="row"><div class="switches">${['전체', '한국', '미국'].map((k) => `<button data-action="filter" data-id="${k}" aria-pressed="${space.filter === k}">${k}</button>`).join('')}</div>${balanceToggle()}</div></div>
    <div class="group-bar row"><div class="group-tabs">${filters.map((g) => `<button data-action="group" data-id="${g.id}" aria-pressed="${space.group === g.id}">${htmlText(g.name)} <span>${markets.filter((s) => g.members.includes(s.id)).length}</span></button>`).join('')}</div>
    <button data-action="groups">${icon('folder', 16)}그룹 관리</button></div>
    <section class="sheet"><div class="watch-row labels"><span></span>${watchColumns
      .map(([key, title]) => {
        const chosen = space.sort === key
        return `<button data-action="sort" data-id="${key}" aria-label="${title} 정렬" aria-pressed="${chosen}" title="${title} 정렬${['price', 'change'].includes(key) ? ' · 원화 환산 기준' : ''}">${title} ${chosen ? (space.direction === 1 ? '↑' : '↓') : icon('sort', 13)}</button>`
      })
      .join('')}</div>
    ${
      list
        .map(
          (s) => `<div class="watch-row">${star(s)}
      <button data-action="goto" data-id="${s.id}"><b>${badge(s)}<span class="watch-name">${s.name}<small>${htmlText(
        memberships(s.id)
          .map((g) => g.name)
          .join(' · ') || '미분류',
      )}</small></span></b><span>${s.market}</span><span>${s.id}</span><b>${balanceValue(s.price, s, first)}</b><span class="${tint(s.change)}">${balanceValue(s.change, s, first, true)}</span><b class="${tint(s.change)}">${pct(s)}</b></button>
    </div>`,
        )
        .join('') || '<p class="empty">이 조건에 맞는 종목이 없습니다. 종목명 옆의 별을 눌러 추가하세요.</p>'
    }</section>
    <div class="sorting-hint row"><span>${['price', 'change'].includes(space.sort) ? '원화 환산 기준 정렬' : ''}</span>${space.sort ? '<button data-action="sort" data-id="">등록순으로 보기</button>' : ''}</div>
  </div>`
}
function editGroups(id) {
  const stock = lookup[id]
  const existing = favorites.has(id)
  const pending = structuredClone(groups)
  dialog(
    stock ? (existing ? '관심종목 편집' : '관심종목 추가') : '그룹 관리',
    `${stock ? `<div class="group-stock">${badge(stock)}<b>${stock.name}</b><small>${stock.market} · ${stock.id}</small></div>` : ''}
    <p>${stock ? '여러 그룹을 선택할 수 있어요. 선택하지 않으면 미분류에 담겨요.' : '그룹을 삭제해도 관심종목은 유지돼요.'}</p>
    <div class="group-list"></div>
    <div class="new-group row"><input aria-label="새 그룹 이름" placeholder="새 그룹 이름" maxlength="24"><button type="button">${icon('plus', 15)}그룹 추가</button></div>
    <small role="alert" id="group-error"></small>
    <div class="group-actions row">${existing ? '<button id="unstar">관심 해제</button>' : ''}<button data-action="dismiss">취소</button><button id="save-groups">${stock && !existing ? '관심종목 추가' : '저장'}</button></div>`,
    'group-editor',
  )
  const input = $('.new-group input')
  const error = $('#group-error')
  function refresh() {
    const list = $('.group-list')
    list.replaceChildren()
    pending.forEach((g, i) => {
      const row = document.createElement(stock ? 'label' : 'div')
      row.className = 'group-option'
      if (stock) {
        row.innerHTML = `<input type="checkbox" ${g.members.includes(id) ? 'checked' : ''}><span>${htmlText(g.name)}</span><small>${g.members.length}종목</small>`
        row.querySelector('input').onchange = (e) => {
          if (e.target.checked) g.members.push(id)
          else g.members = g.members.filter((x) => x !== id)
          row.querySelector('small').textContent = g.members.length + '종목'
        }
      } else {
        row.innerHTML = `<input type="text" aria-label="그룹 ${i + 1} 이름" maxlength="24"><small>${g.members.length}종목</small><button class="icon" aria-label="그룹 ${i + 1} 삭제">${icon('close', 16)}</button>`
        const name = row.querySelector('input')
        name.value = g.name
        name.oninput = () => {
          g.name = name.value.trim()
        }
        row.querySelector('button').onclick = () => {
          pending.splice(i, 1)
          refresh()
        }
      }
      list.append(row)
    })
  }
  function addGroup() {
    const name = input.value.trim()
    if (!name || pending.some((g) => g.name === name) || ['모든 종목', '미분류'].includes(name)) {
      error.textContent = '비어 있지 않은 새 그룹 이름을 입력하세요.'
      input.focus()
      return false
    }
    pending.push({ id: 'g' + nextGroup++, name, members: stock ? [id] : [] })
    input.value = ''
    error.textContent = ''
    refresh()
    $('.group-list').lastElementChild.scrollIntoView({ block: 'nearest' })
    return true
  }
  refresh()
  $('.new-group button').onclick = addGroup
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault()
      addGroup()
    }
  }
  function finish() {
    modal.close()
    if (active === 'watch') render()
    else $('.identity .favorite').outerHTML = star(stock)
  }
  if (existing)
    $('#unstar').onclick = () => {
      favorites.delete(id)
      for (const g of groups) g.members = g.members.filter((x) => x !== id)
      finish()
    }
  $('#save-groups').onclick = () => {
    if (input.value.trim() && !addGroup()) return
    const names = pending.map((g) => g.name)
    if (
      names.some((n) => !n || ['모든 종목', '미분류'].includes(n)) ||
      new Set(names).size !== names.length
    ) {
      error.textContent = '그룹 이름은 중복되거나 비어 있을 수 없어요.'
      return
    }
    groups = pending
    for (const w of spaces) {
      if (!['all', 'none'].includes(w.group) && !groups.some((g) => g.id === w.group)) w.group = 'all'
    }
    if (stock) favorites.add(id)
    finish()
  }
}
