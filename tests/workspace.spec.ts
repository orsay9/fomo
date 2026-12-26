import { expect, test, type Page } from '@playwright/test'
import { changeTrading, currentDraft, pages, startTrading, validate } from '../src/trading/model'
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
const snapshotCount = (p: Page) =>
  p.evaluate(() => {
    const commands: string[] = Reflect.get(window, 'commands')
    return commands.filter((name) => name === 'workspace_snapshot').length
  })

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
  await expect(p.getByRole('img', { name: /합성 일봉 차트/ })).toHaveAccessibleName(
    'KODEX 200 3개월 합성 일봉 차트',
  )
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
  await expect(p.getByRole('img', { name: /합성 일봉 차트/ })).toHaveAccessibleName('QQQ 1년 합성 일봉 차트')
  expect(await snapshotCount(p)).toBe(1)
  await button(p, '주식 거래 닫기').click()
  await expect(p.getByRole('img', { name: /합성 일봉 차트/ })).toBeVisible()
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

test('UI-16 지정가 버튼과 방향키는 입력한 가격에서 다음 유효 호가로 이동한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await menu(p, '주문')
  const price = p.getByRole('textbox', { name: '지정가, KRW' })
  for (const [input, up, down] of [
    ['72481', '72485', '72480'],
    ['72480', '72485', '72475'],
  ]) {
    for (const [label, key, expected] of [
      ['증가', 'ArrowUp', up],
      ['감소', 'ArrowDown', down],
    ]) {
      await price.fill(input)
      if (input === '72481') {
        await expect(price).toHaveAttribute('aria-invalid', 'true')
        await expect(preview(p)).toBeDisabled()
      }
      await button(p, '지정가 ' + label + ', KRW').click()
      await expect(price).toHaveValue(expected)
      await expect(preview(p)).toBeEnabled()
      await price.fill(input)
      await price.press(key)
      await expect(price).toHaveValue(expected)
    }
  }
  for (const input of ['', '0', '1e5', '5.5', '1000000000000']) {
    await price.fill(input)
    await price.press('ArrowUp')
    await expect(price).toHaveValue(input)
    await expect(preview(p)).toBeDisabled()
  }
  await price.fill('1')
  await price.press('ArrowDown')
  await expect(price).toHaveValue('1')
  await expect(preview(p)).toBeDisabled()
  await price.press('ArrowUp')
  await expect(price).toHaveValue('5')
  await price.press('ArrowDown')
  await expect(price).toHaveValue('5')
  await price.fill('999999999995')
  await price.press('ArrowUp')
  await expect(price).toHaveValue('999999999995')
})

test('UI-16 대시보드와 잔고에서 소수 환율을 보존한다', async ({ page: p }) => {
  await p.goto('/tests/?fractional-rate')
  const rate = p.getByText('1 USD = 1,400.50원')
  await expect(rate).toBeVisible()
  await expect(p.getByText('21,002,700원')).toBeVisible()
  await menu(p, '잔고')
  await expect(rate).toBeVisible()
  await expect(p.getByText('17,912,300원')).toBeVisible()
})

