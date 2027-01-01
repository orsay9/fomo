import { expect, test, type Page } from '@playwright/test'
import config from '../src-tauri/tauri.conf.json' with { type: 'json' }
import { formatAccountNumber, instrumentDirectory } from '../src/trading/model'
import { instruments } from './instruments'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const stock = async (p: Page, name = '069500') => {
  const query = p.getByRole('combobox', { name: '종목 검색' })
  await query.fill(name)
  await query.press('Enter')
}
const action = (p: Page, name: string) =>
  p.evaluate((a) => (window as unknown as { menu: (a: string) => Promise<void> }).menu(a), name)
const calls = (p: Page, name: string) =>
  p.evaluate((cmd) => {
    const calls: { command: string; args: Record<string, unknown> }[] = Reflect.get(window, 'calls')
    return calls.filter((call) => call.command === cmd).map((call) => call.args)
  }, name)

async function openStock(p: Page) {
  await p.goto('/tests/?token-read')
  await expect(p.locator('.plot')).toBeVisible()
  await expect(button(p, '삼성전자')).toBeVisible()
}
const pricesCount = async (p: Page) =>
  (await calls(p, 'market_read')).filter((c) => (c.query as { kind: string }).kind === 'prices').length

test('UI-12 모듈 등록과 메뉴 이벤트, 마지막 탭 닫기', async ({ page: p }) => {
  await p.goto('/tests/?counter')
  await button(p, '값 0').click()
  expect(await pricesCount(p)).toBe(0)
  await action(p, 'new-tab')
  await expect(button(p, '값 0')).toBeVisible()
  await action(p, 'close-tab')
  await expect(p.getByRole('dialog')).toContainText('카운터 2')
  await button(p, '작업 공간 닫기').click()
  await expect(button(p, '값 1')).toBeVisible()
  await action(p, 'close-tab')
  await button(p, '작업 공간 닫기').click()
  await expect(p.getByText('새 작업 공간')).toBeVisible()
  await action(p, 'settings')
  await expect(p.getByRole('dialog')).toContainText('인증에서 조회·거래 연결')
  await action(p, 'new-tab')
  await expect(p.locator('.space')).toHaveCount(0)
  await expect(p.getByText('새 작업 공간')).toBeVisible()
  await p.keyboard.press('Escape')
  await action(p, 'new-tab')
  await expect(p.locator('.space')).toHaveCount(1)
  await expect(button(p, '값 0')).toBeVisible()
})

test('UI-12 주식 거래에서만 종목 검색과 단축키를 제공한다', async ({ page: p }) => {
  await p.goto('/tests/?token-modules')
  const search = p.getByRole('combobox', { name: '종목 검색' })
  await expect(search).toBeVisible()
  await expect(p.locator('.plot')).toBeVisible()
  await p.keyboard.press('Meta+k')
  await expect(search).toBeFocused()
  await action(p, 'new-tab')
  await expect(button(p, '카운터 열기')).toBeVisible()
  await expect(p.locator('.search, .mock')).toHaveCount(0)
  await button(p, '카운터 열기').click()
  await p.keyboard.press('Meta+k')
  await expect(p.locator('.search, .mock')).toHaveCount(0)
  await action(p, 'refresh')
  expect(await pricesCount(p)).toBe(1)
  await action(p, 'close-tab')
  await expect(p.getByRole('dialog')).toContainText('카운터 작업 공간')
  await button(p, '작업 공간 닫기').click()
  await expect(p.locator('.plot')).toBeVisible()
  await expect(search).toHaveValue('')
  await p.keyboard.press('Meta+k')
  await expect(search).toBeFocused()
})

test('UI-34 고정 메뉴와 공통 검색창은 조회 화면 전환 후에도 유지된다', async ({ page: p }) => {
  await openStock(p)
  const menu = ['홈', '보유 자산', '관심 종목']
  await expect(p.locator('nav .tab')).toHaveText(menu)
  const search = p.getByRole('combobox', { name: '종목 검색' })
  const input = await search.elementHandle()
  for (const name of [...menu, '삼성전자', '보유 자산']) {
    await button(p, name).click()
    await expect(search).toHaveCount(1)
    await expect(search).toHaveAttribute('placeholder', '종목명, 종목코드 검색')
    expect(await input.evaluate((node) => node.isConnected)).toBe(true)
    await expect(p.locator('main h1')).toContainText(name)
    if (name === '보유 자산') await expect(p.locator('.balances-heading')).toHaveText('계좌별')
  }
  await stock(p, 'QQQ')
  await expect(p.locator('.stock-tab.chosen')).toContainText('QQQ')
  await expect(p.locator('.stock-tab')).toHaveCount(2)
})

const tabOrder = (p: Page) =>
  p
    .locator('.stock-tab [data-id]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-id')!.split(':')[1]))

async function dragTab(p: Page, id: string, target: string, cancel = false) {
  const start = (await p.locator(`.stock-tab [data-id$=":${id}"]`).boundingBox())!
  const end = (await p.locator(target).boundingBox())!
  await p.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await p.mouse.down()
  await p.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 6 })
  if (cancel) await p.keyboard.press('Escape')
  await p.mouse.up()
}

test('UI-35 종목 이동은 선택과 기간을 보존하고 목록과 복원 순서에 반영된다', async ({ page: p }) => {
  await openStock(p)
  await stock(p)
  await button(p, '1년').click()
  await expect(p.locator('.plot')).toHaveAccessibleName(/1년/)
  const chart = await p.locator('.plot').elementHandle()
  const count = (await calls(p, 'market_read')).length
  await dragTab(p, '069500', '.stock-tab:first-child')
  expect(await tabOrder(p)).toEqual(['069500', '005930', 'QQQ'])
  await dragTab(p, '005930', '.stock-tab:last-child')
  expect(await tabOrder(p)).toEqual(['069500', 'QQQ', '005930'])
  await expect(p.locator('.chosen [data-id]')).toHaveAttribute('data-id', 'KOSPI:069500')
  await expect(button(p, '1년')).toHaveAttribute('aria-pressed', 'true')
  expect(await chart.evaluate((node) => node.isConnected)).toBe(true)
  expect(await calls(p, 'market_read')).toHaveLength(count)
  await button(p, '종목 탭 목록').click()
  await expect(p.locator('.manage-row b')).toHaveText(['KODEX 200', 'QQQ', '삼성전자'])
  await p.keyboard.press('Escape')
  await button(p, '새 작업 공간').click()
  await stock(p, 'QQQ')
  expect(await tabOrder(p)).toEqual(['QQQ'])
  await button(p, '작업 공간 주식 거래').click()
  await p.reload()
  await expect(p.locator('.stock-tab')).toHaveCount(3)
  expect(await tabOrder(p)).toEqual(['069500', 'QQQ', '005930'])
  await expect(button(p, '1년')).toHaveAttribute('aria-pressed', 'true')
  await button(p, 'KODEX 200 탭 닫기').click()
  await expect(p.locator('.stock-tab.chosen')).toContainText('QQQ')
})

test('UI-35 Esc와 탭 줄 밖에서 놓기는 이동을 취소하고 고정 화면을 유지한다', async ({ page: p }) => {
  await openStock(p)
  await button(p, '보유 자산').click()
  await dragTab(p, 'QQQ', '.stock-tab:first-child', true)
  await dragTab(p, 'QQQ', 'nav [data-id="home"]')
  expect(await tabOrder(p)).toEqual(['005930', 'QQQ'])
  await expect(button(p, '보유 자산')).toHaveAttribute('aria-pressed', 'true')
  await dragTab(p, 'QQQ', '.stock-tab:first-child')
  expect(await tabOrder(p)).toEqual(['QQQ', '005930'])
  await expect(button(p, '보유 자산')).toHaveAttribute('aria-pressed', 'true')
  await button(p, '삼성전자').click()
  await expect(button(p, '삼성전자')).toHaveAttribute('aria-pressed', 'true')
})

test('UI-35 최소 창에서도 종목 줄 양끝에서 자동으로 스크롤한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await openStock(p)
  for (const { symbol } of instruments.slice(2, 12)) await stock(p, symbol)
  const strip = p.locator('.open-tabs')
  const box = (await strip.boundingBox())!
  const last = instruments[11].market + ':' + instruments[11].symbol
  for (const left of [true, false]) {
    const start = (await strip.locator(`[data-id="${last}"]`).boundingBox())!
    await p.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await p.mouse.down()
    await p.mouse.move(box.x + (left ? 3 : box.width - 3), box.y + box.height / 2, { steps: 4 })
    await expect
      .poll(() =>
        strip.evaluate(
          (el, left) => (left ? el.scrollLeft < 1 : el.scrollWidth - el.clientWidth - el.scrollLeft < 1),
          left,
        ),
      )
      .toBe(true)
    await p.mouse.up()
    expect((await tabOrder(p)).at(left ? 0 : -1)).toBe(instruments[11].symbol)
  }
})

test('UI-36 탭 전체가 선택 영역이고 닫기는 ×에 한정한다', async ({ page: p }) => {
  await openStock(p)
  await button(p, '새 작업 공간').click()
  await p
    .locator('.space')
    .first()
    .click({ position: { x: 3, y: 17 } })
  await expect(button(p, '삼성전자')).toHaveAttribute('aria-pressed', 'true')
  for (const selector of ['.space', '.stock-tab']) {
    const rows = p.locator(selector)
    await expect(rows).toHaveCount(2)
    for (const row of await rows.all()) {
      const box = (await row.boundingBox())!
      const close = (await row.locator('.close').boundingBox())!
      expect([close.width, close.height]).toEqual([22, 22])
      expect(await row.locator('button:first-child').boundingBox()).toEqual(box)
      const x = close.x + close.width / 2
      const y = close.y + close.height / 2
      for (const [px, py] of [
        [box.x + 2, y],
        [box.x + box.width - 2, y],
        [close.x - 2, y],
        [x, close.y - 2],
        [x, close.y + close.height + 2],
        [x, box.y + box.height - 2],
      ]) {
        await p.mouse.move(px, py)
        await expect(row.locator('button:first-child:hover')).toHaveCount(1)
      }
      await p.mouse.move(x, y)
      await expect(row.locator('.close:hover')).toHaveCount(1)
    }
  }
  const close = (await p.locator('.stock-tab .close').last().boundingBox())!
  await p.mouse.click(close.x + 11, close.y - 2)
  await expect(button(p, 'QQQ')).toHaveAttribute('aria-pressed', 'true')
  await button(p, '종목 탭 목록').click()
  await p
    .locator('.manage-row')
    .first()
    .click({ position: { x: 3, y: 3 } })
  await expect(button(p, '삼성전자')).toHaveAttribute('aria-pressed', 'true')
  await p.mouse.click(close.x + 11, close.y + 11)
  expect(await tabOrder(p)).toEqual(['005930'])
  await expect(button(p, '삼성전자')).toHaveAttribute('aria-pressed', 'true')
})

