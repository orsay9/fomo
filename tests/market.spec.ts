import { expect, test, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const queries = (p: Page, kind: string) =>
  p.evaluate(
    (k) =>
      Reflect.get(window, 'calls').flatMap((c: { args: { query?: { kind: string } } }) =>
        c.args.query?.kind === k ? [c.args.query] : [],
      ),
    kind,
  )
async function clock(p: Page) {
  const base = new Date('2026-12-27T03:00:00.123Z')
  await p.clock.install({ time: base })
  await p.clock.pauseAt(new Date(+base + 5000))
}
async function connect(p: Page, mode = 'read') {
  await p.goto('/tests/?token-' + mode)
  await expect(p.locator('.live-identity .price strong')).toHaveText('82,600원')
  await expect(p.locator('.plot')).toBeVisible()
  await expect.poll(() => queries(p, 'list')).toHaveLength(5)
}
async function snap(p: Page, file: string) {
  const dir = process.env.FOMO_CAPTURE_DIR
  if (dir) await p.screenshot({ path: dir + '/' + file + '.png', animations: 'disabled' })
}

test('UI-40 거래소별 저장과 재시작, 수동 동기화 실패 후 이전 목록을 검색한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1320, height: 840 })
  await connect(p, 'list-error')
  await button(p, '종목 데이터').click()
  await expect(p.locator('.market-group')).toHaveCount(2)
  await expect(p.locator('.market-line b')).toHaveCount(5)
  await snap(p, 'instrument-data')
  await button(p, '미국 종목 갱신').click()
  await expect(p.getByRole('dialog')).toContainText('NASDAQ 갱신 실패')
  expect((await queries(p, 'list')).slice(5).map((q: { market: string }) => q.market)).toEqual([
    'NYSE',
    'NASDAQ',
    'AMEX',
  ])
  await p.keyboard.press('Escape')
  const field = p.getByRole('combobox')
  await field.fill('sAmple')
  await expect(p.getByRole('option')).toHaveCount(2)
  await snap(p, 'live-search')
  await p.getByRole('option').filter({ hasText: 'AMEX' }).click()
  await expect(p.locator('.stock-tab.chosen')).toHaveText('SAMPLE')
  await expect(p.locator('.price')).toContainText('시세 없음')
  await field.fill('나스닥예')
  await field.press('Enter')
  await expect(p.locator('.stock-tab.chosen')).toHaveText('나스닥 예시')
  await expect.poll(() => p.evaluate(() => sessionStorage.getItem('tabs'))).toContain('NASDAQ:SAMPLE')
  await p.reload()
  await expect(p.locator('.stock-tab.chosen')).toHaveText('나스닥 예시')
  expect(await queries(p, 'list')).toHaveLength(0)
  const before = await queries(p, 'prices')
  await field.fill('brk.b')
  await expect(p.getByRole('option')).toHaveCount(1)
  expect(await queries(p, 'prices')).toEqual(before)
  await field.press('Enter')
  await expect(p.locator('.stock-tab.chosen')).toHaveText('버크셔 해서웨이 B')
  await expect(p.locator('.stock-tab')).toHaveCount(5)
  await field.fill('테스트반도체')
  await field.press('Enter')
  await expect(p.locator('.stock-tab.chosen')).toHaveText('테스트 반도체')
})

test('UI-40 24시간 경과 시 보이는 창에서만 목록을 갱신한다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'daily')
  await button(p, '홈').click()
  await p.clock.fastForward(86399000)
  expect(await queries(p, 'list')).toHaveLength(5)
  await hidden(p, true)
  await p.clock.fastForward(2000)
  expect(await queries(p, 'list')).toHaveLength(5)
  await hidden(p, false)
  await expect.poll(() => queries(p, 'list')).toHaveLength(10)
  expect(await queries(p, 'prices')).toHaveLength(1)
})

test('UI-41 거래소별 시세와 호가·일봉, 탐색한 과거 페이지를 재사용한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1320, height: 840 })
  await connect(p)
  await expect(p.locator('.level.ask')).toHaveCount(10)
  await expect(p.locator('.level.bid')).toHaveCount(10)
  await expect(p.locator('.price')).toContainText('+1.35%')
  await expect(p.locator('.plot')).toHaveAttribute('aria-description', /100개 일봉/)
  await expect(p.locator('.ticket')).toHaveCount(0)
  await snap(p, 'live-stock')
  await button(p, '갱신 주기 안내').click()
  await expect(p.locator('.poll-help')).toBeVisible()
  await expect(p.locator('.poll-help')).toContainText('60초')
  await snap(p, 'poll-help')
  await p.keyboard.press('Escape')
  await button(p, '새로고침').click()
  await expect.poll(() => queries(p, 'book')).toHaveLength(2)
  expect(await queries(p, 'chart')).toHaveLength(1)
  await button(p, '1년').click()
  await expect.poll(() => queries(p, 'chart')).toHaveLength(2)
  expect((await queries(p, 'chart'))[1].nextKey).toBe('past')
  await button(p, 'QQQ').click()
  await expect(p.locator('.live-identity .price')).toContainText('$540.1234')
  await expect(p.locator('.live-identity .price')).toContainText('−0.63%')
  await expect(p.locator('.book-empty')).toContainText('표시할 호가가 없어요')
  await expect(p.locator('.plot')).toBeVisible()
  await snap(p, 'live-no-book')
  await button(p, '삼성전자').click()
  await expect(p.locator('.plot')).toBeVisible()
  expect(await queries(p, 'chart')).toHaveLength(3)
  await button(p, '삼성전자 탭 닫기').click()
  await p.getByRole('combobox').fill('005930')
  await p.getByRole('combobox').press('Enter')
  await expect.poll(() => queries(p, 'chart')).toHaveLength(4)
})

