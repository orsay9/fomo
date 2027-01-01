import { test, expect, type Page } from '@playwright/test'
import cases from '../docs/examples/order-cases.json' with { type: 'json' }

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const panel = (p: Page, name: string) => p.getByRole('tab', { name, exact: true })
async function open(p: Page, mode = 'orders') {
  await p.goto('/tests/?token-' + mode)
  await expect(p.locator('.live-identity .price strong')).toHaveText('82,600원')
}
test('A01~A04 A06 종목 직접 진입, 원화 지정가와 온주 검토', async ({ page: p }) => {
  await open(p)
  const box = await p.locator('.plot').boundingBox()
  const level = button(p, '매수 호가 82,600원, 잔량 4,010주')
  await level.focus()
  await level.press('Enter')
  await expect(account(p)).toHaveValue('example-b')
  await expect(account(p).locator('option')).toHaveText(['주식계좌 · 000-00-000002'])
  await expect(p.getByLabel('지정 가격')).toHaveValue('82,600')
  const qty = p.getByLabel('주문 수량')
  await expect(qty).toHaveValue('0')
  for (const bad of cases.checks.at(-1)!.inputQuantities!) {
    await qty.fill(bad)
    await expect(button(p, '매수 주문 검토')).toBeDisabled()
  }
  await qty.fill('3')
  await expect(p.locator('.order-panel')).toContainText('247,800원')
  await expect(p.locator('.order-panel')).toContainText('지정가 기준 최대 60주')
  await qty.press('Enter')
  expect((await commands(p)).filter((name) => name === 'order_capacity')).toHaveLength(1)
  expect(await commands(p)).not.toContain('order_check')
  await button(p, '매수 주문 검토').click()
  await expect(p.getByText('검증 완료 · 미접수')).toBeVisible()
  await expect(p.locator('.review-body')).toContainText('주식계좌 · 000-00-000002')
  expect((await p.locator('.plot').boundingBox())!.width).toEqual(box!.width)
  expect((await commands(p)).filter((name) => /submit|cancel|list|detail/.test(name))).toEqual([])
})

const account = (p: Page) => p.getByLabel('주문 계좌')
const expectDefault = (p: Page) => expect(account(p)).toHaveValue('example-b')
const qty = (p: Page) => p.getByLabel('주문 수량')
function visibleLevels(p: Page, side: string) {
  return p.locator('.level.' + side).evaluateAll((nodes) =>
    nodes.flatMap((n, i) => {
      const row = n.getBoundingClientRect()
      const box = n.closest('.levels')!.getBoundingClientRect()
      return row.top >= box.top - 1 && row.bottom <= box.bottom + 1 ? [i] : []
    }),
  )
}
const price = (p: Page) => p.getByLabel('지정 가격')
const rows = (p: Page) => p.locator('.history-scroll [role=option]')
const detail = (p: Page) => p.locator('.order-detail')
const capture = async (p: Page, name: string) => {
  if (process.env.FOMO_ORDER_CAPTURE)
    await p.screenshot({ animations: 'disabled', path: process.env.FOMO_ORDER_CAPTURE + '/' + name + '.png' })
}
async function homeHistory(p: Page) {
  await p.goto('/tests/?token-fresh')
  await expect(p.locator('.home-page')).toBeVisible()
  await expect(p.locator('.stock-tab')).toHaveCount(0)
  await capture(p, 'home')
  await button(p, '주문내역').click()
  await expect(p.getByRole('heading', { name: '주문내역', exact: true })).toBeVisible()
  await expectDefault(p)
  await expect(account(p).locator('option')).toHaveCount(2)
}