test('UI-36 종목 탭의 여백에서 강조와 드래그를 시작하고 놓아도 현재 화면이 유지된다', async ({ page: p }) => {
  await openStock(p)
  await button(p, '보유 자산').click()
  const tab = p.locator('.stock-tab').first()
  const start = (await tab.boundingBox())!
  const end = (await p.locator('.stock-tab').last().boundingBox())!
  const y = start.y + start.height / 2
  await p.mouse.move(start.x + 3, y)
  await expect(tab.locator('button:first-child:hover')).toHaveCount(1)
  if (process.env.FOMO_CAPTURE_DIR)
    await p.locator('nav').screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/tab-hover.png' })
  await p.mouse.down()
  await p.mouse.move(start.x + 36, y, { steps: 4 })
  await expect(tab).toHaveClass(/dragging/)
  const moving = (await tab.boundingBox())!
  expect([moving.width, moving.height]).toEqual([start.width, start.height])
  if (process.env.FOMO_CAPTURE_DIR)
    await p.locator('nav').screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/tab-drag.png' })
  await p.mouse.move(end.x + end.width / 2, y)
  await p.mouse.up()
  expect(await tabOrder(p)).toEqual(['QQQ', '005930'])
  await expect(button(p, '보유 자산')).toHaveAttribute('aria-pressed', 'true')
})

test('UI-36 fomo 로고와 검색창의 안쪽 여백에서도 동작한다', async ({ page: p }) => {
  await openStock(p)
  await button(p, '삼성전자').focus()
  const mark = (await p.locator('.brand .wordmark').boundingBox())!
  await p.mouse.click(mark.x - 4, mark.y + mark.height / 2)
  await expect(p.locator('dialog .about')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(button(p, '삼성전자')).toBeFocused()
  for (const selector of ['.search svg', '.search kbd']) {
    const box = (await p.locator(selector).first().boundingBox())!
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(p.locator('#query')).toBeFocused()
    await expect(p.getByRole('listbox')).toBeVisible()
    await p.keyboard.press('Escape')
  }
})

test('UI-36 관심 종목 별과 행의 양쪽 여백은 별개로 동작한다', async ({ page: p }) => {
  await openStock(p)
  const row = p.locator('.watch-row').filter({ hasText: 'QQQ' })
  for (const left of [true, false]) {
    await button(p, '관심 종목').click()
    await row.locator('.favorite').click()
    await expect(p.locator('.group-editor')).toBeVisible()
    await p.keyboard.press('Escape')
    await expect(button(p, '관심 종목')).toHaveAttribute('aria-pressed', 'true')
    const box = (await row.locator('button[data-id]:not(.favorite)').boundingBox())!
    await p.mouse.click(box.x + (left ? 8 : box.width - 3), box.y + box.height / 2)
    await expect(button(p, 'QQQ')).toHaveAttribute('aria-pressed', 'true')
  }
})

test('UI-37 미국주식의 유형별 표시명과 거래소별 동명 티커를 구분한다', () => {
  const name = '종목 정식 이름'
  for (const securityType of ['ETF', 'ETN', 'ETP', 'WTN', 'WARRANT', 'OTHER', 'STOCK']) {
    const resolve = instrumentDirectory()
    const symbol = 'DEMO'
    for (const market of ['AMEX', 'NASDAQ', 'NYSE', 'KOSPI', 'KOSDAQ']) {
      const info = resolve({ market, name, symbol, securityType })
      expect(info.name).toBe(market.startsWith('KOS') || securityType === 'STOCK' ? name : symbol)
      expect(info.officialName).toBe(name)
    }
  }
})

test('UI-37 거래소와 코드가 일치하는 종목만 같은 조회 결과 안에서 정보를 공유한다', () => {
  const lookup = instrumentDirectory()
  const stock = { name: '예시', symbol: 'DEMO', market: 'KOSDAQ' }
  const info = lookup(stock)
  expect(info.region).toBe('KR')
  expect(lookup({ ...stock })).toBe(info)
  for (const market of ['NYSE', 'NASDAQ', 'AMEX']) {
    const other = lookup({ ...stock, market })
    expect(other.region).toBe('US')
    expect(other.listing).toBe(market + ' · DEMO')
    expect(other).not.toBe(info)
  }
  expect(lookup({ ...stock, symbol: 'OTHER' })).not.toBe(info)
  expect(instrumentDirectory()({ ...stock, name: '새 이름' }).name).toBe('새 이름')
})

test('UI-37 종목 구분은 탭과 검색, 관심 종목, 보유 잔고에 공통으로 적용한다', async ({ page: p }) => {
  await openStock(p)
  await expect(p.locator('.stock-tab .region')).toHaveCount(0)
  await expect(p.locator('.stock-tab .tab-title')).toHaveText(['삼성전자', 'QQQ'])
  await expect(p.locator('.identity')).toContainText('KOSPI · 005930')
  await p.locator('#query').fill('Invesco')
  await expect(p.getByRole('option').first().locator('b')).toHaveText('QQQ')
  await expect(p.getByRole('option').first().locator('small')).toHaveText(['NASDAQ', 'ETF'])
  await p.keyboard.press('Escape')
  await button(p, '관심 종목').click()
  const watch = p.locator('.watch-row button[data-id="NASDAQ:QQQ"]').last()
  await expect(watch.locator('.instrument-label')).toContainText('QQQ')
  await expect(watch).not.toContainText('Invesco')
  await button(p, '홈').click()
  await expect(p.locator('[data-stock="NASDAQ:QQQ"] .instrument-label')).toContainText('QQQ')
  await expect(p.locator('[data-stock="NASDAQ:QQQ"]')).not.toContainText('인베스코')
  await button(p, '보유 자산').click()
  await expect(p.locator('.live-positions .instrument-label').nth(1)).toContainText('NASDAQ · ETF')
  await expect(p.locator('.badge')).toHaveCount(0)
})

test('UI-37 실계좌 전용 종목도 공통 종목명과 거래소·코드 및 평가 상태를 표시한다', async ({ page: p }) => {
  await openLive(p)
  const labels = p.locator('.live-positions .instrument-label')
  await expect(labels).toContainText(['삼성전자', 'QQQ', '시세 없는 종목', '버크셔 해서웨이 B'])
  await expect(labels.locator('small')).toHaveText([
    'KOSPI · 005930',
    'NASDAQ · ETF',
    'AMEX · DEMO · 평가 불가',
    'NYSE · BRK.B · 마지막 종가',
  ])
  await expect(p.locator('.badge')).toHaveCount(0)
})

test('UI-25 현재 종목부터 한 번에 하나만 확인 후 닫고 마지막에는 홈으로 이동한다', async ({ page: p }) => {
  await openStock(p)
  const dialog = p.getByRole('dialog')
  await expect(button(p, '삼성전자')).toBeVisible()
  await action(p, 'close-tab')
  await expect(dialog).toContainText('삼성전자 종목 탭')
  await expect(button(p, '취소')).toBeFocused()
  await action(p, 'close-tab')
  await p.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(p.locator('.stock-tab')).toHaveCount(2)
  await action(p, 'close-tab')
  await button(p, '종목 탭 닫기').click()
  await expect(button(p, 'QQQ')).toHaveAttribute('aria-pressed', 'true')
  await action(p, 'close-tab')
  await expect(dialog).toContainText('QQQ 종목 탭')
  await button(p, '종목 탭 닫기').click()
  await expect(button(p, '홈')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.stock-tab')).toHaveCount(0)
  await expect(dialog).toHaveCount(0)
  await action(p, 'close-tab')
  await expect(dialog).toContainText('주식 거래 작업 공간')
  await button(p, '작업 공간 닫기').click()
  await expect(button(p, '주식 거래 열기')).toBeVisible()
  const closes = () =>
    p.evaluate(() => Reflect.get(window, 'commands').filter((c: string) => c === 'close_workspace_window'))
  expect(await closes()).toHaveLength(0)
  await action(p, 'settings')
  await expect(dialog).toBeVisible()
  await action(p, 'close-tab')
  expect(await closes()).toHaveLength(0)
  await p.keyboard.press('Escape')
  await action(p, 'close-tab')
  await expect.poll(closes).toHaveLength(1)
  await expect(dialog).toHaveCount(0)
})

test('UI-25 고정 탭에서는 활성 작업 공간을 확인하고 열린 종목 수를 알린다', async ({ page: p }) => {
  await openStock(p)
  const dialog = p.getByRole('dialog')
  await action(p, 'new-tab')
  await stock(p, 'QQQ')
  await button(p, '작업 공간 주식 거래').click()
  for (const fixed of ['홈', '보유 자산', '관심 종목']) {
    await button(p, fixed).click()
    await action(p, 'close-tab')
    await expect(dialog).toContainText('주식 거래 작업 공간')
    await expect(dialog).toContainText('종목 탭 2개')
    await p.mouse.click(3, 3)
    await expect(dialog).toHaveCount(0)
    await expect(button(p, fixed)).toHaveAttribute('aria-pressed', 'true')
  }

  await button(p, '작업 공간 주식 거래 2').click()
  await button(p, '관심 종목').click()
  await action(p, 'close-tab')
  await expect(dialog).toContainText('주식 거래 2 작업 공간')
  await expect(dialog).toContainText('종목 탭 1개')
  await button(p, '작업 공간 닫기').click()
  await expect(p.locator('.space')).toHaveCount(1)
})

test('UI-22·25 검색과 닫기 확인 중에는 배경을 닫거나 갱신하지 않는다', async ({ page: p }) => {
  await openStock(p)
  const check = async () => {
    await action(p, 'close-tab')
    await action(p, 'refresh')
    expect(await pricesCount(p)).toBe(1)
    await expect(p.locator('.stock-tab')).toHaveCount(2)
  }
  const search = p.getByRole('combobox', { name: '종목 검색' })
  await search.fill('QQQ')
  await check()
  await expect(search).toHaveValue('QQQ')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await search.press('Escape')
  await action(p, 'close-tab')
  await check()
  await expect(button(p, '종목 탭 닫기')).toBeVisible()
})

test('UI-10·14 시스템, 수동 모드, 창 간 동기화와 재시작', async ({ page: p, context }) => {
  await p.emulateMedia({ colorScheme: 'light' })
  await openStock(p)
  await stock(p)
  const mode = p.locator('.mode')
  const root = p.locator('html')
  await expect(root).toHaveAttribute('data-theme', 'light')
  await p.emulateMedia({ colorScheme: 'dark' })
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(mode).toHaveAttribute('title', /^시스템 자동/)
  await mode.click()
  await expect(root).toHaveAttribute('data-theme', 'light')
  const other = await context.newPage()
  await openStock(other)
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'light')
  await mode.click()
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark')
  await p.reload()
  await expect(mode).toHaveAttribute('title', /^다크/)
  await stock(p)
  await mode.click()
  await expect(mode).toHaveAttribute('title', /^시스템 자동/)
})

test('UI-15 모드 조회 실패 시 저장된 선택 또는 시스템 자동 모드로 시작한다', async ({ page: p }) => {
  await p.emulateMedia({ colorScheme: 'dark' })
  await p.goto('/tests/?token-mode-error')
  await expect(p.locator('.search')).toBeVisible()
  await expect(p.locator('.mode')).toHaveAttribute('title', /^시스템 자동/)
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark')
  await p.locator('.mode').click()
  await p.reload()
  await expect(p.locator('.mode')).toHaveAttribute('title', /^화이트/)
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'light')
})
test('UI-10·19 두 작업 공간의 조회 위치만 복원한다', async ({ page: p }) => {
  await openStock(p)
  await stock(p)
  await button(p, '새 작업 공간').click()
  await stock(p, 'QQQ')
  await button(p, '1년').click()
  await button(p, '작업 공간 주식 거래').click()
  const writes = await calls(p, 'workspace_save')
  const saved = writes.at(-1)!.tabs
  expect(saved).toEqual([
    {
      moduleId: 'trading',
      title: '주식 거래',
      view: {
        page: 'stock',
        selected: 'KOSPI:069500',
        stocks: [
          { symbol: '005930', market: 'KOSPI', range: '3m' },
          { symbol: 'QQQ', market: 'NASDAQ', range: '3m' },
          { symbol: '069500', market: 'KOSPI', range: '3m' },
        ],
      },
    },
    {
      moduleId: 'trading',
      title: '주식 거래 2',
      view: {
        page: 'stock',
        selected: 'NASDAQ:QQQ',
        stocks: [{ symbol: 'QQQ', market: 'NASDAQ', range: '1y' }],
      },
    },
  ])
  expect(JSON.stringify(writes)).not.toMatch(/draft|quantity|preview|accountRef|price|side/)
  await p.reload()
  await expect(p.locator('.space')).toHaveCount(2)
  await expect(p.locator('.stock-tab')).toHaveCount(3)
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(p.locator('.plot')).toHaveAccessibleName('QQQ 1년 일봉 차트')
})

