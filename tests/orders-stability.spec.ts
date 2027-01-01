import { expect, test, type Page } from '@playwright/test'
import type { Query } from '../src/trading/orders/model'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const tab = (p: Page, name: string) => p.getByRole('tab', { name, exact: true })
const qty = (p: Page) => p.getByLabel('주문 수량')
const price = (p: Page) => p.getByLabel('지정 가격')
const list = (p: Page) => p.locator('.history-scroll [role=option]')
const check = (p: Page) => button(p, '매수 주문 검토')
const count = (p: Page, cmd: string) =>
  p.evaluate((name) => (Reflect.get(window, 'commands') as string[]).filter((x) => x === name).length, cmd)
async function start(p: Page, mode = 'orders') {
  await p.goto('/tests/?token-' + mode)
  await expect(p.locator('.live-identity .price strong')).toHaveText('82,600원')
}
test('S1 잘못된 가격 편집은 대기 중인 검증을 폐기하고 재입력까지 계산을 막는다', async ({ page: p }) => {
  await start(p)
  await p.evaluate(() =>
    Reflect.set(window, 'onOrder', (cmd: string) => {
      if (cmd === 'order_check') return new Promise<void>((r) => Reflect.set(window, 'finish', r))
    }),
  )
  await tab(p, '주문').click()
  await qty(p).fill('3')
  await check(p).click()
  await p.waitForFunction(() => !!Reflect.get(window, 'finish'))
  await price(p).fill('82,60,0')
  await p.evaluate(() => Reflect.get(window, 'finish')())
  await expect(price(p)).toHaveValue('82,600')
  await expect(price(p)).toHaveAttribute('aria-invalid', 'true')
  await expect(p.locator('.estimated b')).toHaveText('—')
  await expect(check(p)).toBeDisabled()
  await tab(p, '호가').click()
  await tab(p, '주문').click()
  await expect(price(p)).toHaveValue('82,600')
  await expect(check(p)).toBeDisabled()
  await price(p).fill('1,200')
  await expect(check(p)).toBeEnabled()
  await qty(p).fill('1,000')
  await qty(p).press('End')
  await qty(p).press('Backspace')
  await expect(qty(p)).toHaveValue('100')
  await qty(p).press('0')
  await expect(qty(p)).toHaveValue('1,000')
  for (const bad of ['1,,000', '1,0', '12,34', '1,000.0', '1e3', '-2', '+3', '1 2']) {
    await qty(p).fill(bad)
    await expect(qty(p)).toHaveValue('1,000')
    await expect(qty(p)).toHaveAttribute('aria-invalid', 'true')
    await expect(check(p)).toBeDisabled()
  }
  expect(await count(p, 'order_check')).toBe(1)
})

test('S1 국내 가격과 수량에 문자가 남거나 잘못된 숫자가 이어지지 않는다', async ({ page: p }) => {
  await start(p)
  await tab(p, '주문').click()
  await expect(qty(p)).toBeEnabled()
  await qty(p).focus()
  await qty(p).pressSequentially('1.5')
  await expect(qty(p)).toHaveValue('1')
  await expect(qty(p)).toHaveAttribute('aria-invalid', 'true')
  await expect(button(p, '수량 늘리기')).toBeDisabled()
  await expect(button(p, '수량 줄이기')).toBeDisabled()
  await expect(check(p)).toBeDisabled()
  await qty(p).press('Backspace')
  await qty(p).pressSequentially('12')
  await expect(qty(p)).toHaveValue('12')
  await expect(check(p)).toBeEnabled()
  for (const field of [qty(p), price(p)]) {
    const before = await field.inputValue()
    for (const bad of ['-1', '1e2', '1,5', '1.2', '2주', '한글', ' 12', '12 ', '１２', '😅', '+0']) {
      await field.fill(bad)
      await expect(field).toHaveValue(before)
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(check(p)).toBeDisabled()
    }
    await field.fill(before)
    await expect(field).toHaveAttribute('aria-invalid', 'false')
    await expect(check(p)).toBeEnabled()
  }
  await price(p).fill('')
  await price(p).pressSequentially('-82600')
  await expect(price(p)).toHaveValue('')
  await expect(check(p)).toBeDisabled()
  await price(p).press('Delete')
  await price(p).pressSequentially('82600')
  await expect(price(p)).toHaveValue('82,600')
  await expect(check(p)).toBeEnabled()
  expect(await count(p, 'order_check')).toBe(0)
})