// 기본 계좌를 읽는 중 기간을 선택하면 그 기간부터 조회한다.
async function openWithPeriod(p: Page, period: string) {
  await p.evaluate(() => {
    const previous = Reflect.get(window, 'onOrder')
    const ready = new Promise<void>((resolve) => Reflect.set(window, 'releaseAccounts', resolve))
    Reflect.set(window, 'onOrder', (cmd: string, args: unknown) =>
      cmd === 'order_accounts' ? ready : previous(cmd, args),
    )
  })
  await button(p, '주문내역').click()
  await button(p, period).click()
  await p.evaluate(() => Reflect.get(window, 'releaseAccounts')())
  await expectDefault(p)
}
async function commands(p: Page) {
  return p.evaluate(
    () => Reflect.get(window, 'commands').filter((s: string) => s.startsWith('order_')) as string[],
  )
}
for (const [width, height, theme] of [
  [1320, 840, 'light'],
  [1180, 740, 'dark'],
  [1320, 840, 'dark'],
  [1180, 740, 'light'],
] as const) {
  test('A01 A08 창과 권한 대비 ' + width + ' ' + theme, async ({ page: p }) => {
    await p.setViewportSize({ width, height })
    await p.emulateMedia({ colorScheme: theme })
    await open(p, 'book-units')
    for (const name of ['삼성전자', 'QQQ']) {
      await button(p, name).click()
      await expect(p.locator('.level.ask').first()).toBeVisible()
      const chart = await p.locator('.plot').boundingBox()
      const facts = await p.locator('.market-facts').boundingBox()
      await panel(p, '주문').click()
      await expectDefault(p)
      await expect(p.locator('.order-form')).toContainText('가능')
      for (const side of ['ask', 'bid']) {
        const levels = p.locator('.level.' + side)
        await expect(levels).toHaveCount(name === 'QQQ' ? 1 : 10)
        await expect
          .poll(() => visibleLevels(p, side))
          .toEqual(name === 'QQQ' ? [0] : side === 'ask' ? [7, 8, 9] : [0, 1, 2])
      }
      expect(await p.locator('.plot').boundingBox()).toEqual(chart)
      expect(await p.locator('.market-facts').boundingBox()).toEqual(facts)
      const clipped = await p
        .locator('.order-panel,.order-form,.step-input,.order-primary,.order-line,.level')
        .evaluateAll((nodes) =>
          nodes
            .filter((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1)
            .map((n) => n.className),
        )
      expect(clipped).toEqual([])
      await expect(button(p, '매수 주문 검토')).toBeInViewport({ ratio: 1 })
      await price(p).fill(name === 'QQQ' ? '540.12' : '82600')
      await qty(p).fill('3')
      await capture(p, 'form-' + width + '-' + theme + '-' + name)
    }
    await button(p, '인증').click()
    const color = await p.locator('.auth-button').evaluate((e) => getComputedStyle(e).color)
    for (const selector of ['.token-details dd[data-access=trade]', '.token-details small', '.auth-note']) {
      await expect(p.locator(selector)).toHaveCSS('color', color)
    }
    expect(color).toBe(theme === 'dark' ? 'rgb(255, 171, 99)' : 'rgb(162, 68, 7)')
    await capture(p, 'auth-' + theme)
  })
}
test('A03~05 A18 미국 4자리 호가, 방향별 입력과 시장가, 초안 폐기', async ({ page: p }) => {
  await open(p, 'book-units')
  await button(p, 'QQQ').click()
  await expect(button(p, '매수 호가 $0.3215, 잔량 25.5주')).toBeEnabled()
  await button(p, '매도 호가 $540.12, 잔량 1.125주').click()
  await expectDefault(p)
  await expect(price(p)).toHaveValue('540.12')
  await expect(qty(p)).toHaveValue('0')
  await qty(p).fill('2')
  await expect(p.locator('.estimated')).toContainText('$1,080.24')
  await button(p, '매도').click()
  await expect(qty(p)).toHaveValue('0')
  await qty(p).fill('1')
  await button(p, '시장가').click()
  await expect(price(p)).toBeDisabled()
  await p.evaluate(() =>
    Reflect.set(window, 'onOrder', (cmd: string, args: { input: { price: string } }) => {
      if (cmd === 'order_check') Reflect.set(window, 'checkedPrice', args.input.price)
    }),
  )
  await button(p, '매도 주문 검토').click()
  await expect(p.getByText('검증 완료 · 미접수')).toBeVisible()
  expect(await p.evaluate(() => Reflect.get(window, 'checkedPrice'))).toBe('0')
  const back = button(p, '입력으로 돌아가기')
  await back.hover()
  await expect(back).toHaveCSS('background-color', 'rgb(56, 95, 186)')
  await p.mouse.move(20, 120)
  await capture(p, 'review')
  await expect(button(p, '입력으로 돌아가기')).toBeFocused()
  await p.keyboard.press('Escape')
  await expect(qty(p)).toHaveValue('1')
  await p.keyboard.press('Escape')
  await expect(panel(p, '호가')).toHaveAttribute('aria-selected', 'true')
  await button(p, '매도 호가 $540.12, 잔량 1.125주').click()
  await expect(button(p, '지정가')).toHaveAttribute('aria-pressed', 'true')
  await expect(qty(p)).toHaveValue('1')
  await button(p, '매수').click()
  await expect(qty(p)).toHaveValue('2')
  await button(p, '삼성전자').click()
  await panel(p, '주문').click()
  await expect(qty(p)).toHaveValue('0')
  await button(p, 'QQQ').click()
  await expect(qty(p)).toHaveValue('2')
  await p.locator('.stock-tab.chosen button.close').click()
  await expect(p.getByRole('dialog')).toContainText('초안이 삭제')
  await button(p, '취소').click()
  expect(await p.evaluate(() => sessionStorage.tabs)).not.toMatch(/540\.12|example-b|quantity|review/)
  expect((await commands(p)).filter((n) => /submit|cancel|list|detail/.test(n))).toEqual([])
})
test('A02 A05~08 계좌 출발, 장외와 지연 검증 폐기, 세션 교체', async ({ page: p }) => {
  await open(p)
  await button(p, '보유 자산').click()
  await p.locator('.holding-link').first().click()
  await p.evaluate(() => {
    Reflect.set(window, 'onOrder', (cmd: string) =>
      cmd === 'order_accounts'
        ? [
            { accountRef: 'example-a', name: '종합계좌', accountNumber: '00000000001', orderable: false },
            { accountRef: 'example-b', name: '주식계좌', accountNumber: '00000000002', orderable: true },
            { accountRef: 'example-c', name: '주식계좌', accountNumber: '00000000003', orderable: true },
          ]
        : undefined,
    )
  })
  await button(p, '매수 호가 82,600원, 잔량 4,010주').click()
  await expectDefault(p)
  await expect(price(p)).toHaveValue('82,600')
  await expect(account(p).locator('option')).toHaveText([
    '주식계좌 · 000-00-000002',
    '주식계좌 · 000-00-000003',
  ])
  await price(p).fill('2000')
  await button(p, '가격 내리기').click()
  await expect(price(p)).toHaveValue('1,999')
  await button(p, '가격 올리기').click()
  await expect(price(p)).toHaveValue('2,000')
  await qty(p).fill('3')
  await p.evaluate(() => {
    let n = 0
    Reflect.set(window, 'onOrder', async (cmd: string) => {
      if (cmd !== 'order_check') return
      if (n++ === 0) throw { reason: 'ORDER_HOURS_CLOSED' }
      await new Promise((r) => window.addEventListener('finish-check', r, { once: true }))
    })
  })
  await button(p, '매수 주문 검토').click()
  await expect(p.getByRole('status').filter({ hasText: '지금은 주문' })).toBeVisible()
  await button(p, '매수 주문 검토').click()
  await expect(button(p, '검증 중…')).toBeVisible()
  await account(p).selectOption('example-c')
  await p.evaluate(() => window.dispatchEvent(new Event('finish-check')))
  await expect(qty(p)).toHaveValue('0')
  await account(p).selectOption('example-b')
  await expect(qty(p)).toHaveValue('3')
  await expect(p.locator('.review-result')).toHaveCount(0)
  await p.evaluate(() => Reflect.get(window, 'renewSession')())
  await expect(panel(p, '호가')).toHaveAttribute('aria-selected', 'true')
  await panel(p, '주문').click()
  await expectDefault(p)
  await expect(qty(p)).toHaveValue('0')
})

test('A09 A11 A14 홈 내역, 다음 페이지와 상세 선택, 종목 이동 복귀', async ({ page: p }) => {
  await homeHistory(p)
  await expect(rows(p)).toHaveCount(22)
  await expect(detail(p)).toContainText('주문번호')
  expect((await commands(p)).filter((n) => n === 'order_list')).toHaveLength(2)
  expect((await commands(p)).filter((n) => n === 'order_detail')).toHaveLength(1)
  await rows(p).filter({ hasText: '취소됨' }).first().click()
  await expect(detail(p)).toContainText('취소 요청 수량')
  await button(p, '직전 주문 보기').click()
  await expect(detail(p)).toContainText('부분 체결 · 종료')
  await expect(detail(p)).toContainText('165,200원')
  await capture(p, 'history')
  await button(p, '‹ 이전 상세로').click()
  await expect(detail(p)).toContainText('취소번호')
  await p.locator('.history-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await expect(rows(p)).toHaveCount(42)
  await rows(p).nth(23).click()
  await expect(detail(p)).toContainText('주문번호')
  const top = await p.locator('.history-scroll').evaluate((el) => el.scrollTop)
  await button(p, '종목 보기 ↗').click()
  await expect(p.locator('.plot')).toBeVisible()
  await button(p, '‹ 주문내역으로').click()
  await expect(rows(p).nth(23)).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => p.locator('.history-scroll').evaluate((el) => el.scrollTop)).toBe(top)
  await button(p, '‹ 홈').click()
  await expect(p.locator('.home-page')).toBeVisible()
})

for (const scenario of cases.paging) {
  test(scenario.id + ' 조회 구간과 사용자 동작 예산', async ({ page: p }) => {
    await p.goto('/tests/?token-fresh')
    await p.evaluate(
      (pages) => {
        const queries: { from: string; to: string; cursor?: string }[] = []
        Reflect.set(window, 'closedReads', queries)
        Reflect.set(
          window,
          'onOrder',
          (
            cmd: string,
            args: { query: { scope: string; from: string; to: string; cursor?: string }; orderId: string },
          ) => {
            const row = (id: string) => ({
              order_id: id,
              order_date: '2026-12-23',
              ordered_at: '2026-12-23T09:30:00+09:00',
              order_action: 'NEW_ORDER',
              side: 'BUY',
              order_type: 'LIMIT',
              market: 'KOSPI',
              symbol: '005930',
              order_quantity: '4',
              order_price: '82600',
              status: 'EXPIRED',
              open_quantity: '0',
            })
            if (cmd === 'order_detail') return row(args.orderId)
            if (cmd !== 'order_list') return
            const q = args.query
            if (q.scope === 'OPEN') return { orders: [], has_next: false }
            const i = queries.length
            queries.push(q)
            const page = pages[i]
            return {
              orders: Array.from({ length: page?.rows ?? 0 }, (_, j) =>
                row((page?.duplicateOfPrevious ? 0 : i) + '-' + j),
              ),
              has_next: page?.has_next ?? false,
              next_cursor: page?.next_cursor,
            }
          },
        )
      },
      scenario.closedPages as {
        rows: number
        has_next: boolean
        next_cursor?: string
        duplicateOfPrevious?: boolean
      }[],
    )
    if (scenario.mode === 'fixed90') await openWithPeriod(p, '90일')
    else await button(p, '주문내역').click()
    const count =
      scenario.expected.closedCalls ??
      scenario.expected.closedCallsBeforeUserAction ??
      scenario.expected.closedCallsBeforeScroll!
    const reads = () =>
      p.evaluate(() => Reflect.get(window, 'closedReads') as { from: string; to: string; cursor?: string }[])
    await expect.poll(async () => (await reads()).length).toBe(count)
    await expect(rows(p)).toHaveCount(scenario.expected.rows ?? 0)
    const queries = await reads()
    for (const [i, q] of queries.entries()) {
      expect(Date.parse(q.to) - Date.parse(q.from)).toBe(89 * 86400000)
      if (i)
        expect(Date.parse(q.to)).toBe(
          q.cursor ? Date.parse(queries[i - 1].to) : Date.parse(queries[i - 1].from) - 86400000,
        )
    }
    if (scenario.id === 'A10-loop') await expect(button(p, '처음부터 다시 조회')).toBeVisible()
    if (scenario.id === 'A09-bounded') {
      await expect(p.getByText('최근 270일 동안 종료된 주문이 없어요')).toBeVisible()
      await expect(button(p, '이전 내역 더 찾기 ↓')).toBeVisible()
    }
    await p.waitForTimeout(650)
    expect(await reads()).toHaveLength(count)
  })
}
test('A10 A11 실패 후 같은 위치 재시도와 빠른 키 이동', async ({ page: p }) => {
  await p.goto('/tests/?token-fresh')
  await p.evaluate(() => {
    let once = true
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: { scope: string } }) => {
      if (cmd === 'order_list' && args.query.scope === 'CLOSED' && once) {
        once = false
        throw { reason: 'RATE_LIMITED' }
      }
    })
  })
  await button(p, '주문내역').click()
  await expectDefault(p)
  await expect(p.getByRole('alert')).toContainText('한도')
  await button(p, '다시 시도').click()
  await expect(rows(p)).toHaveCount(22)
  await rows(p).first().click()
  await p.locator('.history-scroll').focus()
  for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowDown')
  await expect(rows(p).nth(4)).toHaveAttribute('aria-selected', 'true')
  await expect(detail(p)).toContainText('DEMO-b-5')
  expect((await commands(p)).filter((c) => c === 'order_detail').length).toBeLessThan(5)
})
test('A12~A15 당일 정정·취소·체결 구분, 주문일과 직전 번호 복귀', async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2026-12-23T02:00:00Z'))
  await open(p)
  await p.evaluate((data) => {
    const rows = data.rows.map((r) => ({
      ...r,
      symbol: data.symbol,
      market: data.market,
      side: data.side,
      order_type: 'LIMIT',
      order_date: '2026-12-23',
    }))
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: { scope: string }; orderId: string }) => {
      if (cmd === 'order_list')
        return {
          orders: rows.filter((r) => r.scope === args.query.scope),
          has_next: false,
          data_at: new Date().toISOString(),
        }
      if (cmd === 'order_detail')
        return {
          ...rows.find((r) => r.order_id === args.orderId),
          ...(args.orderId === 'B' ? data.details.B : {}),
        }
    })
  }, cases.records)
  await panel(p, '당일 내역').click()
  await expectDefault(p)
  await expect(p.locator('.today-list article')).toHaveCount(2)
  await expect(p.locator('.today-list')).toContainText('잔량 40주')
  await button(p, '완료').click()
  await expect(p.locator('.today-list')).toContainText('부분 체결 · 종료')
  await expect(p.locator('.today-list')).toContainText('취소 요청 수량 20주')
  await expect(p.locator('.today-list button')).toHaveCount(0)
  await capture(p, 'today')
  await button(p, '이 종목 기간 조회 ›').click()
  await expect(p.getByLabel('내역 종목 검색')).toHaveValue('005930')
  await expect(rows(p)).toHaveCount(4)
  await expect(detail(p)).toContainText('취소 요청 수량')
  await button(p, '직전 주문 보기').click()
  await expect(detail(p)).toContainText('821,000원')
  await expect(detail(p).locator('.fill-row')).toHaveCount(2)
  await expect(detail(p)).toContainText('NXT')
  await p.getByLabel('체결된 기록만').check()
  await expect(rows(p)).toHaveCount(2)
  await expect(rows(p).first()).toContainText('정정')
  await button(p, '‹ 삼성전자').click()
  await expect(panel(p, '당일 내역')).toHaveAttribute('aria-selected', 'true')
  expect((await commands(p)).some((n) => /cancel|submit/.test(n))).toBe(false)
})
test('A13 당일 내역은 주문 가능 종목만 세고 기간 조회에는 이전 종목도 남긴다', async ({ page: p }) => {
  await open(p)
  await p.evaluate(() => {
    const items = [
      ['KOSPI', '005930'],
      ['NASDAQ', 'QQQ'],
      ['NYSE', 'QQQ'],
      ['NASDAQ', 'OLD'],
      ['KOSPI', '123456789'],
    ]
    Reflect.set(
      window,
      'onOrder',
      async (cmd: string, args: { query: { scope: string; instrument?: unknown } }) => {
        if (cmd === 'order_accounts' && !Reflect.get(window, 'loadedAccounts')) {
          await new Promise<void>((resolve) => Reflect.set(window, 'loadedAccounts', resolve))
        }
        if (cmd !== 'order_list') return
        const active = args.query.scope === 'OPEN'
        const orders = items
          .slice(0, args.query.instrument ? 1 : items.length)
          .map(([market, symbol], i) => ({
            order_id: args.query.scope + i,
            ordered_at: new Date().toISOString(),
            market,
            symbol,
            side: 'BUY',
            order_action: 'NEW_ORDER',
            status: active ? 'NEW' : 'EXPIRED',
            order_type: 'LIMIT',
            order_quantity: '3',
            open_quantity: active ? '3' : '0',
          }))
        return { orders, has_next: false }
      },
    )
  })
  await panel(p, '당일 내역').click()
  await expect(p.getByLabel('당일 종목')).toBeDisabled()
  await expect(button(p, '완료')).toBeDisabled()
  await p.evaluate(() => Reflect.get(window, 'loadedAccounts')())
  await expectDefault(p)
  await p.getByLabel('당일 종목').selectOption('all')
  const today = p.locator('.today-list article')
  await expect(today).toHaveCount(2)
  await expect(today.first()).toContainText('삼성전자')
  await expect(today.last()).toContainText('QQQ')
  await expect(button(p, '진행 중 2')).toBeVisible()
  await expect(panel(p, '당일 내역').locator('i')).toHaveText('1')
  await button(p, '완료').click()
  await expect(today).toHaveCount(2)
  await expect(today.last()).toContainText('만료')
  await button(p, '홈').click()
  await button(p, '주문내역').click()
  await expect(rows(p).filter({ hasText: 'OLD' })).toHaveCount(2)
})

