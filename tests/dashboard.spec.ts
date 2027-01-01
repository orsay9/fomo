import { expect, test, type Page } from '@playwright/test'
import { evaluate } from '../src/trading/live'
import { dashboardFixture, liveFixture, sharedRateFixture } from './accounts'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function open(p: Page, mode = 'home') {
  await p.goto('/tests/?token-' + mode)
  await expect(p.locator('.live-identity .price strong')).toBeVisible()
  await button(p, '홈').click()
  await expect(p.locator('.home-holdings')).toBeVisible()
}
const calls = (p: Page) =>
  p.evaluate(() => Reflect.get(window, 'commands').filter((c: string) => c === 'account_snapshot').length)
async function snap(p: Page, file: string) {
  if (!process.env.FOMO_CAPTURE_DIR) return
  await p.mouse.move(3, 3)
  await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/' + file + '.png', animations: 'disabled' })
}

test('UI-49 홈 도넛과 종목 표를 연결하고 계좌별 중복 종목을 합친다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1320, height: 840 })
  await open(p)
  const rows = p.locator('.home-holdings tbody tr')
  await expect(rows).toHaveCount(10)
  await expect(rows.first()).toContainText('265주')
  await expect(rows.first()).toContainText('21,889,000원')
  await expect(p.locator('.mix-center')).toContainText('10개 종목')
  await expect(p.locator('.donut path')).toHaveCount(2)
  await snap(p, 'home')
  const current = await p.locator('.valuation .figure').innerText()
  await rows.first().locator('td').nth(2).hover()
  await expect(p.locator('tr.marked')).toHaveCount(1)
  await expect(p.locator('[data-slice="kr"]')).toHaveClass('lit')
  await rows.first().locator('td').last().hover()
  await expect(p.locator('tr.marked')).toHaveCount(1)
  await p.locator('[data-country=us]').hover()
  await expect(p.locator('tr.marked')).toHaveCount(5)
  await p.locator('[data-slice=us]').press('Enter')
  await expect(rows).toHaveCount(5)
  await expect(p.locator('.donut path')).toHaveCount(5)
  await expect(p.locator('.valuation .figure')).toHaveText(current)
  await expect(rows.filter({ hasText: 'AAPL' })).toContainText('31주')
  await snap(p, 'home-us')
  await p.locator('[data-slice="NASDAQ:AAPL"]').press('Space')
  await expect(p.locator('tr.pinned')).toContainText('애플')
  await button(p, '보유 수량').click()
  await expect(rows.first()).toContainText('NVDA')
  await button(p, '원화환산').click()
  await expect(rows.filter({ hasText: 'AAPL' })).not.toContainText('$')
  await expect(rows.first()).toContainText('NVDA')
  await p.locator('.mix-center').click()
  await expect(rows).toHaveCount(10)
  await button(p, '일자별 추정예수금').focus()
  await expect(p.getByRole('tooltip')).toContainText('D+3')
  expect(await calls(p)).toBe(1)
  await button(p, '보유 자산').click()
  await expect(button(p, '원화환산')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.account-overview .valuation .figure')).toHaveText(current)
  await expect(p.locator('.countries table')).toHaveCount(3)
  await expect(p.locator('.countries tbody tr')).toHaveCount(6)
  await button(p, '원화환산').click()
  await snap(p, 'portfolio')
  await p
    .locator('.live-positions')
    .last()
    .evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await snap(p, 'portfolio-detail')
  await button(p, '홈').click()
  await expect(button(p, '원화환산')).toHaveAttribute('aria-pressed', 'false')
  expect(await calls(p)).toBe(3)
})