test('S1 123.45 뒤의 e 한 글자는 가격과 예상액을 바꾸거나 재입력을 요구하지 않는다', async ({ page: p }) => {
  await start(p, 'book-units')
  await button(p, 'QQQ').click()
  await tab(p, '주문').click()
  await qty(p).fill('2')
  const field = price(p)
  await field.selectText()
  await field.pressSequentially('123.45')
  await expect(check(p)).toBeEnabled()
  const note = await p.locator('.order-note').innerText()
  await field.press('e')
  await expect(field).toHaveValue('123.45')
  await expect(field).toHaveAttribute('aria-invalid', 'false')
  await expect(p.locator('.order-note')).toHaveText(note)
  await expect(p.locator('.estimated b')).toHaveText('$246.90')
  await expect(check(p)).toBeEnabled()
  await field.press('Backspace')
  await expect(field).toHaveValue('123.4')
  await field.press('5')
  await field.press('E')
  await check(p).click()
  await expect(p.locator('.review-body')).toContainText('$123.45 × 2주')
  expect(await count(p, 'order_check')).toBe(1)
})

test('S1 한 글자 오타는 천 단위 편집 위치와 선택 범위를 유지하고 다른 편집으로 넘어가지 않는다', async ({
  page: p,
}) => {
  await start(p)
  await tab(p, '주문').click()
  await qty(p).fill('12')
  for (const field of [price(p), qty(p)]) {
    await field.focus()
    const before = await field.inputValue()
    await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 1))
    await field.press('a')
    await expect(field).toHaveValue(before)
    expect(await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([
      0, 1,
    ])
    await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length))
    await p.keyboard.insertText('e')
    expect(await field.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(before.length)
    await expect(field).toHaveAttribute('aria-invalid', 'false')
    await expect(check(p)).toBeEnabled()
  }
  await qty(p).press('ArrowLeft')
  await qty(p).press('Backspace')
  await expect(qty(p)).toHaveValue('2')
  await qty(p).press('e')
  await price(p).focus()
  await qty(p).focus()
  await qty(p).press('3')
  await expect(qty(p)).toHaveValue('23')
  await expect(check(p)).toBeEnabled()
})

test('S1 미국 가격은 소수점 하나만 허용하고 오류를 고칠 때까지 숫자를 합치지 않는다', async ({ page: p }) => {
  await start(p, 'book-units')
  await button(p, 'QQQ').click()
  await tab(p, '주문').click()
  await qty(p).fill('3')
  await price(p).fill('')
  await price(p).pressSequentially('.12.34')
  await expect(price(p)).toHaveValue('0.12')
  await expect(price(p)).toHaveAttribute('aria-invalid', 'true')
  await expect(check(p)).toBeDisabled()
  await button(p, '시장가').click()
  await expect(price(p)).toHaveValue('시장가')
  await button(p, '지정가').click()
  await expect(check(p)).toBeDisabled()
  await price(p).selectText()
  await price(p).pressSequentially('1.')
  await expect(price(p)).toHaveValue('1.')
  await expect(check(p)).toBeDisabled()
  await price(p).pressSequentially('238')
  await expect(price(p)).toHaveValue('1.23')
  await expect(check(p)).toBeDisabled()
  await button(p, '매수 호가 $0.3215, 잔량 25.5주').click()
  await expect(price(p)).toHaveValue('0.3215')
  await expect(check(p)).toBeEnabled()
})

test('S1 전체 선택 중 한 글자 오타는 새 수량을 막지 않지만 음수 소수는 양수로 바꾸지 않는다', async ({
  page: p,
}) => {
  await start(p, 'book-units')
  await button(p, 'QQQ').click()
  await tab(p, '주문').click()
  await qty(p).fill('3')
  await qty(p).selectText()
  await qty(p).pressSequentially('a2')
  await expect.soft(qty(p)).toHaveValue('2')
  await price(p).selectText()
  await price(p).pressSequentially('-.5')
  await expect(price(p)).toHaveValue('0.3215')
  await expect(price(p)).toHaveAttribute('aria-invalid', 'true')
  await expect(check(p)).toBeDisabled()
})