test('UI-19 미지원 버전과 저장 실패를 구별하고 셸을 유지한다', async ({ page: p }) => {
  for (const [scenario, message] of [
    ['newer', '최신 버전'],
    ['readonly', '저장 공간'],
  ]) {
    await p.goto('/tests/?token-' + scenario)
    await expect(p.getByRole('alert')).toContainText(message)
    await button(p, '보유 자산').click()
    await expect(p.locator('.account-overview .profit')).toBeVisible()
    await action(p, 'settings')
    await expect(p.getByRole('dialog')).toBeVisible()
    if (scenario === 'newer') expect(await calls(p, 'workspace_save')).toEqual([])
  }
})

test('HTS-06·UI-19 새 상한을 넘긴 기존 작업 공간도 전부 복원하고 신규 추가만 제한한다', async ({
  page: p,
}) => {
  await p.addInitScript(() => {
    sessionStorage.setItem(
      'tabs',
      JSON.stringify(
        Array.from({ length: 9 }, (_, index) => ({
          moduleId: 'trading',
          title: index ? '주식 거래 ' + (index + 1) : '주식 거래',
          view: {
            page: 'stock',
            selected: 'NASDAQ:QQQ',
            stocks: [{ market: 'NASDAQ', symbol: 'QQQ', range: '1y' }],
          },
        })),
      ),
    )
  })
  await p.goto('/tests/?token-read')
  await expect(p.locator('.space')).toHaveCount(9)
  await button(p, '새 작업 공간').click()
  await expect(p.getByRole('alert')).toContainText('8개')
  await expect(p.locator('.manage-row')).toHaveCount(9)
  await p.keyboard.press('Escape')
  await button(p, '작업 공간 주식 거래 9').click()
  await expect(p.locator('.plot')).toHaveAccessibleName('QQQ 1년 일봉 차트')
  expect(await calls(p, 'workspace_save')).toEqual([])
})

test('UI-24 기본·최소 창의 크기와 상단 바 중심선이 일치한다', async ({ page: p }) => {
  const { width, height, minWidth, minHeight, trafficLightPosition } = config.app.windows[0]
  expect([width, height, minWidth, minHeight]).toEqual([1320, 840, 1180, 740])
  // macOS 검증용 앱에서 세 시스템 버튼의 중심이 26pt인 설정을 측정했다.
  expect(trafficLightPosition).toEqual({ x: 15, y: 28 })
  await openStock(p)
  await p.locator('#query').waitFor()
  for (const size of [
    { width, height },
    { width: minWidth, height: minHeight },
    { width: 1920, height: 1200 },
  ]) {
    await p.setViewportSize(size)
    const centers = await p.locator('.mast,.brand .wordmark span,.space.current,#query').evaluateAll((ns) =>
      ns.map((n) => {
        const rect = n.getBoundingClientRect()
        return rect.top + rect.height / 2
      }),
    )
    expect(centers).toHaveLength(5)
    for (const center of centers) expect(Math.abs(center - 26)).toBeLessThanOrEqual(1)
  }
})

