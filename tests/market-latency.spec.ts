import { expect, test, type Page } from '@playwright/test'

// 합성 IPC가 서로의 인증 잠금을 공유하지 않으므로 여기서는 응답 이후 화면 대기만 측정한다.
async function prepare(page: Page, name: string) {
  await page.goto('/tests/?token-latency')
  await expect(page.locator('.price strong')).toHaveText('82,600원')
  await page.getByRole('button', { name, exact: true }).click()
  await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeEnabled()
}

test('UI-42 두 창에서 계좌와 대표 환율을 개별 지연시켜 현재가 표시 시간을 측정한다', async ({ page: a, context }) => {
  const b = await context.newPage()
  await Promise.all([prepare(a, '보유 자산'), prepare(b, 'QQQ')])
  await expect(b.locator('.price strong')).toHaveText('$540.12')
  let price = 550
  for (const scenario of ['baseline', 'account', 'rates']) {
    const samples = []
    for (let i = 0; i < 5; i++) {
      await a.evaluate(async (delay) => {
        await new Promise<void>((started) => {
          Reflect.set(window, 'latencyProbe', async (kind: string) => {
            if (kind !== 'account_snapshot') return
            started()
            if (delay) await new Promise((done) => setTimeout(done, delay))
          })
          document.querySelector<HTMLButtonElement>('[data-action="refresh"]')!.click()
        })
      }, scenario === 'account' ? 350 : 0)
      const sample = await b.evaluate(async ({ price, delay }) => {
        const node = document.querySelector('.price strong')!
        const counts: Record<string, number> = {}
        const now = () => Math.round(performance.now() * 10) / 10
        let start = 0, response = 0
        Reflect.set(window, 'latencyProbe', async (kind: string) => {
          counts[kind] = (counts[kind] ?? 0) + 1
          if (kind === 'market_rates' && delay) await new Promise((done) => setTimeout(done, delay))
          if (kind !== 'prices') return
          start = now()
          await new Promise((done) => setTimeout(done, 10))
          response = now()
          return [{ price: String(price), change: '1', rate: '0.001' }]
        })
        const frame = await new Promise<number>((done) => {
          const observer = new MutationObserver(() => {
            if (!node.textContent?.includes(String(price))) return
            observer.disconnect()
            requestAnimationFrame(() => done(now()))
          })
          observer.observe(node, { childList: true, subtree: true, characterData: true })
          document.querySelector<HTMLButtonElement>('[data-action="refresh"]')!.click()
        })
        return { start, response, frame, counts }
      }, { price: ++price, delay: scenario === 'rates' ? 350 : 0 })
      expect(sample.counts).toMatchObject({ prices: 1, book: 1, detail: 1, market_rates: 1, chart: 1 })
      samples.push([sample.start, sample.response, sample.frame])
      for (const page of [a, b])
        await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeEnabled()
    }
    console.log(scenario, JSON.stringify(samples))
  }
})