async function pastePrice(p: Page, text: string) {
  await price(p).evaluate((el, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, text)
}

test('S1 여러 줄 붙여넣기는 거부하고 정상 천 단위는 한 번에 받는다', async ({ page: p }) => {
  await start(p)
  await tab(p, '주문').click()
  await qty(p).fill('3')
  await price(p).selectText()
  await pastePrice(p, '82\n600')
  await expect(price(p)).toHaveValue('82,600')
  await expect(check(p)).toBeDisabled()
  await price(p).selectText()
  await pastePrice(p, '81,500')
  await expect(price(p)).toHaveValue('81,500')
  await expect(check(p)).toBeEnabled()
})

test('S1 미국 가격 중간의 소수점은 자동 쉼표를 재배치한다', async ({ page: p }) => {
  await start(p, 'book-units')
  await button(p, 'QQQ').click()
  await tab(p, '주문').click()
  await price(p).fill('1234')
  await expect(price(p)).toHaveValue('1,234')
  await price(p).evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 3))
  await price(p).press('.')
  await expect(price(p)).toHaveValue('12.34')
  await expect(price(p)).toHaveAttribute('aria-invalid', 'false')
})

test('S1 소수부에 천 단위 숫자를 붙여 넣어 다른 가격으로 해석하지 않는다', async ({ page: p }) => {
  await start(p, 'book-units')
  await button(p, 'QQQ').click()
  await tab(p, '주문').click()
  await price(p).fill('0.')
  await price(p).press('End')
  await pastePrice(p, '1,234')
  await expect(price(p)).toHaveValue('0.')
  await expect(price(p)).toHaveAttribute('aria-invalid', 'true')
})

test('S1 만료된 호가는 건너뛰고 처음 받은 정상 호가만 자동 입력한다', async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2026-12-23T02:00:00Z'))
  await p.goto('/tests/?token-order-demo')
  await p.locator('#query').fill('삼성전자')
  await p.getByRole('option').filter({ hasText: '삼성전자' }).first().click()
  await expect(p.locator('.live-identity .price strong')).toHaveText('82,600원')
  await expect(button(p, '새로고침')).toBeEnabled()
  await button(p, '홈').click()
  await p.clock.setFixedTime(new Date('2026-12-23T02:01:20Z'))
  await p.evaluate(() =>
    Reflect.set(window, 'onOrder', async (cmd: string, args: { query?: { kind: string } }) => {
      if (cmd !== 'market_read' || args.query?.kind !== 'book') return
      await new Promise<void>((resolve) => Reflect.set(window, 'bookReady', resolve))
      return { levels: [{ side: 'BID', price: '81500', quantity: '1' }], closing: false }
    }),
  )
  await button(p, '삼성전자').click()
  await tab(p, '주문').click()
  await expect(p.getByLabel('주문 계좌')).toHaveValue('example-b')
  await expect(price(p)).toHaveValue('')
  await p.evaluate(() => Reflect.get(window, 'bookReady')())
  await expect(price(p)).toHaveValue('81,500')
})

for (const cmd of ['order_capacity', 'order_check', 'order_list', 'order_detail']) {
  test('S2 계좌 제한 후 한 번만 목록을 갱신하고 선택을 기다린다 · ' + cmd, async ({ page: p }) => {
    await start(p)
    await p.evaluate((name) => {
      let blocked = false
      Reflect.set(window, 'onOrder', (c: string) => {
        if (c === 'order_accounts' && blocked)
          return [
            { accountRef: 'example-c', name: '주식계좌', accountNumber: '00000000003', orderable: true },
          ]
        if (blocked && c === 'order_capacity')
          return { data_at: new Date().toISOString(), buying_power: '82600' }
        if (blocked && c === 'order_list')
          return { data_at: new Date().toISOString(), orders: [], has_next: false }
        if (c === name && !blocked) {
          blocked = true
          throw { reason: 'ACCOUNT_UNAVAILABLE' }
        }
      })
    }, cmd)
    if (cmd === 'order_detail') {
      await button(p, '홈').click()
      await button(p, '주문내역').click()
    } else await tab(p, cmd === 'order_list' ? '당일 내역' : '주문').click()
    if (cmd === 'order_check') {
      await qty(p).fill('1')
      await check(p).click()
    }
    await expect.poll(() => count(p, 'order_accounts')).toBe(2)
    const select = p.getByLabel('주문 계좌')
    await expect(select).toHaveValue('')
    await expect(select).toContainText('다시 선택')
    expect(await count(p, cmd)).toBe(1)
    await select.selectOption('example-c')
    await expect(select).toHaveValue('example-c')
    expect(await count(p, 'order_accounts')).toBe(2)
  })
}