test('UI-13 호가 잔량은 매도·매수 막대와 같은 색 계열이고 포인터를 올려도 대비가 유지된다', async ({
  page: p,
}) => {
  await openStock(p)
  for (const mode of ['light', 'dark'] as const) {
    await p.emulateMedia({ colorScheme: mode })
    await expect(p.locator('html')).toHaveAttribute('data-theme', mode)
    for (const side of ['ask', 'bid']) {
      const quantity = p.locator('.' + side + ' .depth').first()
      for (const hover of [false, true]) {
        if (hover) await quantity.hover()
        else await p.mouse.move(2, 2)
        const { minContrast, blueText, blueBar, behind, highlight } = await quantity.evaluate((el) => {
          const canvas = document.createElement('canvas')
          canvas.height = canvas.width = 1
          const ctx = canvas.getContext('2d')!
          // WebKit에서 투명도가 있는 막대와 호버색을 패널 위에 차례로 합성한다.
          const rgb = (...layers: string[]) => {
            ctx.clearRect(0, 0, 1, 1)
            for (const layer of layers) {
              ctx.fillStyle = layer
              ctx.fillRect(0, 0, 1, 1)
            }
            return ctx.getImageData(0, 0, 1, 1).data
          }
          const luminance = (pixel: Uint8ClampedArray) =>
            [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
              const v = pixel[i] / 255
              return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            }, 0)
          const bar = getComputedStyle(el, '::before')
          const text = rgb(getComputedStyle(el).color)
          const tint = rgb(bar.backgroundColor)
          const row = getComputedStyle(el.closest('.level')!).backgroundColor
          const panel = getComputedStyle(el.closest('.book')!).backgroundColor
          const light = luminance(text) + 0.05
          const ratios = [rgb(panel, row), rgb(panel, row, bar.backgroundColor)].map((bg) => {
            const value = (luminance(bg) + 0.05) / light
            return Math.max(value, 1 / value)
          })
          return {
            minContrast: Math.min(...ratios),
            blueText: text[2] > text[0],
            blueBar: tint[2] > tint[0],
            behind: bar.zIndex === '-1',
            highlight: rgb(row)[3] > 0,
          }
        })
        expect(blueText).toBe(side === 'ask')
        expect(blueBar).toBe(blueText)
        expect(behind).toBe(true)
        // 가격 선택 강조는 잔량 막대의 배경색을 바꾸지 않는다.
        expect(highlight).toBe(false)
        expect(minContrast).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
})

async function openAuthentication(p: Page, query = '', visitHome = true) {
  const missing = !query || ['?invalid-window', '?keychain-changed'].includes(query)
  const mode = !query ? '?token-read' : query.replace(/^\?(?!token-)/, '?token-')
  await p.goto('/tests/' + mode)
  if (['?token-error', '?token-client', '?token-password'].includes(query))
    return p.getByRole('dialog', { name: '카카오페이증권 인증' })
  await expect(p.locator('.stock-tab.chosen')).toBeVisible()
  await expect(button(p, '인증')).toBeVisible()
  if (missing) {
    await p.evaluate(() => Reflect.get(window, 'removeRegistration')())
    await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'none')
  }
  if (visitHome) await button(p, '홈').click()
  await button(p, '인증').click()
  return p.getByRole('dialog', { name: '카카오페이증권 인증' })
}

async function fillPair(p: Page) {
  for (const label of ['Client ID', 'Client Secret']) {
    const input = p.getByLabel(label, { exact: true })
    await expect(input).toHaveAttribute('type', 'password')
    await expect(input).toHaveAttribute('autocomplete', 'off')
    await expect(input).toHaveValue('')
    await input.fill(crypto.randomUUID())
  }
}

test('UI-54 마지막 창을 숨기면 노출 중인 미저장 키를 비운다', async ({ page: p }) => {
  const dialog = await openAuthentication(p)
  await fillPair(p)
  await button(p, 'Client Secret 보기').click()
  // 다른 앱으로 이동하는 동안에는 키를 복사해 올 수 있도록 입력을 유지한다.
  await p.evaluate(() => {
    for (const hidden of [true, false]) {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
  await expect(button(p, '키체인에 저장')).toBeEnabled()
  await p.evaluate(() => Reflect.get(window, 'emit')('workspace-hidden', true))
  await p.evaluate(() => Reflect.get(window, 'emit')('workspace-hidden', false))
  for (const label of ['Client ID', 'Client Secret']) {
    const input = dialog.getByLabel(label, { exact: true })
    await expect(input).toHaveAttribute('type', 'password')
    await expect(input).toHaveValue('')
  }
  await expect(button(p, '키체인에 저장')).toBeDisabled()
})

test('UI-26 입력 중인 두 키를 개별적으로 확인하고 다시 가린다', async ({ page: p }) => {
  const dialog = await openAuthentication(p)
  const id = dialog.getByLabel('Client ID', { exact: true })
  const secret = dialog.getByLabel('Client Secret', { exact: true })
  await fillPair(p)
  const initialId = await id.inputValue()
  const initialSecret = await secret.inputValue()
  await button(p, 'Client Secret 보기').click()
  await expect(secret).toHaveAttribute('type', 'text')
  await expect(secret).toBeFocused()
  await expect(id).toHaveAttribute('type', 'password')
  await button(p, 'Client ID 보기').press('Space')
  await expect(id).toHaveAttribute('type', 'text')
  await expect(secret).toHaveAttribute('type', 'text')
  await button(p, 'Client Secret 숨기기').click()
  await expect(secret).toHaveAttribute('type', 'password')
  await expect(id).toHaveAttribute('type', 'text')
  expect((await id.inputValue()) === initialId && (await secret.inputValue()) === initialSecret).toBe(true)
  await expect(button(p, '키체인에 저장')).toBeEnabled()
  await p.keyboard.press('Escape')
  await button(p, '인증').click()
  await fillPair(p)
  await button(p, 'Client ID 보기').click()
  await button(p, '키체인에 저장').click()
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await expect(dialog.getByRole('button', { name: /보기|숨기기/ })).toHaveCount(0)
  await button(p, '재설정').click()
  await fillPair(p)
  await button(p, 'Client Secret 보기').click()
  await expect(secret).toHaveAttribute('type', 'text')
  await button(p, '취소').click()
  await button(p, '재설정').click()
  await expect(secret).toHaveAttribute('type', 'password')
  await expect(secret).toHaveValue('')
})

test('UI-26 홈 인증에서 두 키를 가려서 등록하고 재설정·삭제한다', async ({ page: p }) => {
  const dialog = await openAuthentication(p)
  await expect(dialog.getByText('미등록')).toBeVisible()
  await expect(button(p, '키체인에 저장')).toBeDisabled()
  if (process.env.FOMO_CAPTURE_DIR) {
    await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/auth.png' })
  }
  await p.getByLabel('Client ID', { exact: true }).fill(' ')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await button(p, '인증').click()
  await fillPair(p)
  await action(p, 'close-tab')
  await action(p, 'refresh')
  await expect(p.getByRole('dialog')).toHaveCount(1)
  await button(p, '키체인에 저장').click()
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await expect(dialog.locator('input')).toHaveCount(0)
  await expect(p.locator('.mock')).toHaveCount(0)
  await p.mouse.click(8, 8)
  await expect(dialog).toHaveCount(0)
  await button(p, '인증').click()
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await expect(dialog.locator('input')).toHaveCount(0)
  if (process.env.FOMO_CAPTURE_DIR) {
    await dialog.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/auth-registered.png' })
  }
  await button(p, '재설정').click()
  await fillPair(p)
  await button(p, '취소').click()
  await button(p, '재설정').click()
  await fillPair(p)
  await button(p, '새 키 저장').click()
  await expect(dialog.getByRole('status')).toHaveText('키를 재설정했습니다.')
  await button(p, '삭제').click()
  await button(p, '취소').click()
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await button(p, '삭제').click()
  await button(p, '키 삭제').click()
  await expect(dialog.getByText('미등록')).toBeVisible()
  await expect(dialog.locator('input')).toHaveCount(2)
  await expect(dialog.getByLabel('Client Secret', { exact: true })).toHaveValue('')
  await button(p, '취소').click()
  await button(p, '관심 종목').click()
  await expect(button(p, '인증')).toBeVisible()
  expect(await pricesCount(p)).toBe(1)
  const changes = await p.evaluate(() => {
    const commands: string[] = Reflect.get(window, 'commands')
    const calls: { command: string }[] = Reflect.get(window, 'calls')
    return {
      writes: commands.filter((c) => c === 'credential_set' || c === 'credential_delete'),
      recorded: calls.some((c) => c.command.startsWith('credential_')),
    }
  })
  expect(changes).toEqual({
    writes: ['credential_set', 'credential_set', 'credential_delete'],
    recorded: false,
  })
})

test('UI-26 허용되지 않은 화면에서 온 요청은 키체인 접근 실패와 구분한다', async ({ page: p }) => {
  const dialog = await openAuthentication(p, '?invalid-window')
  await expect(dialog.getByRole('alert')).toContainText('이 화면에서는')
  await expect(dialog.locator('input')).toHaveCount(0)
  await button(p, '다시 시도').click()
  await expect(dialog.getByText('미등록')).toBeVisible()
  await expect(dialog.getByLabel('Client ID', { exact: true })).toHaveValue('')
})

test('UI-26 키체인 확인·재설정·삭제 실패 시 기존 등록 상태를 유지하고 입력은 비운다', async ({ page: p }) => {
  await p.emulateMedia({ colorScheme: 'dark' })
  const dialog = await openAuthentication(p, '?keychain-error')
  await expect(dialog.getByText('확인 실패')).toBeVisible()
  await expect(dialog.locator('input')).toHaveCount(0)
  await button(p, '다시 시도').click()
  await button(p, '재설정').click()
  if (process.env.FOMO_CAPTURE_DIR) {
    await dialog.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/auth-reset-dark.png' })
  }
  await fillPair(p)
  await button(p, 'Client ID 보기').click()
  await button(p, 'Client Secret 보기').click()
  await button(p, '새 키 저장').click()
  await expect(dialog.getByRole('alert')).toContainText('접근')
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await expect(dialog.locator('input[type=password]')).toHaveCount(2)
  await expect(dialog.getByLabel('Client ID', { exact: true })).toHaveValue('')
  await expect(dialog.getByLabel('Client Secret', { exact: true })).toHaveValue('')
  await expect(button(p, '새 키 저장')).toBeDisabled()
  await button(p, '취소').click()
  await button(p, '삭제').click()
  await button(p, '키 삭제').click()
  await expect(dialog.getByRole('alert')).toContainText('접근')
  await p.keyboard.press('Escape')
  await button(p, '인증').click()
  await expect(dialog.getByText('등록됨')).toBeVisible()
})

test('UI-26 다른 창에서 키를 변경했으면 상태를 다시 확인하기 전에는 덮어쓰지 않는다', async ({ page: p }) => {
  const dialog = await openAuthentication(p, '?keychain-changed')
  await fillPair(p)
  await button(p, '키체인에 저장').click()
  await expect(dialog.getByRole('alert')).toContainText('다른 창')
  await expect(dialog.locator('input')).toHaveCount(0)
  await button(p, '다시 시도').click()
  await expect(dialog.getByLabel('Client Secret', { exact: true })).toHaveValue('')
})

const connections = (p: Page) => p.evaluate(() => Reflect.get(window, 'connectionAttempts')())

async function expectAuthColor(p: Page, name: 'muted' | 'trade') {
  const auth = p.locator('.auth-button')
  const expected = await auth.evaluate((element, variable) => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--' + variable + ')'
    element.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, name)
  await expect(auth).toHaveCSS('color', expected)
}

test.describe('한국 시간과 조회·거래 연결', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('UI-27 A08 조회·거래 통합 권한과 한국 발급 시각, 잔여 시간, 재확인과 재설정', async ({ page: p }) => {
    await p.clock.setFixedTime(new Date('2026-12-27T15:05:06Z'))
    const dialog = await openAuthentication(p, '?token-read')
    expect(await connections(p)).toBe(1)
    const details = dialog.locator('.token-details')
    await expect(details).toContainText('조회 + 거래')
    await expect(details).toContainText('openapi:read openapi:trade')
    await expect(details).toContainText('2026.12.28 00:05:06 KST')
    await expect(details).toContainText('24:00:00')
    await expect(details).toContainText('전체 2개 · 주식계좌 1개')
    await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'trade')
    await expectAuthColor(p, 'trade')
    await p.clock.setFixedTime(new Date('2026-12-27T16:08:10Z'))
    await expect(details).toContainText('22:56:56')
    if (process.env.FOMO_CAPTURE_DIR)
      await dialog.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/auth-read.png' })
    await p.keyboard.press('Escape')
    await button(p, '보유 자산').click()
    await action(p, 'refresh')
    await button(p, '인증').click()
    await expect(details).toContainText('22:56:56')
    expect(await connections(p)).toBe(1)
    await button(p, '계좌 조회 다시 확인').click()
    await expect(details).toContainText('00:05:06 KST')
    await button(p, '재설정').click()
    await fillPair(p)
    await button(p, '새 키 저장').click()
    await expect(dialog.getByText('액세스 토큰 미발급')).toBeVisible()
    await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'none')
    expect(await connections(p)).toBe(2)
  })
})

test('UI-43 시작 연결 확인 후 셸을 열고 탭 추가·포커스 복귀로 중복되지 않는다', async ({ page: p }) => {
  await p.goto('/tests/?token-delay')
  await expect(p.locator('.connection-start')).toBeVisible()
  await expect(p.locator('nav')).toHaveCount(0)
  expect(await pricesCount(p)).toBe(0)
  await p.evaluate(() => window.dispatchEvent(new Event('finish-startup')))
  await button(p, '보유 자산').click()
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await action(p, 'new-tab')
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'trade')
  await p.evaluate(() => window.dispatchEvent(new Event('focus')))
  await button(p, '홈').click()
  await button(p, '보유 자산').click()
  await expect(p.locator('.live-positions')).toHaveCount(2)
  expect(await connections(p)).toBe(1)
  expect(
    await p.evaluate(() => Reflect.get(window, 'commands').filter((s: string) => s === 'credential_startup')),
  ).toHaveLength(1)
})

test('UI-27 만료 10분 전 예고를 닫아도 만료 시 다시 알리고 재연결은 직접 한다', async ({ page: p }) => {
  await p.clock.install({ time: new Date('2026-12-27T03:00:00Z') })
  await p.goto('/tests/?token-read')
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'trade')
  await button(p, '홈').click()
  const notice = p.locator('.connection-notice')
  await p.clock.fastForward(86400000 - 610000)
  await expect(notice).toHaveCount(0)
  await p.clock.fastForward(11000)
  await expect(notice).toContainText(/12:00:\d{2} KST에 만료됩니다/)
  if (process.env.FOMO_CAPTURE_DIR)
    await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/auth-warning.png' })
  await button(p, '연결 알림 닫기').click()
  await button(p, '관심 종목').click()
  await expect(notice).toHaveCount(0)
  await p.clock.fastForward(600000)
  await expect(notice).toContainText('토큰이 만료되었습니다')
  expect(await connections(p)).toBe(1)
  await button(p, '인증 열기').click()
  await button(p, '조회·거래 연결').click()
  await expect(p.locator('.token-details')).toContainText('조회 + 거래')
  await p.keyboard.press('Escape')
  await expect(notice).toHaveCount(0)
  expect(await connections(p)).toBe(2)
})

test('UI-27 토큰이 만료되면 재발급 없이 회색 상태로 돌아간다', async ({ page: p }) => {
  await p.clock.install()
  const dialog = await openAuthentication(p, '?token-expiry')
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'trade')
  await p.clock.fastForward(6000)
  await expect(dialog.getByText('액세스 토큰 미발급')).toBeVisible()
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'none')
  expect(await connections(p)).toBe(1)
})

for (const mode of ['excess', 'without-trade']) {
  test('UI-27 A08 권한이 일치하지 않는 세션에서는 조회 화면을 열지 않는다 · ' + mode, async ({ page: p }) => {
    await p.goto('/tests/?token-' + mode)
    await expect(p.getByRole('dialog')).toBeVisible()
    await expect(p.locator('.stock-tab,.home-page')).toHaveCount(0)
    expect(await pricesCount(p)).toBe(0)
  })
}

test('UI-28 Mac 암호 확인을 취소하면 키를 유지하고 직접 재시도할 수 있다', async ({ page: p }) => {
  const dialog = await openAuthentication(p, '?token-password')
  await expect(dialog.getByRole('alert')).toContainText('Mac 암호 확인')
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await expect(dialog.getByText('액세스 토큰 미발급')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(button(p, '조회·거래 연결')).toBeEnabled()
  expect(await connections(p)).toBe(1)
  await button(p, '조회·거래 연결').click()
  await expect(dialog).toHaveCount(0)
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'trade')
})