test('A13 당일 종목 목록을 받지 못하면 주문 건수를 0으로 단정하지 않는다', async ({ page: p }) => {
  await open(p, 'list-offline')
  await panel(p, '당일 내역').click()
  await expect(p.locator('.today-list')).toContainText('종목 목록을 확인할 수 없어요')
  await expect(p.locator('.today-list article')).toHaveCount(0)
  await expect(panel(p, '당일 내역').locator('i')).toHaveCount(0)
  await expect(button(p, '진행 중 0')).toHaveCount(0)
  await expect(button(p, '이 종목 기간 조회 ›')).toBeVisible()
})

test('A13 A14 미국 주문일과 KST, 잔량 종료와 거부 사유', async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2026-12-22T17:00:00Z'))
  await p.goto('/tests/?token-fresh')
  await p.evaluate(() => {
    const us = {
      order_id: 'US-20261222-000-0000000005',
      ordered_at: '2026-12-23T01:15:11.000+09:00',
      market: 'NASDAQ',
      symbol: 'QQQ',
      order_action: 'NEW_ORDER',
      side: 'BUY',
      order_type: 'LIMIT',
      order_quantity: '0.125',
      order_price: '540.12',
      open_quantity: '0',
      status: 'REJECTED',
      rejection_reason: '거래 제한',
    }
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: { scope: string } }) => {
      if (cmd === 'order_list') return { orders: args.query.scope === 'CLOSED' ? [us] : [], has_next: false }
      if (cmd === 'order_detail') return us
    })
  })
  await button(p, '주문내역').click()
  await button(p, '1주').click()
  await expectDefault(p)
  await expect(rows(p)).toHaveCount(1)
  await expect(rows(p)).toContainText('26.12.22')
  await expect(detail(p)).toContainText('2026.12.23 01:15:11 KST')
  await expect(detail(p)).toContainText('거래 제한')
  await expect(rows(p)).toContainText('0.125주')
})