for (const stale of [true, false]) {
  test(
    'S2 ' +
      (stale ? '검토 재조회가 계속 만료된 경우' : '새로고침 기준 시각이 역행한 경우') +
      ' 검증하지 않는다',
    async ({ page: p }) => {
      await start(p)
      await p.evaluate((stale) => {
        let n = 0
        Reflect.set(window, 'onOrder', (c: string) => {
          if (c !== 'order_capacity') return
          return {
            buying_power: ++n === 1 ? '4956000' : '826000',
            data_at: new Date(Date.now() - (stale ? 70000 : n === 1 ? 0 : 5000)).toISOString(),
          }
        })
      }, stale)
      await tab(p, '주문').click()
      await qty(p).fill('3')
      await button(p, stale ? '매수 주문 검토' : '새로고침').click()
      await expect(button(p, '가용값 다시 조회')).toBeVisible()
      await expect(check(p)).toBeDisabled()
      expect(await count(p, 'order_check')).toBe(0)
    },
  )
}

test('S2 검토용 가용값을 기다리는 동안 날짜가 바뀌면 검증을 시작하지 않는다', async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2026-12-23T14:59:59Z'))
  await start(p)
  await p.evaluate(() => {
    let n = 0
    Reflect.set(window, 'onOrder', async (cmd: string) => {
      if (cmd !== 'order_capacity') return
      if (++n === 2) await new Promise<void>((resolve) => Reflect.set(window, 'ready', resolve))
      return { buying_power: '4956000', data_at: new Date(Date.now() - (n === 1 ? 65000 : 0)).toISOString() }
    })
  })
  await tab(p, '주문').click()
  await qty(p).fill('1')
  await check(p).click()
  await p.waitForFunction(() => !!Reflect.get(window, 'ready'))
  await p.clock.setFixedTime(new Date('2026-12-23T15:00:01Z'))
  await p.evaluate(() => Reflect.get(window, 'ready')())
  await expect(check(p)).toBeEnabled()
  expect(await count(p, 'order_check')).toBe(0)
})