test('UI-27 키 확인 거절은 허용 IP 오류와 구분하고 등록 상태를 유지한다', async ({ page: p }) => {
  const dialog = await openAuthentication(p, '?token-client')
  await expect(dialog.getByRole('alert')).toContainText('증권사에서 키를 확인하지 못했습니다')
  await expect(dialog.getByRole('alert')).not.toContainText('IP')
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await expect(dialog.locator('.token-details')).toHaveCount(0)
  await expect(p.locator('nav')).toHaveCount(0)
  await button(p, '재설정').click()
  await expect(dialog.getByLabel('Client ID', { exact: true })).toHaveValue('')
  await expect(dialog.getByLabel('Client Secret', { exact: true })).toHaveValue('')
  await button(p, '취소').click()
  await expect(dialog.getByText('등록됨')).toBeVisible()
  expect(await connections(p)).toBe(1)
})

test('UI-27 허용 IP 오류는 수동으로 재시도할 수 있다', async ({ page: p }) => {
  const dialog = await openAuthentication(p, '?token-error')
  await expect(dialog.getByRole('alert')).toContainText('허용되지 않은 IP')
  await expect(p.locator('nav')).toHaveCount(0)
  await button(p, '조회·거래 연결').click()
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'trade')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('UI-27 다른 앱의 재발급으로 무효가 된 경우 자동 재연결하지 않는다', async ({ page: p }) => {
  const dialog = await openAuthentication(p, '?token-revoked')
  await button(p, '계좌 조회 다시 확인').click()
  await expect(dialog.getByRole('alert')).toContainText('다른 곳에서')
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'none')
  expect(await connections(p)).toBe(2)
})

const liveCount = (p: Page) =>
  p.evaluate(() => Reflect.get(window, 'commands').filter((s: string) => s === 'account_snapshot').length)

async function openLive(p: Page, query = '?token-read') {
  const dialog = await openAuthentication(p, query, false)
  await expect(dialog.locator('.token-details')).toContainText('조회 + 거래')
  await p.keyboard.press('Escape')
  expect(await liveCount(p)).toBe(0)
  await button(p, '보유 자산').click()
  await expect(p.locator('.mock')).toHaveCount(0)
}

async function checkBalanceLayout(p: Page) {
  const page = p.locator('.accounts-page')
  const layout = await page.evaluate((root) => {
    const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect()
    const sections = [...root.querySelectorAll('.positions')].map((el) => el.getBoundingClientRect())
    const heights = (selector: string) =>
      [...root.querySelectorAll(selector)].map((el) => el.getBoundingClientRect().height)
    const heading = box('.balances-heading')
    return {
      before: heading.top - box('.account-overview').bottom,
      after: sections[0].top - heading.bottom,
      gap: sections[1].top - sections[0].bottom,
      headers: heights('.positions .panel-head'),
      labels: heights('.holding-row.labels'),
      rows: heights('.holding-row:not(.labels)'),
    }
  })
  expect(layout.before).toBeGreaterThanOrEqual(28)
  expect(layout.after).toBeGreaterThanOrEqual(14)
  expect(layout.gap).toBeGreaterThanOrEqual(20)
  expect(layout.headers).toHaveLength(2)
  expect(Math.min(...layout.headers)).toBeGreaterThanOrEqual(68)
  expect(layout.headers[0]).toBe(layout.headers[1])
  expect(Math.min(...layout.labels)).toBeGreaterThanOrEqual(42)
  expect(Math.min(...layout.rows)).toBeGreaterThanOrEqual(66)
  const main = p.locator('.workspace:not([hidden]) main')
  const nav = p.locator('.workspace:not([hidden]) nav')
  const footer = p.locator('.workspace:not([hidden]) footer')
  const top = await nav.boundingBox()
  const bottom = (await footer.boundingBox())!
  await main.evaluate((el) => (el.scrollTop = el.scrollHeight))
  const last = (await page.locator('.holding-row').last().boundingBox())!
  expect(last.y + last.height).toBeLessThanOrEqual(bottom.y - 20)
  expect(await nav.boundingBox()).toEqual(top)
  expect(await footer.boundingBox()).toEqual(bottom)
  await main.evaluate((el) => (el.scrollTop = 0))
}

test('UI-38 빈 계좌와 잔고가 있는 계좌는 창 높이에 관계없이 헤더와 행 간격을 유지한다', async ({
  page: p,
}) => {
  await openLive(p, '?token-layout')
  const empty = p.locator('.positions').first()
  await expect(empty.locator('.panel-head')).toBeVisible()
  await expect(empty.locator('.empty, .account-body, .countries')).toHaveCount(0)
  await expect(empty).not.toContainText('보유 종목이 없습니다')
  await expect(p.locator('.positions').last().locator('.instrument-label')).toHaveCount(2)
  for (const [width, height] of [
    [1180, 740],
    [1320, 840],
    [1920, 1200],
  ]) {
    await p.setViewportSize({ width, height })
    await checkBalanceLayout(p)
    const header = empty.locator('.panel-head')
    expect((await empty.boundingBox())!.height).toBeLessThanOrEqual((await header.boundingBox())!.height + 2)
    await expect(header.locator('.account-number')).toBeVisible()
    await expect(header.locator('.asset-summary')).toBeVisible()
    await expect(header.locator('.figure')).toHaveText(['0원', '3,000,000원'])
    if (width === 1320 && process.env.FOMO_CAPTURE_DIR)
      await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/account-layout.png' })
  }
})

test('UI-39 공통 도구는 구분선 양옆 간격이 같고 갱신 시각에 빈 너비를 예약하지 않는다', async ({
  page: p,
}) => {
  await openLive(p)
  await expect(p.locator('.refresh-countdown')).toBeVisible()
  for (const [width, height] of [
    [1180, 740],
    [1320, 840],
  ]) {
    await p.setViewportSize({ width, height })
    let right
    for (const tab of ['보유 자산', '관심 종목', '홈', '삼성전자']) {
      await button(p, tab).click()
      await expect(p.locator('.refresh-countdown circle').last()).toHaveAttribute(
        'pathLength',
        tab === '삼성전자' ? '10' : '60',
      )
      const { gaps, lines, blank, inside, edge } = await p.locator('nav').evaluate((nav) => {
        const boxes = (selector: string) =>
          [...nav.querySelectorAll(selector)].map((el) => el.getBoundingClientRect())
        const spacing = (rects: DOMRect[]) => rects.slice(1).map((b, i) => b.left - rects[i].right)
        const text = document.createRange()
        text.selectNodeContents(nav.querySelector('.refresh small')!)
        const refresh = boxes('.refresh > *')
        return {
          gaps: spacing(boxes('.manager,.tool-divider,.instruments-button,.auth-button,.refresh')),
          lines: boxes('.tool-divider').map((b) => b.height),
          blank: refresh[0].width - text.getBoundingClientRect().width,
          inside: spacing(refresh),
          edge: refresh.at(-1)!.right,
        }
      })
      expect(blank).toBeLessThan(1)
      expect(lines).toEqual([20, 20])
      expect(gaps).toEqual([10, 10, 10, 10, 10])
      expect(inside).toEqual([6, 6])
      right ??= edge
      expect(edge).toBe(right)
    }
  }
})

test('UI-29 계좌번호는 기존 구분자와 관계없이 앞자리 0을 유지해 3·2·6자리로 표시한다', () => {
  for (const value of ['01234567890', '012-34-567890', '012-3456-7890', '012 34 567890'])
    expect(formatAccountNumber(value)).toBe('012-34-567890')
  for (const value of ['012-34-56789', '012345678901', '012-AB-567890'])
    expect(formatAccountNumber(value)).toBe(value)
})

async function captureLiveBalances(p: Page, name: string) {
  if (!process.env.FOMO_CAPTURE_DIR) return
  const viewport = p.viewportSize()!
  await p.setViewportSize({ ...viewport, height: 980 })
  await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/' + name + '.png' })
  await p.setViewportSize(viewport)
}

test('UI-47 보유 자산은 전체와 계좌별 최저 추정예수금과 평가액을 표시한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await openLive(p)
  const top = p.locator('.account-overview')
  const stock = p.locator('.live-positions').last()
  const rows = stock.locator('.holding-row:not(.labels)')
  await expect(top.locator('.estimate > strong')).toHaveText('5,998,271원')
  await expect(top.locator('.dollars b')).toHaveText('$24.1234')
  await expect(top.locator('.valuation > strong')).toHaveText('1,956,403원')
  await expect(top.locator('.countries tbody td:nth-child(3)')).toHaveText(['1,800,000원', '$112.50'])
  await expect(p.locator('.positions .valuation > strong')).toHaveText(['1,800,000원', '156,403원'])
  await expect(p.locator('.positions .estimate > strong')).toHaveText(['3,000,000원', '2,998,271원'])
  const numbers = p.locator('.live-positions h2 .account-number')
  await expect(stock.getByRole('heading')).toContainText('주식계좌')
  await expect(numbers).toHaveText(['000-00-000001', '000-00-000002'])
  expect(
    await numbers.evaluateAll((els) =>
      els.every(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.getBoundingClientRect().right <
            el.closest('.panel-head')!.querySelector('.asset-summary')!.getBoundingClientRect().left,
      ),
    ),
  ).toBe(true)
  await expect(rows.first()).toContainText('0.125주')
  await expect(stock.locator('.holding-row.labels button')).toHaveText([
    '보유 종목',
    '보유 수량',
    '평균 단가',
    '현재가',
    '투자 금액',
    '평가 금액',
    '평가손익',
    '수익률',
  ])
  const investment = '.holding-row:not(.labels) > :nth-child(5)'
  await expect(p.locator('.live-positions').first().locator(investment)).toHaveText('1,650,002원')
  await expect(rows.first().locator(':scope > :nth-child(5)')).toHaveText('$11.31')
  await expect(rows.first().locator(':scope > :nth-child(6)')).toHaveText('$12.50')
  const workspace = JSON.stringify(await calls(p, 'workspace_save'))
  const tabs = await p.evaluate(() => sessionStorage.getItem('tabs') ?? '')
  for (const number of ['00000000001', '000-0000-0002', '000-00-000001', '000-00-000002']) {
    expect(workspace).not.toContain(number)
    expect(tabs).not.toContain(number)
  }
  await expect(rows.first()).toContainText('+10.50%')
  await expect(rows.nth(1)).toContainText('평가 불가')
  const quantityCell = rows.nth(1).locator(':scope > span').first()
  expect(
    await quantityCell.evaluate((el) => el.clientHeight <= parseFloat(getComputedStyle(el).fontSize) * 1.7),
  ).toBe(true)
  await expect(rows.nth(2)).toContainText('마지막 종가')
  await expect(p.locator('.live-positions button[data-action=holding]')).toHaveCount(4)
  await expect(p.locator('.log-toggle')).toBeVisible()
  await captureLiveBalances(p, 'live-accounts')
  await stock.getByRole('button', { name: '투자 금액 정렬' }).click()
  await expect(stock.locator(investment)).toHaveText(['$110.00', '$11.31', '$0.00'])
  await stock.getByRole('button', { name: '평가 금액 정렬' }).click()
  await expect(rows.first()).toContainText('BRK.B')
  await expect(rows.last()).toContainText('평가 불가')
  await button(p, '원화환산').click()
  await expect(top.locator('.dollars b')).toHaveText('33,538원')
  await expect(top.locator('.countries tbody td:nth-child(3)').last()).toHaveText('156,403원')
  await expect(rows.filter({ hasText: 'QQQ' }).locator(':scope > :nth-child(5)')).toHaveText('15,727원')
  await expect(p.locator('.accounts-page .sheet').filter({ hasText: '$' })).toHaveCount(0)
  await top.getByRole('button', { name: '일자별 추정예수금' }).hover()
  await expect(top.locator('.daily-deposit b')).toHaveText([
    '6,033,785원',
    '6,000,000원',
    '5,998,271원',
    '6,070,025원',
  ])
  await expect(top.locator('.minimum')).toContainText('D+2')
  await expect(top.getByRole('tooltip')).toContainText('출금 가능 금액')
  await captureLiveBalances(p, 'live-us-day3')
  expect(await liveCount(p)).toBe(1)
  const before = await pricesCount(p)
  await action(p, 'refresh')
  await expect.poll(() => liveCount(p)).toBe(2)
  expect(await pricesCount(p)).toBe(before)
  await expect(rows.first()).toContainText('BRK.B')
  await expect(top.locator('.estimate > strong')).toHaveText('5,998,271원')
  await button(p, '삼성전자').click()
  await expect(p.locator('.mock')).toHaveCount(0)
  await expect(p.locator('main')).not.toContainText(/000-0000-0002|000-00-000002/)
  expect(await connections(p)).toBe(1)
})

