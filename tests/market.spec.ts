import { readFileSync } from 'node:fs'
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
async function panChart(p: Page, from: number, to: number, y: number) {
  const frame = () => p.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  await p.mouse.move(from, y)
  await p.mouse.down()
  await frame()
  // WebKit이 드래그 시작과 마지막 이동을 한 프레임으로 합치지 않도록 한다.
  const delta = to - from
  for (const step of [16 * Math.sign(delta), delta / 4, delta / 2, (3 * delta) / 4, delta]) {
    await p.mouse.move(from + step, y)
    await frame()
  }
  await frame()
  await p.mouse.up()
  await frame()
  await frame()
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

test('UI-40 최초 실패는 단계적으로 재시도하고 숨김·조회 제한 중 중복 요청을 막는다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'list-retry')
  const requests = async () =>
    (await queries(p, 'list')).filter((q: { market: string }) => q.market === 'NASDAQ')
  await button(p, '종목 데이터').click()
  await expect(p.getByRole('alert')).toContainText('NASDAQ')
  await p.clock.fastForward(9999)
  expect(await requests()).toHaveLength(1)
  await p.clock.fastForward(1)
  await expect.poll(requests).toHaveLength(2)
  await button(p, '미국 종목 갱신').click()
  expect(await requests()).toHaveLength(2)
  await p.clock.fastForward(19999)
  expect(await requests()).toHaveLength(2)
  await hidden(p, true)
  await p.clock.fastForward(20000)
  expect(await requests()).toHaveLength(2)
  await hidden(p, false)
  await expect.poll(requests).toHaveLength(3)
  await expect(p.getByRole('alert')).toHaveCount(0)
  await p.clock.fastForward(300000)
  expect(await requests()).toHaveLength(3)
})

test('UI-40 세션 변경 후 수동 갱신 잠금을 풀고 뒤늦은 실패를 무시한다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'list-session')
  await button(p, '종목 데이터').click()
  const refresh = button(p, '미국 종목 갱신')
  await refresh.click()
  await expect(refresh).toBeDisabled()
  await p.evaluate(() => Reflect.get(window, 'renewSession')())
  await expect(refresh).toBeEnabled()
  await refresh.click()
  await expect(refresh).toBeEnabled()
  await p.evaluate(() => window.dispatchEvent(new Event('release-list')))
  await p.clock.fastForward(20000)
  await expect(p.getByRole('dialog').getByRole('alert')).toHaveCount(0)
  expect(await queries(p, 'list')).toHaveLength(11)
})

test('UI-46 목록이 비어도 거래소·코드와 그룹을 유지하고 관심 해제를 저장한다', async ({ page: p }) => {
  await clock(p)
  await p.addInitScript(() => {
    if (!localStorage.getItem('test-user-db'))
      localStorage.setItem(
        'fomo.watch.v1',
        JSON.stringify({
          favorites: ['NASDAQ:QQQ', 'KOSPI:005930'],
          groups: [{ id: 'g', name: '지수', members: ['NASDAQ:QQQ'] }],
        }),
      )
  })
  await connect(p, 'list-offline')
  await button(p, '관심 종목').click()
  const watch = p.locator('.watch-row[data-stock]')
  await expect(watch).toHaveCount(2)
  await expect(watch.first()).toContainText('지수')
  await expect(watch.first()).toContainText('NASDAQ')
  await expect(watch.first()).toContainText('QQQ')
  await expect(watch.first().locator('button:not(.favorite)[data-id]')).toBeDisabled()
  await expect(watch.first()).toContainText('—')
  await watch.first().locator('.favorite').click()
  await button(p, '관심 해제').click()
  await expect(watch).toHaveCount(1)
  await p.reload()
  await expect(watch).toHaveCount(1)
  await expect(watch).toContainText('005930')
  await expect(p.locator('.group-tabs')).toContainText('지수 0')
})

test('UI-46 일부 거래소가 복귀하면 같은 위치에 종목명과 시세를 채운다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'list-retry')
  await button(p, '관심 종목').click()
  const rows = p.locator('.watch-row[data-stock]')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(1)).toHaveAttribute('data-stock', 'NASDAQ:QQQ')
  await expect(rows.nth(1)).toContainText('—')
  await p.clock.fastForward(10000)
  await p.clock.fastForward(20000)
  await expect(rows.nth(1).locator('.watch-name')).toContainText('QQQ')
  await expect(rows.nth(1)).not.toContainText('Invesco')
  await expect(rows.nth(1)).toContainText('$540.12')
  await expect(rows).toHaveCount(3)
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
  const period = (name: string) => p.locator('.poll-help dt', { hasText: name }).locator('+ dd')
  await expect(period('현재가 · 호가 · 종목 상세')).toHaveText('10초')
  await expect(period('관심 종목 현재가')).toHaveText('60초')
  await expect(p.locator('.poll-help')).toContainText('5분')
  await snap(p, 'poll-help')
  await p.keyboard.press('Escape')
  await button(p, '새로고침').click()
  await expect.poll(() => queries(p, 'book')).toHaveLength(2)
  expect(await queries(p, 'chart')).toHaveLength(2)
  await button(p, '1년').click()
  await expect.poll(() => queries(p, 'chart')).toHaveLength(3)
  expect((await queries(p, 'chart'))[2].nextKey).toBe('past')
  await button(p, 'QQQ').click()
  await expect(p.locator('.live-identity .price strong')).toHaveText('$540.12')
  await expect(p.locator('.live-identity .price')).toContainText('−0.63%')
  await expect(p.locator('.book-empty')).toContainText('표시할 호가가 없어요')
  await expect(p.locator('.plot')).toBeVisible()
  await snap(p, 'live-no-book')
  await button(p, '삼성전자').click()
  await expect(p.locator('.plot')).toBeVisible()
  expect(await queries(p, 'chart')).toHaveLength(4)
  await button(p, '삼성전자 탭 닫기').click()
  await p.getByRole('combobox').fill('005930')
  await p.getByRole('combobox').press('Enter')
  await expect.poll(() => queries(p, 'chart')).toHaveLength(5)
})