async function history(p: Page, mode: 'grow' | 'empty' | 'missing' | 'delayed' | 'legacy') {
  await p.clock.setFixedTime(new Date('2026-12-23T02:00:00Z'))
  await p.goto('/tests/?token-fresh')
  await p.evaluate((mode) => {
    const queries: Query[] = []
    Reflect.set(window, 'queries', queries)
    const row = (i: number, open = false) => ({
      order_id: 'sample-' + i,
      market: 'KOSPI',
      symbol: mode === 'legacy' && i === 1 ? '123456789' : '005930',
      ordered_at: new Date(Date.now() - i * 1000).toISOString(),
      order_date: '2026-12-23',
      side: 'BUY',
      order_action: 'NEW_ORDER',
      order_type: 'LIMIT',
      order_price: '82000',
      order_quantity: String(i),
      open_quantity: open ? String(i) : '0',
      status: open ? 'NEW' : 'EXPIRED',
    })
    Reflect.set(window, 'onOrder', async (cmd: string, args: { query: Query; orderId: string }) => {
      if (cmd === 'order_detail') return row(Number(args.orderId.split('-')[1]))
      if (cmd !== 'order_list') return
      const q = args.query
      const changed = !!Reflect.get(window, 'changed')
      queries.push(q)
      const data_at = new Date().toISOString()
      if (q.scope === 'OPEN') {
        if (mode === 'delayed' && !changed)
          await new Promise<void>((resolve) => Reflect.set(window, 'finishOld', resolve))
        return {
          data_at,
          has_next: false,
          orders: !changed && ['delayed', 'missing'].includes(mode) ? [row(1, true)] : [],
        }
      }
      if (mode === 'legacy' && q.instrument) throw { reason: 'ORDER_INPUT' }
      const all =
        mode === 'grow'
          ? changed
            ? Array.from({ length: 22 }, (_, i) => row(i + 1))
            : [row(22)]
          : mode === 'legacy'
            ? [row(1), row(2)]
            : mode !== 'missing' && changed
              ? [row(3)]
              : []
      const first = Number(q.cursor ?? 0)
      return {
        data_at,
        orders: all.slice(first, first + 20),
        has_next: all.length > first + 20,
        next_cursor: '20',
      }
    })
  }, mode)
  await button(p, '주문내역').click()
}
async function refresh(p: Page) {
  await p.evaluate(() => Reflect.set(window, 'changed', true))
  await button(p, '새로고침').click()
}
test('S3 첫 완료 1건에 21건이 추가되면 새 커서로 고유 번호 22개를 읽는다', async ({ page: p }) => {
  await history(p, 'grow')
  await button(p, '1주').click()
  await expect(p.locator('.history-bottom')).toContainText('7일 확인')
  await expect(list(p)).toHaveCount(1)
  await refresh(p)
  await expect(list(p).first()).toContainText('1주')
  await expect(p.locator('.history-bottom')).not.toContainText('조회 중')
  await p.locator('.history-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await expect(list(p).locator('> :nth-child(5)')).toHaveText(
    Array.from({ length: 22 }, (_, i) => i + 1 + '주'),
  )
  await expect(p.locator('.history-bottom')).toContainText('7일 확인')
})
test('S3 최근 3구간이 비어도 갱신은 오늘부터 시작한다', async ({ page: p }) => {
  await history(p, 'empty')
  await expect(p.locator('.history-bottom')).toContainText('270일 확인')
  await refresh(p)
  await expect(list(p)).toHaveCount(1)
  const reads = await p.evaluate(() =>
    (Reflect.get(window, 'queries') as Query[]).filter((q) => q.scope === 'CLOSED'),
  )
  expect(reads[3].to).toBe(reads[0].to)
})
test('S3 OPEN과 CLOSED 사이에 사라진 행을 확정하지 않는다', async ({ page: p }) => {
  await history(p, 'missing')
  await button(p, '1주').click()
  await expect(p.locator('.history-bottom')).toContainText('7일 확인')
  await expect(list(p)).toHaveText([/미체결/])
  await refresh(p)
  await expect(list(p)).toHaveText([/상태 확인 필요/])
})
test('S3 새로고침은 이전 세대의 대기 중 요청에 합류하지 않는다', async ({ page: p }) => {
  await history(p, 'delayed')
  await p.waitForFunction(() => !!Reflect.get(window, 'finishOld'))
  await refresh(p)
  await expect(list(p)).toHaveText([/3주/])
  await p.evaluate(() => Reflect.get(window, 'finishOld')())
  await expect(p.locator('.history-bottom')).toContainText('270일 확인')
  await expect(list(p)).toHaveText([/3주/])
})
test('S3 과거 국내 코드는 전체 페이지에서 시장과 코드를 함께 대조한다', async ({ page: p }) => {
  await history(p, 'legacy')
  await expect(list(p).first()).toContainText('123456789')
  await button(p, '종목 보기 ↗').click()
  await tab(p, '주문').click()
  await expect(p.locator('.order-note')).toContainText('지원하지 않는 종목코드')
  expect(await count(p, 'order_capacity')).toBe(0)
  await expect(check(p)).toBeDisabled()
  await tab(p, '당일 내역').click()
  await button(p, '이 종목 기간 조회 ›').click()
  await expect(list(p)).toHaveText([/123456789/])
  expect(
    await p.evaluate(() => (Reflect.get(window, 'queries') as Query[]).some((q) => !!q.instrument)),
  ).toBe(false)
})
for (const [zone, time] of [
  ['서울', '2026-12-23T14:59:50Z'],
  ['뉴욕', '2026-07-02T03:59:50Z'],
]) {
  test('S4 ' + zone + ' 자정에 두 번째 페이지와 방문 커서를 폐기한다', async ({ page: p }) => {
    await p.clock.install({ time: new Date(time) })
    await p.clock.pauseAt(new Date(Date.parse(time) + 2000))
    await start(p)
    await button(p, 'QQQ').click()
    await p.evaluate(() => {
      const reads: Query[] = []
      Reflect.set(window, 'reads', reads)
      Reflect.set(window, 'onOrder', (cmd: string, { query: q }: { query: Query }) => {
        if (cmd !== 'order_list') return
        const data_at = new Date().toISOString()
        if (q.scope === 'OPEN') return { data_at, orders: [], has_next: false }
        reads.push(q)
        const row = (d: string) => ({
          market: 'NASDAQ',
          symbol: 'QQQ',
          order_id: d + '-' + reads.length,
          ordered_at: data_at,
          order_date: d,
          order_type: 'LIMIT',
          order_action: 'NEW_ORDER',
          side: 'BUY',
          order_quantity: '1',
          open_quantity: '0',
          status: 'EXPIRED',
        })
        return {
          data_at,
          orders: [...new Set([q.from, q.to])].map(row),
          has_next: true,
          next_cursor: q.cursor ? 'third' : 'second',
        }
      })
    })
    await tab(p, '당일 내역').click()
    await button(p, '완료').click()
    await button(p, '이전 내역 더 찾기').click()
    await p.clock.runFor(600)
    const articles = p.locator('.today-list article')
    await expect(articles).toHaveCount(zone === '서울' ? 2 : 4)
    await p.clock.fastForward(31000)
    const reads = () => p.evaluate(() => Reflect.get(window, 'reads') as Query[])
    await expect.poll(async () => (await reads()).length).toBe(3)
    expect(((await reads())[2] as { cursor?: string }).cursor).toBeUndefined()
    await expect(articles).toHaveCount(zone === '서울' ? 2 : 1)
    await expect(p.locator('.today-list [role=alert]')).toHaveCount(0)
  })
}