test('UI-49 긴 숫자는 도넛에서만 줄이고 최소 창에서도 양쪽 여백과 정렬을 유지한다', async ({ page: p }) => {
  await p.emulateMedia({ colorScheme: 'dark' })
  await open(p, 'large')
  const center = p.locator('.mix-center')
  const exact = await p.locator('.valuation .figure').innerText()
  await expect(center).toHaveAttribute('data-exact', exact)
  await expect(center).toContainText('약 ')
  await center.focus()
  expect(await center.evaluate((el) => getComputedStyle(el, '::after').content)).toContain(exact)
  await center.blur()
  for (const [width, height] of [
    [1180, 740],
    [1320, 840],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height })
    const layout = await p.locator('.asset-summary').evaluate((el) => {
      const [a, b] = [...el.children].map((c) => c.getBoundingClientRect())
      const [v, d] = [...el.querySelectorAll('.figure')].map((c) => getComputedStyle(c).color)
      const main = el.closest('main')!
      return {
        gap: Math.abs(a.width - b.width),
        overflow: main.scrollWidth - main.clientWidth,
        vertical: main.scrollHeight - main.clientHeight,
        same: v === d,
      }
    })
    expect(layout).toMatchObject({ gap: 0, overflow: 0, same: true })
    expect(layout.vertical).toBeLessThanOrEqual(1)
    if (width === 1180) await snap(p, 'home-large')
  }
  await button(p, '미국').click()
  await expect(center).toContainText('만 달러')
  await button(p, '원화환산').click()
  await expect(center).toContainText('억 원')
})
test('UI-49 빈 계좌와 미평가 종목은 도넛의 비중을 왜곡하지 않는다', async ({ page: p }) => {
  await open(p, 'empty')
  await expect(p.locator('.donut path')).toHaveCount(0)
  await expect(p.locator('.mix-center')).toContainText('보유 종목이 없어요')
  await p.goto('/tests/?token-read')
  await expect(p.locator('.home-holdings tbody tr')).toHaveCount(4)
  await button(p, '미국').click()
  await expect(p.locator('.donut path')).toHaveCount(2)
  await expect(p.locator('.home-holdings tr').filter({ hasText: 'DEMO' }).locator('td').nth(1)).toHaveText(
    '—',
  )
  await expect(p.locator('.home-holdings tr').filter({ hasText: 'BRK.B' })).toContainText('마지막 종가')
})
test('UI-49 홈과 보유 자산은 마지막 결과를 공유하고 활성 탭에서만 60초마다 갱신한다', async ({ page: p }) => {
  await p.clock.install()
  await open(p, 'cache')
  await expect(p.getByRole('timer')).toHaveText('60s')
  await button(p, '보유 자산').click()
  await expect(p.getByRole('timer')).toHaveText('갱신 중')
  await expect(p.locator('.account-overview .figure').first()).toHaveText('1,956,403원')
  await p.evaluate(() => window.dispatchEvent(new Event('finish-live')))
  await expect(p.getByRole('timer')).toHaveText('60s')
  await button(p, '홈').click()
  await expect.poll(() => calls(p)).toBe(3)
  await p.clock.fastForward(60000)
  await expect.poll(() => calls(p)).toBe(4)
  await button(p, '새로고침').click()
  await expect.poll(() => calls(p)).toBe(5)
  await button(p, 'API 트레이스').click()
  await p.getByLabel('화면 필터').selectOption('home')
  await expect(p.locator('.trace-index .trace-screen.home')).toHaveCount(28)
  await expect(p.locator('.trace-index .trace-screen.accounts')).toHaveCount(0)
})