test('A11 종목명 검색을 한 번만 적용하고 정확한 시장과 종목으로 조회한다', async ({ page: p }) => {
  await homeHistory(p)
  await expect(rows(p)).toHaveCount(22)
  await p.evaluate(() => {
    const reads: unknown[] = []
    Reflect.set(window, 'queries', reads)
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: unknown }) => {
      if (cmd === 'order_list') reads.push(args.query)
    })
  })
  const search = p.getByLabel('내역 종목 검색')
  await search.fill('삼성전자')
  await expect(search).toHaveValue('005930')
  await expect(rows(p)).toHaveCount(21)
  await p.waitForTimeout(1050)
  const instrument = { market: 'KOSPI', symbol: '005930' }
  expect(await p.evaluate(() => Reflect.get(window, 'queries'))).toEqual([
    { scope: 'OPEN', instrument },
    expect.objectContaining({ scope: 'CLOSED', instrument }),
  ])
})

test('A13 A15 취소 확인 중에는 원래 행의 잔량만 갱신하고 취소를 전송하지 않는다', async ({ page: p }) => {
  await open(p)
  await p.evaluate(() => {
    let count = 0
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: { scope: string } }) => {
      if (cmd !== 'order_list') return
      const target = {
        order_id: 'B',
        ordered_at: new Date().toISOString(),
        symbol: '005930',
        market: 'KOSPI',
        side: 'BUY',
        order_action: 'REPLACE',
        status: 'PARTIAL_FILLED',
        order_type: 'LIMIT',
        order_price: '82600',
        order_quantity: '30',
        open_quantity: count++ ? '10' : '20',
        execution: { filled_quantity: count === 1 ? '10' : '20' },
      }
      const cancel = {
        ...target,
        order_id: 'D',
        original_order_id: 'B',
        order_action: 'CANCEL',
        status: 'PENDING',
      }
      return { orders: args.query.scope === 'OPEN' ? [target, cancel] : [], has_next: false }
    })
  })
  await panel(p, '당일 내역').click()
  await expectDefault(p)
  await expect(p.locator('.today-list article')).toHaveCount(1)
  await expect(panel(p, '당일 내역').locator('i')).toHaveText('1')
  await expect(p.locator('.today-list')).toContainText('취소 확인 중')
  await expect(p.locator('.today-list')).toContainText('잔량 20주')
  await button(p, '새로고침').click()
  await expect(p.locator('.today-list')).toContainText('잔량 10주')
  await expect(p.locator('.today-list button')).toHaveCount(0)
  expect((await commands(p)).some((n) => /cancel|submit/.test(n))).toBe(false)
})