test('UI-41 수동 갱신은 같은 날의 가격과 거래량을 정정하고 다음 날은 추가한다', async ({ page: p }) => {
  await connect(p, 'chart-update')
  const info = p.locator('.candle-info')
  await button(p, '새로고침').click()
  await expect(info.locator('b')).toHaveText(['81,700', '85,000', '80,500', '83,900', '19,000,000'])
  await expect(p.locator('.plot')).toHaveAttribute('aria-description', /12-23 · 100개/)
  await p.evaluate(() => Reflect.get(window, 'menu')('refresh'))
  await expect(p.locator('.plot')).toHaveAttribute('aria-description', /12-24 · 101개/)
  expect((await queries(p, 'chart')).map((q: { nextKey: string | null }) => q.nextKey)).toEqual([
    null,
    null,
    null,
  ])
})

test('UI-41 빈 일봉 다음에도 최신 페이지를 다시 받는다', async ({ page: p }) => {
  await p.goto('/tests/?token-chart-empty')
  await expect(p.getByText('표시할 일봉이 없습니다.')).toBeVisible()
  await button(p, '새로고침').click()
  await expect(p.locator('.plot')).toBeVisible()
  expect(await queries(p, 'chart')).toHaveLength(2)
})

test('UI-42 일봉의 중복 요청과 이전 세션의 지연 응답을 차단한다', async ({ page: p }) => {
  await connect(p, 'chart-late')
  await button(p, '새로고침').click()
  await button(p, '새로고침').click()
  expect(await queries(p, 'chart')).toHaveLength(2)
  await p.evaluate(() => Reflect.get(window, 'renewSession')())
  await expect(p.locator('.plot')).toHaveAttribute('aria-description', /12-24 · 101개/)
  await p.evaluate(() => window.dispatchEvent(new Event('release-chart')))
  await expect(p.locator('.candle-info')).toContainText('84,000')
  expect(await queries(p, 'chart')).toHaveLength(3)
})

test('UI-54 복귀 시 5분 경계와 보이는 창의 긴 잠자기를 구분한다', async ({ page: p }) => {
  await clock(p)
  await connect(p)
  for (const ms of [299999, 300000]) {
    await hidden(p, true)
    await p.clock.fastForward(ms)
    expect(await queries(p, 'chart')).toHaveLength(1)
    await hidden(p, false)
  }
  await expect.poll(() => queries(p, 'chart')).toHaveLength(2)
  await p.clock.fastForward(300001)
  await expect.poll(() => queries(p, 'chart')).toHaveLength(3)
  await p.clock.fastForward(10000)
  expect(await queries(p, 'chart')).toHaveLength(3)
})

for (const [name, boundary] of [
  ['삼성전자', '2026-12-27T15:00:00Z'],
  ['QQQ', '2026-12-28T05:00:00Z'],
  ['QQQ', '2027-07-06T13:30:00Z'],
  ['삼성전자', '2026-12-28T00:00:00Z'],
]) {
  test('UI-42 거래소 현지 날짜와 개장 기준 시각에 한 번만 조회 ' + boundary, async ({ page: p }) => {
    const at = Date.parse(boundary)
    await p.clock.install({ time: at - 30000 })
    await p.clock.pauseAt(at - 15000)
    await connect(p)
    await button(p, name).click()
    await expect(p.locator('.plot')).toBeVisible()
    const count = (await queries(p, 'chart')).length
    await p.clock.fastForward(10000)
    expect(await queries(p, 'chart')).toHaveLength(count)
    await p.clock.fastForward(10000)
    await expect.poll(() => queries(p, 'chart')).toHaveLength(count + 1)
    await p.clock.fastForward(10000)
    expect(await queries(p, 'chart')).toHaveLength(count + 1)
  })
}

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
test('UI-54 숨긴 창은 조회를 멈추고 복귀할 때 세션과 차트를 재사용한다', async ({ page: p }) => {
  await clock(p)
  await connect(p)
  const dock = (hidden: boolean) =>
    p.evaluate((value) => Reflect.get(window, 'emit')('workspace-hidden', value), hidden)
  await dock(true)
  await p.clock.fastForward(30000)
  expect(await queries(p, 'prices')).toHaveLength(1)
  await hidden(p, true)
  await dock(false)
  await p.clock.fastForward(20000)
  expect(await queries(p, 'prices')).toHaveLength(1)
  await hidden(p, false)
  await expect.poll(() => queries(p, 'prices')).toHaveLength(2)
  await expect(p.getByRole('timer')).toHaveText('10s')
  await dock(true)
  await dock(false)
  await expect.poll(() => queries(p, 'prices')).toHaveLength(3)
  expect(await queries(p, 'chart')).toHaveLength(1)
  expect(await p.evaluate(() => Reflect.get(window, 'connectionAttempts')())).toBe(1)
})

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
  await expect(p.locator('.watch-row button:not(.favorite)[data-id="KOSPI:005930"]')).toContainText(
    '82,600원',
  )
  expect((await queries(p, 'prices')).at(-1).instruments.length).toBeGreaterThan(1)
  await expect(timer).toHaveText('60s')
  await expect(timer.locator('circle').last()).toHaveAttribute('stroke-dasharray', '60 60')
  await snap(p, 'live-watch')
  await p.clock.fastForward(59000)
  await expect(timer).toHaveText('1s')
  expect(await queries(p, 'prices')).toHaveLength(6)
  await p.clock.fastForward(1000)
  await expect.poll(() => queries(p, 'prices')).toHaveLength(7)
  await expect(timer).toHaveText('60s')
  expect(await queries(p, 'book')).toHaveLength(5)
  expect(await queries(p, 'chart')).toHaveLength(1)
  await p.clock.fastForward(10000)
  await button(p, '새로고침').click()
  await expect.poll(() => queries(p, 'prices')).toHaveLength(8)
  await expect(timer).toHaveText('60s')
  await button(p, '삼성전자').click()
  await expect(timer).toHaveText('10s')
  await p.clock.fastForward(10000)
  await expect.poll(() => queries(p, 'prices')).toHaveLength(10)
  expect(await queries(p, 'book')).toHaveLength(7)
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
  await expect(p.locator('.price strong')).toHaveText('$540.12')
  await p.evaluate(() => window.dispatchEvent(new Event('finish-market')))
  await p.clock.fastForward(5000)
  await expect(p.locator('.price strong')).toHaveText('$540.12')
  await expect(p.getByRole('timer')).toHaveText('5s')
})