test('UI-49 계좌별 통화와 매입 원금을 반영해 합산 수익률을 계산한다', () => {
  const view = liveFixture()
  const [a, b] = view.accounts
  const sample = b.positions[0]
  a.positions = [
    {
      ...sample,
      quantity: '1',
      lastPrice: '120',
      averagePurchasePrice: '100',
      marketValue: '120',
      profitLoss: { amount: '20', rate: '0.2' },
    },
  ]
  b.positions = [
    {
      ...sample,
      quantity: '2',
      lastPrice: '120',
      averagePurchasePrice: '150',
      marketValue: '240',
      profitLoss: { amount: '-60', rate: '-0.2' },
    },
  ]
  a.isOpenapiOrderable = true
  a.buyRate = '1410'
  a.sellRate = '1400'
  b.sellRate = '1300'
  const standard = evaluate(view, false)
  const converted = evaluate(view, true)
  expect(standard.holdings).toHaveLength(1)
  expect(standard.holdings[0]).toMatchObject({
    quantity: '3주',
    price: '$120.00',
    valuation: '$360.00',
    percent: '−10.00%',
  })
  expect(converted.holdings[0]).toMatchObject({
    price: '160,000원',
    valuation: '480,000원',
    percent: '−9.43%',
  })
  expect(standard.funds.breakdown.all).toMatchObject({
    investment: '530,000원',
    valuation: '480,000원',
    gain: '−50,000원',
    percent: '−9.43%',
  })
  expect(standard.funds.breakdown.us).toMatchObject({
    investment: '$400.00',
    valuation: '$360.00',
    gain: '−$40.00',
    percent: '−10.00%',
  })
  expect(evaluate(dashboardFixture(), false).holdings).toHaveLength(10)
})

test('UI-49 계좌별 환율 때문에 손익 부호가 바뀌어도 표시 통화로 방향과 수익률을 정한다', () => {
  const view = liveFixture()
  const [a, b] = view.accounts
  const stock = b.positions[0]
  a.isOpenapiOrderable = true
  a.buyRate = '1420'
  a.sellRate = '1410'
  b.sellRate = '1390'
  for (const sign of [1, -1]) {
    for (const [account, symbol, gain] of [
      [a, 'ONE', -99 * sign],
      [b, 'TWO', 100 * sign],
    ] as const) {
      const cost = gain > 0 ? 100 : 200
      account.positions = [
        {
          ...stock,
          symbol,
          quantity: '1',
          averagePurchasePrice: String(cost),
          lastPrice: String(cost + gain),
          marketValue: String(cost + gain),
          profitLoss: { amount: String(gain), rate: String(gain / cost) },
        },
      ]
    }
    const usd = evaluate(view, false).funds.breakdown
    const krw = evaluate(view, true).funds.breakdown
    expect(usd.us).toMatchObject(
      sign > 0 ? { gain: '+$1.00', percent: '+0.33%' } : { gain: '−$1.00', percent: '−0.33%' },
    )
    expect(krw.us).toMatchObject(
      sign > 0 ? { gain: '−590원', percent: '−0.14%' } : { gain: '+590원', percent: '+0.14%' },
    )
    expect(usd.us.direction > 0n).toBe(sign > 0)
    expect(krw.us.direction > 0n).toBe(sign < 0)
    expect(usd.all).toEqual(krw.all)
    expect(usd.us.won).toBe(krw.us.won)
  }
  for (const account of view.accounts) account.positions[0].averagePurchasePrice = '0'
  expect(evaluate(view, false).funds.breakdown.us.percent).toBe('—')
})

test('UI-49 보유 자산의 전체·계좌별 국가 비교와 손익 정렬은 표시 통화를 따른다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await open(p, 'read')
  await button(p, '보유 자산').click()
  const top = p.locator('.account-overview')
  const account = p.locator('.live-positions').last()
  const us = '[data-region="us"] td'
  await expect(top.locator('.capital b')).toHaveText('1,818,657원')
  // 149997.5 + (1.1875 − 10) × 1390.25 = 137745.921875
  await expect(top.locator('.profit')).toHaveText('+137,746원 (+7.57%)')
  await expect(top.locator('[data-region="kr"] td')).toHaveText([
    '1,650,002원',
    '1,800,000원',
    '+149,998원',
    '+9.09%',
  ])
  for (const section of [top, account])
    await expect(section.locator(us)).toHaveText(['$121.31', '$112.50', '−$8.81', '−7.26%'])
  const profit = account.getByRole('button', { name: '평가손익 정렬' })
  await profit.click()
  const amounts = account.locator('.holding-row:not(.labels) > :nth-child(7)')
  await expect(amounts).toHaveText(['+$1.18', '−$10.00', '—'])
  await profit.click()
  await expect(amounts).toHaveText(['−$10.00', '+$1.18', '—'])
  await button(p, '원화환산').click()
  await expect(amounts).toHaveText(['−13,903원', '+1,651원', '—'])
  await expect(account.locator(us)).toHaveText(['168,655원', '156,403원', '−12,252원', '−7.26%'])
  expect(await calls(p)).toBe(2)
})
test('UI-49 미평가 잔고의 투자 금액은 남기고 손익과 수익률에서는 제외한다', () => {
  const view = liveFixture()
  const [, stock] = view.accounts
  const missing = stock.positions[1]
  missing.quantity = '1'
  missing.averagePurchasePrice = '500'
  const mixed = evaluate(view, false)
  expect(mixed.funds.breakdown.us).toMatchObject({
    investment: '$621.31',
    valuation: '$112.50',
    gain: '−$8.81',
    percent: '−7.26%',
  })
  stock.positions = [missing]
  view.accounts = [stock]
  expect(evaluate(view, false).funds.breakdown.us).toMatchObject({
    investment: '$500.00',
    valuation: '—',
    gain: '—',
    percent: '—',
  })
  const allMissing = evaluate(view, false).funds.breakdown.all
  expect(allMissing.count - allMissing.priced).toBe(1)
})

