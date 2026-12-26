'use strict'
const actionTitles = { NEW_ORDER: '신규', REPLACE: '정정', CANCEL: '취소' }
const orderTypes = { LIMIT: '지정가', MARKET: '시장가' }
const statuses = {
  NEW: '미체결',
  PARTIAL_FILLED: '부분 체결',
  FILLED: '체결 완료',
  CANCELED: '취소 완료',
  REPLACED: '정정됨',
}
const bySymbol = () => account().orders.filter((o) => o.symbol === active)
const byScope = (scope) => bySymbol().filter((o) => o.remaining > 0 === (scope === 'open'))
const sideText = (o) => (o.side === 'BUY' ? '매수' : '매도')
const sideColor = (o) => (o.side === 'BUY' ? 'up' : 'down')
const priceText = (o) =>
  o.action === 'CANCEL' ? '—' : o.type === 'MARKET' ? '시장가' : money(o.price, current())
const statusPill = (o) =>
  `<span class="order-status ${o.status}">${o.status === 'PARTIAL_FILLED' && !o.remaining ? '잔량 종료' : statuses[o.status]}</span>`

function historyPanel() {
  const open = selected().scope === 'open'
  const list = byScope(selected().scope)
  return `<section class="history"><div class="row panel-head">
      <h2>당일 주문 내역</h2><div class="scope">
        <button data-action="scope" data-id="open" aria-pressed="${open}">진행 중 <b>${byScope('open').length}</b></button>
        <button data-action="scope" data-id="closed" aria-pressed="${!open}">완료 <b>${byScope('closed').length}</b></button>
      </div><small>${account().name}</small>
    </div>
    <div class="table-wrap"><table><thead><tr><th>시간 (KST) · 주문번호</th><th>구분 / 유형</th><th>${terms.orderPrice}</th><th>체결 / 주문</th><th>상태</th><th></th></tr></thead>
    <tbody>${list
      .map(
        (o) => `<tr data-action="detail" data-id="${o.id}">
      <td><button aria-label="${o.id} 주문 상세">${o.time}<small>${o.id}</small></button></td>
      <td><b class="${sideColor(o)}">${sideText(o)}</b> ${actionTitles[o.action]}<small>${orderTypes[o.type]}</small></td>
      <td>${priceText(o)}</td>
      <td>${o.action === 'CANCEL' ? '—' : o.filled} / ${o.quantity}주${o.remaining ? `<small>잔량 ${o.remaining}주</small>` : ''}</td>
      <td>${statusPill(o)}</td><td>${icon('right', 14)}</td></tr>`,
      )
      .join('')}</tbody></table></div>
    ${list.length ? '' : '<p class="empty">해당하는 주문이 없습니다</p>'}
  </section>`
}
function showOrder(id) {
  const o = bySymbol().find((order) => order.id === id)
  if (!o) return
  const s = current()
  const linked = bySymbol().filter((other) => other.id === o.original || other.original === o.id)
  const amount = o.fills.reduce((sum, [, qty, price]) => sum + qty * price, 0)
  const progress = Math.round((o.filled / o.quantity) * 1000) / 10
  const summary = [
    ['주문 계좌', account().name],
    ['주문 일시', '2026.12.23　' + o.time + ' KST'],
    ['주문 구분', actionTitles[o.action] + ' · ' + orderTypes[o.type]],
    [terms.orderPrice, priceText(o)],
    [o.action === 'CANCEL' ? '취소 수량' : '주문 수량', o.quantity + '주'],
    ...(o.action === 'CANCEL' ? [] : [['미체결 잔량', o.remaining + '주']]),
    ...(o.filled
      ? [
          ['평균 ' + terms.fillPrice, money(Math.round(amount / o.filled), s)],
          [terms.fillAmount, money(amount, s)],
        ]
      : []),
  ]
  dialog(
    '주문 상세',
    `
    <div class="detail-main">
      <div class="detail-name">${badge(s)}<div><h3>${s.name} <b class="${sideColor(o)}">${sideText(o)}</b></h3><small>${s.market} · ${s.id}</small></div>${statusPill(o)}</div>
      <div class="order-identifiers">
        <small>주문번호</small><div class="row"><b>${o.id}</b><button id="copy-order" aria-label="주문번호 복사">${icon('copy', 16)}복사</button></div>
        ${linked.map((other) => `<small>${other.id === o.original ? '원주문' : actionTitles[other.action] + ' 주문'}번호</small><button class="linked-order" data-action="detail" data-id="${other.id}">${other.id} ${icon('right', 15)}</button>`).join('')}
      </div>
      ${o.action === 'CANCEL' ? '' : `<div class="row progress-text"><span>체결 <b>${o.filled} / ${o.quantity}주</b></span><strong>${progress}%</strong></div><div class="progress-track"><i style="width:${progress}%"></i></div>`}
      <dl>${summary.map(([key, val]) => `<div class="row"><dt>${key}</dt><dd>${val}</dd></div>`).join('')}</dl>
      <h3>체결 내역 ${o.fills.length ? `<span>${o.fills.length}</span>` : ''}</h3>
      ${
        o.fills.length
          ? `<div class="fills">${o.fills.map(([time, qty, price, venue]) => `<div class="row"><span>${time}　<small>${venue ?? ''}</small></span><b>${qty}주　×　${money(price, s)}</b></div>`).join('')}</div>`
          : `<p>${o.action === 'CANCEL' ? '체결 내역은 위 원주문번호를 눌러 확인하세요.' : '체결된 내역이 없습니다.'}</p>`
      }
    </div>
    <div class="detail-bottom"><button data-action="traces" data-id="${o.id}">${icon('log', 16)}주문 트레이스</button>
      ${cancelable(o) ? '<button id="request-cancel">주문 취소</button>' : ''}</div>`,
    'order-drawer',
  )
  if (cancelable(o)) $('#request-cancel').onclick = () => confirmCancellation(o)
  $('#copy-order').onclick = (e) => copyText(e.currentTarget, o.id)
}