test('UI-17 수량 버튼과 방향키는 유효한 수량만 범위 안에서 증감한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await menu(p, '주문')
  const field = quantity(p)
  const increase = button(p, '수량 증가, 주')
  const decrease = button(p, '수량 감소, 주')
  for (const input of ['', '0', '-10', '1.5', '1e3', '1000000000000']) {
    await field.fill(input)
    for (const step of [
      () => increase.click(),
      () => decrease.click(),
      () => field.press('ArrowUp'),
      () => field.press('ArrowDown'),
    ]) {
      await step()
      await expect(field).toHaveValue(input)
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(p.getByRole('alert')).toContainText('수량')
      await expect(p.locator('.total')).toHaveText('—')
      await expect(preview(p)).toBeDisabled()
    }
  }
  await field.fill('10')
  await increase.click()
  await expect(field).toHaveValue('11')
  await field.press('ArrowDown')
  await expect(field).toHaveValue('10')
  await decrease.click()
  await expect(field).toHaveValue('9')
  await field.press('ArrowUp')
  await expect(field).toHaveValue('10')
  await expect(p.locator('.total')).toHaveText('724,800원')
  await expect(preview(p)).toBeEnabled()
  await field.fill('1')
  await decrease.click()
  await expect(field).toHaveValue('1')
  await field.fill('999999999999')
  await field.press('ArrowUp')
  await expect(field).toHaveValue('999999999999')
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
  const commands: string[] = await p.evaluate(() => Reflect.get(window, 'commands'))
  expect([...new Set(commands)].sort()).toEqual([
    'initial_display_mode',
    'market_chart',
    'market_watch',
    'workspace_restore',
    'workspace_save',
    'workspace_snapshot',
  ])
  expect(await snapshotCount(p)).toBe(1)
})