test('UI-42 시세 제한 시 즉시 재시도 없이 다음 갱신에서 정상화한다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'market-error')
  await p.clock.fastForward(10000)
  await expect(p.locator('footer [role=alert]')).toContainText('현재가 조회 실패')
  await expect(p.locator('.price strong')).toHaveText('82,600원')
  await expect(p.locator('.price .read-failure')).toContainText('이전 값 · 12:00:05')
  await expect(p.locator('.metrics')).toHaveAttribute('title', /12:00:15/)
  await expect(p.locator('.refresh small')).toContainText('12:00:05')
  await p.clock.fastForward(9999)
  expect(await queries(p, 'prices')).toHaveLength(2)
  await p.clock.fastForward(1)
  await expect(p.locator('footer [role=alert]')).toHaveCount(0)
  await expect(p.locator('.read-failure')).toHaveCount(0)
  await expect(p.locator('.refresh small')).toContainText('12:00:25')
  expect(await queries(p, 'prices')).toHaveLength(3)
  expect(await queries(p, 'chart')).toHaveLength(1)
})

for (const part of ['market_rates', 'detail']) {
  test('UI-42 보조 정보 지연 중에도 현재가와 호가를 먼저 반영한다 ' + part, async ({ page: p }) => {
    await clock(p)
    await connect(p, 'latency')
    await button(p, 'QQQ').click()
    const delayed = p.locator(part === 'detail' ? '.metrics' : '.live-rates')
    await expect(delayed).toHaveAttribute('title', /12:00:05/)
    await p.evaluate((part) => {
      Reflect.set(window, 'latencyProbe', async (kind: string) => {
        if (kind === part)
          await new Promise((done) => window.addEventListener('release-aux', done, { once: true }))
        if (kind === 'prices') return [{ price: '560.5', change: '1', rate: '0.001' }]
        if (kind === 'book')
          return { levels: [{ price: '560.5', quantity: '123', side: 'BID' }], closing: false }
      })
    }, part)
    await p.clock.fastForward(10000)
    await expect(p.locator('.price strong')).toHaveText('$560.50')
    await expect(p.locator('.level.bid')).toContainText('123')
    await expect(p.locator('.refresh small')).toContainText('12:00:15')
    await expect(delayed).toHaveAttribute('title', /12:00:05/)
    await expect(p.getByRole('timer')).toHaveText('갱신 중')
    await p.clock.fastForward(20000)
    expect(await queries(p, 'prices')).toHaveLength(3)
    await p.evaluate(() => window.dispatchEvent(new Event('release-aux')))
    await expect(delayed).toHaveAttribute('title', /12:00:35/)
    await expect(p.getByRole('timer')).toHaveText('10s')
  })
}

test('UI-42 지연 응답은 숨김과 세션 교체 후 새 시세에 섞이지 않는다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'latency')
  await p.evaluate(() => {
    let pending = true
    Reflect.set(window, 'latencyProbe', async (kind: string) => {
      if (kind !== 'book' || !pending) return
      pending = false
      await new Promise((done) => window.addEventListener('release-book', done, { once: true }))
      throw new Error('old request')
    })
  })
  await p.clock.fastForward(10000)
  await expect(p.locator('.refresh small')).toContainText('12:00:15')
  await hidden(p, true)
  await p.clock.fastForward(20000)
  expect(await queries(p, 'prices')).toHaveLength(2)
  await p.evaluate(() => Reflect.get(window, 'renewSession')())
  await hidden(p, false)
  await expect(p.locator('.refresh small')).toContainText('12:00:35')
  await p.evaluate(() => window.dispatchEvent(new Event('release-book')))
  await p.clock.fastForward(1000)
  await expect(p.locator('.level')).toHaveCount(20)
  await expect(p.locator('footer [role=alert]')).toHaveCount(0)
  await expect(p.getByRole('timer')).toHaveText('9s')
})

