import { test, expect, type Page } from '@playwright/test'
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const url = pathToFileURL('tests/fixtures/home/index.html').href

test('상위 폴더를 읽을 수 없는 오프라인 환경에서도 공통 스타일이 적용된다', async ({ page }, info) => {
  const folder = info.outputPath('home')
  await mkdir(folder, { recursive: true })
  for (const file of await readdir('tests/fixtures/home', { withFileTypes: true })) {
    if (file.isFile()) await copyFile('tests/fixtures/home/' + file.name, folder + '/' + file.name)
  }
  await page.setViewportSize({ width: 2155, height: 1043 })
  await page.goto(pathToFileURL(folder + '/index.html').href)
  await expect(page.locator('#donut path')).toHaveCount(2)
  await expect(page.locator('.mast')).toHaveCSS('display', 'flex', { timeout: 1000 })
  await expect(page.locator('nav')).toHaveCSS('height', '46px')
  await expect(page.locator('#total')).toHaveCSS('color', 'rgb(25, 39, 57)')
  await expect(page.locator('#deposit')).toHaveCSS('color', 'rgb(25, 39, 57)')
  await expect(page.locator('#profit')).toHaveCSS('color', 'rgb(178, 47, 79)')
  const content = (await page.locator('.home-page').boundingBox())!
  expect(content.width).toBe(1390)
  expect(content.x + content.width / 2).toBeCloseTo(2155 / 2, 0)
  await page.locator('#theme').click()
  await expect(page.locator('#total')).toHaveCSS('color', 'rgb(232, 238, 247)')
  await expect(page.locator('#deposit')).toHaveCSS('color', 'rgb(232, 238, 247)')
  await expect(page.locator('#profit')).toHaveCSS('color', 'rgb(255, 115, 136)')
})

test('홈 요약은 잔고 규모와 표시 통화가 바뀌어도 좌우 너비와 여백이 같다', async ({ page }) => {
  await page.goto(url)
  for (const width of [1180, 1320, 2155]) {
    await page.setViewportSize({ width, height: 840 })
    for (const scale of ['1', '1150']) {
      await page.locator('[data-scale="' + scale + '"]').click()
      for (const converted of [false, true]) {
        const [left, right] = await page.locator('.summary-card > div').evaluateAll((blocks) =>
          blocks.map((block) => {
            const box = block.getBoundingClientRect()
            const label = block.querySelector('h3')!.getBoundingClientRect()
            const amount = block.querySelector('.figure')!.getBoundingClientRect()
            return [box.width, label.left - box.left, box.right - amount.right, amount.top]
          }),
        )
        for (const [i, value] of left.entries())
          expect(Math.abs(value - right[i]), [width, scale, converted, i].join(' ')).toBeLessThanOrEqual(1)
        const [krw, usd] = await page
          .locator('#cash > span')
          .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top))
        expect(krw, [width, scale, converted].join(' ')).toEqual(usd)
        await page.locator('#currency').click()
      }
    }
  }
})

async function capture(page: Page, name: string) {
  if (!process.env.FOMO_CAPTURE_DIR) return
  await page.mouse.move(50, 8)
  await page.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/' + name + '.png', animations: 'disabled' })
}

test('홈 시안에서 국가와 종목을 선택하고 통화를 바꿔도 기준 금액과 비중이 유지된다', async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 840 })
  await page.goto(url)
  const rows = page.locator('tbody tr')
  const ring = page.locator('#donut')
  const total = await page.locator('#total').innerText()
  await expect(page.locator('.summary-card')).not.toContainText('투자 금액')
  await expect(page.locator('#deposit')).toHaveText('4,949,430원')
  await expect(page.locator('#profit')).toHaveText('+8,040,234원 (+10.09%)')
  await expect(page.locator('th')).toHaveText(['종목명', '비중', '보유 수량', '현재가', '평가 금액', '수익률'])
  const qqq = page.locator('[data-stock=QQQ] td')
  await expect(qqq.nth(2)).toHaveText('21주')
  await expect(qqq.nth(3)).toHaveText('$540.00')
  await expect(qqq.nth(4)).toHaveText('$11,340.00')
  await expect(rows).toHaveCount(10)
  await expect(ring.locator('path')).toHaveCount(2)
  await capture(page, 'all')

  const box = (await ring.boundingBox())!
  const x = box.x + box.width * 0.1
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await expect(page.locator('#center')).toContainText('미국')
  await expect(page.locator('tr.marked')).toHaveCount(5)
  await page.mouse.click(x, y)
  await expect(page.locator('[data-scope=us]')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(5)
  await expect(ring.locator('path')).toHaveCount(5)
  await expect(page.locator('#total')).toHaveText(total)
  await capture(page, 'us')
  await page.locator('[data-stock=AAPL]').hover()
  await expect(page.locator('[data-slice=AAPL]')).toHaveClass(/lit/)
  await page.locator('[data-slice=QQQ]').press('Enter')
  await expect(page.locator('[data-stock=QQQ]')).toHaveClass(/pinned/)
  const weights = await page.locator('.weight').allTextContents()
  await page.locator('#currency').click()
  await expect(page.locator('#cash')).toContainText('달러 환산')
  await expect(page.locator('#deposit')).toHaveText('4,949,430원')
  await expect(rows.first()).toContainText('756,000원')
  await expect(qqq.nth(4)).toHaveText('15,876,000원')
  expect(await page.locator('.weight').allTextContents()).toEqual(weights)
  await page.locator('#center').click()
  await expect(rows).toHaveCount(10)
  await page.locator('[data-scope=kr]').click()
  await page.locator('#theme').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await capture(page, 'kr-dark')
  await page.locator('[data-sort=quantity]').click()
  await expect(rows.first()).toContainText('삼성전자')
  await page.locator('[data-sort=rate]').click()
  await expect(rows.first()).toContainText('SK하이닉스')
  await page.locator('[data-sort=rate]').click()
  await expect(rows.first()).toContainText('NAVER')
  await page.locator('#cash-info').hover()
  await expect(page.locator('#daily dd')).toHaveText(['5,277,830원', '5,097,830원', '4,949,430원'])
  await expect(page.locator('#daily .minimum dd')).toHaveText(await page.locator('#deposit').innerText())
  await page.keyboard.press('Escape')
  await expect(page.locator('#daily')).toBeHidden()
})