test('A05 A08 두 창의 주문 초안은 독립적이며 세션 교체로 폐기된다', async ({ page: a, context }) => {
  const b = await context.newPage()
  await Promise.all([open(a), open(b)])
  for (const p of [a, b]) {
    await panel(p, '주문').click()
    await expectDefault(p)
    await expect(qty(p)).toHaveValue('0')
    await qty(p).fill(p === a ? '3' : '8')
  }
  await expect(qty(a)).toHaveValue('3')
  await expect(qty(b)).toHaveValue('8')
  for (const p of [a, b]) {
    await p.evaluate(() => Reflect.get(window, 'renewSession')())
    await expect(panel(p, '호가')).toHaveAttribute('aria-selected', 'true')
    await panel(p, '주문').click()
    await expectDefault(p)
    await expect(qty(p)).toHaveValue('0')
  }
})

test('A09 A14 윤년의 1개월과 과거 범위에서 진행 중 요청을 구분한다', async ({ page: p }) => {
  await p.clock.setFixedTime(new Date('2028-03-31T07:00:00Z'))
  await p.goto('/tests/?token-fresh')
  await p.evaluate(() => {
    const reads: unknown[] = []
    Reflect.set(window, 'queries', reads)
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: unknown }) => {
      if (cmd === 'order_list') {
        reads.push(args.query)
        return { orders: [], has_next: false }
      }
    })
  })
  await openWithPeriod(p, '1개월')
  await expect(p.locator('.history-bottom')).toContainText('31일 확인')
  expect(await p.evaluate(() => Reflect.get(window, 'queries'))).toEqual([
    { scope: 'OPEN' },
    { scope: 'CLOSED', from: '2028-03-01', to: '2028-03-31' },
  ])
  await button(p, '기간 지정').click()
  await p.getByLabel('시작 주문일').fill('')
  await p.getByLabel('종료 주문일').fill('2028-02-29')
  await p.evaluate(() => Reflect.get(window, 'queries').splice(0))
  await p.getByLabel('시작 주문일').fill('2028-02-29')
  await expect(p.locator('.history-bottom')).toContainText('1일 확인')
  expect(await p.evaluate(() => Reflect.get(window, 'queries'))).toEqual([
    { scope: 'CLOSED', from: '2028-02-29', to: '2028-02-29' },
  ])
})

test('A02 주문내역은 주문 불가 계좌도 선택할 수 있고 종목 이동 후에도 유지한다', async ({ page: p }) => {
  await homeHistory(p)
  await expect(detail(p)).toContainText('DEMO-b-')
  await account(p).selectOption('example-a')
  await expect(detail(p)).toContainText('DEMO-a-')
  await button(p, '종목 보기 ↗').click()
  await panel(p, '당일 내역').click()
  await expect(account(p)).toHaveValue('example-a')
  await expect(p.locator('.today-list article').first()).toBeVisible()
  await button(p, '이 종목 기간 조회 ›').click()
  await expect(account(p)).toHaveValue('example-a')
  await expect(detail(p)).toContainText('DEMO-a-')
  await button(p, '종목 보기 ↗').click()
  await panel(p, '주문').click()
  await expectDefault(p)
  await expect(account(p).locator('option')).toHaveText(['주식계좌 · 000-00-000002'])
})