test('UI-29 환율과 D+3 누락 후 자동 복구, 다른 탭에서는 갱신 중단', async ({ page: p }) => {
  await p.clock.install()
  await p.emulateMedia({ colorScheme: 'dark' })
  await openLive(p, '?token-rate')
  await expect(p.locator('.exchange-rates')).toContainText('조회 불가')
  const cash = p.locator('.account-overview .dollars b')
  const deposit = p.locator('.account-overview .estimate > strong')
  await expect(deposit).toHaveText('5,998,271원')
  const days = p.locator('.account-overview .daily-deposit')
  await expect(days).toHaveCount(3)
  await expect(days.last().locator('small')).toHaveText(['2026-12-23', '2026-12-22'])
  await expect(days.locator('b')).toHaveText(['6,033,785원', '6,000,000원', '5,998,271원'])
  await expect(cash).toHaveText('$24.1234')
  await p.clock.fastForward(17000)
  await captureLiveBalances(p, 'live-regular-dark')
  await button(p, '원화환산').click()
  await expect(p.locator('.account-overview .countries tbody td:nth-child(3)').last()).toHaveText('157,556원')
  await p.clock.fastForward(43500)
  await expect(p.locator('.exchange-rates')).toContainText('1,390.25원')
  await expect(days).toHaveCount(4)
  await button(p, '관심 종목').click()
  await expect(p.locator('.refresh-countdown')).toBeVisible()
  await expect(p.locator('.refresh-countdown')).not.toHaveText('60s')
  await p.clock.fastForward(61000)
  expect(await liveCount(p)).toBe(2)
})

test('UI-29 조회 실패 후 마지막 결과 유지와 수동 재시도', async ({ page: p }) => {
  await openLive(p, '?token-retry')
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await button(p, '새로고침').click()
  await expect(p.getByRole('alert')).toContainText('마지막 조회 결과')
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await button(p, '다시 시도').click()
  await expect(p.getByRole('alert')).toHaveCount(0)
  expect(await liveCount(p)).toBe(3)
  expect(await connections(p)).toBe(1)
})

test('UI-29 만료된 실계좌는 즉시 가리고 재발급하지 않는다', async ({ page: p }) => {
  await p.clock.install()
  await openLive(p, '?token-expiry')
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await p.clock.fastForward(5500)
  await expect(p.getByText('실계좌 조회가 종료되었습니다')).toBeVisible()
  await expect(p.locator('.positions')).toHaveCount(0)
  await expect(p.locator('.connection-notice')).toContainText('만료되었습니다')
  await button(p, '연결 알림 닫기').click()
  await button(p, '홈').click()
  await button(p, '보유 자산').click()
  await expect(p.locator('.positions')).toHaveCount(0)
  await button(p, '새로고침').click()
  await expect(p.locator('.query-toast')).toContainText('인증')
  await expect(p.getByRole('timer')).toHaveText('—')
  await expect(p.locator('.refresh button svg')).toHaveCSS('animation-name', 'none')
  expect(await connections(p)).toBe(1)
  await button(p, '인증 창 열기').click()
  await button(p, '조회·거래 연결').click()
  await expect(p.locator('.live-positions')).toHaveCount(2)
  expect(await connections(p)).toBe(2)
})

test('UI-29 재진입 시 마지막 자료를 유지하고 즉시 조회한 뒤 다시 60초를 센다', async ({ page: p }) => {
  await p.clock.install({ time: new Date('2026-12-27T03:00:00Z') })
  await openLive(p, '?token-cache')
  await expect(p.locator('.account-number')).toHaveCount(2)
  await expect(button(p, '새로고침')).toBeEnabled()
  const original = await p.locator('.refresh small').innerText()
  await button(p, '관심 종목').click()
  await p.clock.fastForward(15000)
  await button(p, '보유 자산').click()
  await expect.poll(() => liveCount(p)).toBe(2)
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-index .trace-screen.auth')).toHaveCount(1)
  await expect(p.locator('.trace-index .trace-screen.accounts')).toHaveCount(7)
  await p.keyboard.press('Escape')
  await expect(p.locator('.refresh-countdown')).toHaveText('갱신 중')
  await expect(p.locator('.refresh small')).toHaveText(original)
  await expect(button(p, '새로고침')).toBeDisabled()
  await expect(p.locator('.account-number')).toHaveCount(2)
  await expect(p.locator('.balance-placeholder')).toHaveCount(0)
  await p.evaluate(() => window.dispatchEvent(new Event('finish-live')))
  await expect(button(p, '새로고침')).toBeEnabled()
  await expect(p.locator('.refresh small')).not.toHaveText(original)
  await expect(p.getByRole('timer')).toHaveText('60s')
  await p.clock.fastForward(60000)
  await expect.poll(() => liveCount(p)).toBe(3)
})

test('UI-29 대기와 실제 시각의 글자 폭이 달라도 인증 버튼 위치가 유지된다', async ({ page: p }) => {
  await openLive(p, '?token-late')
  const auth = p.locator('.auth-button')
  await expect(p.locator('.refresh small')).toContainText('‒‒')
  const waiting = (await auth.boundingBox())!
  await button(p, '홈').click()
  await expect(p.locator('.refresh small')).toHaveText(/\d\d:\d\d:\d\d KST/)
  expect(Math.abs((await auth.boundingBox())!.x - waiting.x)).toBeLessThan(1)
})

test('UI-29 탭 전환 직후 늦은 실잔고 응답을 폐기한다', async ({ page: p }) => {
  await openLive(p, '?token-late')
  await expect(p.getByRole('timer')).toHaveText('갱신 중')
  await expect.poll(() => liveCount(p)).toBe(1)
  await expect(p.locator('.balance-loading')).toBeVisible()
  await expect(p.locator('.account-overview')).not.toContainText('0원')
  await expect(p.locator('.balance-placeholder').first()).toBeVisible()
  await expect(p.locator('main')).not.toContainText('모의 계좌')
  await captureLiveBalances(p, 'live-loading')
  await button(p, '원화환산').click()
  await expect(button(p, '원화환산')).toHaveAttribute('aria-pressed', 'true')
  await button(p, '홈').click()
  await p.evaluate(() => window.dispatchEvent(new Event('finish-live')))
  await expect(p.locator('.mock')).toHaveCount(0)
  await expect(p.locator('main')).not.toContainText(/000-0000-0002|000-00-000002/)
})

test('UI-29 빈 목록을 모의 계좌나 0원으로 대체하지 않는다', async ({ page: p }) => {
  await openLive(p, '?token-missing')
  await expect(p.getByText('조회 가능한 계좌가 없습니다')).toBeVisible()
  await expect(p.locator('.account-overview')).toHaveCount(0)
})

test('UI-30 보유 자산의 60초 타이머는 수동 갱신과 자동 갱신 완료 후 다시 시작한다', async ({ page: p }) => {
  const base = new Date('2026-12-27T03:00:00.123Z')
  await p.clock.install({ time: base })
  await p.clock.pauseAt(new Date(+base + 5000))
  await openLive(p)
  const timer = p.locator('.refresh-countdown')
  await expect(timer).toHaveText('60s')
  const width = (await timer.boundingBox())!.width
  await p.clock.fastForward(59000)
  await expect(timer).toHaveText('1s')
  expect((await timer.boundingBox())!.width).toBe(width)
  expect(await liveCount(p)).toBe(1)
  await p.clock.fastForward(1000)
  await expect.poll(() => liveCount(p)).toBe(2)
  await expect(timer).toHaveText('60s')
  await p.clock.fastForward(20000)
  await expect(timer).toHaveText('40s')
  await button(p, '새로고침').click()
  await expect(timer).toHaveText('60s')
  await p.clock.fastForward(40000)
  expect(await liveCount(p)).toBe(3)
  await expect(timer).toHaveText('20s')
})

async function copyRaw(p: Page) {
  await button(p, '원문 복사').click()
  await button(p, '원문 복사 확인').click()
}

test('UI-30 진단 정보만 직접 복사하고 원문 확인을 취소하면 노출하지 않는다', async ({ page: p }) => {
  await openLive(p)
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('denied')
        },
      },
    }),
  )
  await button(p, 'API 트레이스').click()
  await button(p, '원문 복사').click()
  await expect(p.locator('.trace-warning')).toContainText('계좌번호와 잔고')
  await button(p, '취소').click()
  const manual = p.getByLabel('직접 복사할 내용')
  await expect(manual).toHaveCount(0)
  await button(p, '진단 정보 복사').click()
  expect(JSON.parse(await manual.inputValue())).toEqual({
    method: 'GET',
    screen: 'accounts',
    status: 200,
    ms: expect.any(Number),
  })
  await copyRaw(p)
  await expect(manual).toHaveValue(/krw_deposit/)
  await p.locator('.trace-index button').nth(1).click()
  await expect(manual).toHaveCount(0)
})