test('UI-42 환율만 실패하면 공유한 환율 시각을 유지하고 현재가 시각은 갱신한다', async ({ page: p }) => {
  await clock(p)
  await p.setViewportSize({ width: 1180, height: 740 })
  await connect(p, 'rates-error')
  await button(p, 'QQQ').click()
  const rates = p.locator('.live-rates')
  await expect(rates).toContainText('1,400.50원')
  const normal = await p.locator('.refresh small').evaluate((e) => getComputedStyle(e).color)
  await p.clock.fastForward(10000)
  await expect(rates).toContainText('환율 조회 실패 · 이전 값 · 12:00:01')
  await expect(rates).toContainText('1,400.50원')
  await expect(p.locator('.refresh small')).toContainText('12:00:15')
  await expect(p.locator('.refresh small')).toHaveCSS('color', normal)
  await expect(p.locator('.read-failure')).toHaveCount(1)
  await expect(p.locator('.book-empty')).toContainText('표시할 호가가 없어요')
  expect(await rates.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  await snap(p, 'live-rates-error')
  await p.clock.fastForward(10000)
  await expect(p.locator('.read-failure')).toHaveCount(0)
  await expect(rates).toHaveAttribute('title', /12:00:21/)
  await expect(p.getByRole('timer')).toHaveText('10s')
})

test('UI-42 종목 상세만 실패하면 해당 영역에 직전 시각을 표시한다', async ({ page: p }) => {
  await clock(p)
  await connect(p, 'detail-error')
  await p.clock.fastForward(10000)
  await expect(p.locator('.metrics')).toContainText('종목 상세 조회 실패 · 이전 값 · 12:00:05')
  await expect(p.locator('.metrics')).toContainText('83,200원')
  await snap(p, 'live-detail-error')
  await expect(p.locator('.read-failure')).toHaveCount(1)
  await expect(p.locator('.refresh small')).toContainText('12:00:15')
  await button(p, '다시 시도').click()
  await expect(p.locator('.read-failure')).toHaveCount(0)
})

test('UI-42 첫 요청 실패에는 이전 값이나 시각을 만들지 않는다', async ({ page: p }) => {
  await clock(p)
  await p.goto('/tests/?token-first-failure')
  await expect(p.locator('.price .read-failure')).toHaveText('현재가 조회 실패')
  await expect(p.locator('.metrics .read-failure')).toHaveText('종목 상세 조회 실패')
  await expect(p.locator('.book-empty')).toContainText('호가를 받지 못했어요')
  await expect(p.locator('.book-empty')).not.toContainText('마지막')
  await expect(p.locator('.refresh small')).toContainText('‒‒:‒‒:‒‒')
  await p.clock.fastForward(10000)
  await expect(p.locator('.live-identity .price strong')).toHaveText('82,600원')
  await expect(p.locator('.read-failure')).toHaveCount(0)
  await expect(p.locator('.level')).toHaveCount(20)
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

test('UI-41 대표 환율은 미국 종목에서만 조회하고 관심 종목은 원래 통화로 표시한다', async ({ page: p }) => {
  await connect(p, 'fallback')
  await button(p, '관심 종목').click()
  await expect(p.locator('.exchange-rates')).toHaveCount(0)
  await expect(button(p, '원화환산')).toHaveCount(0)
  expect(await p.evaluate(() => Reflect.get(window, 'commands').includes('market_rates'))).toBe(false)
  const qqq = p.locator('.watch-row button:not(.favorite)[data-id="NASDAQ:QQQ"]')
  await expect(qqq.getByText('$540.12', { exact: true })).toBeVisible()
  await qqq.click()
  await expect(p.locator('.exchange-rates')).toContainText('고시환율 기준')
  await expect(p.locator('.live-identity .exchange-rates')).toContainText('1,400.50원')
  expect(await p.evaluate(() => Reflect.get(window, 'commands').includes('account_snapshot'))).toBe(false)
})

test('UI-41 일봉의 왼쪽 끝으로 이동할 때 한 번만 과거 데이터를 연결한다', async ({ page: p }) => {
  await connect(p)
  const plot = p.locator('.plot')
  const box = (await plot.boundingBox())!
  const drag = () => panChart(p, box.x + 35, box.x + box.width - 90, box.y + 90)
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
  await expect(p.locator('.book-empty')).toContainText('마지막 조회')
  await expect(p.locator('.level')).toHaveCount(0)
  await expect(p.locator('.price strong')).toHaveText('82,600원')
  await button(p, '다시 시도').click()
  await expect(p.locator('.level')).toHaveCount(20)
  await expect(p.locator('footer [role=alert]')).toHaveCount(0)
  expect(await queries(p, 'chart')).toHaveLength(3)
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
  await button(p, '조회·거래 연결').click()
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
  await expect(other.locator('.price strong')).toHaveText('$540.12')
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

test('UI-43 등록과 토큰 발급까지 화면과 단축키가 잠기고 키 삭제 후 자동 조회가 멈춘다', async ({
  page: p,
}) => {
  await clock(p)
  await p.goto('/tests/?gate')
  const dialog = p.getByRole('dialog')
  await expect(dialog).toContainText('미등록')
  await expect(dialog.getByRole('button', { name: '닫기' })).toHaveCount(0)
  await p.keyboard.press('Escape')
  await p.mouse.click(10, 120)
  await p.evaluate(() => Reflect.get(window, 'menu')('new-tab'))
  await expect(dialog).toBeVisible()
  await expect(p.locator('nav')).toHaveCount(0)
  expect(await queries(p, 'prices')).toEqual([])
  for (const name of ['Client ID', 'Client Secret'])
    await p.getByLabel(name, { exact: true }).fill(crypto.randomUUID())
  await button(p, '키체인에 저장').click()
  await expect(dialog).toContainText('액세스 토큰 미발급')
  await p.keyboard.press('Escape')
  await expect(p.locator('nav')).toHaveCount(0)
  await button(p, '조회·거래 연결').click()
  await expect(p.locator('.home-page')).toBeVisible()
  await expect(p.locator('.stock-tab,.plot,.mock')).toHaveCount(0)
  expect(await queries(p, 'prices')).toEqual([])
  await button(p, '인증').click()
  await button(p, '삭제').click()
  await button(p, '키 삭제').click()
  await expect(dialog).toContainText('미등록')
  await p.keyboard.press('Escape')
  await expect(p.locator('.plot,.ticket')).toHaveCount(0)
  const requests = () =>
    p.evaluate(() =>
      Reflect.get(window, 'commands').filter((v: string) =>
        ['account_snapshot', 'market_read', 'market_rates', 'workspace_snapshot'].includes(v),
      ),
    )
  const before = await requests()
  expect(before).not.toContain('workspace_snapshot')
  await p.clock.fastForward(70000)
  await button(p, '새로고침').click()
  await expect(p.locator('.query-toast')).toBeVisible()
  await p.clock.fastForward(4000)
  await expect(p.locator('.query-toast')).toHaveCount(0)
  await p.evaluate(() => Reflect.get(window, 'menu')('refresh'))
  await expect(p.locator('.query-toast')).toBeVisible()
  await p.clock.fastForward(4000)
  await button(p, '종목 데이터').click()
  await button(p, '미국 종목 갱신').click()
  await expect(p.locator('.query-toast')).toBeVisible()
  await button(p, '보유 자산').click()
  await p.clock.fastForward(65000)
  expect(await requests()).toEqual(before)
  await button(p, '인증').click()
  await expect(dialog).toContainText('미등록')
})

test('UI-44 종목 정보·관심 종목 필터와 호가·차트 경로, 현재가 요청 본문을 구분한다', async ({ page: p }) => {
  await connect(p, 'traces')
  await button(p, '관심 종목').click()
  await expect(p.locator('.watch-row').last()).toContainText('82,600원')
  await button(p, 'API 트레이스').click()
  const drawer = p.locator('.trace-drawer')
  await expect(drawer).not.toContainText(/모의투자|실계좌 조회/)
  const filter = drawer.getByLabel('화면 필터')
  await filter.selectOption('watch')
  const path = drawer.locator('code')
  await expect(path).toHaveText('POST /api/v1/instruments/prices')
  await expect(drawer.locator('.payload')).toContainText('instruments')
  await filter.selectOption('stock')
  const rows = drawer.locator('.trace-index button')
  await expect(rows).toHaveCount(9)
  await rows.filter({ hasText: '호가 조회' }).click()
  await expect(path).toHaveText('GET /api/v1/instruments/orderbook?symbol=005930&market=KOSPI')
  await rows.filter({ hasText: '일봉 조회' }).click()
  await expect(path).toHaveText(
    'GET /api/v1/instruments/charts?symbol=005930&market=KOSPI&interval=1d&size=300',
  )
  await expect(drawer.locator('.payload')).toContainText('candles')
  await expect(drawer.locator('.payload')).not.toContainText(/Authorization|cookie/i)
  await snap(p, 'market-trace')
})

test('UI-45 과거 구간을 확대하고 새 일봉을 받아도 두 지점의 날짜가 유지된다', async ({ page: p }) => {
  await connect(p, 'chart-update')
  const plot = p.locator('.plot')
  const box = (await plot.locator('canvas').first().boundingBox())!
  const y = box.y + 80
  await panChart(p, box.x + 25, box.x + box.width - 20, y)
  await expect(plot).toHaveAttribute('aria-description', /250개 일봉/)
  await p.mouse.move(box.x + box.width / 2, y)
  await p.mouse.wheel(0, -180)
  const dates = async () => {
    const result = []
    for (const fraction of [0.25, 0.75]) {
      await p.mouse.move(box.x + box.width * fraction, y, { steps: 4 })
      await p.evaluate(
        () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
      result.push(await p.locator('.candle-info time').getAttribute('datetime'))
    }
    return result
  }
  await button(p, '새로고침').click()
  await expect(plot).toHaveAttribute('aria-description', /12-24 · 251개/)
  const before = await dates()
  expect(before[0]).not.toBe(before[1])
  expect(before[1]).not.toBe('2026-12-24')
  await button(p, '새로고침').click()
  await expect(plot).toHaveAttribute('aria-description', /12-25 · 252개/)
  await expect.poll(dates).toEqual(before)
})

for (const delay of ['latest', 'older']) {
  test('UI-41 과거와 최신 일봉이 겹쳐도 날짜와 커서를 보존한다 ' + delay, async ({ page: p }) => {
    await connect(p, 'chart-race-' + delay)
    const plot = p.locator('.plot')
    if (delay === 'latest') await button(p, '새로고침').click()
    await button(p, '1년').click()
    await expect.poll(async () => (await queries(p, 'chart')).at(-1).nextKey).toBe('past')
    if (delay === 'older') await button(p, '새로고침').click()
    await expect(plot).toHaveAttribute('aria-description', delay === 'older' ? /101개/ : /250개/)
    await p.evaluate(() => window.dispatchEvent(new Event('release-chart')))
    await expect(plot).toHaveAttribute('aria-description', /12-24 · 251개/)
    const box = (await plot.boundingBox())!
    await panChart(p, box.x + 35, box.x + box.width - 90, box.y + 90)
    expect(await queries(p, 'chart')).toHaveLength(3)
  })
}

test('UI-54 복귀 시 최신 일봉 실패는 기존 차트와 시각을 보존하고 최신 페이지만 재시도한다', async ({
  page: p,
}) => {
  await clock(p)
  await connect(p, 'chart-failure')
  await hidden(p, true)
  await p.clock.fastForward(300000)
  await hidden(p, false)
  await expect(p.locator('.plot')).toHaveAttribute('aria-description', /100개 일봉/)
  await expect(p.locator('.chart-problem')).toContainText('12:00:05')
  await button(p, '다시 조회').click()
  await expect(p.locator('.chart-problem')).toHaveCount(0)
  expect((await queries(p, 'chart')).map((q: { nextKey: string | null }) => q.nextKey)).toEqual([
    null,
    null,
    null,
  ])
})

test('UI-45 일봉의 양 끝을 넘지 않고 표시 구간에 따라 고저점이 이동한다', async ({ page: p }) => {
  await connect(p, 'inverse')
  const facts = p.locator('.market-facts')
  await expect(facts).toContainText('KOSPI')
  await expect(facts).not.toContainText(/기준가|상한가|하한가|배율/)
  const plot = p.locator('.plot')
  const high = plot.locator('.high'),
    low = plot.locator('.low')
  await expect(high).toContainText('최고 88,000원 (+6.54%, 26.10.23.)')
  await expect(low).toContainText('최저 80,000원 (−3.15%, 26.12.18.)')
  const box = (await plot.boundingBox())!
  async function pan(back: boolean) {
    const a = box.x + 38,
      b = box.x + box.width - 105,
      y = box.y + 94
    await panChart(p, back ? a : b, back ? b : a, y)
  }
  const point = () =>
    low.evaluate(
      (el) =>
        el.getBoundingClientRect().left + parseFloat((el as HTMLElement).style.getPropertyValue('--stem')),
    )
  const initial = await point()
  await pan(false)
  await expect.poll(point).toBeCloseTo(initial, 0)
  await pan(true)
  await pan(true)
  await expect.poll(() => queries(p, 'chart')).toHaveLength(2)
  await expect(low).not.toContainText('26.12.18.')
  for (let i = 0; i < 6; i++) await pan(true)
  const oldest = await point()
  await pan(true)
  await expect.poll(point).toBeCloseTo(oldest, 0)
  expect(await queries(p, 'chart')).toHaveLength(2)
  await button(p, 'QQQ').click()
  await expect(facts).toContainText('NASDAQ')
  await expect(facts).toContainText('인버스−2배')
  await expect(facts).not.toContainText(/기준가|상한가|하한가/)
})

test('UI-46 종목과 고정 화면의 하단에는 주문 안내 없이 상태와 트레이스를 표시한다', async ({ page: p }) => {
  await connect(p)
  for (const name of ['삼성전자', '홈', '관심 종목', '보유 자산']) {
    await button(p, name).click()
    const footer = p.locator('footer.live-footer')
    await expect(footer).toContainText('조회 + 거래 권한')
    await expect(footer).not.toContainText('주문')
    await expect(footer.getByRole('button', { name: 'API 트레이스' })).toBeVisible()
  }
})

async function openGroups(p: Page, names: string[]) {
  await p.addInitScript((names) => {
    if (localStorage.getItem('test-user-db')) return
    const favorites = ['KOSPI:005930', 'NASDAQ:QQQ', 'KOSPI:069500']
    const groups = names.map((name, i) => ({ id: 'g' + i, name, members: [favorites[i % 2]] }))
    localStorage.setItem(
      'fomo.watch.v1',
      JSON.stringify({ favorites, groups, sort: { key: 'rate', dir: -1 } }),
    )
  }, names)
  await connect(p)
  await button(p, '관심 종목').click()
  await expect(p.locator('.group-tabs button')).toHaveCount(names.length + 2)
}

const savedWatch = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('test-user-db')!).watch)

test('UI-46 그룹을 옮겨도 선택·필터·종목 순서와 정렬을 유지하고 다른 창과 재실행에 반영한다', async ({
  page: p,
  context,
}) => {
  await openGroups(p, ['배당', '미국 지수', '장기 투자'])
  const other = await context.newPage()
  await connect(other)
  await button(other, '관심 종목').click()
  await button(p, '한국').click()
  await button(p, '배당 1').click()
  const before = await savedWatch(p)
  const [first, second, third] = before.value.groups
  const tabs = p.locator('.group-tabs button')
  await button(p, '장기 투자 1').dragTo(button(p, '모든 종목 2'))
  await expect(tabs).toHaveText(['모든 종목 2', '장기 투자 1', '배당 1', '미국 지수 0', '미분류 1'])
  await expect(button(p, '배당 1')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(p, '한국')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(p, '등락률 정렬')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('[data-stock]')).toHaveAttribute('data-stock', 'KOSPI:005930')
  await expect
    .poll(() => savedWatch(p))
    .toEqual({
      revision: before.revision + 1,
      value: { ...before.value, groups: [third, first, second] },
    })
  const order = ['모든 종목 3', '장기 투자 1', '배당 1', '미국 지수 1', '미분류 1']
  await expect(other.locator('.group-tabs button')).toHaveText(order)
  await button(p, '미분류 1').click()
  await expect(p.locator('[data-stock]')).toHaveAttribute('data-stock', 'KOSPI:069500')
  await p.reload()
  await expect(tabs).toHaveText(order)
  await button(p, '그룹 관리').click()
  await expect(p.getByLabel('그룹 1 이름')).toHaveValue('장기 투자')
})

test('UI-46 그룹이 2개부터 이동하며 고정 항목·취소·제자리 놓기는 순서를 저장하지 않는다', async ({
  page: p,
}) => {
  await openGroups(p, ['기술주'])
  const tabs = p.locator('.group-tabs button')
  await expect(tabs.nth(1)).not.toHaveCSS('cursor', 'grab')
  await button(p, '그룹 관리').click()
  await p.getByLabel('새 그룹 이름').fill('관심 지수')
  await button(p, '저장').click()
  await expect(tabs).toHaveCount(4)
  await expect(tabs.nth(1)).toHaveCSS('cursor', 'grab')
  await expect(tabs.first()).not.toHaveCSS('cursor', 'grab')
  await expect(tabs.last()).not.toHaveCSS('cursor', 'grab')
  const before = await savedWatch(p)
  await tabs.first().dragTo(tabs.nth(2))
  await tabs.last().dragTo(tabs.nth(1))
  await button(p, '모든 종목 3').click()
  const source = (await tabs.nth(1).boundingBox())!
  const target = (await tabs.nth(2).boundingBox())!
  const y = source.y + source.height / 2
  for (const cancel of ['escape', 'outside', 'same']) {
    await p.mouse.move(source.x + 10, y)
    await p.mouse.down()
    await p.mouse.move(target.x + target.width / 2, y, { steps: 5 })
    await expect(tabs.nth(1)).toHaveClass(/dragging/)
    await expect.poll(async () => (await tabs.nth(2).boundingBox())!.x).toBeCloseTo(source.x, 0)
    if (cancel === 'escape') await p.keyboard.press('Escape')
    else await p.mouse.move(source.x + 10, cancel === 'outside' ? source.y - 20 : y)
    await p.mouse.up()
    await expect(button(p, '모든 종목 3')).toHaveAttribute('aria-pressed', 'true')
    await expect(tabs).toHaveText(['모든 종목 3', '기술주 1', '관심 지수 0', '미분류 2'])
  }
  expect(await savedWatch(p)).toEqual(before)
  await tabs.nth(1).click()
  await tabs.nth(1).dragTo(tabs.last())
  await expect(tabs).toHaveText(['모든 종목 3', '관심 지수 0', '기술주 1', '미분류 2'])
  await expect(tabs.nth(2)).toHaveAttribute('aria-pressed', 'true')
})

test('UI-46 긴 그룹 줄에서는 자동 스크롤해도 미분류 앞까지만 옮긴다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await openGroups(
    p,
    Array.from({ length: 18 }, (_, i) => '관심 그룹 ' + (i + 1)),
  )
  const strip = p.locator('.group-tabs')
  const box = (await strip.boundingBox())!
  await strip.locator('button').nth(1).hover()
  await p.mouse.down()
  await p.mouse.move(box.x + box.width - 3, box.y + box.height / 2, { steps: 6 })
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
  await expect
    .poll(() => strip.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
    .toBeLessThan(1)
  await p.mouse.up()
  await expect(strip.locator('button').nth(18)).toHaveText('관심 그룹 1 1')
  await expect(strip.locator('button').last()).toHaveText('미분류 1')
})

test('UI-46 관심 종목은 포인터와 함께 움직이고 이웃이 자리를 내준다. 취소하면 저장하지 않는다', async ({
  page: p,
}) => {
  await connect(p)
  await button(p, '관심 종목').click()
  const rows = p.locator('[data-stock]')
  await expect(rows).toHaveCount(3)
  const stored = () => p.evaluate(() => localStorage.getItem('test-user-db'))
  const before = await stored()
  const handle = (await rows.first().locator('.reorder').boundingBox())!
  const top = (await rows.first().boundingBox())!
  const x = handle.x + handle.width / 2,
    y = handle.y + handle.height / 2
  const drag = async () => {
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x, y + top.height + 12, { steps: 5 })
    await expect(rows.first()).toHaveClass(/dragging/)
    await expect
      .poll(async () => (await rows.first().boundingBox())!.y)
      .toBeCloseTo(top.y + top.height + 12, 0)
    await expect.poll(async () => (await rows.nth(1).boundingBox())!.y).toBeCloseTo(top.y, 0)
    expect(await stored()).toEqual(before)
  }
  await drag()
  await expect(rows.nth(1)).toHaveCSS('transition-duration', '0.14s')
  await snap(p, 'watch-drag')
  await p.keyboard.press('Escape')
  await p.mouse.up()
  await expect(p.locator('.reordering,.dragging')).toHaveCount(0)
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await drag()
  await expect(rows.nth(1)).toHaveCSS('transition-duration', '0s')
  await p.mouse.move(x, top.y - 30)
  await p.mouse.up()
  await expect(p.locator('.reordering,.dragging')).toHaveCount(0)
  expect(await stored()).toEqual(before)
  await expect.poll(async () => (await rows.first().boundingBox())!.y).toBeCloseTo(top.y, 0)
})

test('UI-46 관심 종목의 드래그는 숨은 종목 위치를 유지하고 열 정렬도 재실행 후 복원한다', async ({
  page: p,
}) => {
  await connect(p)
  await button(p, '관심 종목').click()
  const names = p.locator('.watch-name')
  await expect(names).toHaveCount(3)
  const before = (await queries(p, 'prices')).length
  const ids = () =>
    p.locator('[data-stock]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-stock')))
  await button(p, '한국').click()
  await expect(names).toHaveCount(2)
  const handles = p.locator('.reorder')
  await handles.first().dragTo(handles.last())
  await button(p, '전체').click()
  const saved = ['KOSPI:069500', 'NASDAQ:QQQ', 'KOSPI:005930']
  await expect.poll(ids).toEqual(saved)
  expect(await queries(p, 'prices')).toHaveLength(before)
  await p.reload()
  await expect.poll(ids).toEqual(saved)
  await button(p, '종목명 정렬').click()
  await expect(button(p, '종목명 정렬')).toHaveAttribute('aria-pressed', 'true')
  const sorted = await ids()
  await p.reload()
  await expect(button(p, '종목명 정렬')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(ids).toEqual(sorted)
  await handles.last().dragTo(handles.first())
  await expect(button(p, '종목명 정렬')).toHaveAttribute('aria-pressed', 'false')
  await p.reload()
  await expect.poll(ids).toEqual([sorted[2], sorted[0], sorted[1]])
})

test('UI-47 잔고는 종목명 영역에서만 이동하고 기존 탭을 다시 사용한다', async ({ page: p }) => {
  await connect(p)
  await button(p, '보유 자산').click()
  const row = p.locator('.live-positions').last().locator('.holding-row:not(.labels)').first()
  await row.locator(':scope > span').first().click()
  await expect(p.locator('.accounts-page')).toBeVisible()
  await row.locator('.holding-link').click()
  await expect(p.locator('.stock-tab.chosen')).toHaveText('QQQ')
  await expect(p.locator('.stock-tab')).toHaveCount(2)
  await button(p, '보유 자산').click()
  await p.locator('.holding-link').filter({ hasText: 'BRK.B' }).click()
  await expect(p.locator('.stock-tab.chosen')).toHaveText('버크셔 해서웨이 B')
  await expect(p.locator('.stock-tab')).toHaveCount(3)
})

test('UI-46 읽지 못한 관심 종목 설정은 정렬을 눌러도 덮어쓰지 않는다', async ({ page: p }) => {
  await connect(p)
  await button(p, '관심 종목').click()
  const original = '{"favorites":["NASDAQ:QQQ"],"groups":'
  await p.evaluate((raw) => {
    localStorage.removeItem('test-user-db')
    localStorage.setItem('fomo.watch.v1', raw)
  }, original)
  await p.reload()
  await expect(p.locator('.watch-page [role=alert]')).toContainText('읽지 못해')
  await button(p, '종목명 정렬').click()
  expect(await p.evaluate(() => localStorage.getItem('fomo.watch.v1'))).toBe(original)
})

test('UI-46 긴 관심 목록의 가장자리를 끌어 스크롤하고 저장 실패를 알린다', async ({ page: p }) => {
  await connect(p)
  await button(p, '관심 종목').click()
  await p.evaluate(() => {
    const all = Object.values(JSON.parse(sessionStorage.getItem('market-fixture')!)) as {
      stocks: { market: string; symbol: string }[]
    }[]
    const favorites = all.flatMap((l) => l.stocks.map((s) => s.market + ':' + s.symbol))
    localStorage.removeItem('test-user-db')
    localStorage.setItem('fomo.watch.v1', JSON.stringify({ favorites, groups: [] }))
  })
  await p.reload()
  const main = p.locator('.workspace:not([hidden]) main')
  const handle = p.locator('.reorder').first()
  await expect(handle).toBeEnabled()
  const start = (await handle.boundingBox())!,
    area = (await main.boundingBox())!
  await p.mouse.move(start.x + 9, start.y + 10)
  await p.mouse.down()
  await p.mouse.move(start.x + 9, area.y + area.height - 12, { steps: 8 })
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(45)
  await p.mouse.up()
  await p.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error('fixture')
    }
  })
  await button(p, '종목명 정렬').click()
  await expect(p.locator('.watch-page [role=alert]')).toContainText('현재 창')
})