test('S2 검토용 한도를 기다리다가 호가 갱신이 실패하면 검증하지 않는다', async ({ page: p }) => {
  await p.clock.install({ time: new Date('2026-12-23T02:00:00Z') })
  await p.clock.pauseAt(new Date('2026-12-23T02:00:05Z'))
  await start(p, 'depth-error')
  await p.evaluate(() => {
    let n = 0
    Reflect.set(window, 'onOrder', async (cmd: string) => {
      if (cmd !== 'order_capacity') return
      if (++n === 2) await new Promise<void>((resolve) => Reflect.set(window, 'finishCapacity', resolve))
      return { buying_power: '4956000', data_at: new Date(Date.now() - (n === 1 ? 65000 : 0)).toISOString() }
    })
  })
  await tab(p, '주문').click()
  await qty(p).fill('3')
  await check(p).click()
  await p.waitForFunction(() => !!Reflect.get(window, 'finishCapacity'))
  await p.clock.fastForward(11000)
  await expect(p.locator('.book-empty')).toContainText('받지 못했어요')
  await p.evaluate(() => Reflect.get(window, 'finishCapacity')())
  await expect(check(p)).toBeEnabled()
  expect(await count(p, 'order_check')).toBe(0)
})

test('S3 앞에 새 주문이 삽입돼도 스크롤과 선택은 보던 번호를 따라간다', async ({ page: p }) => {
  await start(p)
  await p.evaluate(() => {
    const row = (n: number) => ({
      order_id: 'id-' + n,
      market: 'KOSPI',
      symbol: '005930',
      order_type: 'LIMIT',
      order_action: 'NEW_ORDER',
      ordered_at: new Date(Date.now() - n * 1000).toISOString(),
      order_quantity: String(n),
      open_quantity: '0',
      status: 'EXPIRED',
      side: 'BUY',
    })
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: Query; orderId: string }) => {
      if (cmd === 'order_list')
        return {
          data_at: new Date().toISOString(),
          orders:
            args.query.scope === 'OPEN'
              ? []
              : Array.from({ length: 20 }, (_, i) => row(i + (Reflect.get(window, 'changed') ? 1 : 2))),
          has_next: false,
        }
      if (cmd === 'order_detail') return row(Number(args.orderId.split('-')[1]))
    })
  })
  await button(p, '홈').click()
  await button(p, '주문내역').click()
  await button(p, '1주').click()
  await expect(list(p)).toHaveCount(20)
  const scroll = p.locator('.history-scroll')
  await scroll.evaluate((el) => (el.scrollTop = 5 * 62 + 10))
  await list(p).nth(7).click()
  await expect(p.locator('.order-detail')).toContainText('id-9')
  const y = (await list(p).nth(7).boundingBox())!.y
  await refresh(p)
  await expect(list(p).nth(8)).toHaveAttribute('aria-selected', 'true')
  await expect.poll(async () => (await list(p).nth(8).boundingBox())!.y).toBe(y)
  await expect(p.locator('.order-detail')).toContainText('id-9')
})