test('UI-12 모듈 등록과 메뉴 이벤트, 마지막 탭 닫기', async ({ page: p }) => {
  await p.goto('/tests/?counter')
  await button(p, '값 0').click()
  expect(await snapshotCount(p)).toBe(0)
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

test('합성 일봉의 길이와 날짜 축', async ({ page: p }) => {
  await p.goto('/tests/')
  await menu(p, '차트')
  for (const [name, count] of [
    ['1개월', 21],
    ['3개월', 62],
    ['6개월', 126],
    ['1년', 250],
  ] as const) {
    await button(p, name).click()
    const image = p.getByRole('img', { name: 'KODEX 200 ' + name + ' 합성 일봉 차트' })
    await expect(image).toHaveAttribute('aria-description', new RegExp('2026-12-23 · ' + count + '개 일봉$'))
    await expect(image.locator('canvas').first()).toBeAttached()
    await expect(p.locator('.candle-info')).toContainText('종가 72,480')
    await expect(p.locator('.candle-info')).toContainText('거래량')
  }
})

test('UI-15 계좌 조회 실패 시 거래 화면만 막고 설정과 새 탭을 허용한다', async ({ page: p }) => {
  await p.goto('/tests/?error')
  await expect(p.getByRole('alert')).toBeVisible()
  await expect(p.locator('.trading')).toHaveCount(0)
  await expect(button(p, '다시 시도')).toBeVisible()
  await action(p, 'settings')
  await expect(p.getByRole('dialog')).toContainText('증권사 연결')
  await p.keyboard.press('Escape')
  await action(p, 'new-tab')
  await button(p, '주식 거래').click()
  await expect(p.getByRole('alert')).toBeVisible()
  expect(await snapshotCount(p)).toBe(1)
})

test('UI-15 창에서 조회와 재시도를 공유하고 다른 모듈의 상태를 유지한다', async ({ page: p }) => {
  const respond = () => p.evaluate(() => window.dispatchEvent(new Event('respond')))
  await p.goto('/tests/?recover')
  await expect(p.getByRole('status')).toContainText('불러오는 중')
  await action(p, 'settings')
  await expect(p.getByRole('dialog')).toBeVisible()
  await p.keyboard.press('Escape')
  await button(p, '새 탭').click()
  await button(p, '주식 거래').click()
  await expect(p.getByRole('status')).toBeVisible()
  expect(await snapshotCount(p)).toBe(1)
  await respond()
  await expect(p.getByRole('alert')).toBeVisible()
  await button(p, '새 탭').click()
  await button(p, '카운터').click()
  await button(p, '값 0').click()
  await button(p, '작업 공간 주식 거래').click()
  await button(p, '다시 시도').click()
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(p.getByRole('status')).toBeVisible()
  expect(await snapshotCount(p)).toBe(2)
  await respond()
  await expect(p.locator('.summary')).toHaveCount(2)
  await expect(p.locator('.summary:visible')).toContainText('21,000,000원')
  await button(p, '작업 공간 카운터').click()
  await expect(button(p, '값 1')).toBeVisible()
  await button(p, '주식 거래 닫기').click()
  await button(p, '주식 거래 2 닫기').click()
  await button(p, '새 탭').click()
  await button(p, '주식 거래').click()
  await expect(p.locator('.summary')).toBeVisible()
  expect(await snapshotCount(p)).toBe(2)
})

test('UI-15 모드 조회 실패 시 저장된 선택 또는 시스템 자동 모드로 시작한다', async ({ page: p }) => {
  await p.emulateMedia({ colorScheme: 'dark' })
  await p.goto('/tests/?mode-error')
  await expect(p.locator('.summary')).toBeVisible()
  await expect(p.locator('.mode')).toHaveAttribute('title', /^시스템 자동/)
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark')
  await p.locator('.mode').click()
  await p.reload()
  await expect(p.locator('.mode')).toHaveAttribute('title', /^화이트/)
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'light')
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
          const chart = p.getByRole('img', { name: /합성 일봉 차트/ })
          const plot = (await chart.boundingBox())!
          const candles = (await chart.locator('tr').first().boundingBox())!
          const labels = (await chart.locator('tr').last().boundingBox())!
          expect(candles.height).toBeGreaterThan(120)
          expect(labels.height).toBeGreaterThan(12)
          expect(candles.y + candles.height).toBeLessThanOrEqual(labels.y + 1)
          expect(labels.y + labels.height).toBeLessThanOrEqual(plot.y + plot.height + 1)
          expect(plot.y + plot.height).toBeLessThan(height - 35)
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

const calls = (p: Page, name: string) =>
  p.evaluate((cmd) => {
    const calls: { command: string; args: Record<string, unknown> }[] = Reflect.get(window, 'calls')
    return calls.filter((call) => call.command === cmd).map((call) => call.args)
  }, name)

const tick = (p: Page, revision: number, price: string, sessionId = 'demo-s1') =>
  p.evaluate(
    ({ revision, price, sessionId }) =>
      Reflect.get(window, 'emit')('market-updated', {
        market: 'KOSPI',
        symbol: '069500',
        currency: 'KRW',
        price,
        change: '885',
        sessionId,
        revision,
        dataAt: '2026-12-23T15:20:01+09:00',
      }),
    { revision, price, sessionId },
  )

test('UI-06 호가가 비면 가격을 생성하지 않고 다시 조회한다', async ({ page: p }) => {
  await p.goto('/tests/?empty')
  await expect(p.getByText('호가가 없습니다.', { exact: false })).toBeVisible()
  await expect(p.locator('.level')).toHaveCount(0)
  await button(p, '다시 조회').click()
  await expect(p.locator('.level.ask')).toHaveCount(10)
  await expect(p.locator('.level.bid')).toHaveCount(10)
  expect(await snapshotCount(p)).toBe(2)
})

test('UI-06 지연과 오류를 구분하고 마지막 응답과 초안을 보존한다', async ({ page: p }) => {
  await p.clock.install()
  await p.goto('/tests/')
  await menu(p, '주문')
  await quantity(p).fill('12')
  await p.clock.runFor(7000)
  await expect(p.getByRole('alert')).toContainText('지연')
  await button(p, '다시 시도').click()
  await expect(p.getByRole('alert')).toHaveCount(0)
  await expect(quantity(p)).toHaveValue('12')
})

test('UI-07 탭별 수요 해제와 남은 탭의 종목·계좌 갱신', async ({ page: p }) => {
  await p.goto('/tests/')
  await expect(p.locator('.summary')).toBeVisible()
  const first = (await calls(p, 'market_watch'))[0].workspaceId
  await button(p, '새 탭').click()
  await button(p, '주식 거래').click()
  await expect(p.locator('.summary')).toHaveCount(2)
  await button(p, '주식 거래 닫기').click()
  await expect.poll(() => calls(p, 'market_unwatch')).toEqual([{ workspaceId: first }])
  await tick(p, 2, '72485')
  await expect(p.locator('.quote b')).toHaveText('72,485원')
  await p.evaluate(() =>
    Reflect.get(window, 'emit')('account-updated', {
      accountRef: 'demo-01',
      revision: 2,
      sessionId: 'demo-s1',
      dataAt: '2026-12-23T15:20:01+09:00',
      summary: { stocks: '17910200', cash: '3090400', total: '21000600' },
    }),
  )
  await expect(p.locator('.summary')).toContainText('21,000,600원')
  await expect(p.locator('footer')).toContainText('15:20:01')
  await button(p, '주식 거래 2 닫기').click()
  await expect.poll(async () => (await calls(p, 'market_unwatch')).length).toBe(2)
})

test('UI-18 중복·역순·다른 세션은 폐기하고 누락과 복귀는 한 번씩 재조회한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await menu(p, '주문')
  await quantity(p).fill('10')
  await tick(p, 2, '72485')
  await tick(p, 2, '72490')
  await tick(p, 1, '72495')
  await tick(p, 3, '72500', 'old')
  await expect(p.locator('.quote b')).toHaveText('72,485원')
  await expect(p.locator('.total')).toHaveText('724,800원')
  expect(await snapshotCount(p)).toBe(1)
  await p.evaluate(() => Reflect.get(window, 'setRevision')(5))
  await tick(p, 5, '72505')
  await expect(p.locator('.quote b')).toHaveText('72,480원')
  await tick(p, 6, '72490')
  await expect(p.locator('.quote b')).toHaveText('72,490원')
  await preview(p).click()
  await expect(p.getByRole('dialog')).toBeVisible()
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(quantity(p)).toHaveValue('10')
  expect(await snapshotCount(p)).toBe(3)
  expect((await calls(p, 'market_watch')).length).toBe(3)
})

test('UI-18 늦은 일봉은 마지막 선택을 덮어쓰지 않는다', async ({ page: p }) => {
  await p.goto('/tests/?late')
  await menu(p, '차트')
  await stock(p, 'QQQ')
  await expect(p.getByText('차트를 불러오는 중입니다.')).toBeVisible()
  await button(p, '1년').click()
  const graph = p.getByRole('img', { name: 'QQQ 1년 합성 일봉 차트' })
  await expect(graph).toBeVisible()
  await p.evaluate(() => window.dispatchEvent(new Event('finish-chart')))
  await expect(graph).toHaveAttribute('aria-description', /250개 일봉$/)
  await expect(graph.locator('canvas').first()).toBeAttached()
})

test('UI-10·19 두 탭의 조회 위치만 복원하고 초안과 미리보기는 폐기한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await menu(p, '주문')
  await quantity(p).fill('47')
  await button(p, '매도').click()
  await button(p, '새 탭').click()
  await button(p, '주식 거래').click()
  await stock(p, 'QQQ')
  await menu(p, '차트')
  await button(p, '1년').click()
  await button(p, '작업 공간 주식 거래').click()
  await preview(p).click()
  const writes = await calls(p, 'workspace_save')
  expect(writes.at(-1)?.tabs).toEqual([
    {
      moduleId: 'trading',
      title: '주식 거래',
      view: { market: 'KOSPI', symbol: '069500', range: '3m', page: 'dashboard' },
    },
    {
      moduleId: 'trading',
      title: '주식 거래 2',
      view: { market: 'NASDAQ', symbol: 'QQQ', range: '1y', page: 'chart' },
    },
  ])
  expect(JSON.stringify(writes)).not.toMatch(/draft|quantity|preview|accountRef|price|side/)
  await p.reload()
  await expect(p.locator('.tab')).toHaveCount(2)
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(button(p, '거래 메뉴 대시보드')).toHaveAttribute('aria-pressed', 'true')
  await menu(p, '주문')
  await expect(quantity(p)).toHaveValue('1')
  await expect(button(p, '매수')).toHaveAttribute('aria-pressed', 'true')
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(p.getByRole('img', { name: /합성 일봉 차트/ })).toHaveAccessibleName('QQQ 1년 합성 일봉 차트')
})

test('UI-19 미지원 버전과 저장 실패를 구별하고 셸을 유지한다', async ({ page: p }) => {
  for (const [scenario, message] of [
    ['newer', '최신 버전'],
    ['readonly', '저장 공간'],
  ]) {
    await p.goto('/tests/?' + scenario)
    await expect(p.getByRole('alert')).toContainText(message)
    await menu(p, '잔고')
    await expect(p.getByText('17,909,600원')).toBeVisible()
    await action(p, 'settings')
    await expect(p.getByRole('dialog')).toBeVisible()
    if (scenario === 'newer') expect(await calls(p, 'workspace_save')).toEqual([])
  }
})

test('UI-06 지연 후 재시도보다 늦은 최초 조회는 폐기한다', async ({ page: p }) => {
  await p.clock.install()
  await p.goto('/tests/?timeout')
  await expect(p.getByRole('status')).toContainText('불러오는 중')
  await p.clock.runFor(7000)
  await expect(p.getByRole('alert')).toContainText('지연')
  await button(p, '다시 시도').click()
  await expect(p.locator('.summary')).toContainText('21,000,000원')
  await p.evaluate(() => window.dispatchEvent(new Event('finish-first')))
  await p.clock.runFor(100)
  await expect(p.locator('.summary')).toContainText('21,000,000원')
  expect(await snapshotCount(p)).toBe(2)
})

test('UI-07 절전으로 타이머가 멈췄다가 재개되면 조회와 구독을 다시 구성한다', async ({ page: p }) => {
  await p.clock.install()
  await p.goto('/tests/')
  await menu(p, '주문')
  await quantity(p).fill('20')
  await preview(p).click()
  await expect(p.getByRole('dialog')).toBeVisible()
  const before = (await calls(p, 'market_watch')).length
  await p.clock.fastForward(60000)
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(quantity(p)).toHaveValue('20')
  await expect.poll(() => snapshotCount(p)).toBe(2)
  await expect.poll(async () => (await calls(p, 'market_watch')).length).toBe(before + 1)
})

test('UI-18 현재가 이벤트가 마지막 봉만 갱신하고 다음 주문의 시작 가격이 된다', async ({ page: p }) => {
  await p.goto('/tests/')
  const plot = p.getByRole('img', { name: /합성 일봉 차트/ })
  await expect(p.locator('.candle-info')).toContainText('종가 72,480')
  const canvas = await plot.locator('canvas').first().elementHandle()
  const before = await plot.screenshot()
  await tick(p, 2, '72485')
  await expect(p.locator('.candle-info')).toContainText('종가 72,485')
  await expect.poll(async () => (await plot.screenshot()).equals(before)).toBe(false)
  expect(await canvas!.evaluate((el) => el.isConnected)).toBe(true)
  expect(await calls(p, 'market_chart')).toHaveLength(1)
  await menu(p, '주문')
  const price = p.getByRole('textbox', { name: '지정가, KRW' })
  await expect(price).toHaveValue('72485')
  await tick(p, 3, '72490')
  await expect(p.locator('.quote b')).toHaveText('72,490원')
  await expect(price).toHaveValue('72485')
})

test('UI-20 일봉 커서와 거래량을 확인하고 앱의 스타일 정책을 지킨다', async ({ page: p }) => {
  await p.goto('/tests/')
  await menu(p, '잔고')
  await p.evaluate(() => {
    const violations: string[] = []
    Object.assign(window, { violations })
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective))
    const meta = document.createElement('meta')
    meta.httpEquiv = 'Content-Security-Policy'
    meta.content = "style-src 'self'"
    document.head.appendChild(meta)
  })
  await menu(p, '차트')
  const plot = p.getByRole('img', { name: /합성 일봉 차트/ })
  const info = p.locator('.candle-info')
  await expect(info.locator('b')).toHaveText(['71,530', '72,620', '71,320', '72,480', '6,369,245'])
  const date = info.locator('time')
  await expect(date).toHaveAttribute('datetime', '2026-12-23')
  // 62개 일봉과 오른쪽 여백 두 칸에서 마지막 두 거래일을 가리킨다.
  const pane = plot.locator('canvas').first()
  for (const width of [1200, 900, 1440]) {
    await p.setViewportSize({ width, height: 720 })
    await expect
      .poll(() => plot.evaluate((el) => Math.abs(el.clientWidth - el.querySelector('table')!.clientWidth)))
      .toBeLessThanOrEqual(1)
    for (const [index, day] of [
      [60, '2026-12-22'],
      [61, '2026-12-23'],
    ] as const) {
      await expect
        .poll(async () => {
          const box = (await pane.boundingBox())!
          const x = box.x + (box.width * (index + 0.5)) / 64
          await p.mouse.move(x - 1, box.y + 80)
          await p.mouse.move(x, box.y + 80)
          return date.getAttribute('datetime')
        })
        .toBe(day)
      if (index === 60)
        await expect(info.locator('b')).toHaveText(['71,250', '71,950', '71,040', '71,600', '4,591,747'])
    }
  }
  await p.mouse.move(5, 5)
  await expect(date).toHaveAttribute('datetime', '2026-12-23')
  expect(await p.evaluate(() => Reflect.get(window, 'violations'))).toEqual([])
  await p.locator('.chart-source button').click()
  await expect(p.getByRole('dialog')).toContainText('TradingView Lightweight Charts')
  await p.keyboard.press('Escape')
  await expect(p.getByRole('dialog')).toHaveCount(0)
})