test('UI-51 종목과 관심 종목에 동일한 시세 자릿수를 적용한다', async ({ page: p }) => {
  await connect(p, 'sub-dollar')
  await button(p, '관심 종목').click()
  const item = (id: string) => p.locator('.watch-row button:not(.favorite)[data-id="' + id + '"]')
  await expect(item('KOSPI:005930').getByText('82,600원', { exact: true })).toBeVisible()
  const qqq = item('NASDAQ:QQQ')
  await expect(qqq.getByText('$0.5678', { exact: true })).toBeVisible()
  await expect(qqq.getByText('−$0.03', { exact: true })).toBeVisible()
  await qqq.click()
  await expect(p.locator('.price strong')).toHaveText('$0.5678')
  await expect(p.locator('.price span')).toHaveText('전일 대비　−$0.03 (−5.73%)')
  await expect(p.locator('.market-facts').getByText('$2,642,415,151.12', { exact: true })).toBeVisible()
})

test('UI-52 차트 출처와 공식 링크만 표시하고 실패 후 같은 창에서 기본 브라우저로 재시도한다', async ({
  page: p,
}) => {
  await connect(p)
  const name = 'TradingView Lightweight Charts™'
  const url = 'https://www.tradingview.com/'
  const here = p.url()
  const requests = () =>
    p.evaluate(() =>
      Reflect.get(window, 'calls')
        .filter((c: { command: string }) => c.command === 'open_external_link')
        .map((c: { args: unknown }) => c.args),
    )
  await button(p, name).click()
  const dialog = p.getByRole('dialog', { name })
  const link = dialog.getByRole('link')
  await expect(dialog).toHaveText(name + 'Copyright (с) 2025 TradingView, Inc.' + url)
  await expect(link).toHaveAttribute('href', url)
  expect(await requests()).toEqual([])
  await snap(p, 'chart-credit')
  await p.evaluate(() => sessionStorage.setItem('link-fail', '1'))
  await link.click()
  await expect(dialog.getByRole('alert')).toContainText('브라우저')
  expect(await requests()).toEqual([{ url }])
  await p.evaluate(() => sessionStorage.removeItem('link-fail'))
  await link.press('Enter')
  await expect.poll(requests).toEqual([{ url }, { url }])
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  expect(p.url()).toBe(here)
  expect(p.context().pages()).toHaveLength(1)
  await p.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(p.locator('.live-identity .price strong')).toHaveText('82,600원')
})

