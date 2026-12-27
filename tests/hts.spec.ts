import { test, expect, type Page } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

test.describe('앱', () => scenarios(true))
test.describe('시안', () => scenarios(false))

function scenarios(app: boolean) {
  // 이전 오프라인 시안과 현재 앱이 함께 검증하는 동작은 같은 시나리오를 쓴다.
  const watchTitle = app ? '관심 종목' : '관심종목'
  const assetsTitle = app ? '보유 자산' : '내 계좌'
  const url = pathToFileURL(path.resolve('tests/fixtures/hts/index.html')).href
  const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
  const search = async (p: Page, query: string) => {
    const field = p.getByRole('combobox', { name: '종목 검색' })
    await field.fill(query)
    await field.press('Enter')
  }
  async function capture(p: Page, label: string, target = '') {
    const dir = app ? process.env.FOMO_APP_CAPTURE_DIR : process.env.FOMO_HTS_CAPTURE_DIR
    if (!dir) return
    await p.mouse.move(4, 3)
    await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)).then(() => true))
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const output = path.join(dir, label + '.png')
    if (target) await p.locator(target).screenshot({ path: output })
    else await p.screenshot({ path: output })
  }

  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (error) => {
      throw error
    })
    page.on('request', (request) => {
      if (!app || !request.url().startsWith('http://127.0.0.1:1421/'))
        expect(request.url()).not.toMatch(/^https?:/)
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(app ? '/tests/?hts' : url)
    await expect(page.locator('.plot canvas').first()).toBeVisible()
  })

  test('HTS-01·02 이름·종목코드·티커 검색과 관심 종목, 고정 탭과 중복 방지', async ({ page: p }) => {
    await button(p, '홈').click()
    await expect(p.locator('main')).toHaveText('홈')
    await button(p, watchTitle).click()
    await capture(p, 'watch')
    await search(p, '네이버')
    await expect(p.locator('h1')).toHaveText('NAVER')
    await button(p, 'NAVER ' + watchTitle).click()
    await button(p, watchTitle + ' 추가').click()
    await button(p, watchTitle).click()
    const row = p.locator('.watch-row').filter({ hasText: '035420' })
    await expect(row).toContainText('KOSPI')
    await expect(row).toContainText('191,400원')
    await row.getByText('NAVER', { exact: false }).first().click()
    await expect(p.locator('.stock-tab')).toHaveCount(3)
    await button(p, 'NAVER ' + watchTitle).click()
    await button(p, '관심 해제').click()
    await button(p, watchTitle).click()
    await expect(row).toHaveCount(0)
    await search(p, '005930')
    await expect(p.locator('h1')).toHaveText('삼성전자')
    await search(p, 'qqq')
    await expect(p.locator('h1')).toHaveText('Invesco QQQ')
    await expect(p.locator('.stock-tab')).toHaveCount(3)
  })

  test('HTS-03 일봉, 기간, 거래량, 호가, 당일 주문의 진행과 완료', async ({ page: p }) => {
    await expect(p.locator('.legend')).toContainText('18,432,100')
    await expect(p.locator('.level.ask')).toHaveCount(10)
    await expect(p.locator('.level.bid')).toHaveCount(10)
    await expect(p.locator('.book-total b')).toHaveText(['79,890', '84,413'])
    await capture(p, 'stock')
    await button(p, '1년').click()
    await button(p, '차트 확대').click()
    await expect(p.locator('.expanded')).toBeVisible()
    await p.keyboard.press('Escape')
    await expect(button(p, '1년')).toHaveAttribute('aria-pressed', 'true')
    await expect(p.locator('.history')).toContainText('부분 체결')
    await p.locator('[data-id=closed]').click()
    await expect(p.locator('.history')).toContainText('취소 완료')
    await expect(p.locator('.history')).not.toContainText('부분 체결')
    await p.locator('.level.ask').last().click()
    await expect(p.getByLabel('지정가', { exact: true })).toHaveValue('82,700')
    await search(p, 'QQQ')
    if (app) {
      await p.locator('.mode').click()
      await p.locator('.mode').click()
    } else await button(p, '어두운 모드').click()
    await button(p, '6개월').click()
    await capture(p, 'us-dark')
  })

  test('HTS-04 매수 한도에만 통합증거금 안내를 표시하고 주문 통화와 초안을 유지한다', async ({ page: p }) => {
    await p.setViewportSize({ width: 1180, height: 740 })
    for (const [symbol, amount] of [
      ['005930', '3,640,000원'],
      ['QQQ', '$2,600.00'],
    ]) {
      await search(p, symbol)
      const trigger = button(p, '주문 가능 금액 안내')
      const capacity = p.locator('.capacity')
      const note = capacity.getByRole('tooltip')
      await expect(capacity.locator('b')).toHaveText(amount)
      const qty = p.getByLabel('수량', { exact: true })
      await qty.fill('2')
      const box = await capacity.boundingBox()
      await trigger.hover()
      await expect(note).toBeVisible()
      await expect(note).toHaveText(/통합증거금.*원화와 달러.*합산.*국내 주식.*원화.*미국 주식.*달러/)
      await expect(note).toBeInViewport({ ratio: 1 })
      const helpBox = (await note.boundingBox())!
      expect(helpBox.y + helpBox.height).toBeLessThan(box!.y)
      await p.mouse.move(0, 0)
      await expect(note).toBeHidden()
      await trigger.focus()
      await expect(note).toBeVisible()
      if (app && symbol === 'QQQ') await capture(p, 'buying-power')
      await p.keyboard.press('Escape')
      await expect(note).toBeHidden()
      await expect(qty).toHaveValue('2')
      await expect(p.getByRole('dialog')).toHaveCount(0)
      await button(p, '매도').click()
      await expect(trigger).toHaveCount(0)
      await expect(capacity).toContainText('매도 가능 수량')
      expect(await capacity.boundingBox()).toEqual(box)
    }
  })

  test('HTS-04 계좌별 주문 가능 값·보유 잔고와 초안·미리보기', async ({ page: p }) => {
    const qty = p.getByLabel('수량', { exact: true })
    await button(p, '매도').click()
    await button(p, '최대').click()
    await expect(qty).toHaveValue('15')
    await expect(p.locator('.position')).toContainText('20주')
    await p.getByLabel('주문 계좌').selectOption('1')
    await expect(p.locator('.capacity')).toContainText('1,960,000원')
    await expect(p.locator('.position')).toContainText('8주')
    await expect(p.locator('.history tbody tr')).toHaveCount(0)
    await expect(qty).toHaveValue('1')
    const price = p.getByLabel('지정가', { exact: true })
    await price.fill('82601')
    await button(p, '지정가 증가').click()
    await expect(price).toHaveValue('82,700')
    await qty.fill('-10')
    await qty.press('ArrowUp')
    await expect(qty).toHaveValue('-10')
    await expect(button(p, '매수 미리보기')).toBeDisabled()
    await p.getByLabel('주문 계좌').selectOption('0')
    await expect(qty).toHaveValue('15')
    await button(p, '매도 미리보기').click()
    await expect(p.getByRole('dialog')).toContainText('1,239,000원')
    await button(p, '돌아가기').click()
    await expect(p.locator('.history tbody tr')).toHaveCount(2)
  })

  test('HTS-05 전체·한국·미국 평가 금액과 같은 결제일의 두 계좌 예수금', async ({ page: p }) => {
    await button(p, assetsTitle).click()
    await p.setViewportSize({ width: 1440, height: app ? 1160 : 1010 })
    await capture(p, 'accounts')
    const cash = p.locator('.totals .cash b')
    await expect(cash).toHaveText(['4,738,400원', '$1,391.00'])
    const byAccount = p.locator('.positions .cash b')
    await expect(byAccount).toHaveText(['3,090,400원', '$850.00', '1,648,000원', '$541.00'])
    await expect(p.locator('.totals strong')).toHaveText(['25,261,048원', '13,584,400원', '$8,331.80'])
    await expect(p.locator('.deposit b')).toHaveText(['6,425,790원', '4,010,587원', '2,415,203원'])
    await expect(p.locator('.page-title .unit-switch')).toBeVisible()
    const rates = p.locator('.accounts-page .page-title .exchange-rates')
    await expect(rates.locator('.base-rate')).toContainText('고시환율')
    await expect(rates.locator('b')).toHaveText(['1,400.50원', '1,405.15원', '1,402.35원'])
    await expect(rates.getByRole('table')).toHaveCount(0)
    await expect(rates.getByRole('button')).toHaveCount(1)
    const info = rates.locator('.base-rate').getByRole('button', { name: '환율 안내' })
    await info.hover()
    const help = rates.getByRole('tooltip')
    await expect(help).toBeVisible()
    await expect(help).toContainText(/서울외국환중개.*실시간 적용환율/s)
    await expect(help.locator('small')).toHaveText('모의 계좌 01 기준')
    await expect(help.getByRole('table', { name: '계좌별 적용환율' })).toBeVisible()
    await expect(help).toContainText('원화환산에는 각 계좌의 달러 매도 환율을 사용합니다.')
    await expect(help.getByRole('columnheader')).toHaveText(['계좌', '달러 매수', '달러 매도'])
    await expect(help.getByRole('rowheader')).toHaveText(['모의 계좌 01', '모의 계좌 02'])
    await expect(help.getByRole('cell')).toHaveText(['1,405.15원', '1,402.35원', '1,408.80원', '1,398.70원'])
    await p.mouse.move(0, 0)
    await expect(help).toBeHidden()
    await info.focus()
    await expect(help).toBeVisible()
    if (app) await capture(p, 'account-rates')
    await p.keyboard.press('Escape')
    await expect(help).toBeHidden()
    await expect(p.locator('.positions').filter({ hasText: /환율|오늘/ })).toHaveCount(0)
    await expect(p.locator('.account-overview')).not.toContainText('오늘')
    const aligned = await p.locator('.totals .funds').evaluate((funds) => {
      const cash = funds.querySelector('.cash')!.getBoundingClientRect()
      const deposit = funds.querySelector('.deposit')!.getBoundingClientRect()
      return cash.left > innerWidth / 2 && cash.left === deposit.left && cash.right === deposit.right
    })
    expect(aligned).toBe(true)
    await button(p, 'D+1').click()
    await expect(cash).toHaveText(['4,738,400원', '$1,391.00'])
    await expect(byAccount).toHaveText(['3,090,400원', '$850.00', '1,648,000원', '$541.00'])
    await button(p, '오늘').click()
    await expect(p.locator('.totals .deposit b')).toHaveText('6,686,496원')
    await p.locator('.positions').last().getByText('삼성전자', { exact: false }).first().click()
    await expect(p.getByLabel('주문 계좌')).toHaveValue('1')
    await expect(p.locator('.position')).toContainText('8주')
  })

  test('HTS-05·10 환율 열과 계좌별 통화 표식 간격은 통화와 창 크기가 바뀌어도 일정하다', async ({
    page: p,
  }) => {
    await button(p, assetsTitle).click()
    const columns = () =>
      p
        .locator('.exchange-rates b')
        .evaluateAll((values) => values.map((n) => n.getBoundingClientRect().right))
    for (const width of [1180, 1440]) {
      await p.setViewportSize({ width, height: 740 })
      const before = await columns()
      expect(before).toHaveLength(3)
      await button(p, '환율 안내').focus()
      const help = p.getByRole('tooltip')
      await expect(help).toBeInViewport({ ratio: 1 })
      const rates = (await p.locator('.exchange-rates').boundingBox())!
      expect((await help.boundingBox())!.y).toBeGreaterThan(rates.y + rates.height)
      const rows = await p
        .locator('.rate-compare tbody tr')
        .evaluateAll((nodes) =>
          nodes.map((row) =>
            [...row.querySelectorAll('td')].map((cell) => cell.getBoundingClientRect().right),
          ),
        )
      expect(rows).toHaveLength(2)
      expect(rows[0]).toHaveLength(2)
      expect(rows[1]).toEqual(rows[0])
      await p.keyboard.press('Escape')
      for (const currency of ['원화환산', app ? '원화환산' : '기본']) {
        await button(p, currency).click()
        expect(await columns()).toEqual(before)
        const gaps = await p.locator('.cash-unit').evaluateAll((units) =>
          units.map((unit) => {
            const label = unit.querySelector('span')!.getBoundingClientRect()
            const amount = unit.querySelector('b')!
            const range = document.createRange()
            range.selectNodeContents(amount)
            return range.getBoundingClientRect().left - label.right
          }),
        )
        expect(gaps).toHaveLength(6)
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(5)
        expect(Math.max(...gaps)).toBeLessThanOrEqual(8)
        expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1)
      }
    }
  })

  test('HTS-06 작업 공간 8개와 종목 12개 한도, 전환 및 미저장 초안 보호', async ({ page: p }) => {
    await p.setViewportSize({ width: 1200, height: 760 })
    async function checkTabs() {
      const layout = await p.evaluate(() => ({
        viewport: innerWidth,
        width: document.body.scrollWidth,
        offset: scrollX,
        search: document.querySelector('#query')!.getBoundingClientRect().right,
        menu: document.querySelector('nav .manager')!.getBoundingClientRect().right,
      }))
      expect(layout.offset).toBe(0)
      expect(Math.max(layout.width, layout.search, layout.menu)).toBeLessThanOrEqual(layout.viewport)
    }
    await p.getByLabel('수량', { exact: true }).fill('7')
    for (const code of [
      '069500',
      'AAPL',
      '000660',
      'NVDA',
      '035420',
      'MSFT',
      '035720',
      '005380',
      'TSLA',
      'GOOGL',
    ])
      await search(p, code)
    await expect(p.locator('.stock-tab')).toHaveCount(12)
    await search(p, '005930')
    await expect(p.getByLabel('수량', { exact: true })).toHaveValue('7')
    await search(p, 'AMZN')
    await expect(p.getByRole('alert')).toContainText('12개')
    await capture(p, 'tab-list')
    await checkTabs()
    await p.getByLabel('열린 탭 검색').fill('005930')
    await p.getByRole('dialog').getByLabel('삼성전자 닫기').click()
    await expect(button(p, '계속 작성')).toBeFocused()
    const keep = await button(p, '계속 작성').boundingBox()
    const discard = await button(p, '초안 버리고 닫기').boundingBox()
    expect(keep!.height).toBe(discard!.height)
    await button(p, '계속 작성').click()
    await expect(p.locator('.stock-tab')).toHaveCount(12)
    await button(p, '종목 탭 목록').click()
    await p.getByRole('dialog').getByLabel('엔비디아 닫기').click()
    await p.keyboard.press('Escape')
    await search(p, 'AMZN')
    await expect(p.locator('h1')).toHaveText('아마존')
    await button(p, '새 작업 공간').click()
    await search(p, '005930')
    await expect(p.getByLabel('수량', { exact: true })).toHaveValue('1')
    for (let i = 0; i < 7; i++) await button(p, '새 작업 공간').click()
    await expect(p.getByRole('alert')).toContainText('8개')
    await expect(p.locator('.space')).toHaveCount(8)
    await checkTabs()
    await p.getByRole('dialog').getByLabel('주식 거래 닫기').click()
    await button(p, '계속 작성').click()
    await button(p, '작업 공간 목록').click()
    await p.locator('dialog .manage-row button').first().click()
    await search(p, '005930')
    await expect(p.getByLabel('수량', { exact: true })).toHaveValue('7')
    await button(p, '주식 거래 닫기').click()
    await button(p, '초안 버리고 닫기').click()
    await expect(p.locator('.space')).toHaveCount(7)
  })

  for (const width of [app ? 1180 : 900, 1200, 1440])
    test('HTS 데스크톱 가로 넘침 검사 ' + width, async ({ page: p }) => {
      await p.setViewportSize({
        width,
        height: width === 900 ? 620 : width === 1180 ? 740 : width === 1200 ? 760 : 900,
      })
      const check = await p.evaluate((app) => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
        const chart = rect('.chart')
        return {
          right: (app
            ? ['.book', '.ticket', '.position']
            : ['.book', '.ticket', '.history', '.position']
          ).every((s) => rect(s).left > chart.right),
          full: Math.abs(rect('.position').bottom - (app ? rect('.book') : chart).bottom) < 1,
          history: app
            ? rect('.history').left === chart.left && rect('.history').top > chart.bottom
            : rect('.history').left > chart.right,
          tableWidth:
            document.querySelector('.table-wrap')!.scrollWidth <=
            document.querySelector('.table-wrap')!.clientWidth + 1,
          fits:
            rect('.submit').bottom <= rect('.ticket').bottom &&
            ((!app && innerHeight < 760) || rect('.position').bottom <= rect('footer').top + 1),
        }
      }, app)
      if (width === 1200) await capture(p, 'compact')
      expect(check).toEqual({ right: true, full: true, history: true, tableWidth: true, fits: true })
      if (app) await expect(p.locator('.plot')).toHaveAttribute('aria-description', /2026-12-23/)
      else
        await expect
          .poll(() => p.evaluate('chart.timeScale().getVisibleRange().to'), { timeout: 1300 })
          .toBe('2026-12-23')
      for (const screen of ['종목', 'QQQ', watchTitle, assetsTitle]) {
        if (screen === 'QQQ') {
          await search(p, 'QQQ')
          expect(
            await p.evaluate(
              () =>
                document.querySelector('.submit')!.getBoundingClientRect().bottom <=
                document.querySelector('.ticket')!.getBoundingClientRect().bottom,
            ),
          ).toBe(true)
        } else if (screen !== '종목') await button(p, screen).click()
        const clipped = await p
          .locator(
            'body,main,.desk,.ticket,.book,.history,.position,.watch-row,.holding-row,.mast,nav,button:visible',
          )
          .evaluateAll((els) =>
            els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
          )
        expect(clipped, screen).toEqual([])
      }
    })

  test('HTS-06 작업 공간 8개에 12개씩 유지해도 차트는 활성 종목만 그린다', async ({ page: p }) => {
    test.setTimeout(60000)
    await p.setViewportSize(app ? { width: 1180, height: 740 } : { width: 900, height: 620 })
    const symbols = [
      '005930',
      'QQQ',
      '069500',
      'AAPL',
      'NVDA',
      '000660',
      '035420',
      'MSFT',
      '035720',
      '005380',
      'TSLA',
      'GOOGL',
    ]
    for (let n = 0; n < 8; n++) {
      if (n) await button(p, '새 작업 공간').click()
      for (const symbol of symbols) await search(p, symbol)
      await expect(p.locator('.stock-tab')).toHaveCount(12)
      await p.getByLabel('수량', { exact: true }).fill(String(n + 1))
    }
    await button(p, '작업 공간 목록').click()
    await expect(p.locator('.manage-row').filter({ hasText: '종목 12개' })).toHaveCount(8)
    await capture(p, 'workspace-list')
    expect(await p.locator('.brand').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await p.keyboard.press('Escape')
    for (let n = 0; n < 8; n++) {
      await p.locator('.space button:first-child').nth(n).click()
      await expect(p.locator('.stock-tab')).toHaveCount(12)
      await expect(p.locator('.tv-lightweight-charts')).toHaveCount(1)
      await expect(p.getByLabel('수량', { exact: true })).toHaveValue(String(n + 1))
      expect(await p.evaluate(() => document.body.scrollWidth <= innerWidth && scrollX === 0)).toBe(true)
    }
  })

  test('HTS-06 마지막 종목과 마지막 작업 공간을 닫고 다시 시작한다', async ({ page: p }) => {
    await button(p, '삼성전자 탭 닫기').click()
    await button(p, watchTitle).click()
    await button(p, 'Invesco QQQ 탭 닫기').click()
    await expect(p.locator('.stock-tab')).toHaveCount(0)
    await expect(button(p, '홈')).toHaveAttribute('aria-pressed', 'true')
    await expect(p.locator('.tab')).toHaveCount(3)
    await button(p, '주식 거래 닫기').click()
    await expect(p.locator('.space')).toHaveCount(0)
    await expect(button(p, '작업 공간 목록')).toContainText('0/8')
    await p.keyboard.press('Meta+k')
    await expect(p.getByRole('combobox', { name: '종목 검색' })).toHaveCount(0)
    await expect(p.locator('.mock')).toBeHidden()
    await button(p, '주식 거래 열기').click()
    await expect(p.locator('main')).toHaveText('홈')
    await p.keyboard.press('Meta+k')
    await p.getByRole('combobox').fill('애플')
    await p.getByRole('option').first().click()
    await expect(p.locator('h1')).toHaveText('애플')
  })

  test('HTS-02 관심 추가 때 여러 그룹을 선택하고, 저장과 취소를 구분한다', async ({ page: p }) => {
    await search(p, '네이버')
    await button(p, 'NAVER ' + watchTitle).click()
    await p.getByRole('checkbox', { name: /장기 투자/ }).check()
    await p.getByLabel('새 그룹 이름').fill('인터넷')
    await button(p, '그룹 추가').click()
    await expect(p.getByRole('checkbox', { name: /인터넷/ })).toBeChecked()
    await capture(p, 'favorite')
    await button(p, watchTitle + ' 추가').click()
    await button(p, watchTitle).click()
    const nav = p.locator('.watch-row').filter({ hasText: '035420' })
    await expect(nav).toContainText('장기 투자 · 인터넷')
    await button(p, '인터넷 1').click()
    await expect(p.locator('.watch-name')).toHaveCount(1)
    await button(p, 'NAVER ' + watchTitle).click()
    await p.getByRole('checkbox', { name: /인터넷/ }).uncheck()
    await button(p, '취소').click()
    await expect(nav).toBeVisible()
    await button(p, '새 작업 공간').click()
    await button(p, watchTitle).click()
    await expect(nav).toBeVisible()
    await expect(p.locator('.watch-name')).toHaveCount(7)
    await button(p, '그룹 관리').click()
    await p.getByLabel('그룹 4 이름').fill('장기 투자')
    await button(p, '저장').click()
    await expect(p.getByRole('alert')).toContainText('중복')
    await p.getByLabel('그룹 4 이름').fill('플랫폼')
    await button(p, '저장').click()
    await expect(nav).toContainText('장기 투자 · 플랫폼')
    await button(p, '그룹 관리').click()
    await button(p, '그룹 4 삭제').click()
    await button(p, '저장').click()
    await button(p, app ? '작업 공간 주식 거래' : '주식 거래').click()
    await expect(nav).toContainText('장기 투자')
    await expect(p.locator('.watch-name')).toHaveCount(7)
    await button(p, 'NAVER ' + watchTitle).click()
    await p.getByRole('checkbox', { name: /장기 투자/ }).uncheck()
    await button(p, '저장').click()
    await button(p, '미분류 1').click()
    await expect(nav).toBeVisible()
  })
  test('HTS-02 시장과 그룹 필터를 유지하며 등락률과 원화 환산 가격을 정렬한다', async ({ page: p }) => {
    await button(p, watchTitle).click()
    const names = p.locator('.watch-name')
    await button(p, '현재가 정렬').click()
    await expect(names.first()).toContainText('QQQ')
    await button(p, '현재가 정렬').click()
    await expect(names.first()).toContainText('KODEX')
    await button(p, '등록순으로 보기').click()
    await expect(names.first()).toContainText('삼성전자')
    await button(p, '등락률 정렬').click()
    await expect(names.first()).toContainText('SK하이닉스')
    await capture(p, 'watch-sorted')
    await button(p, '등락률 정렬').click()
    await expect(names.first()).toContainText('애플')
    await button(p, '반도체 3').click()
    await button(p, '한국').click()
    await expect(names).toHaveCount(2)
    await expect(names.first()).toContainText('삼성전자')
    await button(p, '등락률 정렬').click()
    await button(p, '등락률 정렬').click()
    await expect(names.first()).toContainText('SK하이닉스')
    await button(p, '미국').click()
    await expect(names).toHaveCount(1)
    await expect(names.first()).toContainText('엔비디아')
  })

  test('HTS-02·10 관심 종목의 환율과 표시 통화는 시세와 전일 대비에만 적용한다', async ({ page: p }) => {
    await p.setViewportSize({ width: 1180, height: 740 })
    const rates = p.locator('.exchange-rates')
    await expect(rates.locator('b')).toHaveText(['1,400.50원', '1,405.15원', '1,402.35원'])
    const checkRates = async (account: string) => {
      await expect(rates.locator('.fx-pair .rate-label')).toHaveText(['달러 매수', '달러 매도'])
      const lines = await rates.locator('b').evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().top))
      expect(Math.max(...lines) - Math.min(...lines)).toBeLessThanOrEqual(1)
      await button(p, '환율 안내').focus()
      const help = rates.getByRole('tooltip')
      await expect(help).toBeVisible()
      await expect(help).toContainText('서울외국환중개')
      await expect(help).toContainText('실시간 적용환율')
      await expect(help.locator('small')).toHaveText(account)
      await expect(help).toBeInViewport({ ratio: 1 })
      const box = (await rates.boundingBox())!
      expect((await help.boundingBox())!.y).toBeGreaterThan(box.y + box.height)
      if (app && account === '모의 계좌 01' && process.env.FOMO_APP_CAPTURE_DIR) {
        await p.screenshot({ path: path.join(process.env.FOMO_APP_CAPTURE_DIR, 'rate-help.png') })
      }
      await p.keyboard.press('Escape')
      await expect(help).toBeHidden()
    }
    await p.getByLabel('주문 계좌').selectOption('1')
    await checkRates('모의 계좌 02')
    await button(p, watchTitle).click()
    await checkRates('모의 계좌 01')
    await expect(rates.locator('b')).toHaveText(['1,400.50원', '1,405.15원', '1,402.35원'])
    const qqq = p.locator('.watch-row button[data-id=QQQ]').last()
    await expect(qqq).toContainText('$540.00')
    await button(p, '현재가 정렬').click()
    await button(p, '원화환산').click()
    await expect(qqq).toContainText('757,269원')
    await expect(qqq).toContainText('−4,768원')
    await expect(qqq).toContainText('−0.63%')
    await expect(p.locator('.watch-name').first()).toContainText('QQQ')
    await expect(p.locator('.watch-row').filter({ hasText: '삼성전자' })).toContainText('82,600원')
    await capture(p, 'watch-krw')
    await button(p, assetsTitle).click()
    await expect(p.locator('.totals .dollars b')).toHaveText('1,948,695원')
    await button(p, app ? '원화환산' : '기본').click()
    await button(p, watchTitle).click()
    await expect(qqq).toContainText('−$3.40')
    await expect(qqq).not.toContainText('757,269원')
  })

  test('HTS-07 상세 오버레이, 원주문, 체결 내역, 주문번호 복사와 초안 유지', async ({ page: p }) => {
    const qty = p.getByLabel('수량', { exact: true })
    await qty.fill('4')
    const chart = await p.locator('.tv-lightweight-charts').elementHandle()
    const row = p.locator('.history tr').filter({ hasText: '부분 체결' })
    await expect(row).toContainText('정정')
    await expect(p.locator('.history')).not.toContainText('지정가')
    await expect(row.locator('button')).toHaveAttribute('title', 'KR-20261223-000-0000000115')
    await expect(row.locator('td').nth(2)).toHaveText('83,800원')
    await expect(row.locator('td').nth(4)).toHaveText('5주')
    await row.click()
    const drawer = p.getByRole('dialog')
    await expect(drawer).toContainText('주문 상세')
    await expect(drawer).toContainText('지정가')
    await expect(drawer).toContainText('KR-20261223-000-0000000115')
    await expect(drawer).toContainText('원주문번호')
    await expect(drawer).toContainText('251,400원')
    await expect(drawer).toContainText('37.5%')
    await expect(drawer.locator('.fills .row')).toHaveCount(2)
    await expect(drawer).toContainText('NXT')
    await expect(drawer).toContainText('KRX')
    await capture(p, 'order-detail')
    await stubClipboard(p)
    await button(p, '주문번호 복사').click()
    await expect(p.locator('body')).toHaveAttribute('data-copied', 'KR-20261223-000-0000000115')
    await p.locator('.linked-order').click()
    await expect(drawer).toContainText('정정됨')
    await expect(drawer).toContainText('84,200원')
    await button(p, '닫기').click()
    await expect(qty).toHaveValue('4')
    expect(await chart!.evaluate((el) => el.isConnected)).toBe(true)
    await p.locator('[data-id=closed]').click()
    const market = p.locator('.history tr').filter({ hasText: '시장가' })
    await expect(market.locator('td').nth(1)).not.toContainText('시장가')
    await expect(market.locator('td').nth(2)).toHaveText('시장가')
    await market.click()
    await expect(drawer).toContainText('체결 금액')
    await expect(drawer).toContainText('163,800원')
    await expect(drawer.locator('dl')).toContainText('주문 가격시장가')
    await button(p, '주문 트레이스').click()
    await expect(p.locator('.payload')).toContainText('"order_type": "MARKET"')
    await expect(p.locator('.trace-index button')).toHaveCount(1)
    await p.keyboard.press('Escape')
    await p.locator('.history tr').filter({ hasText: '매수 취소' }).click()
    await expect(drawer).toContainText('취소 수량')
    await expect(drawer).toContainText('원주문번호')
    await expect(drawer.locator('dl')).toContainText('주문 가격—')
    await p.locator('.linked-order').click()
    await expect(drawer).toContainText('81,000원')
    await p.mouse.click(15, 300)
    await expect(drawer).not.toBeVisible()
  })
  async function stubClipboard(p: Page) {
    // 테스트에서 시스템 클립보드에 쓰지 않는다.
    await p.evaluate(
      () =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text: string) => {
              document.body.dataset.copied = text
            },
          },
        }) && true,
    )
  }

  test('HTS-12 탭 목록과 확인창 바깥 클릭은 동작을 확정하지 않는다', async ({ page: p }) => {
    const popup = p.getByRole('dialog')
    const outside = async () => {
      await expect(popup).toBeVisible()
      await p.mouse.click(56, 76)
      await expect(popup).not.toBeVisible()
      await expect(p.locator('h1')).toHaveText('삼성전자')
    }
    for (const menu of ['작업 공간 목록', '종목 탭 목록']) {
      await button(p, menu).click()
      await popup.click({ position: { x: 12, y: 32 } })
      await outside()
      await button(p, menu).click()
      await p.keyboard.press('Escape')
      await expect(popup).not.toBeVisible()
    }
    await p.getByLabel('수량', { exact: true }).fill('8')
    await button(p, '삼성전자 탭 닫기').click()
    await outside()
    await expect(p.getByLabel('수량', { exact: true })).toHaveValue('8')
    await button(p, '매수 미리보기').click()
    await outside()
    await p.locator('.history tbody tr').first().click()
    await button(p, '주문 취소').click()
    await outside()
    await expect(p.locator('.history tbody tr')).toHaveCount(2)
  })

  test('HTS-05·10 계좌별 정렬과 적용환율 환산을 독립적으로 유지한다', async ({ page: p }) => {
    await p.setViewportSize({ width: 1440, height: app ? 1160 : 1010 })
    await button(p, assetsTitle).click()
    const first = p.locator('.positions').first(),
      second = p.locator('.positions').last()
    const ids = () =>
      first
        .locator('[data-action=holding]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-id')))
    const sort = first.getByRole('button', { name: '평가 금액 정렬' })
    await sort.click()
    expect(await ids()).toEqual(['069500', 'QQQ', '005930', 'AAPL'])
    await second.getByRole('button', { name: '수익률 정렬' }).click()
    await expect(second.locator('[data-action=holding]').first()).toHaveAttribute('data-id', '000660')
    const qqq = first.locator('[data-id=QQQ]')
    const amounts = qqq.locator(':scope > :nth-child(n+3):nth-child(-n+6)')
    const original = app
      ? ['$520.00', '$540.00', '$5,200.00', '$5,400.00']
      : ['$520.00', '$540.00', '$5,400.00', '+$200.00']
    await expect(amounts).toHaveText(original)
    await expect(qqq).not.toContainText(/\d원/)
    await button(p, '원화환산').click()
    await capture(p, 'accounts-krw')
    await expect(p.locator('.totals strong')).toHaveText(['25,261,048원', '13,584,400원', '11,676,648원'])
    await expect(p.locator('.totals .cash b')).toHaveText(['4,738,400원', '1,948,695원'])
    await expect(p.locator('.totals .cash-unit > span')).toHaveText(['원화', '달러 환산'])
    await expect(p.locator('.positions .dollars b')).toHaveText(['1,191,998원', '756,697원'])
    await expect(p.locator('.totals .deposit b')).toHaveText('6,425,790원')
    await expect(amounts).toHaveText(
      app
        ? ['729,222원', '757,269원', '7,292,220원', '7,572,690원']
        : ['729,222원', '757,269원', '7,572,690원', '+280,470원'],
    )
    await expect(p.locator('.holding-row').filter({ hasText: '$' })).toHaveCount(0)
    await expect(second.locator('[data-id=NVDA]')).toContainText('2,855,866원')
    await expect(first.locator('[data-id=AAPL]')).toContainText(app ? '1,300,259원' : '−52,167원')
    await expect(first.locator('[data-id="005930"]')).toContainText('1,652,000원')
    await sort.click()
    expect(await ids()).toEqual(['AAPL', '005930', 'QQQ', '069500'])
    await sort.click()
    expect(await ids()).toEqual(['005930', '069500', 'QQQ', 'AAPL'])
    await qqq.click()
    await expect(button(p, '원화환산')).toHaveAttribute('aria-pressed', 'true')
    await expect(p.locator('.position')).toContainText('7,572,690원')
    await expect(p.locator('.position')).not.toContainText(/\$\d/)
    await button(p, app ? '원화환산' : '기본').click()
    await button(p, assetsTitle).click()
    await expect(p.locator('.totals .valuation').last()).toContainText('$8,331.80')
    await expect(amounts).toHaveText(original)
  })
  test('HTS-10 미국 주문은 달러로 유지하고 잔고는 한 통화만 표시한다', async ({ page: p }) => {
    await search(p, 'QQQ')
    await expect(p.locator('.price strong')).toHaveText('$540.00')
    await expect(p.locator('.price')).not.toContainText('원')
    await expect(p.locator('#total')).not.toHaveAttribute('title')
    await expect(p.locator('.capacity b')).toHaveText('$2,600.00')
    await expect(p.locator('.ticket')).not.toContainText(/\d원/)
    await expect(p.locator('.position')).toContainText('$5,400.00')
    await expect(p.locator('.position')).not.toContainText(/\d원/)
    await p.getByLabel('수량', { exact: true }).fill('2')
    await p.getByLabel('지정가', { exact: true }).fill('540.01')
    await button(p, '매수 미리보기').click()
    await expect(p.getByRole('dialog')).toContainText('$540.01 × 2주')
    await expect(p.getByRole('dialog')).toContainText('$1,080.02')
    await expect(p.getByRole('dialog')).not.toContainText(/\d원|고시환율/)
    await button(p, '돌아가기').click()
    await expect(p.locator('#total')).not.toHaveAttribute('title')
    await button(p, '원화환산').click()
    await expect(p.locator('.position')).toContainText('7,572,690원')
    await expect(p.locator('.position')).not.toContainText(/\$\d/)
    await expect(p.locator('.ticket')).not.toContainText(/\d원/)
    await expect(p.locator('#total')).toHaveText('$1,080.02')
    await p.getByLabel('주문 계좌').selectOption('1')
    await expect(p.locator('.price')).not.toContainText('원')
    await expect(p.locator('.exchange-rates b')).toHaveText(['1,400.50원', '1,408.80원', '1,398.70원'])
    await expect(p.locator('.capacity b')).toHaveText('$1,400.00')
    await expect(p.locator('#total')).not.toHaveAttribute('title')
    await p.getByLabel('지정가', { exact: true }).fill('540.012')
    await expect(p.locator('#total')).not.toHaveAttribute('title')
    await expect(button(p, '매수 미리보기')).toBeDisabled()
  })

  test('HTS-08 최소 창에서 두 트레이스의 왼쪽 목록과 오른쪽 요청·응답을 동시에 본다', async ({ page: p }) => {
    await p.setViewportSize({ width: 1180, height: 740 })
    async function checkLayout() {
      await expect(p.locator('.payload pre')).toHaveCount(2)
      const split = await p.locator('.trace-drawer').evaluate((drawer) => {
        const rect = (q: string) => drawer.querySelector(q)!.getBoundingClientRect()
        const list = rect('.trace-index')
        const path = rect('.trace-view code')
        const request = rect('.payload > div:first-child pre')
        const response = rect('.payload > div:last-child pre')
        return (
          drawer.scrollHeight <= drawer.clientHeight + 1 &&
          drawer.scrollTop === 0 &&
          list.right <= path.left &&
          list.right <= request.left &&
          request.right <= response.left &&
          path.top >= list.top &&
          path.bottom <= request.top &&
          request.top === response.top &&
          response.bottom <= list.bottom &&
          request.height >= 200 &&
          response.height >= 200
        )
      })
      expect(split).toBe(true)
    }
    await p.locator('[data-id=closed]').click()
    await p.locator('.history tbody tr').filter({ hasText: '매수 취소' }).click()
    await button(p, '주문 트레이스').click()
    await checkLayout()
    await p.keyboard.press('Escape')
    for (const index of ['1', '0', '1', '0']) await p.getByLabel('주문 계좌').selectOption(index)
    await button(p, 'API 트레이스').click()
    await checkLayout()
    const path = p.locator('.trace-view code')
    const before = await path.textContent()
    const list = p.locator('.trace-index')
    const scrolled = await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop
    })
    expect(scrolled).toBeGreaterThan(0)
    await expect(path).toHaveText(before!)
    await checkLayout()
    await list.locator('button').last().click()
    await expect(path).not.toHaveText(before!)
    await checkLayout()
  })

  test('HTS-08 전체 트레이스와 주문별 트레이스의 대상, 경로, 멱등키와 복사', async ({ page: p }) => {
    await stubClipboard(p)
    if (app) {
      await button(p, 'API 트레이스').click()
      await expect(p.locator('.trace-index button').first()).toBeVisible()
    }
    const initial = app ? await p.locator('.trace-index button').count() : await p.evaluate('traces.length')
    if (app) await p.keyboard.press('Escape')
    await button(p, '매수 미리보기').click()
    await button(p, '돌아가기').click()
    await p.locator('[data-id=closed]').click()
    await p.locator('.history tbody tr').filter({ hasText: '매수 취소' }).click()
    await button(p, '주문 트레이스').click()
    await expect(p.locator('.trace-index button')).toHaveCount(2)
    if (!app) expect(await p.evaluate('traces.length')).toBe(initial)
    await expect(p.locator('.trace-view code')).toHaveText(
      'POST /api/v1/orders/KR-20261223-000-0000000054/cancel',
    )
    await expect(p.locator('.payload')).not.toContainText('Idempotency-Key')
    await expect(p.locator('.payload')).toContainText('KR-20261223-000-0000000060')
    if (app) {
      await expect(p.locator('.trace-index time').first()).toHaveText(/\d{2}:\d{2}:\d{2}\.000$/)
      await expect(p.locator('.trace-index')).not.toContainText(/GET|POST/)
      await expect(p.locator('.response-status strong')).toHaveText('200 OK')
    }
    await capture(p, 'order-trace')
    await button(p, '주문 상세로').click()
    await p.keyboard.press('Escape')
    await button(p, 'API 트레이스').click()
    await expect(p.locator('.trace-index')).not.toContainText(/주문 상세|주문 내역|호가|검증/)
    await expect(p.locator('.trace-index button')).toHaveCount(Number(initial))
    await expect(p.locator('.trace-view code')).toHaveText(
      'GET /api/v1/orders/sellable-quantity?symbol=005930&market=KOSPI',
    )
    await p.locator('.trace-index button').filter({ hasText: '주문 가능 금액' }).first().click()
    await expect(p.locator('.trace-view code')).toHaveText('GET /api/v1/orders/buyable-amount?currency=KRW')
    await p.locator('.trace-index button').filter({ hasText: '신규 주문' }).first().click()
    await expect(p.locator('.trace-view code')).toHaveText('POST /api/v1/orders')
    await capture(p, 'trace')
    await button(p, '기록 복사').click()
    const json = (await p.locator('body').getAttribute('data-copied'))!
    const entry = JSON.parse(json)
    expect(entry.mock).toBe(true)
    expect(entry.request.headers['account-sequence']).toBe('1')
    expect(entry.request.headers['Content-Type']).toBe('application/json')
    expect(entry.request.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/)
    expect(entry.request.body).toEqual({
      symbol: '005930',
      market: 'KOSPI',
      order_type: 'LIMIT',
      side: 'BUY',
      quantity: 10,
      price: 81900,
    })
    expect(entry.response.body.result.order_id).toBe('KR-20261223-000-0000000128')
    expect(json).not.toMatch(/authorization|token|cookie/i)
    await button(p, '비우기').click()
    await p.keyboard.press('Escape')
    await button(p, 'API 트레이스').click()
    await expect(p.locator('.trace-view')).toHaveCount(0)
    await expect(p.getByRole('dialog')).toContainText('기록이 없습니다')
  })
  if (!app)
    test('HTS-08 허용한 모의 요청 필드만 경로·기록과 복사에 남기고 100건을 유지한다', async ({ page: p }) => {
      await stubClipboard(p)
      await p.evaluate(`(()=>{
    const excluded='EXCLUDED'
    const sample={headers:{Authorization:excluded,Cookie:excluded},token:excluded,url:excluded,account_number:excluded,authorization:excluded,currency:'USD'}
    for(let i=0;i<110;i++) recordTrace('buyable',accounts[0],sample,{...sample,buying_power:i})
    recordTrace('sellable',accounts[0],{...sample,symbol:excluded},{...sample,sellable_quantity:1})
    recordTrace('cancel',accounts[0],null,{original_order_id:excluded,order_id:excluded})
    recordTrace('book',accounts[0],sample,sample)
  })()`)
      const records = await p.evaluate<Array<{ request: unknown; response: unknown }>>('traces')
      expect(records).toHaveLength(100)
      expect(JSON.stringify(records)).not.toContain('EXCLUDED')
      expect(records[0].request).toEqual({ headers: { 'account-sequence': '1' }, query: { currency: 'USD' } })
      expect(records[0].response).toMatchObject({ body: { result: { buying_power: 109 } } })
      await button(p, 'API 트레이스').click()
      await button(p, '기록 복사').click()
      await expect(p.locator('body')).toHaveAttribute('data-copied', /buying_power/)
      expect(await p.locator('body').getAttribute('data-copied')).not.toContain('EXCLUDED')
    })
  test('HTS-09 잔량 취소 후 원주문의 체결과 별도 취소 번호를 보존하고 가능 수량을 복구한다', async ({
    page: p,
  }) => {
    const history = p.locator('.history')
    await button(p, '매도').click()
    await expect(p.locator('.capacity')).toContainText('15주')
    await history.locator('tr').filter({ hasText: '부분 체결' }).click()
    await button(p, '주문 취소').click()
    await capture(p, 'cancel')
    await expect(p.getByRole('dialog')).toContainText('KR-20261223-000-0000000115')
    await button(p, '5주 취소 확정').click()
    await expect(p.getByRole('dialog')).toContainText('취소 완료')
    await expect(button(p, '주문 취소')).toHaveCount(0)
    await expect(p.locator('.capacity')).toContainText('20주')
    await p.locator('.linked-order').click()
    await expect(p.getByRole('dialog')).toContainText('잔량 종료')
    await expect(p.locator('.fills .row')).toHaveCount(2)
    await expect(p.getByRole('dialog')).toContainText('3 / 8주')
    await expect(button(p, '주문 취소')).toHaveCount(0)
    await button(p, '주문 트레이스').click()
    await expect(p.locator('.trace-view code')).toHaveText(
      'POST /api/v1/orders/KR-20261223-000-0000000115/cancel',
    )
    await expect(p.locator('.payload')).not.toContainText('Idempotency-Key')
    await p.keyboard.press('Escape')
    await button(p, '매수').click()
    await p.locator('[data-id=open]').click()
    await expect(history.locator('tbody tr')).toHaveCount(1)
    await history.locator('tbody tr').first().click()
    await button(p, '주문 취소').click()
    await button(p, '10주 취소 확정').click()
    await p.keyboard.press('Escape')
    await expect(p.locator('.capacity')).toContainText('4,459,000원')
    await p.locator('[data-id=open]').click()
    await expect(history.locator('tbody tr')).toHaveCount(0)
    await p.getByLabel('주문 계좌').selectOption('1')
    await expect(p.locator('.capacity')).toContainText('1,960,000원')
  })

  if (!app)
    test('HTS-11 수동 갱신은 현재 탭만 읽고 편집과 차트를 보존하며 중복 호출을 막는다', async ({
      page: p,
    }) => {
      const qty = p.getByLabel('수량', { exact: true })
      await qty.fill('3')
      await button(p, '6개월').click()
      const chart = await p.locator('.tv-lightweight-charts').elementHandle()
      const before = await p.evaluate<number>('traces.length')
      await button(p, '새로고침').click()
      await expect(button(p, '새로고침')).toBeDisabled()
      await p.evaluate('void refreshScreen()')
      await expect(p.locator('.price strong')).toHaveText('82,700원')
      await expect(p.locator('.refresh small')).toContainText('기준')
      await expect(p.locator('.book .last')).toContainText('82,700')
      await expect(p.locator('.legend')).toContainText('82,700')
      await expect(p.locator('.position')).toContainText('1,654,000원')
      await expect(p.getByLabel('지정가', { exact: true })).toHaveValue('82,600')
      await expect(qty).toHaveValue('3')
      await expect(button(p, '6개월')).toHaveAttribute('aria-pressed', 'true')
      expect(await chart!.evaluate((el) => el.isConnected)).toBe(true)
      expect(await p.evaluate('traces.length')).toBe(before + 2)
      expect(await p.evaluate('lookup.QQQ.price')).toBe(54000)
      await button(p, watchTitle).click()
      await button(p, '한국').click()
      await button(p, '등락률 정렬').click()
      await button(p, '새로고침').click()
      await expect(button(p, '새로고침')).toBeEnabled()
      await expect(button(p, '한국')).toHaveAttribute('aria-pressed', 'true')
      await expect(button(p, '등락률 정렬')).toHaveAttribute('aria-pressed', 'true')
      await expect(p.locator('.watch-row').filter({ hasText: '삼성전자' })).toContainText('82,600원')
      await button(p, assetsTitle).click()
      await button(p, '원화환산').click()
      await button(p, 'D+1').click()
      const value = await p.locator('.totals strong').first().textContent()
      await button(p, '새로고침').click()
      await expect(p.locator('.totals strong').first()).not.toHaveText(value!)
      await expect(button(p, '원화환산')).toHaveAttribute('aria-pressed', 'true')
      await expect(button(p, 'D+1')).toHaveAttribute('aria-pressed', 'true')
      await expect(p.locator('.totals .cash b')).toHaveText(['4,738,400원', '1,948,695원'])
      await button(p, '홈').click()
      await expect(button(p, '새로고침')).toHaveCount(0)
    })
  if (!app)
    test('HTS-11 수동 조회 실패 후 재시도와 늦은 응답 폐기', async ({ page: p }) => {
      await p.evaluate('window.normalRead=readQuotes; readQuotes=async()=>{throw Error("offline")}')
      await button(p, '새로고침').click()
      await expect(p.locator('.refresh')).toContainText('갱신 실패')
      await expect(p.locator('.price strong')).toHaveText('82,600원')
      await p.evaluate('readQuotes=window.normalRead')
      await button(p, '다시 시도').click()
      await expect(p.locator('.price strong')).toHaveText('82,700원')
      await p.evaluate(
        'readQuotes=ids=>new Promise(resolve=>{window.late=()=>resolve([{s:lookup[ids[0]],price:9999,last:{},book:{}}])})',
      )
      await button(p, '새로고침').click()
      await p.getByLabel('주문 계좌').selectOption('1')
      await p.evaluate('window.late()')
      expect(await p.evaluate('lookup["005930"].price')).toBe(82700)
      await button(p, '새로고침').click()
      await search(p, 'QQQ')
      await p.evaluate('window.late()')
      await expect(p.locator('.price strong')).toHaveText('$540.00')
      expect(await p.evaluate('lookup["005930"].price')).toBe(82700)
    })
  if (!app)
    test('HTS-03 얕거나 비어 있는 호가에는 모의 가격을 덧붙이지 않는다', async ({ page: p }) => {
      await p.evaluate('current().book={asks:[{price:82700,size:6}],bids:[]};render()')
      await expect(p.locator('.level')).toHaveCount(1)
      await expect(p.locator('.book-total b')).toHaveText(['6', '0'])
      await p.evaluate('current().book.asks=[];render()')
      await expect(p.locator('.level')).toHaveCount(0)
      await expect(p.locator('.book')).toContainText('호가가 없습니다')
    })

  test('HTS-13 국내 시장가의 가격 잠금, 비율 계산과 계좌별 주문 유형·지정가 복원', async ({ page: p }) => {
    const price = p.locator('[name=price]')
    const qty = p.getByLabel('수량', { exact: true })
    const firstAsk = p.locator('.level.ask').last()
    await expect(p.locator('.capacity')).toContainText('주문 가능 금액')
    await expect(p.locator('.capacity')).not.toContainText('매도 가능')
    await price.fill('81,900')
    await button(p, '시장가').click()
    await expect(price).toBeDisabled()
    await expect(price).toHaveValue('82,700')
    await expect(button(p, '예상 체결 가격 증가')).toBeDisabled()
    await expect(button(p, '예상 체결 가격 감소')).toBeDisabled()
    await expect(firstAsk).toBeDisabled()
    await expect(qty).toBeEnabled()
    await expect(p.locator('#total')).toHaveText('105,900원')
    await capture(p, 'ticket-market', '.ticket')
    await button(p, '50%').click()
    await expect(qty).toHaveValue('17')
    await button(p, '최대').click()
    await expect(qty).toHaveValue('34')
    await expect(p.locator('#total')).toHaveText('3,600,600원')
    await expect(p.locator('.amount span')).toHaveText('예상 주문 금액')
    await expect(p.locator('.order-basis')).toHaveText('상한가')
    await button(p, '매수 미리보기').click()
    const preview = p.getByRole('dialog')
    await expect(preview).toContainText('매수 · 시장가')
    await expect(preview).toContainText('상한가 기준 예상 주문 금액')
    await expect(preview).toContainText('105,900원 × 34주')
    await expect(preview.locator('.basis').last()).toHaveText('최우선 매도호가 기준 예상 체결 금액')
    await expect(preview.locator('.review strong')).toHaveText(['3,600,600원', '2,811,800원'])
    await button(p, '돌아가기').click()
    await qty.fill('35')
    await expect(button(p, '매수 미리보기')).toBeDisabled()
    await expect(p.locator('#error')).toContainText('34주')
    await expect(p.locator('#total')).toHaveText('—')
    await p.getByLabel('주문 계좌').selectOption('1')
    await expect(price).toBeEnabled()
    await expect(firstAsk).toBeEnabled()
    await p.getByLabel('주문 계좌').selectOption('0')
    await expect(firstAsk).toBeDisabled()
    await expect(qty).toHaveValue('35')
    await button(p, '지정가').click()
    await expect(price).toHaveValue('81,900')
    await expect(button(p, '매수 미리보기')).toBeEnabled()
    await firstAsk.click()
    await expect(price).toHaveValue('82,700')
  })

  test('HTS-13·16 미국 시장가의 주문 금액과 최우선 호가 기준 체결 금액을 구분하고 시세를 갱신한다', async ({
    page: p,
  }) => {
    await search(p, 'QQQ')
    const price = p.locator('[name=price]')
    await capture(p, 'us-limit-buy', '.ticket')
    await price.fill('540.012')
    await button(p, '시장가').click()
    await expect(price).toBeDisabled()
    await expect(price).toHaveValue('540.01')
    await expect(p.locator('.field.locked span')).toHaveText('예상 체결 가격')
    await expect(p.locator('.order-basis')).toHaveText('현재가 +7%')
    await expect(p.locator('#total')).toHaveText('$577.80')
    await expect(p.locator('#total')).not.toHaveAttribute('title')
    await expect(p.locator('.projection .row')).toHaveCount(2)
    await expect(p.locator('.projection strong')).toHaveText(['$521.82', '+3.48%'])
    await capture(p, 'us-market-buy', '.ticket')
    await button(p, '매수 미리보기').click()
    const preview = p.getByRole('dialog')
    await expect(preview).toContainText('현재가 +7% 기준 예상 주문 금액')
    await expect(preview).not.toContainText(/\d원/)
    await expect(preview).toContainText('$577.80 × 1주')
    await expect(preview.locator('.basis').last()).toHaveText('최우선 매도호가 기준 예상 체결 금액')
    await expect(preview.locator('.review strong')).toHaveText(['$577.80', '$540.01'])
    await expect(preview).toContainText('실제 주문 금액과 체결 금액은 달라질 수')
    await capture(p, 'us-market-preview', 'dialog')
    await button(p, '돌아가기').click()
    await button(p, '매도').click()
    await expect(price).toHaveValue('540.00')
    await expect(p.locator('.order-basis')).toHaveText('현재가 −7%')
    await expect(p.locator('#total')).toHaveText('$502.20')
    await expect(p.locator('#total')).not.toHaveAttribute('title')
    await expect(p.locator('.projection .row')).toHaveCount(1)
    await expect(p.locator('.projection strong')).toHaveText('+$20.00')
    await capture(p, 'us-market-sell', '.ticket')
    await button(p, '새로고침').click()
    await expect(price).toHaveValue('540.01')
    await expect(p.locator('.projection strong')).toHaveText('+$20.01')
    await button(p, '매수').click()
    await expect(price).toHaveValue('540.02')
    await expect(p.locator('#total')).toHaveText('$577.82')
    await button(p, '매도').click()
    if (app) await p.evaluate(() => Reflect.get(window, 'removeBids')())
    else await p.evaluate('current().book.bids = []; render()')
    await expect(price).toHaveValue('—')
    await expect(p.locator('#total')).toHaveText('—')
    await expect(p.locator('#total')).not.toHaveAttribute('title')
    await expect(p.locator('#error')).toContainText('호가')
    await expect(button(p, '매도 미리보기')).toBeDisabled()
    await button(p, '매수').click()
    await expect(button(p, '매수 미리보기')).toBeEnabled()
    await button(p, '지정가').click()
    await expect(price).toHaveValue('540.012')
    await expect(button(p, '매수 미리보기')).toBeDisabled()
  })

  test('HTS-14 매수 전후 평균 단가·수익률과 신규 매수, 잘못된 호가의 예상치 제거', async ({ page: p }) => {
    const price = p.locator('[name=price]')
    const projected = p.locator('.projection strong')
    await expect(projected).toHaveText(['78,695원', '+4.96%'])
    await price.fill('80,000')
    await p.getByLabel('수량', { exact: true }).fill('10')
    await p.locator('.ticket h2').click()
    await expect(p.locator('.ticket')).not.toContainText('보유 수량')
    await expect(p.locator('.projection small')).toHaveText(['78,500원', '+5.22%'])
    await expect(projected).toHaveText(['79,000원', '+4.56%'])
    await expect(p.locator('#total')).toHaveText('800,000원')
    await capture(p, 'ticket-buy', '.ticket')
    await price.fill('80,001')
    await expect(projected).toHaveCount(0)
    await expect(p.locator('.position')).toContainText('20주')
    await expect(p.locator('#total')).toHaveText('—')
    await expect(button(p, '매수 미리보기')).toBeDisabled()
    await search(p, '네이버')
    await expect(p.locator('.projection small')).toHaveText(['—', '—'])
    await expect(projected).toHaveText(['191,400원', '0.00%'])
    await button(p, '매도').click()
    await expect(button(p, '최대')).toBeDisabled()
    await expect(button(p, '매도 미리보기')).toBeDisabled()
  })

  test('HTS-14 매도 가능 수량과 보유 수량 구분, 일부 매도 손익과 전량 매도', async ({ page: p }) => {
    await button(p, '매도').click()
    const projected = p.locator('.projection strong')
    await expect(p.locator('.capacity')).toContainText('매도 가능 수량')
    await expect(p.locator('.capacity')).toContainText('15주')
    await expect(p.locator('.capacity')).not.toContainText('주문 가능 금액')
    await p.getByLabel('수량', { exact: true }).fill('5')
    await p.locator('.ticket h2').click()
    await expect(p.locator('.ticket')).not.toContainText('보유 수량')
    await expect(p.locator('.position')).toContainText('20주')
    await expect(p.locator('.position')).toContainText('+5.22%')
    await expect(projected).toHaveText(['+20,500원'])
    await capture(p, 'ticket-sell', '.ticket')
    await p.locator('[name=price]').fill('78,500')
    await expect(projected).toHaveText(['0원'])
    await p.locator('[name=price]').fill('77,500')
    await expect(projected).toHaveText(['−5,000원'])
    await button(p, '최대').click()
    await expect(projected).toHaveText(['−15,000원'])
    await p.getByLabel('주문 계좌').selectOption('1')
    await button(p, '매도').click()
    await button(p, '최대').click()
    await expect(p.locator('[name=qty]')).toHaveValue('8')
    await expect(projected).toHaveText(['−11,200원'])
    await expect(p.locator('.position')).toContainText('8주')
  })

  test('HTS-13 작은 창부터 큰 창까지 주문 입력 순서와 간격을 유지한다', async ({ page: p }) => {
    await search(p, 'QQQ')
    await button(p, '시장가').click()
    for (const [width, height] of [app ? [1180, 740] : [900, 760], [1200, 760], [1440, 900], [1920, 1200]]) {
      await p.setViewportSize({ width, height })
      const rows = await p.locator('.ticket form > *').evaluateAll((nodes) =>
        nodes.map((n) => {
          const { top, bottom } = n.getBoundingClientRect()
          return {
            name: n.classList[0] === 'row' ? n.classList[1] : n.classList[0],
            top,
            bottom,
            overflow: n.scrollWidth - n.clientWidth,
          }
        }),
      )
      expect(rows.map((row) => row.name)).toEqual([
        'sides',
        'types',
        'field',
        'field',
        'fractions',
        'capacity',
        'projection',
        'amount',
        'submit',
      ])
      const labelHeight = await p
        .locator('.field.locked span')
        .evaluate((n) => n.getBoundingClientRect().height)
      expect(labelHeight).toBeLessThan(24)
      expect(
        await p.locator('.projection').evaluate((n) => n.scrollHeight - n.clientHeight),
      ).toBeLessThanOrEqual(1)
      for (const [i, row] of rows.entries()) {
        expect(row.overflow, width + 'px ' + row.name).toBeLessThanOrEqual(1)
        if (i === 0) continue
        const gap = row.top - rows[i - 1].bottom
        expect(gap).toBeGreaterThanOrEqual(0)
        expect(gap).toBeLessThan(12)
      }
    }
  })

  test('HTS-15 주문·보유 잔고·보유 자산의 용어를 통일하고 평균 체결 가격을 구분한다', async ({ page: p }) => {
    const labels = ['보유 수량', '평균 단가', '평가 금액', '평가손익', '수익률']
    await expect(p.locator('.position .row > span')).toHaveText(labels)
    await expect(p.locator('.projection .row > span')).toHaveText(['예상 평균 단가', '예상 수익률'])
    await expect(p.locator('.amount span')).toHaveText('주문 금액')
    await button(p, '매도').click()
    await expect(p.locator('.projection .row > span')).toHaveText(['예상 실현손익'])
    await p.locator('.history tr').filter({ hasText: '부분 체결' }).click()
    const details = p.getByRole('dialog').locator('dl')
    await expect(details).toContainText('평균 체결 가격')
    await expect(details).not.toContainText('평균 단가')
    await p.keyboard.press('Escape')
    await button(p, assetsTitle).click()
    const accountLabels = app ? ['보유 수량', '평균 단가', '현재가', '투자 금액', '평가 금액', '수익률'] : labels
    for (const label of accountLabels) {
      await expect(button(p, label + ' 정렬')).toHaveCount(2)
    }
  })

  test('HTS-16 미국 시장가의 호가 단위와 주문 가능 수량, 적용 비율을 한 곳에서 변경한다', async ({
    page: p,
  }) => {
    await search(p, 'AAPL')
    const price = p.locator('[name=price]')
    const qty = p.locator('[name=qty]')
    await button(p, '시장가').click()
    await expect(price).toHaveValue('222.51')
    await expect(p.locator('#total')).toHaveText('$238.08')
    await button(p, '최대').click()
    await expect(qty).toHaveValue('10')
    await expect(p.locator('#total')).toHaveText('$2,380.80')
    await button(p, '50%').click()
    await expect(qty).toHaveValue('5')
    await qty.fill('11')
    await expect(p.locator('#error')).toContainText('현재가 +7% 기준 주문 가능 수량은 10주')
    await expect(button(p, '매수 미리보기')).toBeDisabled()
    await qty.fill('1')
    await button(p, '매도').click()
    await expect(price).toHaveValue('222.50')
    await expect(p.locator('#total')).toHaveText('$206.92')
    if (app) await p.evaluate(() => Reflect.get(window, 'changeOffset')(550))
    else await p.evaluate('marketRules.usOffsetBps=550;render()')
    await expect(p.locator('.order-basis')).toHaveText('현재가 −5.5%')
    await expect(price).toHaveValue('222.50')
    await expect(p.locator('#total')).toHaveText('$210.26')
    await button(p, '매수').click()
    await expect(price).toHaveValue('222.51')
    await expect(p.locator('#total')).toHaveText('$234.74')
    await button(p, '최대').click()
    await expect(qty).toHaveValue('11')
    await expect(p.locator('#total')).toHaveText('$2,582.14')
    await button(p, '매수 미리보기').click()
    await expect(p.getByRole('dialog')).toContainText('현재가 +5.5% 기준')
    await button(p, '돌아가기').click()
    await button(p, '지정가').click()
    await expect(price).toHaveValue('222.50')
    await expect(p.locator('#total')).toHaveText('$2,447.50')
    await search(p, '005930')
    await button(p, '시장가').click()
    await expect(p.locator('#total')).toHaveText('105,900원')
  })

  if (!app)
    test('HTS-16 미국 시장가 범위 밖 호가에서는 체결과 실현손익을 가정하지 않는다', async ({ page: p }) => {
      await search(p, 'QQQ')
      await p.evaluate('current().book.asks[0].price=57781;current().book.bids[0].price=50219')
      await button(p, '시장가').click()
      await expect(p.locator('#total')).toHaveText('$577.80')
      await expect(p.locator('[name=price]')).toHaveValue('—')
      await expect(p.locator('.projection')).toContainText('범위를 벗어나')
      await expect(p.locator('.position')).toContainText('10주')
      await button(p, '매도').click()
      await expect(p.locator('#total')).toHaveText('$502.20')
      await expect(p.locator('.projection strong')).toHaveCount(0)
      await button(p, '매도 미리보기').click()
      await expect(p.getByRole('dialog')).toContainText('체결 금액을 추정할 수 없습니다.')
    })

  test('HTS-17 국내·미국과 주문 유형을 바꿔도 같은 칸에 같은 정보를 표시하고 위치를 유지한다', async ({
    page: p,
  }) => {
    const form = p.locator('.ticket form')
    const layout = (selector = ':scope > *, .field input, .field button') =>
      form.locator(selector).evaluateAll((nodes) =>
        nodes.map((n) => {
          const { x, y, width, height } = n.getBoundingClientRect()
          return [x, y, width, height]
        }),
      )
    for (const [width, height] of [app ? [1180, 740] : [900, 620], [1200, 760], [1440, 900], [1920, 1200]]) {
      await p.setViewportSize({ width, height })
      const before = await layout()
      expect(before).toHaveLength(15)
      const projections = new Map<string, number[][]>()
      for (const symbol of ['005930', 'QQQ']) {
        await search(p, symbol)
        for (const side of ['매수', '매도']) {
          await button(p, side).click()
          for (const type of ['지정가', '시장가']) {
            await button(p, type).click()
            await button(p, '최대').click()
            const description = [width, symbol, side, type].join(' ')
            await expect(form.locator('.field span')).toHaveText([
              type === '지정가' ? '지정가' : '예상 체결 가격',
              '수량',
            ])
            await expect(form).not.toContainText(/최우선|고시환율|예상 체결 금액/)
            await expect(form).not.toContainText('보유 수량')
            await expect(form.locator('.projection .row')).toHaveCount(side === '매수' ? 2 : 1)
            if (side === '매도') {
              await expect(form.locator('.projection')).not.toContainText(/%|수익률|전량 매도/)
              await expect(form.locator('.projection svg')).toHaveCount(0)
            }
            const rows = await layout('.projection .row')
            if (!projections.has(side)) projections.set(side, rows)
            expect(rows, description).toEqual(projections.get(side))
            expect(await layout(), description).toEqual(before)
            const clipped = await form
              .locator('.amount, .capacity, .projection .row, .field input')
              .evaluateAll((nodes) =>
                nodes
                  .filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)
                  .map((n) => n.className),
              )
            expect(clipped, description).toEqual([])
          }
        }
      }
    }
  })
}