test('A02 주문 가능 계좌가 없으면 순번 첫 계좌의 내역만 자동 조회하고 주문창 목록은 비운다', async ({
  page: p,
}) => {
  await p.goto('/tests/?token-fresh')
  await p.evaluate(() => {
    const requested: string[] = []
    Reflect.set(window, 'requested', requested)
    Reflect.set(window, 'onOrder', (cmd: string, args: { accountRef: string }) => {
      if (cmd === 'order_accounts')
        return [
          { accountRef: 'example-a', name: '종합계좌', accountNumber: '00000000055', orderable: false },
          { accountRef: 'example-b', name: '주식계좌', accountNumber: '00000000002', orderable: false },
        ]
      if (cmd === 'order_list') requested.push(args.accountRef)
    })
  })
  await button(p, '주문내역').click()
  await expect(account(p)).toHaveValue('example-a')
  await expect(detail(p)).toContainText('DEMO-a-')
  expect(await p.evaluate(() => Reflect.get(window, 'requested'))).toEqual(['example-a', 'example-a'])
  await account(p).selectOption('example-b')
  await expect(detail(p)).toContainText('DEMO-b-')
  await button(p, '종목 보기 ↗').click()
  await panel(p, '주문').click()
  await expect(account(p)).toBeDisabled()
  await expect(account(p).locator('option:not([value=""])')).toHaveCount(0)
  await expect(p.locator('.order-note')).toContainText('Open API 주문 가능 계좌가 없어요')
  await expect(button(p, '매수 주문 검토')).toBeDisabled()
  await panel(p, '당일 내역').click()
  await expect(account(p)).toHaveValue('example-b')
  await expect(p.locator('.today-list article').first()).toBeVisible()
  expect((await commands(p)).filter((n) => /capacity|check/.test(n))).toEqual([])
})

test('A02 계좌가 없으면 빈 상태를 알리고 계좌 선택이나 추가 조회를 요구하지 않는다', async ({ page: p }) => {
  await p.goto('/tests/?token-fresh')
  await p.evaluate(() =>
    Reflect.set(window, 'onOrder', (cmd: string) => (cmd === 'order_accounts' ? [] : undefined)),
  )
  await button(p, '주문내역').click()
  await expect(account(p)).toBeDisabled()
  await expect(p.locator('.history-empty')).toContainText('조회 가능한 계좌가 없어요')
  expect(await commands(p)).toEqual(['order_accounts'])
})

test('A01 주문 탭에서 양쪽 10호가를 스크롤하고 갱신 후에도 선택한 위치와 수량을 유지한다', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await open(p)
  await panel(p, '주문').click()
  await expectDefault(p)
  await qty(p).fill('2')
  const levels = p.locator('.editing .levels')
  await expect.poll(() => visibleLevels(p, 'ask')).toEqual([7, 8, 9])
  await levels.hover()
  await p.mouse.wheel(0, -900)
  await expect.poll(() => visibleLevels(p, 'ask')).toEqual([0, 1, 2, 3, 4, 5])
  await p.locator('.level.ask').first().click()
  await expect(price(p)).toHaveValue('83,600')
  await levels.hover()
  await p.mouse.wheel(0, 900)
  await expect.poll(() => visibleLevels(p, 'bid')).toEqual([4, 5, 6, 7, 8, 9])
  await p.locator('.level.bid').last().click()
  await expect(price(p)).toHaveValue('81,700')
  await expect(qty(p)).toHaveValue('2')
  const reads = async () => (await commands(p)).filter((c) => c === 'order_capacity').length
  const before = await reads()
  await button(p, '새로고침').click()
  await expect.poll(reads).toBeGreaterThan(before)
  expect(await visibleLevels(p, 'bid')).toEqual([4, 5, 6, 7, 8, 9])
  await expect(button(p, '매수 주문 검토')).toBeInViewport({ ratio: 1 })
  await panel(p, '호가').click()
  await expect.poll(() => visibleLevels(p, 'bid')).toHaveLength(10)
  await panel(p, '주문').click()
  await expect.poll(() => visibleLevels(p, 'bid')).toEqual([0, 1, 2])
  await expect(qty(p)).toHaveValue('2')
  expect(await commands(p)).not.toContain('order_check')
})

test('A14 공식 주문 유형과 가격 표시, 미지정 주문의 실제 체결가는 구분한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await p.goto('/tests/?token-fresh')
  await p.evaluate((types) => {
    const orders = types.map(({ order_type, order_price }, index) => {
      const us = ['LOC', 'MOC'].includes(order_type)
      const ordered_at = new Date(Date.now() - 60000 * index).toISOString()
      return {
        market: us ? 'NASDAQ' : 'KOSPI',
        symbol: us ? 'QQQ' : '005930',
        order_id: 'demo-' + order_type,
        ordered_at,
        order_type,
        order_price,
        side: 'BUY',
        order_action: 'NEW_ORDER',
        order_quantity: '1',
        status: 'FILLED',
        open_quantity: '0',
        execution: {
          filled_quantity: '1',
          filled_at: ordered_at,
          filled_price: us ? '500' : '80500',
          filled_amount: us ? '500' : '80500',
        },
      }
    })
    Reflect.set(window, 'onOrder', (cmd: string, args: { query: { scope: string }; orderId: string }) => {
      if (cmd === 'order_list')
        return {
          orders: args.query.scope === 'CLOSED' ? orders : [],
          has_next: false,
          data_at: new Date().toISOString(),
        }
      if (cmd === 'order_detail') return orders.find((row) => row.order_id === args.orderId)
    })
  }, cases.historyTypes)
  await button(p, '주문내역').click()
  await expect(rows(p)).toHaveCount(cases.historyTypes.length)
  await expect(account(p).locator('option')).toHaveText([
    '종합계좌 · 000-00-000001',
    '주식계좌 · 000-00-000002',
  ])
  await expect(p.getByLabel('시장', { exact: true }).locator('option')).toHaveText([
    '시장 전체',
    '국내주식',
    '미국주식',
  ])
  for (const [i, item] of cases.historyTypes.entries()) {
    const row = rows(p).nth(i)
    await expect(row.locator('> :nth-child(3) small')).toHaveText(item.name)
    await expect(row.locator('> :nth-child(4)')).toHaveText(item.display)
    await row.click()
    await expect(detail(p)).toContainText('demo-' + item.order_type)
    await expect(detail(p).locator('.order-line small')).toContainText(item.name)
    await expect(detail(p).locator('dt').filter({ hasText: '주문 가격' }).locator('+ dd')).toHaveText(
      item.display,
    )
    await expect(detail(p)).toContainText('주식계좌 · 000-00-000002')
    if (item.order_type === 'MOC') {
      await expect(detail(p).locator('h2').first()).toHaveText('QQQ')
      await expect(detail(p).locator('dt').filter({ hasText: '평균 체결가' }).locator('+ dd')).toHaveText(
        '$500.00',
      )
    }
  }
})