test('S4 종료·체결 정보 충돌은 다른 정상 행과 구분한다', async ({ page: p }) => {
  await start(p)
  await p.evaluate(() => {
    const time = new Date().toISOString()
    const row = {
      market: 'KOSPI',
      symbol: '005930',
      order_type: 'LIMIT',
      order_action: 'NEW_ORDER',
      ordered_at: time,
      order_quantity: '2',
      open_quantity: '0',
      side: 'BUY',
      execution: { filled_quantity: '1', filled_price: '1', filled_amount: '1', filled_at: time },
    }
    const orders = ['EXPIRED', 'CANCELED', 'FILLED', 'PARTIAL_FILLED'].map((status, i) => ({
      ...row,
      order_id: 'id-' + i,
      status,
    }))
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: Query; orderId: string }) => {
      if (cmd === 'order_list')
        return { data_at: time, orders: args.query.scope === 'OPEN' ? [] : orders, has_next: false }
      if (cmd === 'order_detail') return orders.find((o) => o.order_id === args.orderId)
    })
  })
  await tab(p, '당일 내역').click()
  await button(p, '완료').click()
  const cards = p.locator('.today-list article')
  await expect(cards.filter({ hasText: '상태 확인 필요' })).toHaveCount(3)
  await expect(cards.filter({ hasText: '부분 체결 · 종료' })).toHaveCount(1)
  await button(p, '이 종목 기간 조회 ›').click()
  await button(p, '1주').click()
  await expect(list(p).filter({ hasText: '상태 확인 필요' })).toHaveCount(3)
  await list(p).filter({ hasText: '상태 확인 필요' }).first().click()
  await expect(p.locator('.order-detail')).toContainText('상태 확인 필요')
})

async function todayReads(p: Page, mode: 'empty' | 'delay' | 'page') {
  await start(p)
  await p.evaluate((mode) => {
    const reads: string[] = []
    Reflect.set(window, 'reads', reads)
    Reflect.set(window, 'onOrder', async (cmd: string, { query: q }: { query: Query }) => {
      if (cmd !== 'order_list') return
      const cursor = q.scope === 'CLOSED' && q.cursor
      reads.push(q.scope + (cursor ? ':' + cursor : ''))
      if ((mode === 'delay' && !Reflect.get(window, 'released' + q.scope)) || (mode === 'page' && cursor))
        await new Promise<void>((resolve) =>
          Reflect.set(window, 'finish' + q.scope, () => {
            Reflect.set(window, 'released' + q.scope, true)
            resolve()
          }),
        )
      const data_at = new Date().toISOString()
      if (mode !== 'page' || q.scope === 'OPEN') return { data_at, orders: [], has_next: false }
      const id = reads.length
      return {
        data_at,
        orders: [
          {
            market: 'KOSPI',
            symbol: '005930',
            order_id: 'id-' + id,
            ordered_at: data_at,
            side: 'BUY',
            order_type: 'LIMIT',
            order_action: 'NEW_ORDER',
            order_quantity: String(id),
            open_quantity: '0',
            status: 'EXPIRED',
          },
        ],
        has_next: !cursor,
        next_cursor: cursor ? undefined : 'second',
      }
    })
  }, mode)
  await tab(p, '당일 내역').click()
  return () => p.evaluate(() => Reflect.get(window, 'reads') as string[])
}

test('S4 당일 내역과 진행 중·완료를 다시 누를 때마다 해당 목록만 새로 읽는다', async ({ page: p }) => {
  const reads = await todayReads(p, 'empty')
  const open = p.getByRole('button', { name: /^진행 중/ })
  const closed = button(p, '완료')
  const today = tab(p, '당일 내역')
  const expected = ['OPEN']
  for (const [target, scope] of [
    [today, 'OPEN'],
    [open, 'OPEN'],
    [closed, 'CLOSED'],
    [closed, 'CLOSED'],
    [today, 'CLOSED'],
    [open, 'OPEN'],
  ] as const) {
    await expect(p.locator('.today-list')).toContainText('조건에 맞는 당일 내역이 없어요')
    await target.click()
    expected.push(scope)
    await expect.poll(reads).toEqual(expected)
  }
  await expect(open).toHaveAttribute('aria-pressed', 'true')
})