// 취소 응답과 후속 조회 결과까지 모의한다. 기존 체결분은 원주문에 남긴다.
let nextCancel = 200
function cancelable(order) {
  return order.action !== 'CANCEL' && ['NEW', 'PARTIAL_FILLED'].includes(order.status) && order.remaining > 0
}
function confirmCancellation(o) {
  const a = account(),
    s = current(),
    remaining = o.remaining
  if (!cancelable(o)) return
  dialog(
    '주문 취소 확인',
    `
    <div class="review"><h3>${s.name} · ${sideText(o)} ${orderTypes[o.type]}</h3>
      <p>${a.name}　·　${o.id}</p>
      <div class="row"><span>체결 ${o.filled} / ${o.quantity}주</span><strong>잔량 ${remaining}주</strong></div></div>
    <p>미체결 잔량 전부를 취소합니다. 이미 체결된 수량은 유지됩니다.<br>모의 계좌에서만 처리됩니다.</p>
    <div class="actions"><button data-action="detail" data-id="${o.id}">돌아가기</button>
      <button class="danger" id="confirm-cancel">${remaining}주 취소 확정</button></div>`,
  )
  $('#confirm-cancel').onclick = (event) => {
    event.currentTarget.disabled = true
    if (a !== account() || !bySymbol().includes(o) || !cancelable(o) || o.remaining !== remaining) {
      changeTicket()
      dialog('주문 상태 변경', '<p>잔량이 변경되었습니다. 주문 내역에서 다시 확인하세요.</p>')
      return
    }
    const cancel = sampleOrder(s.id, nextCancel++, mockTime(), o.side, 0, remaining, 'CANCELED', [], 'CANCEL')
    cancel.type = o.type
    cancel.original = o.id
    traceOrder(a, cancel)
    a.orders.unshift(cancel)
    o.remaining = 0
    if (!o.filled) o.status = 'CANCELED'
    if (o.side === 'SELL') a.holdings[s.id][2] += remaining
    else {
      // 두 통화 한도는 같은 재원이다. 합성 계좌가 보류한 양쪽 한도를 복원한다.
      a.power[0] += o.reserved[0]
      a.power[1] += o.reserved[1]
    }
    selected().scope = 'closed'
    changeTicket()
    traceStock()
    showOrder(cancel.id)
  }
}