test('UI-21 작은 창에 국내·미국 최우선 호가를 표시하고 지정가만 변경한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 900, height: 620 })
  await p.goto('/tests/')
  const asks = p.locator('.level.ask')
  const bids = p.locator('.level.bid')
  await expect(asks).toHaveCount(10)
  await expect(bids).toHaveCount(10)
  await expect(asks.last()).toBeInViewport({ ratio: 1 })
  await expect(bids.first()).toBeInViewport({ ratio: 1 })
  await expect(asks.last()).toHaveAccessibleName('매도 호가 72,485원, 잔량 836주')
  await expect(bids.first()).toHaveAccessibleName('매수 호가 72,480원, 잔량 1,058주')
  await expect(p.locator('.book-sum strong')).toHaveText(['59,050', '56,370'])
  await menu(p, '주문')
  await button(p, '매도').click()
  await quantity(p).fill('7')
  await asks.last().click()
  await expect(p.getByRole('textbox', { name: '지정가, KRW' })).toHaveValue('72485')
  await expect(button(p, '매도')).toHaveAttribute('aria-pressed', 'true')
  await expect(quantity(p)).toHaveValue('7')
  await stock(p, 'QQQ')
  await menu(p, '주문')
  await expect(asks).toHaveCount(10)
  await expect(bids).toHaveCount(10)
  await expect(asks.last()).toBeInViewport({ ratio: 1 })
  await expect(bids.first()).toBeInViewport({ ratio: 1 })
  await expect(asks.last()).toHaveAccessibleName('매도 호가 $540.01, 잔량 836주')
  await bids.nth(1).click()
  await expect(p.getByRole('textbox', { name: '지정가, USD' })).toHaveValue('539.99')
  await expect(button(p, '매수')).toHaveAttribute('aria-pressed', 'true')
  await expect(quantity(p)).toHaveValue('1')
})