test('UI-30 하단 실계좌 기록의 경로와 밀리초, 자동 갱신 중 선택 유지, 복사와 비우기', async ({ page: p }) => {
  const base = new Date('2026-12-27T03:00:00.123Z')
  await p.clock.install({ time: base })
  await p.clock.pauseAt(new Date(+base + 5000))
  await p.setViewportSize({ width: 1180, height: 740 })
  await openLive(p)
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value: string) => document.body.setAttribute('data-copied', value) },
    }),
  )
  await button(p, 'API 트레이스').click()
  const rows = p.locator('.trace-index button')
  await expect(rows).toHaveCount(8)
  await expect(rows.first()).toContainText('추정예수금 조회')
  await expect(rows.first().locator('time')).toContainText('12:00:05.043')
  await expect(p.locator('.trace-view code')).toHaveText('GET /api/v1/cash-balance')
  await expect(p.locator('.payload')).toContainText('krw_deposit')
  await rows.nth(1).click()
  await expect(p.locator('.trace-view code')).toHaveText('GET /api/v1/positions')
  await expect(p.locator('.payload')).toContainText('0.125')
  await expect(p.locator('.payload')).toContainText('"account-sequence": "2"')
  await expect(p.locator('.trace-index')).not.toContainText(/호가|undefined/)
  await expect(rows.nth(1)).toContainText('000-00-000002')
  if (process.env.FOMO_CAPTURE_DIR)
    await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/account-trace.png' })
  await p.clock.fastForward(60000)
  await expect(rows).toHaveCount(15)
  await expect(rows.nth(8)).toHaveAttribute('aria-pressed', 'true')
  await button(p, '진단 정보 복사').click()
  expect(JSON.parse((await p.locator('body').getAttribute('data-copied'))!)).toEqual({
    screen: 'accounts',
    method: 'GET',
    status: 200,
    ms: 34,
  })
  await copyRaw(p)
  const copied = (await p.locator('body').getAttribute('data-copied'))!
  expect(copied).not.toMatch(/token|client_secret|authorization|cookie/i)
  expect(JSON.parse(copied)).toMatchObject({
    time: '12:00:04.838',
    date: '2026.12.27',
    ms: 34,
    id: 7,
    screen: 'accounts',
    accountNumber: '000-0000-0002',
    method: 'GET',
    path: '/api/v1/positions',
    status: 200,
  })
  await button(p, '비우기').click()
  await expect(rows).toHaveCount(0)
  await expect(button(p, '모의투자')).toHaveCount(0)
  await expect(button(p, '실계좌 조회')).toHaveCount(0)
  await p.keyboard.press('Escape')
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-drawer')).toContainText('기록이 없습니다')
  expect(await liveCount(p)).toBe(2)
})

test('UI-30 실계좌 트레이스는 만료 즉시 가리고 재연결 후 복원한다', async ({ page: p }) => {
  await p.clock.install()
  await openLive(p, '?token-expiry')
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-index button')).toHaveCount(8)
  await p.clock.fastForward(5500)
  await expect(p.locator('.trace-drawer')).toContainText('실계좌 연결 후')
  await expect(p.locator('.payload')).toHaveCount(0)
  await p.keyboard.press('Escape')
  await button(p, '인증 창 열기').click()
  await button(p, '조회·거래 연결').click()
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await p.keyboard.press('Escape')
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-index button')).toHaveCount(16)
})

test('UI-30 실계좌 1,000건에서도 선택한 응답만 읽고 끝까지 스크롤한다', async ({ page: p }) => {
  await openLive(p, '?token-full')
  await button(p, 'API 트레이스').click()
  const rows = p.locator('.trace-index button')
  await expect(rows).toHaveCount(1000)
  await expect(p.locator('.payload')).toContainText('krw_deposit')
  await rows.last().click()
  await expect(p.locator('.payload')).toContainText('005930')
  expect(
    await p.evaluate(
      () => Reflect.get(window, 'commands').filter((s: string) => s === 'account_trace_response').length,
    ),
  ).toBe(2)
})

test('UI-30 저장 실패와 응답 없는 요청을 잔고 조회 성공과 구분한다', async ({ page: p }) => {
  await openLive(p, '?token-storage')
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-error')).toBeVisible()
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await p.goto('/tests/?token-retry')
  await button(p, '보유 자산').click()
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await button(p, '새로고침').click()
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-index button').first()).toContainText('실패')
  await expect(p.locator('.trace-diagnostic')).toContainText('REQUEST_TIMEOUT')
  await expect(p.locator('.payload')).toContainText('"body": null')
})

test('UI-30 인증 키 변경 시 트레이스 삭제를 안내하고 정리 실패와 키 삭제 성공을 구별한다', async ({
  page: p,
}) => {
  const dialog = await openAuthentication(p, '?token-cleanup')
  await button(p, '재설정').click()
  await expect(dialog).toContainText('실계좌 트레이스를 삭제합니다')
  await button(p, '취소').click()
  await button(p, '삭제').click()
  await expect(dialog).toContainText('실계좌 트레이스를 삭제합니다')
  await button(p, '키 삭제').click()
  await expect(dialog.getByRole('alert')).toContainText('이전 실계좌 트레이스를 삭제하지 못했습니다')
  await expect(dialog.getByRole('status')).toHaveText('키체인에서 키를 삭제했습니다.')
  await expect(dialog.getByText('미등록')).toBeVisible()
})

test('UI-31 자동 갱신 실패 직후 재전송 없이 다음 갱신 성공 시 이전 결과 안내를 지운다', async ({
  page: p,
}) => {
  await p.clock.install()
  await openLive(p, '?token-retry')
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await p.clock.fastForward(60000)
  await expect(p.getByRole('alert')).toContainText('마지막 조회 결과')
  await p.clock.fastForward(59000)
  expect(await liveCount(p)).toBe(2)
  await p.clock.fastForward(1000)
  await expect(p.getByRole('alert')).toHaveCount(0)
  expect(await liveCount(p)).toBe(3)
})

test('UI-31 통신 오류와 앱 진단, 실제 서버 코드와 이전 분류를 구별한다', async ({ page: p }) => {
  await openLive(p, '?token-diagnostics')
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value: string) => document.body.setAttribute('data-copied', value) },
    }),
  )
  await button(p, 'API 트레이스').click()
  const rows = p.locator('.trace-index button')
  const diagnosis = p.locator('.trace-diagnostic')
  for (const [i, [status, source, code, label]] of (
    [
      [null, 'TRANSPORT', 'CONNECTION_RESET', '통신'],
      [200, 'APP', 'INVALID_RESPONSE', '앱'],
      [200, 'TRANSPORT', 'INCOMPLETE_RESPONSE', '통신'],
      [429, 'SERVER', 'RATE_LIMITED', '서버'],
    ] as const
  ).entries()) {
    await rows.nth(i).click()
    await expect(rows.nth(i).locator('strong')).toContainText(label)
    await expect(p.locator('.response-status strong')).toHaveText(
      status === null ? '응답 없음' : status === 200 ? '200 OK' : '429 Too Many Requests',
    )
    await expect(diagnosis).toContainText(status === 429 ? '서버 응답 · 요청 오류' : label + ' 오류')
    await expect(diagnosis).toContainText(code)
    await copyRaw(p)
    const entry = JSON.parse((await p.locator('body').getAttribute('data-copied'))!)
    expect(entry).toMatchObject({ status, diagnostic: { source, code } })
    if (source === 'SERVER') {
      expect(entry.response.body.error.code).toBe('TOO_MANY_REQUESTS')
      await expect(diagnosis).toContainText('서버 코드 TOO_MANY_REQUESTS')
    } else expect(entry.response.body).toBeNull()
  }
  await rows.nth(4).click()
  await expect(rows.nth(4)).toContainText('순번 1')
  await expect(diagnosis).toContainText('이전 기록')
  await expect(p.locator('.payload')).toContainText('NETWORK')
  await copyRaw(p)
  expect(JSON.parse((await p.locator('body').getAttribute('data-copied'))!)).toMatchObject({
    legacyClassification: true,
  })
})

test('UI-32 화면 태그와 필터, 계좌 목록 원문 복사와 양방향 환율 경로를 확인한다', async ({ page: p }) => {
  await p.clock.install()
  await p.setViewportSize({ width: 1180, height: 740 })
  await openLive(p)
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value: string) => document.body.setAttribute('data-copied', value) },
    }),
  )
  await button(p, 'API 트레이스').click()
  const rows = p.locator('.trace-index button')
  const filter = p.getByLabel('화면 필터')
  await expect(rows).toHaveCount(8)
  await expect(rows.locator(':scope > :first-child')).toHaveText([...Array(7).fill('보유 자산'), '인증'])
  expect(await rows.evaluateAll((items) => items.every((x) => x.scrollWidth <= x.clientWidth))).toBe(true)
  await filter.selectOption('auth')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('계좌 목록 조회')
  await expect(p.locator('.payload')).not.toContainText('account-sequence')
  await expect(p.locator('.payload')).toContainText('00000000001')
  await copyRaw(p)
  const copied = JSON.parse((await p.locator('body').getAttribute('data-copied'))!)
  expect(copied.screen).toBe('auth')
  expect(copied.response.body.result.accounts[1].account_number).toBe('000-0000-0002')
  expect(JSON.stringify(copied)).not.toMatch(/authorization|cookie|client_secret|token/i)
  await expect(button(p, '비우기')).toBeDisabled()
  await filter.selectOption('accounts')
  await expect(rows).toHaveCount(7)
  for (const [title, path] of [
    ['고시환율', 'base?base_currency=USD'],
    ['달러 매수', 'applied?sell_currency=KRW&buy_currency=USD'],
    ['달러 매도', 'applied?sell_currency=USD&buy_currency=KRW'],
  ]) {
    await rows.filter({ hasText: title }).click()
    await expect(p.locator('.trace-view code')).toHaveText('GET /api/v1/exchange-rate/' + path)
    await expect(p.locator('.payload')).toContainText(title === '고시환율' ? 'exchange_rate' : 'applied_rate')
    if (title === '고시환율') await expect(p.locator('.payload')).not.toContainText('account-sequence')
    else await expect(p.locator('.payload')).toContainText('"account-sequence": "2"')
  }
  await p.clock.fastForward(60000)
  await expect(filter).toHaveValue('accounts')
  await expect(rows).toHaveCount(14)
  await expect(rows.nth(9)).toHaveAttribute('aria-pressed', 'true')
  await filter.selectOption('all')
  await expect(rows).toHaveCount(15)
  await expect(button(p, '비우기')).toBeEnabled()
  await expect(filter.locator('option')).toHaveText([
    '전체 화면',
    '인증',
    '홈',
    '보유 자산',
    '관심 종목',
    '종목 정보',
  ])
})

