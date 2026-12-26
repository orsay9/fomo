import { expect, test, type Page } from '@playwright/test'
import { changeTrading, currentDraft, days, pages, startTrading, trend, validate } from '../src/trading/model'
import demo from '../fixtures/workspace.json' with { type: 'json' }

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const menu = (p: Page, title: string) => button(p, '거래 메뉴 ' + title).click()
const stock = (p: Page, name: string) =>
  p
    .getByRole('complementary')
    .getByRole('button', { name: new RegExp(name) })
    .click()
const action = (p: Page, name: string) =>
  p.evaluate((a) => (window as unknown as { menu: (a: string) => Promise<void> }).menu(a), name)
const quantity = (p: Page) => p.getByRole('textbox', { name: '수량, 주' })
const preview = (p: Page) => button(p, '주문 미리보기')

test('UI-03·04 탭별 상태와 종목별 초안을 화면 없이 검증한다', () => {
  const [kodex, qqq] = demo.instruments
  const first = changeTrading(startTrading(kodex), { page: '주문' })
  const edited = changeTrading(first, { draft: { ...currentDraft(first), quantity: '10' } })
  const second = changeTrading(startTrading(qqq), { range: '1년' })
  const switched = changeTrading(edited, { item: qqq })
  expect(switched.page).toBe('차트')
  expect(currentDraft(switched)).toEqual({ price: '540.00', quantity: '1', side: '매수' })
  const restored = changeTrading(switched, { item: kodex })
  expect(validate(currentDraft(restored), restored.item).total).toBe('724,800원')
  expect(restored.range).toBe('3개월')
  expect(second.range).toBe('1년')
  expect(currentDraft(second).quantity).toBe('1')
})

test('UI-01~03 두 작업 공간은 계좌만 공유한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await expect(button(p, '거래 메뉴 대시보드')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.getByText('21,000,000원')).toBeVisible()
  await expect(p.getByText('17,909,600원')).toBeVisible()
  await expect(p.getByRole('img')).toHaveAccessibleName('KODEX 200 3개월 합성 일봉 차트')
  for (let i = 0; i < 2; i++)
    for (const title of pages) {
      await menu(p, title)
      await expect(p.locator('.tab')).toHaveCount(1)
      await expect(button(p, '거래 메뉴 ' + title)).toHaveAttribute('aria-pressed', 'true')
    }
  await menu(p, '주문')
  await quantity(p).fill('10')
  await button(p, '새 탭').click()
  await expect(p.locator('.choose')).toHaveCount(1)
  await button(p, '주식 거래').click()
  await stock(p, 'QQQ')
  await menu(p, '차트')
  await button(p, '1년').click()
  await button(p, '작업 공간 주식 거래').click()
  await expect(quantity(p)).toHaveValue('10')
  await expect(p.locator('.total')).toHaveText('724,800원')
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(p.getByRole('img')).toHaveAccessibleName('QQQ 1년 합성 일봉 차트')
  await button(p, '주식 거래 닫기').click()
  await expect(p.getByRole('img')).toBeVisible()
})