test('UI-21 짧은 호가는 받은 잔량만 합산한다', async ({ page: p }) => {
  await p.goto('/tests/?shallow')
  await expect(p.locator('.level.ask')).toHaveCount(1)
  await expect(p.locator('.level.bid')).toHaveCount(2)
  await expect(p.locator('.book-sum strong')).toHaveText(['836', '3,322'])
})

test('UI-22 수동 새로고침은 창당 한 번 실행하고 완료 시 활성 탭의 일봉만 불러온다', async ({ page: p }) => {
  await p.goto('/tests/?manual')
  await menu(p, '주문')
  await quantity(p).fill('27')
  await button(p, '매도').click()
  await p.locator('.level.ask').last().click()
  await button(p, '새 탭').click()
  await button(p, '주식 거래').click()
  await stock(p, 'QQQ')
  await menu(p, '차트')
  await button(p, '1개월').click()
  await expect(p.getByRole('img', { name: 'QQQ 1개월 합성 일봉 차트' })).toBeVisible()
  const count = (await calls(p, 'market_chart')).length
  await button(p, '작업 공간 주식 거래').click()
  const refresh = button(p, '새로고침')
  await refresh.click()
  await expect(refresh).toBeDisabled()
  await refresh.evaluate((el) => (el as HTMLButtonElement).click())
  await expect(quantity(p)).toHaveValue('27')
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(refresh).toBeDisabled()
  await expect(p.getByRole('img', { name: 'QQQ 1개월 합성 일봉 차트' })).toBeVisible()
  await p.evaluate(() => window.dispatchEvent(new Event('finish-refresh')))
  await expect(refresh).toBeEnabled()
  await expect(p.locator('footer:visible')).toContainText('15:21:24')
  expect(await snapshotCount(p)).toBe(2)
  const newCalls = (await calls(p, 'market_chart')).slice(count)
  expect(newCalls).toEqual([{ market: 'NASDAQ', symbol: 'QQQ', interval: '1d', range: '1m', nextKey: null }])
  await button(p, '작업 공간 주식 거래').click()
  await expect(quantity(p)).toHaveValue('27')
  await expect(button(p, '매도')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.getByRole('textbox', { name: '지정가, KRW' })).toHaveValue('72485')
  expect(
    await p.evaluate(() => Reflect.get(window, 'commands').filter((s: string) => s.includes('order'))),
  ).toEqual([])
})