test('UI-33 트레이스 목록을 간결하게 유지하고 필터 결과가 없어도 하단바를 고정한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await p.clock.install()
  await openLive(p)
  await button(p, 'API 트레이스').click()
  const drawer = p.locator('.trace-drawer')
  const footer = drawer.locator('.privacy')
  const top = async () => {
    await drawer.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
    return footer.evaluate((el) => el.getBoundingClientRect().top)
  }
  await expect(drawer.locator('.trace-index button')).toHaveCount(8)
  const full = await top()
  await button(p, '비우기').click()
  await expect(drawer.locator('.empty')).toBeVisible()
  expect(await top()).toBe(full)
  await p.keyboard.press('Escape')
  await p.clock.fastForward(61000)
  await button(p, 'API 트레이스').click()
  const rows = drawer.locator('.trace-index button')
  await expect(rows).toHaveCount(7)
  const [date, time] = await rows
    .first()
    .locator('time')
    .evaluate((el) => [el.querySelector('span')!, el].map((node) => getComputedStyle(node).fontSize))
  expect(time).toBe(date)
  expect(parseFloat(time)).toBeLessThanOrEqual(11)
  await expect(drawer.locator('.trace-index')).not.toContainText(/GET|POST|USD\s*\/\s*KRW/)
  await expect(rows.filter({ hasText: '고시환율 조회' }).locator('span small')).toHaveCount(0)
  await expect(drawer.locator('.trace-view code')).toContainText('GET /api/v1/')
  await drawer.getByLabel('화면 필터').selectOption('auth')
  await expect(drawer.locator('.empty')).toContainText('선택한 화면의 기록이 없습니다.')
  expect(await top()).toBe(full)
  const gap = await drawer.evaluate((el) => {
    const contentStart = el.querySelector('.row')!.getBoundingClientRect().bottom
    const contentEnd = el.querySelector('.privacy')!.getBoundingClientRect().top
    const range = document.createRange()
    range.selectNodeContents(el.querySelector('.empty')!)
    const text = range.getBoundingClientRect()
    return Math.abs(text.top + text.bottom - (contentStart + contentEnd))
  })
  expect(gap).toBeLessThan(4)
  if (process.env.FOMO_CAPTURE_DIR)
    await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/account-trace-empty.png' })
})

test('UI-33 응답 제목에 HTTP 코드와 표준 명칭을 표시하고 양쪽에서 2xx·4xx·5xx 색상을 구분한다', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await openLive(p, '?token-status')
  await button(p, 'API 트레이스').click()
  const status = p.locator('.response-status')
  const rows = p.locator('.trace-index button')
  const names = [
    '400 Bad Request',
    '404 Not Found',
    '422 Unprocessable Content',
    '500 Internal Server Error',
    '503 Service Unavailable',
    '599',
    '431 Request Header Fields Too Large',
    '200 OK',
  ]
  for (const mode of ['light', 'dark'] as const) {
    await p.emulateMedia({ colorScheme: mode })
    await expect(p.locator('html')).toHaveAttribute('data-theme', mode)
    const colors = new Map<string, string>()
    for (const [i, name] of names.entries()) {
      await rows.nth(i).click()
      const badge = status.locator('strong')
      await expect(status).toHaveText(name)
      await expect(badge).toHaveText(name)
      const color = await badge.evaluate((el) => getComputedStyle(el).color)
      await expect(rows.nth(i).locator('strong')).toHaveCSS('color', color)
      const group = name[0]
      if (group !== '2')
        await expect(p.locator('.trace-diagnostic strong')).toHaveText(
          group === '4' ? '서버 응답 · 요청 오류' : '서버 오류',
        )
      expect(colors.get(group) ?? color).toBe(color)
      colors.set(group, color)
      expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      const tops = await p
        .locator('.payload pre')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top))
      expect(tops[0]).toBe(tops[1])
      if (process.env.FOMO_CAPTURE_DIR && mode === 'dark' && i === 2)
        await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/account-trace-error-dark.png' })
    }
    expect(new Set(colors.values()).size).toBe(3)
  }
})

test('UI-47 긴 금액은 행마다 같은 열에 한 줄로 표시하고 해당 계좌의 표만 스크롤한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await openLive(p)
  const body = p.locator('.live-positions .account-body').last()
  await expect(body.locator('.holding-row')).toHaveCount(4)
  const layout = await body.evaluate((el) => {
    const [header, row, next] = el.querySelectorAll('.holding-row')
    for (const cell of row.querySelectorAll(':scope > :not(:first-child)'))
      cell.textContent = '$123,456,789,012,345.123456789'
    const main = document.querySelector('main')!
    const column = (element: Element) => element.children[4].getBoundingClientRect()
    const cell = column(row)
    return {
      local: el.scrollWidth > el.clientWidth,
      global: main.scrollWidth > main.clientWidth,
      height: cell.height,
      aligned: [header, next].every((other) => Math.abs(column(other).right - cell.right) < 1),
      space: row.children[5].getBoundingClientRect().left - cell.right,
    }
  })
  expect(layout.local).toBe(true)
  expect(layout.global).toBe(false)
  expect(layout.height).toBeLessThan(27)
  expect(layout.aligned).toBe(true)
  expect(layout.space).toBeGreaterThan(0)
})

test('UI-47 소수 수량과 평균 단가의 곱은 중간에 절사하지 않고 시세가 없어도 계산한다', async () => {
  const { evaluate } = await import('../src/trading/live')
  const { liveFixture } = await import('./accounts')
  const data = liveFixture()
  const unpriced = data.accounts[1].positions[1]
  unpriced.quantity = '0.12345678'
  unpriced.averagePurchasePrice = '98.765432'
  const sort = { key: '', dir: 1 }
  const original = evaluate(data, false).accounts[1].sorted(sort)[1]
  expect(original.average).toBe('$98.76')
  expect(original.investment).toBe('$12.19')
  expect(original.value).toBe('—')
  expect(evaluate(data, true).accounts[1].sorted(sort)[1].investment).toBe('16,952원')
})

test('UI-47 일자별 계좌 합계에서 최솟값을 구하고 결제 완료 잔액은 D+3까지 유지한다', async () => {
  const { evaluate } = await import('../src/trading/live')
  const { liveFixture } = await import('./accounts')
  const data = liveFixture()
  const [a, b] = data.accounts
  a.krw = a.krw.map((d, i) => ({ ...d, krwDeposit: ['10', '30', '40'][i] }))
  b.krw = b.krw.map((d, i) => ({ ...d, krwDeposit: ['50', '21', '35'][i] }))
  b.usd = b.usd.map((d, i) => ({ ...d, krwDeposit: i === 3 ? '-15.499' : '0' }))
  const { accounts, funds } = evaluate(data, false)
  expect(accounts.map((a) => a.funds.deposit)).toEqual(['10원', '20원'])
  expect(funds.deposit).toBe('51원')
  expect(funds.daily.map((d) => d.amount)).toEqual(['60원', '51원', '75원', '60원'])
  expect(funds.daily[1].lowest).toBe(true)
})

test('UI-34 검색 중복 방지와 여러 관심 그룹의 저장·취소·이름 변경·삭제', async ({ page: p }) => {
  await openStock(p)
  await stock(p, 'NAVER')
  await stock(p, '035420')
  await expect(p.locator('.stock-tab')).toHaveCount(3)
  await button(p, 'NAVER 관심 종목').click()
  for (const group of ['장기 투자', '인터넷']) {
    await p.getByLabel('새 그룹 이름').fill(group)
    await button(p, '그룹 추가').click()
    await expect(p.getByRole('checkbox', { name: group })).toBeChecked()
  }
  await button(p, '관심 종목 추가').click()
  await button(p, '관심 종목').click()
  const nav = p.locator('.watch-row').filter({ hasText: '035420' })
  await expect(nav).toContainText('장기 투자 · 인터넷')
  await button(p, '인터넷 1').click()
  await button(p, 'NAVER 관심 종목').click()
  await p.getByRole('checkbox', { name: /인터넷/ }).uncheck()
  await button(p, '취소').click()
  await expect(nav).toBeVisible()
  await button(p, '그룹 관리').click()
  await p.getByLabel('그룹 2 이름').fill('장기 투자')
  await button(p, '저장').click()
  await expect(p.getByRole('alert')).toContainText('중복')
  await p.getByLabel('그룹 2 이름').fill('플랫폼')
  await button(p, '저장').click()
  await expect(nav).toContainText('장기 투자 · 플랫폼')
  await button(p, '그룹 관리').click()
  await button(p, '그룹 2 삭제').click()
  await button(p, '저장').click()
  await expect(nav).toContainText('장기 투자')
})

test('UI-35 작업 공간 8개에서 종목 12개 한도와 활성 차트만 유지한다', async ({ page: p }) => {
  await openStock(p)
  for (let i = 0; i < 8; i++) {
    if (i) await action(p, 'new-tab')
    for (const entry of instruments.slice(i ? 0 : 2, 12)) await stock(p, entry.symbol)
    await expect(p.locator('.stock-tab')).toHaveCount(12)
    await expect(p.locator('.plot')).toHaveCount(1)
  }
  await stock(p, 'AMZN')
  await expect(p.getByRole('alert')).toContainText('12개')
  await p.keyboard.press('Escape')
  await action(p, 'new-tab')
  await expect(p.getByRole('alert')).toContainText('8개')
  await p.keyboard.press('Escape')
  await button(p, '작업 공간 주식 거래').click()
  await expect(p.locator('.stock-tab')).toHaveCount(12)
  await expect(p.locator('.plot')).toHaveCount(1)
})

test('UI-20 조회 차트는 창 크기를 따라가며 날짜와 거래량을 표시하고 앱 스타일 정책을 지킨다', async ({
  page: p,
}) => {
  await openStock(p)
  await button(p, '보유 자산').click()
  await p.evaluate(() => {
    const violations: string[] = []
    Object.assign(window, { violations })
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective))
    const meta = document.createElement('meta')
    meta.httpEquiv = 'Content-Security-Policy'
    meta.content = "style-src 'self'"
    document.head.appendChild(meta)
  })
  await button(p, '삼성전자').click()
  const plot = p.locator('.plot')
  const date = p.locator('.candle-info time')
  await expect(date).toHaveAttribute('datetime', '2026-12-23')
  await expect(p.locator('.candle-info')).toContainText('거래량')
  for (const width of [1180, 1440]) {
    await p.setViewportSize({ width, height: 760 })
    await expect
      .poll(() => plot.evaluate((el) => Math.abs(el.clientWidth - el.querySelector('table')!.clientWidth)))
      .toBeLessThanOrEqual(1)
    const box = (await plot.locator('canvas').first().boundingBox())!
    await expect
      .poll(async () => {
        await p.mouse.move(box.x + box.width / 2 - 5, box.y + 80)
        await p.mouse.move(box.x + box.width / 2, box.y + 80, { steps: 4 })
        return date.getAttribute('datetime')
      })
      .not.toBe('2026-12-23')
    await p.mouse.move(5, 5)
    await expect(date).toHaveAttribute('datetime', '2026-12-23')
  }
  await button(p, '차트 확대').click()
  await expect(p.locator('.expanded')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(p.locator('.expanded')).toHaveCount(0)
  expect(await p.evaluate(() => Reflect.get(window, 'violations'))).toEqual([])
})