test('UI-49 홈과 보유 자산에서 평가 대상과 실제 환산 기준을 확인한다', async ({ page: p }) => {
  await open(p, 'read')
  const tip = p.getByRole('tooltip')
  for (const page of ['홈', '보유 자산']) {
    await button(p, page).click()
    await button(p, '평가손익 계산 기준').first().focus()
    await expect(tip).toContainText('환차손익은 제외')
    await expect(tip).toContainText('시세가 없는 잔고 1건')
    await expect(tip).toContainText('주식계좌 매도 · 1,390.25원')
    await expect(tip).toContainText('달러 매도 · 1,390.25원')
    await p.keyboard.press('Escape')
    await button(p, '원화환산').click()
  }
  await p.locator('.live-positions').first().getByRole('button', { name: '평가손익 계산 기준' }).focus()
  await expect(tip).toBeVisible()
  await expect(tip).not.toContainText('시세가 없는 잔고')
  await expect(tip.locator('.performance-fx')).toHaveCount(1)
})

const screens = [
  [1180, 740],
  [1320, 840],
  [1920, 1080],
] as const

test('UI-50 국가는 필터링만 하고 보유 종목의 행 높이와 열 위치를 유지한다', async ({ page: p }) => {
  await open(p, 'large')
  const bounds = () =>
    p.locator('.home-holdings').evaluate((panel) => {
      const row = panel.querySelector('tbody tr')!.getBoundingClientRect()
      const columns = [...panel.querySelectorAll('th')].map((th) => th.getBoundingClientRect().right)
      const clipped = [...panel.querySelectorAll('td:not(:first-child)')].some(
        (td) => td.scrollWidth > td.clientWidth + 1,
      )
      return { height: row.height, columns, clipped }
    })
  for (const [width, height] of screens) {
    await p.setViewportSize({ width, height })
    const all = await bounds()
    expect(all.clipped).toBe(false)
    for (const name of ['한국', '미국', '전체']) {
      await button(p, name).click()
      expect.soft(await bounds(), width + ' ' + name).toEqual(all)
    }
  }
})