test('UI-22 계좌 갱신 실패 후 기존 시세와 초안으로 재시도한다', async ({ page: p }) => {
  await p.goto('/tests/?refresh-error')
  await menu(p, '주문')
  await quantity(p).fill('3')
  await button(p, '새로고침').click()
  await expect(p.getByRole('alert')).toContainText('모의 계좌를 불러올 수 없습니다.')
  await expect(quantity(p)).toHaveValue('3')
  await expect(p.locator('.level')).toHaveCount(20)
  await button(p, '다시 시도').click()
  await expect(p.getByRole('alert')).toHaveCount(0)
  await expect(quantity(p)).toHaveValue('3')
  expect(await snapshotCount(p)).toBe(3)
})

test('UI-22 차트 갱신 실패와 재시도 사이에도 마지막 차트를 유지한다', async ({ page: p }) => {
  await p.goto('/tests/?chart-error')
  const plot = p.getByRole('img', { name: /합성 일봉 차트/ })
  const canvas = await plot.locator('canvas').first().elementHandle()
  await button(p, '새로고침').click()
  await expect(p.getByRole('alert')).toContainText('차트를 불러올 수 없습니다.')
  await expect(plot).toBeVisible()
  await button(p, '다시 조회').click()
  await expect(p.getByRole('alert')).toHaveCount(0)
  await expect(button(p, '새로고침')).toBeEnabled()
  expect(await canvas!.evaluate((el) => el.isConnected)).toBe(true)
  expect(await calls(p, 'market_chart')).toHaveLength(3)
  expect(await snapshotCount(p)).toBe(2)
})