test('UI-04 새 종목의 통화와 호가 단위, 원래 초안 보존', async ({ page: p }) => {
  await p.goto('/tests/')
  await button(p, '주문하기').click()
  await button(p, '매도').click()
  await quantity(p).fill('10')
  await button(p, '지정가 증가, KRW').click()
  await stock(p, 'QQQ')
  await expect(button(p, '거래 메뉴 차트')).toHaveAttribute('aria-pressed', 'true')
  await menu(p, '주문')
  await expect(quantity(p)).toHaveValue('1')
  await button(p, '지정가 증가, USD').click()
  await expect(p.locator('.total')).toHaveText('$540.01')
  await stock(p, 'KODEX')
  await menu(p, '주문')
  await expect(button(p, '매도')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.total')).toHaveText('724,850원')
})

test('UI-05 수량과 지정가 검증, 큰 금액 정밀도', () => {
  const [krw, usd] = demo.instruments
  for (const quantity of ['', '0', '-1', '1.5', '1e2', '1000000000000']) {
    expect(validate({ price: '72480', quantity, side: '매수' }, krw).error).toBeTruthy()
  }
  for (const price of ['', '0', '-10', '72481', '5.5', '5abc', '1e5']) {
    expect(validate({ price, quantity: '1', side: '매수' }, krw).error).toBeTruthy()
  }
  expect(validate({ price: '0.001', quantity: '1', side: '매수' }, usd).error).toBeTruthy()
  expect(validate({ price: '999999999999.99', quantity: '999999999999', side: '매도' }, usd).total).toBe(
    '$999,999,999,998,990,000,000,000.01',
  )
})

test('UI-05·09·11 미리보기와 정보창 키보드, 초안, 전송 차단', async ({ page: p }) => {
  const requests: string[] = []
  p.on('request', (r) => {
    if (new URL(r.url()).hostname !== '127.0.0.1') requests.push(r.url())
  })
  await p.goto('/tests/')
  await menu(p, '주문')
  for (const n of ['0', '-1', '1.2']) {
    await quantity(p).fill(n)
    await expect(preview(p)).toBeDisabled()
    await expect(p.getByRole('alert')).toBeVisible()
  }
  await quantity(p).fill('10')
  await button(p, 'fomo 정보').click()
  const dialog = p.getByRole('dialog')
  await expect(dialog.locator('code')).toHaveText([
    'Tauri',
    'React',
    'TypeScript',
    'Rust',
    'SQLite',
    'Keychain',
  ])
  await expect(dialog).toContainText('You don’t have to catch every opportunity.')
  await expect(dialog).toContainText('Freedom of Missing Out.')
  await expect(dialog).toContainText('A local-first, extensible personal finance platform for macOS.')
  const gaps = await dialog.locator('.about > *').evaluateAll((items) => {
    const rows = items.map((item) => item.getBoundingClientRect())
    return rows.slice(1).map((row, index) => row.top - rows[index].bottom)
  })
  expect(gaps).toEqual([16, 16, 16, 16])
  await p.keyboard.press('Escape')
  await expect(quantity(p)).toBeFocused()
  await p.keyboard.press('Enter')
  await expect(dialog).toContainText('724,800원')
  await expect(dialog).toContainText('KOSPI · KRW')
  await p.keyboard.press('Escape')
  await expect(preview(p)).toBeFocused()
  await p.keyboard.press('Space')
  await expect(dialog).toBeVisible()
  await p.locator('form').evaluate((form) => {
    for (let i = 0; i < 10; i++) (form as HTMLFormElement).requestSubmit()
  })
  await expect(dialog).toHaveCount(1)
  await button(p, '돌아가기').click()
  await menu(p, '주문·체결')
  await expect(p.locator('.past')).toHaveCount(2)
  expect(requests).toEqual([])
  expect(await p.evaluate(() => Reflect.get(window, 'commands').sort())).toEqual([
    'initial_display_mode',
    'workspace_snapshot',
  ])
})

test('UI-12 모듈 등록과 메뉴 이벤트, 마지막 탭 닫기', async ({ page: p }) => {
  await p.goto('/tests/?counter')
  await button(p, '값 0').click()
  await action(p, 'new-tab')
  await button(p, '카운터').click()
  await expect(button(p, '값 0')).toBeVisible()
  await action(p, 'close-tab')
  await expect(button(p, '값 1')).toBeVisible()
  await action(p, 'close-tab')
  await expect(p.getByText('새 작업 공간')).toBeVisible()
  await action(p, 'settings')
  await expect(p.getByRole('dialog')).toContainText('외부 연결 없음')
  await action(p, 'new-tab')
  await expect(p.locator('.tab')).toHaveCount(1)
})

test('UI-10·14 시스템, 수동 모드, 창 간 동기화와 재시작', async ({ page: p, context }) => {
  await p.emulateMedia({ colorScheme: 'light' })
  await p.goto('/tests/')
  await menu(p, '주문')
  await quantity(p).fill('10')
  const mode = p.locator('.mode')
  const root = p.locator('html')
  await expect(root).toHaveAttribute('data-theme', 'light')
  await p.emulateMedia({ colorScheme: 'dark' })
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(mode).toHaveAttribute('title', /^시스템 자동/)
  await mode.click()
  await expect(root).toHaveAttribute('data-theme', 'light')
  await expect(quantity(p)).toBeFocused()
  const other = await context.newPage()
  await other.goto('/tests/')
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'light')
  await mode.click()
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(quantity(p)).toHaveValue('10')
  await p.reload()
  await expect(mode).toHaveAttribute('title', /^다크/)
  await menu(p, '주문')
  await expect(quantity(p)).toHaveValue('1')
  await mode.click()
  await expect(mode).toHaveAttribute('title', /^시스템 자동/)
})

