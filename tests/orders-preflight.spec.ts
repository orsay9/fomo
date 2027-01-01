// FOMO v0.2.0 (a3a98a0) WebKit 회귀 테스트. 합성 응답 전용.
// 저장소 tests/에 이 파일을 놓고 pnpm exec playwright test tests/orders-preflight.spec.ts
import { test, expect, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const tab = (p: Page, name: string) => p.getByRole('tab', { name, exact: true })
const qty = (p: Page) => p.getByLabel('주문 수량')
const list = (p: Page) => p.locator('.history-scroll [role=option]')
const review = (p: Page) => button(p, '매수 주문 검토')

async function start(p: Page) {
  await p.goto('/tests/?token-orders')
  await expect(p.locator('.live-identity .price strong')).toHaveText('82,600원')
}

for (const [index, value] of ['1.5', '-1', '1e2', '1,5'].entries()) {
  test('N' + (index + 1) + ' 숫자 입력 오류를 다른 수량으로 처리하지 않는다 · ' + value, async ({ page: p }) => {
    await start(p)
    await tab(p, '주문').click()
    await expect(p.locator('.order-form')).toContainText('60주')
    await qty(p).focus()
    if (value.includes(',')) await qty(p).fill(value)
    else await qty(p).pressSequentially(value)
    const observed = await qty(p).inputValue()
    await expect(review(p), '입력 ' + value + ' → 표시 수량 ' + observed).toBeDisabled({ timeout: 1500 })
  })
}

test('N5 잘못된 수량을 입력하면 직전 정상 수량으로도 검토할 수 없다', async ({ page: p }) => {
  await start(p)
  await tab(p, '주문').click()
  await expect(p.locator('.order-form')).toContainText('60주')
  await qty(p).fill('3')
  await expect(review(p)).toBeEnabled()
  await qty(p).fill('1.5')
  await expect(review(p), '직전 수량 ' + await qty(p).inputValue() + '주가 남음').toBeDisabled({ timeout: 1500 })
})

test('A1 계좌를 바꾸면 해당 계좌의 마지막 방향과 초안으로 복귀한다', async ({ page: p }) => {
  await start(p)
  await p.evaluate(() => {
    Reflect.set(window, 'onOrder', (cmd: string) => cmd === 'order_accounts' ? [
      { accountRef: 'example-b', name: '주식계좌', accountNumber: '00000000002', orderable: true },
      { accountRef: 'example-c', name: '주식계좌', accountNumber: '00000000003', orderable: true },
    ] : cmd === 'order_capacity' ? {
      data_at: new Date().toISOString(), buying_power: '4956000', sellable_quantity: '5'
    } : undefined)
  })
  await tab(p, '주문').click()
  const select = p.getByLabel('주문 계좌')
  await expect(select).toHaveValue('example-b')
  await button(p, '매도').click()
  await qty(p).fill('2')
  await select.selectOption('example-c')
  await expect.soft(button(p, '매수')).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 })
  await button(p, '매수').click()
  await select.selectOption('example-b')
  await expect.soft(button(p, '매도')).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 })
  await expect(qty(p)).toHaveValue('2', { timeout: 1500 })
})

async function orders(p: Page, mode: 'filled' | 'cursor' | 'conflict') {
  await p.clock.setFixedTime(new Date('2026-12-23T02:00:00Z'))
  await start(p)
  await p.evaluate((mode) => {
    const log: string[] = []
    Reflect.set(window, 'queries', log)
    type Args = { query: {scope: string; cursor?: string}; orderId: string }
    const row = (i: number, filled: boolean) => ({
      order_id: 'KR-20261223-000-000000000' + i,
      order_date: '2026-12-23',
      ordered_at: '2026-12-23T10:00:0' + (8 - i) + '.100+09:00',
      market: 'KOSPI', symbol: '005930', side: 'BUY', order_type: 'LIMIT',
      order_action: 'NEW_ORDER', order_price: '82600', order_quantity: '1',
      status: mode === 'conflict' || filled ? 'FILLED' : 'NEW',
      open_quantity: filled ? '0' : '1',
      execution: filled ? {filled_at:'2026-12-23T10:01:00.100+09:00', filled_quantity:'1', filled_price:'82600', filled_amount:'82600', fee:'10', tax:'0'} : undefined,
    })
    Reflect.set(window, 'onOrder', (cmd: string, args: Args) => {
      const filled = !!Reflect.get(window, 'settled')
      if (cmd === 'order_detail') return row(1, filled)
      if (cmd !== 'order_list') return
      const {scope,cursor} = args.query
      log.push(scope + (cursor ? ':' + cursor : ''))
      const data_at = new Date().toISOString()
      if (mode === 'cursor') {
        if (scope === 'OPEN') return {data_at, orders: [], has_next: false}
        const i = cursor === 'second' ? 2 : cursor === 'third' ? 3 : 1
        return {data_at, orders: [row(i,true)], has_next: i < 3,
          next_cursor: i === 1 ? 'second' : i === 2 ? 'third' : undefined}
      }
      return {data_at, orders: (scope === 'OPEN') !== filled ? [row(1,filled)] : [], has_next: false}
    })
  }, mode)
}