test('A14 주문내역은 정식 이름으로 검색해도 티커를 표시하고 당일 내역은 MOC 주문 가격을 생략한다', async ({
  page: p,
}) => {
  await homeHistory(p)
  const search = p.getByLabel('내역 종목 검색')
  await search.fill('Invesco')
  await search.press('Enter')
  await expect(rows(p)).toHaveCount(11)
  await expect(rows(p).first().locator('> :nth-child(2) b')).toHaveText('QQQ')
  await search.fill('Invesco QQQ')
  await search.press('Enter')
  await expect(search).toHaveValue('QQQ')
  await expect(detail(p).locator('h2').first()).toHaveText('QQQ')
  await button(p, '종목 보기 ↗').click()
  await expect(p.locator('.live-identity h1')).toHaveText('QQQ')
  await panel(p, '당일 내역').click()
  await expect(account(p).locator('option:checked')).toHaveText('주식계좌 · 000-00-000002')
  await button(p, '완료').click()
  const moc = p.locator('.today-list article').filter({ hasText: 'MOC' })
  await expect(moc).toContainText('QQQ')
  await expect(moc).not.toContainText('×')
  await expect(p.locator('.today-list article').filter({ hasText: 'LOC' })).toContainText('$540.12 × 2주')
  await capture(p, 'today-us')
})

test('A02~05 1호가로 시작하고 매수 가능 금액·매도 가능 수량 안에서만 정수 수량을 입력한다', async ({
  page: p,
}) => {
  await open(p)
  await panel(p, '주문').click()
  const plus = button(p, '수량 늘리기')
  const minus = button(p, '수량 줄이기')
  await expect(price(p)).toHaveValue('82,600')
  await expect(qty(p)).toHaveValue('0')
  await expect(minus).toBeDisabled()
  await expect(button(p, '매수 주문 검토')).toBeDisabled()
  await plus.click()
  await expect(qty(p)).toHaveValue('1')
  await minus.click()
  await expect(qty(p)).toHaveValue('0')
  await expect(minus).toBeDisabled()
  await expect(button(p, '매수 주문 검토')).toBeDisabled()
  await qty(p).fill('61')
  await expect(qty(p)).toHaveValue('60')
  await expect(plus).toBeDisabled()
  await expect(p.locator('.estimated')).toContainText('4,956,000원')
  await button(p, '가격 올리기').click()
  await expect(price(p)).toHaveValue('82,700')
  await expect(qty(p)).toHaveValue('59')
  await expect(plus).toBeDisabled()
  await expect(p.locator('.order-note')).toContainText('조정')
  await button(p, '매도').click()
  await expect(price(p)).toHaveValue('82,700')
  await expect(qty(p)).toHaveValue('0')
  await qty(p).fill('14')
  await expect(qty(p)).toHaveValue('5')
  await expect(plus).toBeDisabled()
  await button(p, '매수').click()
  await expect(qty(p)).toHaveValue('59')
  await expect(price(p)).toHaveValue('82,700')
  await button(p, '매도').click()
  await expect(qty(p)).toHaveValue('5')
  expect(await commands(p)).not.toContain('order_check')
})

test('A03~04 쉼표 편집·붙여넣기와 한도 입력은 십진 문자열만 검증에 전달한다', async ({ page: p }) => {
  await open(p)
  await panel(p, '주문').click()
  await expect(price(p)).toHaveValue('82,600')
  await price(p).fill('1,200')
  await expect(price(p)).toHaveValue('1,200')
  await price(p).evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 3))
  await price(p).press('Backspace')
  await expect(price(p)).toHaveValue('100')
  await price(p).press('5')
  await expect(price(p)).toHaveValue('1,500')
  await qty(p).fill('1,234')
  await expect(qty(p)).toHaveValue('1,234')
  await expect(p.locator('.estimated')).toContainText('1,851,000원')
  await qty(p).fill('9999')
  await expect(qty(p)).toHaveValue('3,304')
  await p.evaluate(() => {
    Reflect.set(window, 'onOrder', (cmd: string, args: { input: unknown }) => {
      if (cmd === 'order_check') Reflect.set(window, 'inputSent', args.input)
    })
  })
  await button(p, '매수 주문 검토').click()
  await expect(p.locator('.review-body')).toContainText('1,500원 × 3,304주')
  expect(await p.evaluate(() => Reflect.get(window, 'inputSent'))).toMatchObject({
    price: '1500',
    quantity: '3304',
  })
})