test('UI-41 시간외 종가는 일반 빈 호가와 안내를 구분한다', async ({ page: p }) => {
  await connect(p, 'closed')
  await expect(p.locator('.book-empty')).toContainText('시간외 종가')
  await expect(p.locator('footer [role=alert]')).toHaveCount(0)
})

async function hidden(p: Page, hidden: boolean) {
  await p.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}
test('UI-42 활성 탭과 작업 공간만 갱신하고 완료된 시점부터 시간을 센다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'market-delay')
  const timer = p.getByRole('timer')
  await expect(timer).toHaveText('10s')
  await p.clock.fastForward(10000)
  await expect(timer).toHaveText('갱신 중')
  await expect(p.locator('.price strong')).toHaveText('82,600원')
  await p.clock.fastForward(21000)
  expect(await queries(p, 'prices')).toHaveLength(2)
  await p.evaluate(() => window.dispatchEvent(new Event('finish-market')))
  await expect(timer).toHaveText('10s')
  await p.clock.fastForward(9000)
  await expect(timer).toHaveText('1s')
  await p.clock.fastForward(1000)
  await expect.poll(() => queries(p, 'prices')).toHaveLength(3)
  await hidden(p, true)
  await p.clock.fastForward(30000)
  expect(await queries(p, 'prices')).toHaveLength(3)
  await hidden(p, false)
  await expect.poll(() => queries(p, 'prices')).toHaveLength(4)
  await button(p, '새 작업 공간').click()
  await expect(button(p, '홈')).toHaveAttribute('aria-pressed', 'true')
  await p.clock.fastForward(30000)
  expect(await queries(p, 'prices')).toHaveLength(4)
  await button(p, '작업 공간 주식 거래').click()
  await expect.poll(() => queries(p, 'prices')).toHaveLength(5)
  await expect(timer).toHaveText('10s')
  expect(await queries(p, 'chart')).toHaveLength(1)
  await button(p, '보유 자산').click()
  await expect(timer).toHaveText('60s')
  await p.clock.fastForward(60000)
  expect(await queries(p, 'prices')).toHaveLength(5)
  await button(p, '관심 종목').click()
  await expect(p.locator('.watch-row button:not(.favorite)[data-id="005930"]')).toContainText('82,600원')
  expect((await queries(p, 'prices')).at(-1).instruments.length).toBeGreaterThan(1)
  await snap(p, 'live-watch')
  await p.clock.fastForward(10000)
  await expect.poll(() => queries(p, 'prices')).toHaveLength(7)
  expect(await queries(p, 'book')).toHaveLength(5)
  expect(await queries(p, 'chart')).toHaveLength(1)
})

test('UI-42 재진입 중 먼저 캐시를 표시하고 늦게 도착한 결과를 격리한다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'market-delay')
  await button(p, '홈').click()
  await p.clock.fastForward(60000)
  await button(p, '삼성전자').click()
  await expect(p.getByRole('timer')).toHaveText('갱신 중')
  await expect(p.locator('.price strong')).toHaveText('82,600원')
  await button(p, 'QQQ').click()
  await expect(p.locator('.price strong')).toHaveText('$540.1234')
  await p.evaluate(() => window.dispatchEvent(new Event('finish-market')))
  await p.clock.fastForward(5000)
  await expect(p.locator('.price strong')).toHaveText('$540.1234')
  await expect(p.getByRole('timer')).toHaveText('5s')
})

test('UI-42 시세 제한 시 즉시 재시도 없이 다음 갱신에서 정상화한다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'market-error')
  await p.clock.fastForward(10000)
  await expect(p.locator('footer [role=alert]')).toContainText('현재가 조회 실패')
  await expect(p.locator('.price strong')).toHaveText('82,600원')
  await p.clock.fastForward(9999)
  expect(await queries(p, 'prices')).toHaveLength(2)
  await p.clock.fastForward(1)
  await expect(p.locator('footer [role=alert]')).toHaveCount(0)
  expect(await queries(p, 'prices')).toHaveLength(3)
  expect(await queries(p, 'chart')).toHaveLength(1)
})

test('M2-6 1만 5천 건 검색과 중복 포함 101종목 요청 분할, 누락 위치 유지', async ({ page: p }) => {
  await connect(p)
  await button(p, '홈').click()
  const result = await p.evaluate(() => Reflect.get(window, 'testBatches')())
  expect(result).toEqual({ length: 101, missing: null, last: '540.1234', best: 'S14999', limit: 12 })
  expect(
    (await queries(p, 'prices')).slice(-2).map((q: { instruments: unknown[] }) => q.instruments.length),
  ).toEqual([100, 1])
})