test('UI-53 앱 정보에서 라이선스 원문을 로컬로 읽고 전환하거나 돌아간다', async ({ page: p }) => {
  const external: string[] = []
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1') return route.continue()
    external.push(url.origin)
    return route.abort()
  })
  await p.setViewportSize({ width: 1180, height: 740 })
  await connect(p)
  const origin = p.getByRole('combobox', { name: '종목 검색' })
  await origin.focus()
  await p.evaluate(() => Reflect.get(window, 'menu')('about'))
  await button(p, '오픈소스 라이선스').click()
  const dialog = p.getByRole('dialog', { name: '오픈소스 라이선스' })
  const text = dialog.locator('pre')
  const entries = [
    ['Lightweight Charts™', 'docs/licenses/lightweight-charts/LICENSE'],
    ['fancy-canvas', 'docs/licenses/fancy-canvas/LICENSE'],
    ['React', 'node_modules/react/LICENSE'],
    ['Tauri API', 'node_modules/@tauri-apps/api/LICENSE-MIT'],
  ]
  for (const [name, file] of [...entries, entries[0]]) {
    const entry = dialog.getByRole('button', { name })
    await entry.click()
    await expect(entry).toHaveAttribute('aria-pressed', 'true')
    expect(await text.textContent()).toBe(readFileSync(file, 'utf8'))
    expect(await text.evaluate((t) => t.scrollTop === 0 && t.scrollWidth === t.clientWidth)).toBe(true)
    if (name === 'Lightweight Charts™') {
      await snap(p, 'licenses')
      await text.evaluate((t) => (t.scrollTop = t.scrollHeight))
      expect(await text.evaluate((t) => t.scrollTop)).toBeGreaterThan(0)
    }
  }
  await button(p, 'fomo 정보로 돌아가기').click()
  await expect(p.getByRole('dialog', { name: 'fomo 정보' })).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(origin).toBeFocused()
  expect(external).toEqual([])
})