test('UI-50 세 탭의 제목·도구·첫 콘텐츠와 카드 안쪽 상하 여백이 일정하다', async ({ page: p }) => {
  await open(p)
  const header = () =>
    p.locator('.page-title').evaluate((bar) => {
      const center = (el: Element) => {
        const r = el.getBoundingClientRect()
        return r.y + r.height / 2
      }
      return {
        heading: center(bar.querySelector('h1')!),
        action: center(bar.querySelector('.unit-switch, .manage-groups')!),
        content: bar.nextElementSibling!.getBoundingClientRect().top,
      }
    })
  const gaps = () =>
    p.locator('.asset-summary, .countries').evaluateAll((cards) =>
      cards.map((card) => {
        const box = card.getBoundingClientRect()
        const inside = card.firstElementChild!.getBoundingClientRect()
        return [inside.top - box.top - card.clientTop, box.bottom - inside.bottom]
      }),
    )
  for (const [width, height] of screens) {
    await p.setViewportSize({ width, height })
    const home = await header()
    const homeSpacing = await gaps()
    const heightOfSummary = await p.locator('.asset-summary').evaluate((el) => el.clientHeight)
    await button(p, '보유 자산').click()
    await expect(p.locator('.account-overview .countries')).toBeVisible()
    const assets = await header()
    const spacing = await gaps()
    expect
      .soft(await p.locator('.account-overview .asset-summary').evaluate((el) => el.clientHeight))
      .toBe(heightOfSummary)
    await button(p, '관심 종목').click()
    const watch = await header()
    expect.soft(assets).toEqual(home)
    expect.soft(watch).toEqual(home)
    for (const [top, bottom] of [...homeSpacing, ...spacing])
      expect.soft(Math.abs(top - bottom)).toBeLessThanOrEqual(1)
    await button(p, '홈').click()
  }
})

test('UI-51 단가와 투자 금액의 1달러 경계를 독립적으로 판단하고 원본을 합산한다', () => {
  const data = liveFixture()
  const [kr, us] = data.accounts
  const source = us.positions[0]
  kr.positions[0].lastPrice = '90000.999'
  us.positions = [
    { ...source, lastPrice: '0.999999', averagePurchasePrice: '0.67899', quantity: '10' },
    { ...source, symbol: 'TEST', lastPrice: '1.00999', averagePurchasePrice: '1.99999', quantity: '0.1' },
  ]
  const view = evaluate(data, false)
  const sort = { key: '', dir: 1 }
  expect(view.accounts[0].sorted(sort)[0]).toMatchObject({
    average: '82,500원',
    price: '90,000원',
    investment: '1,650,002원',
    profit: '+149,997원',
  })
  const rows = view.accounts[1].sorted(sort)
  expect(rows[0]).toMatchObject({ average: '$0.6789', price: '$0.9999', investment: '$6.78' })
  expect(rows[1]).toMatchObject({ average: '$1.99', price: '$1.00', investment: '$0.1999' })
  expect(view.holdings.map((h) => h.price)).toEqual(['90,000원', '$0.9999', '$1.00'])
  expect(view.funds.breakdown.us.investment).toBe('$6.98')
  expect(view.accounts[1].funds.breakdown.us.investment).toBe('$6.98')
  expect(evaluate(data, true).accounts[1].sorted(sort)[0].price).toBe('1,390원')
  us.positions = [{ ...source, lastPrice: '1.0000', averagePurchasePrice: '0.5', quantity: '1' }]
  const small = evaluate(data, false)
  expect(small.accounts[1].sorted(sort)[0]).toMatchObject({
    average: '$0.5000',
    price: '$1.00',
    investment: '$0.5000',
  })
  expect(small.funds.breakdown.us.investment).toBe('$0.5000')
})

test('UI-51 표시액이 같아도 원본으로 정렬하며 달러 잔액의 부호와 끝자리 0을 보존한다', () => {
  const data = liveFixture()
  const [a, b] = data.accounts
  a.usd[0].deposit = '-0.001230'
  b.usd[0].deposit = '12.34001'
  b.positions = ['1.009', '1.000'].map((price, i) => ({
    ...b.positions[0],
    symbol: 'TEST' + i,
    lastPrice: price,
    marketValue: '0.12999',
    profitLoss: { amount: '-0.01999', rate: '-0.1' },
  }))
  const view = evaluate(data, false)
  expect(view.accounts.map((a) => a.funds.dollarValue)).toEqual(['−$0.001230', '$12.34001'])
  expect(view.funds.dollarValue).toBe('$12.338780')
  const rows = view.accounts[1].sorted({ key: 'price', dir: 1 })
  expect(rows.map((r) => r.info.symbol)).toEqual(['TEST1', 'TEST0'])
  expect(rows.map((r) => r.price)).toEqual(['$1.00', '$1.00'])
  expect(rows[0]).toMatchObject({ value: '$0.12', profit: '−$0.01' })
  expect(view.funds.breakdown.us).toMatchObject({ valuation: '$0.25', gain: '−$0.03' })
})