test('A03 미국 1달러 경계에서 매수 1호가·직접 입력·증감·예상액과 검토 가격을 보존한다', async ({
  page: p,
}) => {
  await open(p, 'book-units')
  await button(p, 'QQQ').click()
  await panel(p, '주문').click()
  await expect(price(p)).toHaveValue('0.3215')
  await expect(qty(p)).toHaveValue('0')
  await price(p).fill('0.9999')
  await button(p, '가격 올리기').click()
  await expect(price(p)).toHaveValue('1.00')
  await button(p, '가격 올리기').click()
  await expect(price(p)).toHaveValue('1.01')
  await price(p).fill('1.001')
  await expect(price(p)).toHaveValue('1.01')
  await expect(price(p)).toHaveAttribute('aria-invalid', 'true')
  await expect(button(p, '가격 내리기')).toBeDisabled()
  await price(p).fill('1.01')
  await button(p, '가격 내리기').click()
  await button(p, '가격 내리기').click()
  await expect(price(p)).toHaveValue('0.9999')
  await price(p).fill('0.1234')
  await qty(p).fill('1,000')
  await expect(p.locator('.estimated')).toContainText('$123.40')
  await price(p).fill('0.12345')
  await expect(price(p)).toHaveValue('0.1234')
  await expect(price(p)).toHaveAttribute('aria-invalid', 'true')
  await expect(button(p, '매수 주문 검토')).toBeDisabled()
  await price(p).fill('0.1234')
  await qty(p).fill('10')
  await expect(p.locator('.estimated')).toContainText('$1.234')
  await capture(p, 'precision')
  await button(p, '매수 호가 $0.3215, 잔량 25.5주').click()
  await qty(p).fill('4')
  await expect(p.locator('.estimated')).toContainText('$1.286')
  await p.evaluate(() => {
    Reflect.set(window, 'onOrder', (cmd: string, args: { input: unknown }) => {
      if (cmd === 'order_check') Reflect.set(window, 'inputSent', args.input)
    })
  })
  await button(p, '매수 주문 검토').click()
  await expect(p.locator('.review-body')).toContainText('$0.3215 × 4주')
  await expect(p.locator('.review-body')).toContainText('$1.286')
  expect(await p.evaluate(() => Reflect.get(window, 'inputSent'))).toMatchObject({
    price: '0.3215',
    quantity: '4',
  })
})

test('A04 시장가 추정 상한과 검토 직전 가용값 감소는 검증 전에 적용한다', async ({ page: p }) => {
  await open(p)
  await p.evaluate(() => {
    let count = 0
    Reflect.set(window, 'onOrder', (cmd: string) => {
      if (cmd !== 'order_capacity') return
      return {
        buying_power: count++ === 0 ? '165200' : '0',
        data_at: new Date(Date.now() - 65000).toISOString(),
      }
    })
  })
  await panel(p, '주문').click()
  await qty(p).fill('3')
  await expect(qty(p)).toHaveValue('2')
  await button(p, '시장가').click()
  await expect(qty(p)).toHaveValue('1')
  await expect(button(p, '수량 늘리기')).toBeDisabled()
  await button(p, '매수 주문 검토').click()
  await expect(qty(p)).toHaveValue('0')
  await expect(button(p, '매수 주문 검토')).toBeDisabled()
  await expect(button(p, '수량 늘리기')).toBeDisabled()
  expect(await commands(p)).not.toContain('order_check')
})

test('A03 A05 데모 네 자리 호가는 기본 가격과 자동 새로고침에서 사용자 초안으로 오인하지 않는다', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await p.goto('/tests/?token-order-demo')
  await expect(p.locator('.home-holdings')).toBeVisible()
  await p.locator('#query').fill('DEMO')
  await p.getByRole('option').filter({ hasText: '소액 호가 예시' }).click()
  await panel(p, '주문').click()
  await expect(price(p)).toHaveValue('0.1234')
  await button(p, '매도').click()
  await expect(price(p)).toHaveValue('0.1235')
  await p.locator('.stock-tab.chosen button.close').click()
  await expect(p.locator('.home-holdings')).toBeVisible()
  await p.locator('#query').fill('DEMO')
  await p.getByRole('option').filter({ hasText: '소액 호가 예시' }).click()
  await panel(p, '주문').click()
  await expect(price(p)).toHaveValue('0.1234')
  await qty(p).fill('40519')
  await expect(qty(p)).toHaveValue('40,518')
  await expect(button(p, '수량 늘리기')).toBeDisabled()
  await qty(p).press('ControlOrMeta+a')
  await qty(p).press('Backspace')
  await expect(qty(p)).toHaveValue('0')
  await qty(p).pressSequentially('1234')
  await expect(qty(p)).toHaveValue('1,234')
  await expect(p.locator('.estimated')).toContainText('$152.2756')
  await capture(p, 'demo-precision')
  await button(p, '가격 올리기').click()
  await button(p, '새로고침').click()
  await expect(button(p, '매수 주문 검토')).toBeEnabled()
  await expect(price(p)).toHaveValue('0.1235')
  await button(p, '매수 주문 검토').click()
  await expect(p.locator('.review-body')).toContainText('$152.399')
  await expect(p.locator('.review-body')).toContainText('$0.1235 × 1,234주')
})

test('A03 네 자리 가격 거절 시 입력을 유지하고 재시도하거나 반올림하지 않는다', async ({ page: p }) => {
  await open(p, 'book-units')
  await button(p, 'QQQ').click()
  await panel(p, '주문').click()
  await expect(price(p)).toHaveValue('0.3215')
  await qty(p).fill('2')
  await p.evaluate(() => {
    Reflect.set(window, 'onOrder', (cmd: string) => {
      if (cmd === 'order_check') throw { reason: 'REQUEST_REJECTED' }
    })
  })
  await button(p, '매수 주문 검토').click()
  await expect(p.locator('.order-note')).toContainText('검증하지 못했어요')
  await expect(price(p)).toHaveValue('0.3215')
  expect((await commands(p)).filter((n) => n === 'order_check')).toHaveLength(1)
  await expect(p.locator('.review-result')).toHaveCount(0)
})