test('H1 기간 조회에서 최초 완료 0건인 주문이 체결되면 새로고침으로 나타난다', async ({ page: p }) => {
  await orders(p, 'filled')
  await tab(p, '당일 내역').click()
  await button(p, '이 종목 기간 조회 ›').click()
  await button(p, '1주').click()
  await expect(list(p)).toHaveText([/미체결/])
  await expect.poll(() => p.evaluate(() => Reflect.get(window, 'queries').includes('CLOSED'))).toBe(true)
  await expect(p.locator('.history-bottom')).toContainText('7일 확인')
  await p.evaluate(() => {
    Reflect.set(window, 'settled', true)
  })
  await button(p,'새로고침').click()
  await expect(list(p)).toHaveText([/체결 완료/], {timeout:4000})
})

test('H2 당일 완료 두 번째 페이지에서 새로고침하면 첫 페이지부터 읽는다', async ({ page: p }) => {
  await orders(p, 'cursor')
  await tab(p,'당일 내역').click()
  await button(p, '완료').click()
  await button(p, '이전 내역 더 찾기').click()
  await expect(p.locator('.today-list article')).toHaveCount(2)
  await button(p, '새로고침').click()
  const calls = () => p.evaluate(() => (Reflect.get(window,'queries') as string[]).filter(q => q.startsWith('CLOSED')))
  await expect.poll(async () => (await calls()).length).toBeGreaterThanOrEqual(3)
  expect((await calls())[2]).toBe('CLOSED')
  await expect(p.locator('.today-list [role=alert]')).toHaveCount(0)
})

test('H3 잔량 양수이고 체결 정보가 없는 FILLED는 체결 완료로 확정하지 않는다', async ({ page: p }) => {
  await orders(p, 'conflict')
  await tab(p,'당일 내역').click()
  await expect(p.locator('.today-list')).not.toContainText('조회 중…')
  await expect(p.locator('.today-list')).toContainText(/상태 확인 필요|조회하지 못|확인할 수 없|다시 조회/, {timeout:2000})
  await expect(p.locator('.today-list')).not.toContainText('체결 완료')
})

test('N6 검토 중 유효하지 않은 수량을 편집하면 이전 검증 성공을 폐기한다', async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2026-12-23T02:00:00Z'))
  await start(p)
  await p.evaluate(() => {
    Reflect.set(window, 'onOrder', async (cmd: string) => {
      if (cmd !== 'order_check') return
      await new Promise<void>((resolve) => Reflect.set(window, 'finishCheck', resolve))
      Reflect.set(window, 'replied', true)
      return {data_at: new Date().toISOString(), order_date:'2026-12-23',currency:'KRW',
        expected_order_amount:'247800', expected_fee:'37', expected_tax:'0', warnings:[]}
    })
  })
  await tab(p,'주문').click()
  await qty(p).fill('3')
  await review(p).click()
  await p.waitForFunction(() => !!Reflect.get(window,'finishCheck'))
  if (await qty(p).isDisabled() || !(await qty(p).isEditable())) {
    await p.evaluate(() => Reflect.get(window,'finishCheck')())
    return // 대기 중 편집을 잠그는 구현도 가능하다.
  }
  await qty(p).fill('1.5')
  await p.evaluate(() => Reflect.get(window,'finishCheck')())
  await p.waitForFunction(() => Reflect.get(window, 'replied'))
  await p.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  await expect(p.getByText('검증 완료 · 미접수')).toHaveCount(0, {timeout:1300})
  await expect(review(p)).toBeDisabled()
})

test('C1 새로고침으로 갱신한 매수 가능 금액을 이전 검토 응답이 덮어쓰지 않는다', async ({ page: p }) => {
  await start(p)
  await p.evaluate(() => {
    let calls = 0
    Reflect.set(window,'onOrder',async (cmd: string) => {
      if (cmd !== 'order_capacity') return
      const n = ++calls
      if (n === 2) await new Promise<void>(resolve => Reflect.set(window,'finishOld',resolve))
      return {data_at:new Date(Date.now() - (n === 1 ? 70000 : n === 2 ? 2000 : 0)).toISOString(),
        buying_power: n === 1 ? '4956000' : n === 2 ? '826000' : '413000'}
    })
  })
  await tab(p,'주문').click()
  await expect(p.locator('.order-form')).toContainText('60주')
  await qty(p).fill('3')
  await review(p).click()
  await p.waitForFunction(() => !!Reflect.get(window,'finishOld'))
  if (await button(p,'새로고침').isDisabled()) {
    await p.evaluate(() => Reflect.get(window,'finishOld')())
    return // 검토 중 별도 갱신을 잠그는 구현도 허용한다.
  }
  await button(p,'새로고침').click()
  await expect(p.locator('.order-form')).toContainText('413,000원')
  await p.evaluate(() => Reflect.get(window,'finishOld')())
  await p.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  const back = button(p,'입력으로 돌아가기')
  if (await back.isVisible()) await back.click()
  await expect(p.locator('.order-form')).toContainText('413,000원', {timeout:2000})
})

test('W1 미국 유의사항 미제공을 유의사항 없음으로 안내하지 않는다', async ({page:p}) => {
  await p.goto('/tests/?token-book-units')
  await button(p,'QQQ').click()
  await button(p,'매도 호가 $540.12, 잔량 1.125주').click()
  await qty(p).fill('1')
  await review(p).click()
  await expect(p.getByText('검증 완료 · 미접수')).toBeVisible()
  await expect(p.locator('.review-body')).not.toContainText('매수 유의사항 · 없음', {timeout:1500})
})