test('UI-41 보유 자산을 먼저 열지 않아도 대표 환율을 조회하고 고시환율로 환산한다', async ({ page: p }) => {
  await connect(p, 'fallback')
  await button(p, '관심 종목').click()
  await expect(p.locator('.exchange-rates')).toContainText('1,400.50원')
  await expect(p.locator('.exchange-rates')).toContainText('고시환율 기준')
  await button(p, '원화환산').click()
  const amount = Math.round(540.1234 * 1400.50123).toLocaleString('ko-KR') + '원'
  await expect(p.locator('.watch-row button:not(.favorite)[data-id="QQQ"]')).toContainText(amount)
  await p.locator('.watch-row button:not(.favorite)[data-id="QQQ"]').click()
  await expect(p.locator('.live-identity .exchange-rates')).toContainText('1,400.50원')
  expect(await p.evaluate(() => Reflect.get(window, 'commands').includes('account_snapshot'))).toBe(false)
})

test('UI-41 일봉의 왼쪽 끝으로 이동할 때 한 번만 과거 데이터를 연결한다', async ({ page: p }) => {
  await connect(p)
  const plot = p.locator('.plot')
  const box = (await plot.boundingBox())!
  const drag = async () => {
    await p.mouse.move(box.x + 35, box.y + 90)
    await p.mouse.down()
    await p.mouse.move(box.x + box.width - 90, box.y + 90, { steps: 18 })
    await p.mouse.up()
  }
  await drag()
  await expect.poll(() => queries(p, 'chart')).toHaveLength(2)
  await expect(plot).not.toHaveAttribute('aria-description', / 100개 일봉/)
  await drag()
  expect(await queries(p, 'chart')).toHaveLength(2)
})

test('UI-41 호가 전송 오류 시 지난 잔량을 지우고 수동 재조회에서 복구한다', async ({ page: p }) => {
  await connect(p, 'depth-error')
  await button(p, '새로고침').click()
  await expect(p.locator('.book-empty')).toContainText('받지 못했어요')
  await expect(p.locator('.level')).toHaveCount(0)
  await expect(p.locator('.price strong')).toHaveText('82,600원')
  await button(p, '다시 시도').click()
  await expect(p.locator('.level')).toHaveCount(20)
  await expect(p.locator('footer [role=alert]')).toHaveCount(0)
  expect(await queries(p, 'chart')).toHaveLength(1)
})

test('M2-6 토큰이 만료되면 시세와 일봉을 제거하고 재연결 시 다시 조회한다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'expiry')
  await p.clock.fastForward(5100)
  await expect(p.locator('.live-desk')).toHaveCount(0)
  await expect(p.locator('.price')).toHaveCount(0)
  await p.clock.fastForward(20000)
  expect(await queries(p, 'prices')).toHaveLength(1)
  await button(p, '인증 열기').click()
  await button(p, '조회 연결').click()
  await expect(p.locator('.live-desk')).toBeVisible()
  await expect.poll(() => queries(p, 'chart')).toHaveLength(2)
  expect(await queries(p, 'prices')).toHaveLength(2)
})

test('M2-6 두 창의 시간과 현재 화면은 독립적이고 다른 창을 닫아도 계속 조회한다', async ({
  page: p,
  context,
}) => {
  const other = await context.newPage()
  await Promise.all([clock(p), clock(other)])
  await Promise.all([connect(p), connect(other)])
  await button(other, 'QQQ').click()
  await expect(other.locator('.price strong')).toHaveText('$540.1234')
  await button(p, '홈').click()
  await Promise.all([p.clock.fastForward(11000), other.clock.fastForward(11000)])
  expect(await queries(p, 'book')).toHaveLength(1)
  expect((await queries(other, 'book')).map((q: { id: { symbol: string } }) => q.id.symbol)).toEqual([
    '005930',
    'QQQ',
    'QQQ',
  ])
  await p.close()
  await other.clock.fastForward(10000)
  await expect.poll(() => queries(other, 'book')).toHaveLength(4)
  expect(await queries(other, 'chart')).toHaveLength(2)
  await other.close()
})

test('UI-41 최소 창·다크 모드에서 호가와 조회 도구가 겹치거나 잘리지 않는다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await p.emulateMedia({ colorScheme: 'dark' })
  await connect(p)
  for (const name of ['삼성전자', 'QQQ']) {
    await button(p, name).click()
    await expect(p.locator('.live-desk .plot')).toBeVisible()
    await expect(p.locator('.refresh-countdown')).toContainText('s')
    const clipped = await p
      .locator(
        '.market-facts,.book,.live-identity,.instrument-summary,.live-identity .metrics,.live-desk,.trading-tools,.live-identity .exchange-rates',
      )
      .evaluateAll((nodes) =>
        nodes
          .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
          .map((el) => el.className),
      )
    expect(clipped).toEqual([])
  }
  await button(p, '종목 데이터').click()
  await expect(p.getByRole('dialog')).toBeInViewport({ ratio: 1 })
})