for (const [mode, boundary] of [
  ['summer', '2027-07-06T13:30:00Z'],
  ['winter', '2026-12-28T14:30:00Z'],
  ['late', '2026-12-28T14:30:00Z'],
  ['late-active', '2026-12-28T14:30:00Z'],
  ['manual', '2026-12-28T14:30:00Z'],
  ['holiday', '2026-12-25T14:30:00Z'],
]) {
  test('UI-42 뉴욕 개장 후 같은 날짜의 봉도 한 번 교체 ' + mode, async ({ page: p }) => {
    const at = Date.parse(boundary)
    await p.clock.install({ time: at - 30000 })
    await p.clock.pauseAt(at - 15000)
    await connect(p, 'opening-' + mode)
    await button(p, 'QQQ').click()
    await expect.poll(() => queries(p, 'chart')).toHaveLength(2)
    const volume = p.locator('.candle-info b').last()
    if (!mode.startsWith('late')) await expect(volume).toHaveText('31,000')
    if (mode === 'manual') {
      await p.clock.fastForward(10000)
      await p.clock.fastForward(6000)
      await button(p, '새로고침').click()
    } else await p.clock.fastForward(20000)
    if (mode === 'late-active') await p.evaluate(() => window.dispatchEvent(new Event('release-chart')))
    if (mode === 'late') {
      expect(await queries(p, 'chart')).toHaveLength(2)
      await hidden(p, true)
      await p.evaluate(() => window.dispatchEvent(new Event('release-chart')))
      await p.clock.fastForward(10000)
      expect(await queries(p, 'chart')).toHaveLength(2)
      await hidden(p, false)
    }
    await expect(volume).toHaveText('72,000')
    const date = mode === 'holiday' ? '2026-12-24' : boundary.slice(0, 10)
    await expect(p.locator('.plot')).toHaveAttribute('aria-description', new RegExp(date + ' · 100개'))
    await p.clock.fastForward(20000)
    expect(await queries(p, 'chart')).toHaveLength(3)
  })
}

test('UI-41 미국 호가의 가격·잔량을 원본 단위로 읽고 주문 가능한 가격만 입력에 사용한다', async ({ page: p }) => {
  await connect(p, 'book-units')
  await button(p, 'QQQ').click()
  await expect(button(p, '매도 호가 $540.12, 잔량 1.125주')).toBeEnabled()
  await expect(button(p, '매수 호가 $0.3215, 잔량 25.5주')).toBeEnabled()
  await expect(p.locator('.book-total b')).toHaveText(['1.125', '25.5'])
  await expect(p.locator('.ticket, .book input, [data-action="price"]')).toHaveCount(0)
})
