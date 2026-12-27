import { expect, test, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const db = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('test-user-db')!))
const openWatch = async (p: Page) => {
  await p.goto('/tests/?token-read')
  await button(p, '관심 종목').click()
}

test('UI-48 이전 설정은 한 번만 가져오고, 최신 정렬·화면 모드와 비운 목록은 그대로 유지한다', async ({
  page: p,
}) => {
  await p.addInitScript(() => {
    localStorage.setItem('displayMode', 'dark')
    localStorage.setItem(
      'fomo.watch.v1',
      JSON.stringify({
        favorites: ['NASDAQ:QQQ'],
        groups: [{ id: 'legacy', name: '지수', members: ['NASDAQ:QQQ'] }],
      }),
    )
  })
  await openWatch(p)
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(p.locator('.watch-name')).toHaveCount(1)
  await expect(p.locator('.group-tabs')).toContainText('지수')
  expect((await db(p)).watch.value.sort).toEqual({ key: '', dir: 1 })
  await p.locator('.mode').click()
  await button(p, '현재가 정렬').click()
  await p.reload()
  await expect(button(p, '현재가 정렬')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.mode')).toHaveAttribute('title', /^시스템 자동/)
  expect(await p.evaluate(() => Reflect.get(window, 'commands'))).not.toContain('settings_backup')
  await p.locator('.watch-row .favorite').click()
  await button(p, '관심 해제').click()
  await expect(p.locator('.watch-page .empty')).toBeVisible()
  await p.reload()
  await expect(p.locator('.watch-page .empty')).toBeVisible()
  expect((await db(p)).watch.value.groups[0].members).toEqual([])
  expect(await p.evaluate(() => localStorage.getItem('displayMode'))).toBe('dark')
})

test('UI-48 다른 창에서 그룹을 저장하면 이전 편집기는 덮어쓰지 못한다', async ({ page: p, context }) => {
  await openWatch(p)
  const other = await context.newPage()
  await openWatch(other)
  for (const page of [p, other]) await button(page, '그룹 관리').click()
  await p.getByLabel('새 그룹 이름').fill('첫 번째')
  await button(p, '저장').click()
  await expect(other.locator('#group-error')).toContainText('다른 창')
  await expect(other.locator('#save-groups')).toBeDisabled()
  await other.keyboard.press('Escape')
  await expect(other.locator('.group-tabs')).toContainText('첫 번째')
  expect((await db(other)).watch.value.groups).toHaveLength(1)
})

test('UI-48 늦게 저장한 창의 변경 번호가 다르면 저장된 내용을 다시 표시한다', async ({ page: p }) => {
  await openWatch(p)
  await p.evaluate(() => {
    const key = 'test-user-db'
    const data = JSON.parse(localStorage.getItem(key)!)
    data.watch.revision++
    data.watch.value.favorites = ['NASDAQ:QQQ']
    localStorage.setItem(key, JSON.stringify(data))
  })
  await button(p, '종목명 정렬').click()
  await expect(p.locator('.watch-page [role=alert]')).toContainText('먼저 저장')
  await expect(p.locator('.watch-name')).toHaveCount(1)
  expect((await db(p)).watch.value.favorites).toEqual(['NASDAQ:QQQ'])
})

test('UI-48 설정에서 백업을 실행하고 성공과 실패를 구분한다', async ({ page: p }) => {
  await openWatch(p)
  await p.evaluate(() => Reflect.get(window, 'menu')('settings'))
  const backup = button(p, '지금 백업')
  const head = await p.locator('.backup-panel h3').boundingBox()
  expect(head!.height).toBeLessThan(30)
  await backup.click()
  await expect(p.locator('.backup-panel [role=status]')).toContainText('완료')
  if (process.env.FOMO_CAPTURE_DIR)
    await p.getByRole('dialog').screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/settings-backup.png' })
  await p.evaluate(() => sessionStorage.setItem('backup-fail', '1'))
  await backup.click()
  await expect(p.locator('.backup-panel [role=alert]')).toContainText('백업하지 못했어요')
  await expect(backup).toBeEnabled()
})