test('UI-49 달러 표시 가격과 평가액 정렬은 미국 화면에서 환율 영향을 받지 않는다', async ({ page: p }) => {
  await open(p, 'us-sort')
  const row = p.locator('.home-holdings tbody tr').first()
  for (const column of ['현재가', '평가 금액']) {
    await button(p, column).click()
    await expect(row).toHaveAttribute('data-stock', 'NASDAQ:ONE')
    await button(p, '미국').click()
    await expect(row).toHaveAttribute('data-stock', 'NASDAQ:TWO')
    await button(p, '원화환산').click()
    await expect(row).toHaveAttribute('data-stock', 'NASDAQ:ONE')
    await button(p, '원화환산').click()
    await button(p, '전체').click()
  }
})

test('UI-49 소액 원화 손익은 원본 합산 후 방향과 금액을 표시한다', () => {
  const data = liveFixture()
  const [a, b] = data.accounts
  a.positions = []
  b.sellRate = '1400'
  const sample = b.positions[0]
  for (const sign of [1, -1, 0]) {
    b.positions = [40, 40, -81].map((units, index) => ({
      ...sample,
      symbol: 'TEST' + index,
      quantity: '1',
      averagePurchasePrice: '0.1',
      marketValue: String((1000 + units * sign) / 10000),
      profitLoss: { amount: String((units * sign) / 10000), rate: String((units * sign) / 1000) },
    }))
    const view = evaluate(data, true)
    for (const totals of [view.funds, view.accounts[1].funds]) {
      for (const summary of [totals.breakdown.all, totals.breakdown.us]) {
        expect(summary.gain).toBe(sign > 0 ? '1원 미만 손실' : sign < 0 ? '1원 미만 이익' : '0원')
        expect(summary.percent).toBe(sign > 0 ? '−0.03%' : sign < 0 ? '+0.03%' : '0.00%')
      }
    }
  }
})

test('UI-49 적용환율 공유는 계좌 순서와 무관하며 전체 미제공 시에만 고시환율로 바뀐다', () => {
  const view = sharedRateFixture()
  const [a, b] = view.accounts
  const native = evaluate(view, false)
  expect(native.funds.dollarValue).toBe('$30')
  expect(native.funds.breakdown.all.valuation).toBe('390,000원')
  expect(native.holdings[0]).toMatchObject({ price: '$100.00', valuation: '$300.00' })
  for (const accounts of [
    [a, b],
    [b, a],
  ]) {
    const converted = evaluate({ ...view, accounts }, true)
    expect(converted.funds.breakdown.us).toMatchObject({
      investment: '351,000원',
      valuation: '390,000원',
      gain: '+39,000원',
      percent: '+11.11%',
    })
    expect(converted.funds.dollarValue).toBe('39,000원')
    expect(converted.funds.daily).toEqual(native.funds.daily)
    expect(converted.funds.krwCash).toBe(native.funds.krwCash)
    expect(converted.holdings[0]).toMatchObject({ price: '130,000원', valuation: '390,000원' })
  }
  const c = { ...b, accountRef: 'example-c', name: '추가계좌', sellRate: '1400' }
  const mixed = evaluate({ ...view, accounts: [a, b, c] }, true)
  expect(mixed.accounts.map((r) => r.funds.dollarValue)).toEqual(['13,000원', '26,000원', '28,000원'])
  expect(mixed.funds.breakdown.all.valuation).toBe('670,000원')
  b.sellRate = b.buyRate = null
  const base = evaluate(view, true)
  expect(base.funds.dollarValue).toBe('45,000원')
  expect(base.funds.breakdown.all.valuation).toBe('450,000원')
  expect(base.funds.applied.map((r) => r.source)).toEqual(['고시환율', '고시환율'])
})