test('합성 일봉의 길이와 날짜 축', () => {
  for (const range of Object.keys(days) as (keyof typeof days)[]) {
    const series = () => trend(demo.instruments[0], range, demo.asOf)
    expect(series().values).toHaveLength(days[range])
    expect(series()).toEqual(series())
    expect(new Set(series().labels).size).toBe(4)
  }
})

test('조회 실패 시 모의 계좌를 열지 않는다', async ({ page: p }) => {
  await p.goto('/tests/?error')
  await expect(p.getByRole('alert')).toBeVisible()
  await expect(p.locator('.trading')).toHaveCount(0)
})
for (const [width, height] of [
  [900, 620],
  [1200, 760],
  [1440, 900],
])
  for (const mode of ['light', 'dark'] as const) {
    test('UI-08·13 ' + width + ' ' + mode, async ({ page: p }) => {
      await p.setViewportSize({ width, height })
      await p.emulateMedia({ colorScheme: mode })
      await p.goto('/tests/')
      await p.locator('.summary').waitFor()
      if (mode === 'dark') await p.locator('.mode').click()
      await p.locator('.mode').click()
      await expect(p.locator('html')).toHaveAttribute('data-theme', mode)
      const contrast = await p.evaluate(() => {
        function luminance(name: string) {
          let hex = getComputedStyle(document.documentElement)
            .getPropertyValue('--' + name)
            .trim()
            .slice(1)
          if (hex.length === 3)
            hex = hex
              .split('')
              .map((c) => c + c)
              .join('')
          return [0.2126, 0.7152, 0.0722].reduce((value, weight, i) => {
            const v = parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255
            return value + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
          }, 0)
        }
        const ratios: number[] = []
        for (const [backgrounds, foregrounds] of [
          [
            ['surface', 'rail', 'selection'],
            ['ink', 'muted', 'rise', 'fall', 'accent'],
          ],
          [
            ['tab', 'sky', 'lilac'],
            ['accent', 'muted'],
          ],
          [['ask'], ['ink', 'fall']],
          [['bid'], ['ink', 'rise']],
          [['action-sky', 'action-lilac'], ['action-ink']],
        ])
          for (const bg of backgrounds)
            for (const fg of foregrounds) {
              const a = luminance(bg),
                b = luminance(fg)
              ratios.push((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05))
            }
        return Math.min(...ratios)
      })
      expect(contrast).toBeGreaterThanOrEqual(4.5)
      for (const title of ['대시보드', '주문', '차트', '잔고', '주문·체결']) {
        if (title === '차트') {
          await button(p, '새 탭').click()
          await button(p, '주식 거래').click()
          await stock(p, 'QQQ')
        }
        await menu(p, title)
        if (title === '주문') await quantity(p).fill('10')
        if (title === '차트') await button(p, '1년').click()
        if (title === '대시보드' || title === '차트') {
          const chart = p.getByRole('img')
          const svg = (await chart.locator('svg').boundingBox())!
          const labels = (await chart.locator('.row').boundingBox())!
          expect(svg.height).toBeGreaterThan(120)
          expect(svg.y + svg.height).toBeLessThan(labels.y)
          expect(labels.y + labels.height).toBeLessThan(height - 35)
        }
        const clipped = await p
          .locator(
            'body,header,nav,.trading:visible,main:visible,aside:visible,button:visible,.row:visible, .columns:visible, .summary b:visible, form:visible, .level:visible',
          )
          .evaluateAll((nodes) =>
            nodes
              .filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)
              .map((n) => n.className || n.tagName),
          )
        expect(clipped, title).toEqual([])
        await p.mouse.move(80, 40)
        const name = ({ 대시보드: 'dashboard', 주문: 'order', 차트: 'chart' } as Record<string, string>)[
          title
        ]
        if (
          process.env.FOMO_CAPTURE_DIR &&
          name &&
          width === 1200 &&
          !(mode === 'light' && title === '차트') &&
          !(mode === 'dark' && title === '주문')
        ) {
          await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/1200-' + mode + '-' + name + '.png' })
        }
        if (title === '주문' && width === 900) {
          for (const trigger of [preview(p), button(p, 'fomo 정보')]) {
            await trigger.click()
            const dialog = p.getByRole('dialog')
            await expect(dialog).toBeVisible()
            const box = (await dialog.boundingBox())!
            expect(box.width).toBeLessThan(width)
            expect(box.height).toBeLessThan(height)
            await p.keyboard.press('Escape')
          }
        }
      }
    })
  }