test('S4 응답 대기 중 같은 첫 페이지를 연속 선택하거나 왕복해도 한 번만 조회한다', async ({ page: p }) => {
  const reads = await todayReads(p, 'delay')
  const open = p.getByRole('button', { name: /^진행 중/ })
  const closed = button(p, '완료')
  await expect.poll(reads).toEqual(['OPEN'])
  await open.click()
  await tab(p, '당일 내역').click()
  await closed.click()
  await expect.poll(reads).toEqual(['OPEN', 'CLOSED'])
  await closed.click()
  await open.click()
  await closed.click()
  await tab(p, '당일 내역').click()
  await p.evaluate(() => {
    Reflect.get(window, 'finishOPEN')()
    Reflect.get(window, 'finishCLOSED')()
  })
  await expect(p.locator('.today-list')).toContainText('조건에 맞는 당일 내역이 없어요')
  expect(await reads()).toEqual(['OPEN', 'CLOSED'])
  await open.click()
  await expect.poll(reads).toEqual(['OPEN', 'CLOSED', 'OPEN'])
})

test('S4 후속 페이지를 기다리다 당일 내역을 다시 누르면 새 첫 페이지만 남는다', async ({ page: p }) => {
  const reads = await todayReads(p, 'page')
  await button(p, '완료').click()
  await button(p, '이전 내역 더 찾기').click()
  await expect.poll(reads).toEqual(['OPEN', 'CLOSED', 'CLOSED:second'])
  await tab(p, '당일 내역').click()
  await p.evaluate(() => Reflect.get(window, 'finishCLOSED')())
  await expect.poll(reads).toEqual(['OPEN', 'CLOSED', 'CLOSED:second', 'CLOSED'])
  await expect(p.locator('.today-list article')).toHaveText([/4주/])
  await expect(button(p, '이전 내역 더 찾기')).toBeVisible()
})

test('S1 입력 문자 정보가 없는 편집에서도 잘못된 쉼표를 수량에서 제거하지 않는다', async ({ page: p }) => {
  await start(p)
  await tab(p, '주문').click()
  await qty(p).fill('3')
  await qty(p).evaluate((el: HTMLInputElement) => {
    el.value = '1,5'
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromDrop' }))
  })
  await expect(qty(p)).toHaveValue('3')
  await expect(check(p)).toBeDisabled()
  await qty(p).fill('5')
  await expect(check(p)).toBeEnabled()
})

test('S4 전체 종목 재조회는 실패 후 복구되고 자동 갱신은 진행 중만 조회한다', async ({ page: p }) => {
  await p.clock.install({ time: new Date('2026-12-23T02:00:00Z') })
  await p.clock.pauseAt(new Date('2026-12-23T02:00:05Z'))
  await start(p)
  await p.evaluate(() => {
    const reads: string[] = []
    Reflect.set(window, 'reads', reads)
    Reflect.set(window, 'onOrder', (cmd: string, { query: q }: { query: Query }) => {
      if (cmd !== 'order_list') return
      reads.push((q.instrument ? 'stock-' : 'all-') + q.scope)
      if (reads.length === 3) throw { reason: 'INVALID_RESPONSE' }
      return { data_at: new Date().toISOString(), orders: [], has_next: false }
    })
  })
  const reads = () => p.evaluate(() => Reflect.get(window, 'reads'))
  const today = tab(p, '당일 내역')
  await tab(p, '주문').click()
  await today.click()
  await p.getByLabel('당일 종목').selectOption('all')
  await button(p, '완료').click()
  await expect(p.locator('.today-list [role=alert]')).toBeVisible()
  await today.click()
  await p.clock.runFor(600)
  await expect(p.locator('.today-list')).toContainText('조건에 맞는 당일 내역이 없어요')
  await expect(p.getByLabel('당일 종목')).toHaveValue('all')
  await p.clock.fastForward(30000)
  const expected = ['stock-OPEN', 'all-OPEN', 'all-CLOSED', 'all-CLOSED', 'all-OPEN']
  await expect.poll(reads).toEqual(expected)
  await button(p, '새로고침').click()
  await expect.poll(reads).toEqual([...expected, 'all-OPEN', 'all-CLOSED'])
})