test('UI-49 홈과 보유 자산에서 적용환율 공유로 미국 주식과 달러 현금을 함께 환산한다', async ({
  page: p,
}) => {
  await open(p, 'shared-rate')
  await button(p, '원화환산').click()
  const home = p.locator('[data-widget="summary"]')
  await expect(home.locator('.valuation .figure')).toHaveText('390,000원')
  await expect(home.locator('.dollars b')).toHaveText('39,000원')
  await expect(p.locator('.home-holdings tbody tr')).toContainText('130,000원')
  await button(p, '보유 자산').click()
  const top = p.locator('.account-overview')
  await expect(top.locator('.valuation .figure')).toHaveText('390,000원')
  await expect(top.locator('.dollars b')).toHaveText('39,000원')
  await expect(p.locator('.live-positions .valuation .figure')).toHaveText(['130,000원', '260,000원'])
  await expect(p.locator('.live-positions .dollars b')).toHaveText(['13,000원', '26,000원'])
  await button(p, '환율 안내').focus()
  await expect(p.getByRole('tooltip')).toContainText('주식계좌의 매도 환율')
  await expect(p.getByRole('tooltip')).not.toContainText('고시환율 기준')
  await p.keyboard.press('Escape')
  await button(p, '새로고침').click()
  await expect(top.locator('.valuation .figure')).toHaveText('450,000원')
  await expect(top.locator('.dollars b')).toHaveText('45,000원')
  await expect(p.locator('.exchange-rates')).toContainText('고시환율 기준')
  await button(p, '홈').click()
  await expect(home.locator('.dollars b')).toHaveText('39,000원')
  await expect(home.locator('.valuation .figure')).toHaveText('390,000원')
})

test('UI-49 홈의 차트 버튼 옆에 평가 상태를 잘리지 않게 표시한다', async ({ page: p }) => {
  await p.goto('/tests/?token-fresh')
  const holdings = p.locator('.home-holdings')
  await expect(holdings).toContainText('마지막 종가')
  await expect(holdings).toContainText('평가 불가')
  await expect(holdings.locator('.open-holding')).toHaveCount(4)
  for (const width of [1180, 1241, 1320]) {
    await p.setViewportSize({ width, height: 740 })
    const overflow = await holdings.evaluate((el) =>
      [el, ...el.querySelectorAll('.entry small')].map((node) => node.scrollWidth - node.clientWidth),
    )
    expect(overflow, width + 'px').toEqual([0, 0, 0, 0, 0])
  }
})

test('UI-49 홈의 차트 버튼은 행 선택과 독립적이고 홈 비중과 기존 종목 탭을 유지한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await open(p)
  const apple = button(p, '애플 종목 정보 열기')
  const selected = p.locator('.home-holdings tr.pinned')
  await apple.click()
  await expect(p.locator('.stock-tab.chosen')).toHaveText('애플')
  await expect(p.locator('.live-identity h1')).toHaveText('애플')
  await button(p, '홈').click()
  await expect(button(p, '전체')).toHaveAttribute('aria-pressed', 'true')
  await expect(selected).toHaveCount(0)
  await p.locator('tr[data-stock="NASDAQ:QQQ"]').press('Enter')
  await expect(button(p, '미국')).toHaveAttribute('aria-pressed', 'true')
  await expect(selected).toHaveAttribute('data-stock', 'NASDAQ:QQQ')
  await button(p, '보유 수량').click()
  await apple.press('Space')
  await expect(p.locator('.stock-tab.chosen')).toHaveText('애플')
  await expect(p.locator('.stock-tab').filter({ hasText: '애플' })).toHaveCount(1)
  await button(p, '홈').click()
  await expect(selected).toHaveAttribute('data-stock', 'NASDAQ:QQQ')
  await expect(p.locator('.home-holdings th[aria-sort=descending]')).toHaveText('보유 수량')
  await button(p, 'QQQ 종목 정보 열기').press('Enter')
  await expect(p.locator('.stock-tab.chosen')).toHaveText('QQQ')
})