test('홈 표에서 한 행만 강조하고 칸 사이를 이동해도 차트를 다시 그리지 않는다', async ({ page }) => {
  await page.goto(url)
  const marked = page.locator('tbody tr.marked')
  const row = page.locator('[data-stock=QQQ]')
  await row.locator('.entry small').hover()
  await expect(marked).toHaveCount(1)
  await expect(marked).toHaveAttribute('data-stock', 'QQQ')
  await expect(page.locator('[data-slice=us]')).toHaveClass(/lit/)
  const center = await page.locator('#center strong').elementHandle()
  await row.locator('td').last().hover()
  expect(await center!.evaluate((el) => el.isConnected)).toBe(true)
  await expect(row.locator('td').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(row.locator('td').last()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const box = (await row.boundingBox())!
  await page.mouse.move(box.x + 35, box.y + box.height * 2.5, { steps: 6 })
  await expect(marked).toHaveAttribute('data-stock', 'AAPL')
  await page.locator('[data-country=kr]').hover()
  await expect(marked).toHaveCount(5)
  await page.mouse.move(10, 10)
  await expect(marked).toHaveCount(0)
  await row.focus()
  await expect(marked).toHaveAttribute('data-stock', 'QQQ')
})

test('홈 시안의 큰 잔고는 도넛에서만 줄이고 마우스나 키보드로 전체 금액을 확인한다', async ({ page }) => {
  await page.goto(url)
  const center = page.locator('#center')
  const tooltip = () => center.evaluate((el) => getComputedStyle(el, '::after').content)
  await expect(center.locator('strong')).toHaveText('87,696,554원')
  for (const [label, compact, full] of [
    ['100억대', '약 100.85억 원', '10,085,103,710원'],
    ['1,000억대', '약 1,008.51억 원', '100,851,037,100원'],
  ]) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(center.locator('strong')).toHaveText(compact)
    await expect(page.locator('#total')).toHaveText(full)
    await center.hover()
    expect(await tooltip()).toContain(full)
    await page.mouse.move(10, 10)
    await page.locator('#donut path').last().focus()
    await page.keyboard.press('Tab')
    await expect(center).toBeFocused()
    expect(await tooltip()).toContain(full)
  }
  await page.setViewportSize({ width: 1320, height: 840 })
  await page.locator('[data-scale="1150"]').click()
  await expect(page.locator('#cash')).toContainText('4,007,980,000원')
  await expect(page.locator('tbody tr').first().locator('td').nth(4)).toHaveText('25,172,350,000원')
  await capture(page, 'large')
  for (const [width, height] of [
    [1180, 740],
    [1320, 840],
    [2155, 1043],
  ]) {
    await page.setViewportSize({ width, height })
    for (const scope of ['all', 'kr', 'us']) {
      await page.locator('[data-scope=' + scope + ']').click()
      for (const pass of [0, 1]) {
        const overflow = await page
          .locator('main,.summary-card,.figure,#cash,.mix,#legend,#center,.positions td')
          .evaluateAll((els) =>
            els
              .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
              .map((el) => el.id || el.className || el.tagName),
          )
        expect(overflow, [width, scope, pass].join(' ')).toEqual([])
        await page.locator('#currency').click()
      }
    }
  }
  await page.locator('[data-scope=all]').click()
  await page.getByRole('button', { name: '기본', exact: true }).click()
  await expect(center).not.toHaveAttribute('data-exact')
  await expect(center.locator('strong')).toHaveText('87,696,554원')
})

test('홈 시안은 전체 창 대신 잔고 표만 스크롤한다', async ({ page }) => {
  await page.goto(url)
  await page.locator('#currency').click()
  for (const [width, height] of [
    [1180, 740],
    [1320, 840],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    const overflow = await page
      .locator('main,.positions,.mix,#cash')
      .evaluateAll((elements) =>
        elements.map((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
      )
    expect(overflow).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
      [0, expect.any(Number)],
    ])
    expect(overflow[3][1]).toBeGreaterThan(0)
    if (width === 1180) await capture(page, 'compact')
  }
  await page.locator('tbody tr').last().scrollIntoViewIfNeeded()
  await expect(page.locator('th').first()).toBeInViewport({ ratio: 1 })
})
