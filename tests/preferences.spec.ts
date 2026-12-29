import { expect, test, type Page } from '@playwright/test'
import { workspaceWrites } from '../src/shell/workspaceWrites'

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

for (const secondary of [false, true]) {
  test(`UI-48 ${secondary ? '보조' : '기본'} 창 백업은 대기 중인 기본 창 저장 실패를 확인하고 재시도한다`, async ({
    page: p,
    context,
  }) => {
    await openWatch(p)
    const target = secondary ? await context.newPage() : p
    if (secondary) {
      let request = 0
      await target.exposeFunction('preparePeers', async () => {
        const id = String(++request)
        await p.evaluate(async (id) => {
          await Reflect.get(window, 'emit')('settings-flush', id)
          sessionStorage.setItem('flush-request', id)
        }, id)
        const reply = () =>
          p.evaluate(
            (id) =>
              Reflect.get(window, 'calls').find(
                (c: { command: string; args: { id?: string } }) =>
                  c.command === 'settings_flushed' && c.args.id === id,
              )?.args.ok,
            id,
          )
        await expect.poll(reply).not.toBeUndefined()
        return reply()
      })
      await openWatch(target)
    }
    const count = (page: Page, name: string) =>
      page.evaluate((name) => Reflect.get(window, 'commands').filter((c: string) => c === name).length, name)
    const initial = await count(target, 'settings_backup')
    const saves = await count(p, 'workspace_save')
    await p.evaluate(() => sessionStorage.setItem('delay-save', '1'))
    await button(p, '홈').click()
    await expect.poll(() => count(p, 'workspace_save')).toBe(saves + 1)
    await target.evaluate(() => Reflect.get(window, 'menu')('settings'))
    await button(target, '지금 백업').click()
    await expect(button(target, '백업 중')).toBeDisabled()
    if (secondary)
      await expect.poll(() => p.evaluate(() => sessionStorage.getItem('flush-request'))).toBe('1')
    await p.evaluate(() => window.dispatchEvent(new Event('fail-save')))
    await expect(target.locator('.backup-panel [role=alert]')).toBeVisible()
    expect(await count(target, 'settings_backup')).toBe(initial)
    await button(target, '지금 백업').click()
    await expect(target.locator('.backup-panel [role=status]')).toContainText('완료')
    expect(await count(target, 'settings_backup')).toBe(initial + 1)
    expect(await count(p, 'workspace_save')).toBe(saves + 2)
    expect(await p.evaluate(() => JSON.parse(sessionStorage.tabs)[0].view.page)).toBe('home')
  })
}

test('UI-48 늦은 저장과 원래 상태로의 복귀가 최신 탭을 덮어쓰지 않는다', async () => {
  const a = [{ moduleId: 'trading', title: '주식 거래' }]
  const b = [{ moduleId: 'trading', title: '주식 거래 2' }]
  const seen: string[] = []
  let fail = false
  const queue = workspaceWrites(
    async (tabs) => {
      seen.push(tabs[0].title)
      if (fail) throw Error('unavailable')
    },
    () => {},
  )
  queue.restore(a)
  queue.enqueue(b)
  const waiting = queue.flush()
  queue.enqueue(a)
  await waiting
  expect(seen).toEqual([b[0].title, a[0].title])
  fail = true
  queue.enqueue(b)
  await expect(queue.flush()).rejects.toThrow('UNSAVED_WORKSPACE')
  queue.enqueue(a)
  await queue.flush()
  expect(seen).toHaveLength(3)
})

test('UI-48 A → B → A 두 쓰기가 모두 실패해도 최신 탭을 다시 저장한다', async () => {
  const a = [{ moduleId: 'trading', title: 'A' }]
  const b = [{ moduleId: 'trading', title: 'B' }]
  const seen: string[] = []
  const queue = workspaceWrites(
    async (tabs) => {
      seen.push(tabs[0].title)
      if (seen.length <= 2) throw Error('unavailable')
    },
    () => {},
  )
  queue.restore(a)
  queue.enqueue(b)
  queue.enqueue(a)
  await expect(queue.flush()).rejects.toThrow('UNSAVED_WORKSPACE')
  expect(seen).toEqual(['B', 'A'])
  await Promise.all([queue.flush(), queue.flush()])
  await queue.flush()
  expect(seen).toEqual(['B', 'A', 'A'])
})
