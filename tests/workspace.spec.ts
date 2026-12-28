import { expect, test, type Page } from '@playwright/test'
import config from '../src-tauri/tauri.conf.json' with { type: 'json' }
import {
  formatAccountNumber,
  instrumentDirectory,
  initialDraft,
  money,
  security,
  units,
  type Account,
} from '../src/trading/model'
import { parse, validate, marketRules, marketPrice } from '../src/trading/ticket'
import { entries, clear, traceCapacity, traceOrder } from '../src/trading/trace'
import demo from './fixtures/workspace.json' with { type: 'json' }
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const stock = async (p: Page, name = '069500') => {
  const query = p.getByRole('combobox', { name: '종목 검색' })
  await query.fill(name)
  await query.press('Enter')
}
const action = (p: Page, name: string) =>
  p.evaluate((a) => (window as unknown as { menu: (a: string) => Promise<void> }).menu(a), name)
const quantity = (p: Page) => p.getByRole('textbox', { name: '수량', exact: true })
const preview = (p: Page) => button(p, '매수 미리보기')
const snapshotCount = (p: Page) =>
  p.evaluate(() => {
    const commands: string[] = Reflect.get(window, 'commands')
    return commands.filter((name) => name === 'workspace_snapshot').length
  })

test('UI-01~04 두 단계 탭과 종목·계좌별 조건, 시세 공유', async ({ page: p }) => {
  await p.goto('/tests/')
  await expect(p.locator('.stock-tab.chosen')).toContainText('삼성전자')
  await expect(p.locator('.space')).toHaveCount(1)
  await expect(p.locator('.mock')).toHaveCount(0)
  for (let i = 0; i < 2; i++)
    for (const name of ['홈', '보유 자산', '관심 종목', '삼성전자', 'QQQ']) {
      await button(p, name).click()
      await expect(p.locator('.space')).toHaveCount(1)
      await expect(button(p, name)).toHaveAttribute('aria-pressed', 'true')
    }
  await stock(p)
  await quantity(p).fill('10')
  await stock(p, 'QQQ')
  await expect(p.locator('[name=price]')).toHaveValue('540.00')
  await expect(quantity(p)).toHaveValue('1')
  await button(p, '지정가 증가').click()
  await expect(p.locator('#total')).toHaveText('$540.01')
  await stock(p)
  await expect(p.locator('#total')).toHaveText('724,800원')
  await button(p, '새 작업 공간').click()
  await stock(p, 'QQQ')
  await button(p, '1년').click()
  await button(p, '작업 공간 주식 거래').click()
  await expect(quantity(p)).toHaveValue('10')
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(button(p, '1년')).toHaveAttribute('aria-pressed', 'true')
  expect(await snapshotCount(p)).toBe(1)
})
test('UI-05 금액과 수량 검증, 큰 금액 정밀도', () => {
  const krw = security(demo.instruments.find((i) => i.symbol === '069500')!)
  const a: Account = demo.portfolios[0]
  for (const qty of ['', '0', '-1', '1.5', '1e2', '1000000000000'])
    expect(validate(krw, a, { ...initialDraft(krw), qty }).error).toBeTruthy()
  for (const price of ['', '0', '-10', '72481', '5.5', '5abc', '1e5', '1,23,000'])
    expect(validate(krw, a, { ...initialDraft(krw), price }).error).toBeTruthy()
  expect(parse('0.001', true)).toBeNull()
  const usd = security(demo.instruments[1])
  const result = validate(usd, a, { ...initialDraft(usd), qty: '999999999999', price: '999999999999.99' })
  expect(money(result.total, usd)).toBe('$999,999,999,998,990,000,000,000.01')
  expect(result.error).toBeTruthy()
})
test('HTS-16 미국 시장가 경계와 범위 밖 호가', () => {
  const s = security(demo.instruments[1])
  const a = demo.portfolios[0]
  s.book = [
    { side: 'ASK', price: 57781n, quantity: '2', size: 2n },
    { side: 'BID', price: 50219n, quantity: '1', size: 1n },
  ]
  for (const side of ['매수', '매도'] as const) {
    const o = validate(s, a, { ...initialDraft(s), type: 'MARKET', side })
    expect(o.amount).toBeNull()
    expect(o.fill).toBeNull()
    expect(o.error).toBe('')
  }
  const original = marketRules.usOffsetBps
  try {
    marketRules.usOffsetBps = 10000
    expect(marketPrice(s, true)).toBeNull()
  } finally {
    marketRules.usOffsetBps = original
  }
})
test('HTS-08 트레이스에 모의 허용 필드만 남기고 1,000건에서 자른다', () => {
  const s = security(demo.instruments[0])
  const a = demo.portfolios[0]
  clear()
  for (let n = 0; n < 501; n++) traceCapacity(a, s, '15:20:00')
  expect(entries()).toHaveLength(1000)
  const payload = { ...a.orders[0], extra: '비공개', headers: { authorization: '비공개' } }
  traceOrder(a.accountSequence, s, payload)
  traceOrder(a.accountSequence, s, { ...payload, id: '비공개' })
  expect(entries()).toHaveLength(1000)
  expect(JSON.stringify(entries())).not.toMatch(/비공개|authorization|cookie|token/i)
  expect(entries()[0].request.headers['Idempotency-Key']).toBeTruthy()
  clear()
})

test('UI-16 지정가 버튼과 방향키는 입력한 가격에서 다음 유효 호가로 이동한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await stock(p)
  const price = p.getByRole('textbox', { name: '지정가' })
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
      await button(p, '지정가 ' + label).click()
      await expect(price).toHaveValue(Number(expected).toLocaleString('ko-KR'))
      await expect(preview(p)).toBeEnabled()
      await price.fill(input)
      await price.press(key)
      await expect(price).toHaveValue(Number(expected).toLocaleString('ko-KR'))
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

test('UI-16 보유 자산의 소수 환율과 미국 주문 미리보기의 달러 단위', async ({ page: p }) => {
  await p.goto('/tests/')
  await button(p, '보유 자산').click()
  await expect(p.locator('.base-rate b')).toHaveText('1,400.50원')
  await stock(p, 'QQQ')
  await preview(p).click()
  await expect(p.getByRole('dialog')).toContainText('$540.00')
  await expect(p.getByRole('dialog')).not.toContainText(/\d원|고시환율/)
})

test('HTS-10 관심 종목은 조회 가능한 주식계좌의 최소 순번을 쓰고 없으면 고시환율을 구분한다', async ({
  page: p,
}) => {
  for (const query of ['fx-sequence', 'fx-mixed', 'fx-unavailable']) {
    await p.goto('/tests/?' + query)
    await button(p, '관심 종목').click()
    await button(p, '원화환산').click()
    const qqq = p.locator('.watch-row').filter({ hasText: 'Invesco QQQ' })
    if (query === 'fx-unavailable') {
      await expect(p.locator('.exchange-rates')).toContainText('조회 불가 · 고시환율 기준')
      await expect(p.locator('.fx-pair')).toHaveCount(0)
      await expect(qqq).toContainText('756,270원')
    } else {
      await expect(p.locator('.fx-help small')).toHaveText('모의 계좌 02')
      await expect(qqq).toContainText('755,298원')
    }
  }
})

test('HTS-10 보유 자산은 최소 순번의 환율을 표시하고 서로 다른 경우에만 비교를 제공한다', async ({
  page: p,
}) => {
  await p.goto('/tests/?fx-sequence')
  await button(p, '보유 자산').click()
  const rates = p.locator('.exchange-rates')
  const info = button(p, '환율 안내')
  const help = rates.getByRole('tooltip')
  await expect(rates.locator('b')).toHaveText(['1,400.50원', '1,408.80원', '1,398.70원'])
  await info.focus()
  await expect(help.locator('small')).toHaveText('모의 계좌 02 기준')
  await expect(help.getByRole('table')).toBeVisible()
  await p.evaluate(() =>
    Reflect.get(window, 'emit')('account-updated', {
      sessionId: 'demo-s1',
      accountRef: 'demo-01',
      revision: 2,
      dataAt: '2026-12-23T15:20:01+09:00',
      baseRate: '1400.50',
      exchangeRates: [
        { accountSequence: 2, isOpenapiOrderable: true, buyRate: '1405.15', sellRate: '1402.35' },
        { accountSequence: 10, isOpenapiOrderable: true, buyRate: '1405.15', sellRate: '1402.35' },
      ],
      summary: { stocks: '25268500', cash: '6689069', total: '31957569' },
    }),
  )
  await expect(help.getByRole('table')).toHaveCount(0)
  await expect(help).toBeVisible()
  await expect(help).toContainText('서울외국환중개')
  await expect(help).not.toContainText('원화환산')
  await expect(info).toBeFocused()
  await expect(rates.locator('b')).toHaveText(['1,400.50원', '1,405.15원', '1,402.35원'])
})

test('HTS-10 기준 계좌의 조회 실패와 복구 시 다른 계좌의 환율을 쓰지 않는다', async ({ page: p }) => {
  await p.goto('/tests/?fx-failed')
  await button(p, '관심 종목').click()
  await button(p, '원화환산').click()
  const qqq = p.locator('.watch-row').filter({ hasText: 'Invesco QQQ' })
  await expect(p.locator('.fx-help small')).toHaveText('모의 계좌 01')
  await expect(p.locator('.fx-pair')).toContainText('조회 불가 · 고시환율 기준')
  await expect(qqq).toContainText('756,270원')
  await button(p, '보유 자산').click()
  await expect(p.locator('.positions .dollars b')).toHaveText(['1,190,425원', '756,697원'])
  await expect(p.locator('.exchange-rates b')).toHaveText(['1,400.50원'])
  await button(p, '환율 안내').hover()
  await expect(p.getByRole('tooltip').getByRole('cell')).toHaveText([
    '조회 불가 · 고시환율 기준',
    '1,408.80원',
    '1,398.70원',
  ])
  await p.keyboard.press('Escape')
  await button(p, '관심 종목').click()
  await button(p, '새로고침').click()
  await expect(p.locator('.fx-pair b')).toHaveText(['1,405.15원', '1,402.35원'])
  await expect(qqq).toContainText('757,269원')
})

test('HTS-05 센트 미만의 달러와 음수 예수금을 보존하고 환산 후 반올림한다', async ({ page: p }) => {
  await p.goto('/tests/?fx-cash')
  await button(p, '보유 자산').click()
  await expect(p.locator('.dollars b')).toHaveText(['$74.91', '$74.9134', '−$0.0034'])
  await button(p, '원화환산').click()
  await expect(p.locator('.dollars b')).toHaveText(['105,050원', '105,055원', '−5원'])
  await button(p, 'D+1').click()
  await expect(p.locator('.positions .deposit b').first()).toHaveText('−396,872원')
  await expect(p.locator('.totals .dollars b')).toHaveText('105,050원')
})

test('HTS-10 환율 이벤트는 순번으로 매칭하고 보유 현금과 관심 종목을 갱신한다', async ({ page: p }) => {
  await p.goto('/tests/?fx-sequence')
  await button(p, 'QQQ').click()
  await button(p, '원화환산').click()
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.payload')).toContainText('"account-sequence": "10"')
  const count = await p.locator('.trace-index button').count()
  await p.keyboard.press('Escape')
  await p.evaluate(() =>
    Reflect.get(window, 'emit')('account-updated', {
      sessionId: 'demo-s1',
      accountRef: 'demo-01',
      revision: 2,
      dataAt: '2026-12-23T15:20:01+09:00',
      baseRate: '1400.50',
      exchangeRates: [
        { accountSequence: 2, isOpenapiOrderable: true, buyRate: '1408.90', sellRate: '1398.80' },
        { accountSequence: 10, isOpenapiOrderable: true, buyRate: '1405.25', sellRate: '1402.45' },
      ],
      summary: { stocks: '25261881', cash: '6687234', total: '31949115' },
    }),
  )
  await expect(p.locator('.exchange-rates b')).toHaveText(['1,400.50원', '1,405.25원', '1,402.45원'])
  await expect(p.locator('.price strong')).toHaveText('$540.00')
  await expect(p.locator('.price')).not.toContainText('원')
  await expect(p.locator('.position')).toContainText('7,573,230원')
  await expect(p.locator('#total')).toHaveText('$540.00')
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-index button')).toHaveCount(count)
  await p.keyboard.press('Escape')
  await button(p, '관심 종목').click()
  await expect(p.locator('.fx-pair b')).toHaveText(['1,408.90원', '1,398.80원'])
  await expect(p.locator('.watch-row').filter({ hasText: 'Invesco QQQ' })).toContainText('755,352원')
  await button(p, '보유 자산').click()
  await expect(p.locator('.totals .dollars b')).toHaveText('1,948,834원')
  await expect(p.locator('.totals .deposit b')).toHaveText('6,425,790원')
})

test('UI-17 수량 버튼과 방향키는 유효한 수량만 범위 안에서 증감한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await stock(p)
  const field = quantity(p)
  const increase = button(p, '수량 증가')
  const decrease = button(p, '수량 감소')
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
      await expect(p.locator('#total')).toHaveText('—')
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
  await expect(p.locator('#total')).toHaveText('724,800원')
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
  await stock(p)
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
  await expect(p.locator('.history tbody tr')).toHaveCount(1)
  expect(requests).toEqual([])
  const commands: string[] = await p.evaluate(() => Reflect.get(window, 'commands'))
  expect([...new Set(commands)].sort()).toEqual([
    'credential_session',
    'credential_startup',
    'initial_display_mode',
    'instrument_catalog',
    'market_chart',
    'market_watch',
    'mock_traces',
    'settings_backup',
    'settings_read',
    'settings_save',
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
  await expect(button(p, '값 0')).toBeVisible()
  await action(p, 'close-tab')
  await expect(p.getByRole('dialog')).toContainText('카운터 2')
  await button(p, '작업 공간 닫기').click()
  await expect(button(p, '값 1')).toBeVisible()
  await action(p, 'close-tab')
  await button(p, '작업 공간 닫기').click()
  await expect(p.getByText('새 작업 공간')).toBeVisible()
  await action(p, 'settings')
  await expect(p.getByRole('dialog')).toContainText('인증에서 조회 연결')
  await action(p, 'new-tab')
  await expect(p.locator('.space')).toHaveCount(0)
  await expect(p.getByText('새 작업 공간')).toBeVisible()
  await p.keyboard.press('Escape')
  await action(p, 'new-tab')
  await expect(p.locator('.space')).toHaveCount(1)
  await expect(button(p, '값 0')).toBeVisible()
})

test('UI-12 주식 거래에서만 종목 검색과 단축키를 제공한다', async ({ page: p }) => {
  await p.goto('/tests/?modules')
  const search = p.getByRole('combobox', { name: '종목 검색' })
  await expect(search).toBeVisible()
  await quantity(p).fill('9')
  await p.keyboard.press('Meta+k')
  await expect(search).toBeFocused()
  await action(p, 'new-tab')
  await expect(button(p, '카운터 열기')).toBeVisible()
  await expect(p.locator('.search, .mock')).toHaveCount(0)
  await button(p, '카운터 열기').click()
  await p.keyboard.press('Meta+k')
  await expect(p.locator('.search, .mock')).toHaveCount(0)
  await action(p, 'refresh')
  expect(await snapshotCount(p)).toBe(1)
  await action(p, 'close-tab')
  await expect(p.getByRole('dialog')).toContainText('카운터 작업 공간')
  await button(p, '작업 공간 닫기').click()
  await expect(quantity(p)).toHaveValue('9')
  await expect(search).toHaveValue('')
  await p.keyboard.press('Meta+k')
  await expect(search).toBeFocused()
})

test('UI-34 고정 메뉴와 공통 검색창은 실계좌와 모의 화면에서 동일하다', async ({ page: p }) => {
  for (const url of ['/tests/', '/tests/?token-read']) {
    await p.goto(url)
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
  }
})

const tabOrder = (p: Page) =>
  p.locator('.stock-tab [data-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-id')))

async function dragTab(p: Page, id: string, target: string, cancel = false) {
  const start = (await p.locator(`.stock-tab [data-id="${id}"]`).boundingBox())!
  const end = (await p.locator(target).boundingBox())!
  await p.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await p.mouse.down()
  await p.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 6 })
  if (cancel) await p.keyboard.press('Escape')
  await p.mouse.up()
}

test('UI-35 종목 이동은 선택·초안·계좌·기간을 보존하고 목록과 복원 순서에 반영된다', async ({ page: p }) => {
  await p.goto('/tests/')
  await stock(p)
  await p.getByLabel('주문 계좌').selectOption('1')
  await button(p, '1년').click()
  await quantity(p).fill('13')
  const chart = await p.locator('.plot').elementHandle()
  const count = (await calls(p, 'market_watch')).length
  await dragTab(p, '069500', '.stock-tab:first-child')
  expect(await tabOrder(p)).toEqual(['069500', '005930', 'QQQ'])
  await dragTab(p, '005930', '.stock-tab:last-child')
  expect(await tabOrder(p)).toEqual(['069500', 'QQQ', '005930'])
  await expect(p.locator('.chosen [data-id]')).toHaveAttribute('data-id', '069500')
  await expect(quantity(p)).toHaveValue('13')
  await expect(p.getByLabel('주문 계좌')).toHaveValue('1')
  await expect(button(p, '1년')).toHaveAttribute('aria-pressed', 'true')
  expect(await chart.evaluate((node) => node.isConnected)).toBe(true)
  expect(await calls(p, 'market_watch')).toHaveLength(count)
  await button(p, '종목 탭 목록').click()
  await expect(p.locator('.manage-row b')).toHaveText(['KODEX 200', 'Invesco QQQ', '삼성전자'])
  await p.keyboard.press('Escape')
  await button(p, '새 작업 공간').click()
  await stock(p, 'QQQ')
  expect(await tabOrder(p)).toEqual(['QQQ'])
  await button(p, '작업 공간 주식 거래').click()
  await expect(quantity(p)).toHaveValue('13')
  await p.reload()
  await expect(p.locator('.stock-tab')).toHaveCount(3)
  expect(await tabOrder(p)).toEqual(['069500', 'QQQ', '005930'])
  await expect(button(p, '1년')).toHaveAttribute('aria-pressed', 'true')
  await expect(quantity(p)).toHaveValue('1')
  await button(p, 'KODEX 200 탭 닫기').click()
  await expect(p.locator('.stock-tab.chosen')).toContainText('QQQ')
})

test('UI-35 Esc와 탭 줄 밖에서 놓기는 이동을 취소하고 고정 화면을 유지한다', async ({ page: p }) => {
  await p.goto('/tests/')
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
  await p.goto('/tests/')
  for (const { symbol } of demo.instruments.slice(2, 12)) await stock(p, symbol)
  const strip = p.locator('.open-tabs')
  const box = (await strip.boundingBox())!
  const last = demo.instruments[11].symbol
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
    expect((await tabOrder(p)).at(left ? 0 : -1)).toBe(last)
  }
})

test('UI-36 탭 전체가 선택 영역이고 닫기는 ×에 한정한다', async ({ page: p }) => {
  await p.goto('/tests/')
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
  await p.goto('/tests/')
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

test('UI-36 fomo 로고, 검색과 주문 입력칸의 안쪽 여백에서도 동작한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await quantity(p).focus()
  const mark = (await p.locator('.brand .wordmark').boundingBox())!
  await p.mouse.click(mark.x - 4, mark.y + mark.height / 2)
  await expect(p.locator('dialog .about')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(quantity(p)).toBeFocused()
  for (const selector of ['.search svg', '.search kbd']) {
    const box = (await p.locator(selector).first().boundingBox())!
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(p.locator('#query')).toBeFocused()
    await expect(p.getByRole('listbox')).toBeVisible()
    await p.keyboard.press('Escape')
  }
  await p
    .locator('.field')
    .first()
    .click({ position: { x: 5, y: 9 } })
  await expect(p.locator('[name=price]')).toBeFocused()
  await p.locator('.field b').last().click()
  await expect(quantity(p)).toBeFocused()
  await expect(quantity(p)).toHaveValue('1')
  await button(p, '수량 증가').click()
  await expect(quantity(p)).toHaveValue('2')
})

test('UI-36 관심 종목 별과 행의 양쪽 여백은 별개로 동작한다', async ({ page: p }) => {
  await p.goto('/tests/')
  const row = p.locator('.watch-row').filter({ hasText: 'Invesco QQQ' })
  for (const left of [true, false]) {
    await button(p, '관심 종목').click()
    await row.locator('.favorite').click()
    await expect(p.locator('.group-editor')).toBeVisible()
    await p.keyboard.press('Escape')
    await expect(button(p, '관심 종목')).toHaveAttribute('aria-pressed', 'true')
    const box = (await row.boundingBox())!
    await p.mouse.click(box.x + (left ? 3 : box.width - 3), box.y + box.height / 2)
    await expect(button(p, 'QQQ')).toHaveAttribute('aria-pressed', 'true')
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

test('UI-37 종목 구분은 탭과 검색, 관심 종목, 모의 잔고에 공통으로 적용한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await expect(p.locator('.stock-tab .region')).toHaveCount(0)
  await expect(p.locator('.stock-tab .tab-title')).toHaveText(['삼성전자', 'QQQ'])
  await expect(p.locator('.identity')).toContainText('KOSPI · 005930')
  await p.locator('#query').fill('QQQ')
  await expect(p.getByRole('option').first()).toContainText('NASDAQ · QQQ')
  await p.keyboard.press('Escape')
  await button(p, '관심 종목').click()
  const watch = p.locator('.watch-row button[data-id=QQQ]').last()
  await expect(watch.locator('.instrument-label')).toContainText('Invesco QQQ')
  await expect(watch.locator(':scope > span')).toContainText(['NASDAQ', 'QQQ'])
  await button(p, '보유 자산').click()
  await expect(p.locator('.holding-row[data-id=QQQ] .instrument-label').first()).toContainText('NASDAQ · QQQ')
  await expect(p.locator('.badge')).toHaveCount(0)
})

test('UI-37 실계좌 전용 종목도 공통 종목명과 거래소·코드 및 평가 상태를 표시한다', async ({ page: p }) => {
  await openLive(p)
  const labels = p.locator('.live-positions .instrument-label')
  await expect(labels).toContainText(['삼성전자', '인베스코 QQQ', '시세 없는 종목', '버크셔 해서웨이 B'])
  await expect(labels.locator('small')).toHaveText([
    'KOSPI · 005930',
    'NASDAQ · QQQ',
    'AMEX · DEMO · 평가 불가',
    'NYSE · BRK.B · 마지막 종가',
  ])
  await expect(p.locator('.badge')).toHaveCount(0)
})

test('UI-25 현재 종목부터 한 번에 하나만 확인 후 닫고 마지막에는 홈으로 이동한다', async ({ page: p }) => {
  await p.goto('/tests/')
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
  await expect(dialog).toContainText('Invesco QQQ 종목 탭')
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

test('UI-25 고정 탭에서는 활성 작업 공간을 확인하고 초안이 있으면 폐기 전에 알린다', async ({ page: p }) => {
  await p.goto('/tests/')
  await quantity(p).fill('7')
  const dialog = p.getByRole('dialog')
  await action(p, 'close-tab')
  await expect(dialog).toContainText('삼성전자 종목 탭')
  await expect(button(p, '계속 작성')).toBeFocused()
  await p.keyboard.press('Escape')
  await expect(quantity(p)).toHaveValue('7')
  await action(p, 'new-tab')
  await stock(p, 'QQQ')
  await button(p, '작업 공간 주식 거래').click()
  for (const fixed of ['홈', '보유 자산', '관심 종목']) {
    await button(p, fixed).click()
    await action(p, 'close-tab')
    await expect(dialog).toContainText('주식 거래 작업 공간')
    await expect(dialog).toContainText('종목 탭 2개')
    await expect(dialog).toContainText('초안 버리고 닫기')
    await p.mouse.click(3, 3)
    await expect(dialog).toHaveCount(0)
    await expect(button(p, fixed)).toHaveAttribute('aria-pressed', 'true')
  }
  await button(p, '삼성전자 주문 작성 중').click()
  await expect(quantity(p)).toHaveValue('7')
  await button(p, '작업 공간 주식 거래 2').click()
  await button(p, '관심 종목').click()
  await action(p, 'close-tab')
  await expect(dialog).toContainText('주식 거래 2 작업 공간')
  await expect(dialog).toContainText('종목 탭 1개')
  await button(p, '작업 공간 닫기').click()
  await expect(quantity(p)).toHaveValue('7')
  await action(p, 'close-tab')
  await button(p, '초안 버리고 닫기').click()
  await expect(button(p, 'QQQ')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.locator('.space')).toHaveCount(1)
})

test('UI-22·25 검색, 미리보기와 닫기 확인 중에는 배경을 닫거나 갱신하지 않는다', async ({ page: p }) => {
  await p.goto('/tests/')
  const check = async () => {
    await action(p, 'close-tab')
    await action(p, 'refresh')
    expect(await snapshotCount(p)).toBe(1)
    await expect(p.locator('.stock-tab')).toHaveCount(2)
  }
  const search = p.getByRole('combobox', { name: '종목 검색' })
  await search.fill('QQQ')
  await check()
  await expect(search).toHaveValue('QQQ')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await search.press('Escape')
  await preview(p).click()
  await check()
  await expect(button(p, '돌아가기')).toBeVisible()
  await p.keyboard.press('Escape')
  await action(p, 'close-tab')
  await check()
  await expect(button(p, '종목 탭 닫기')).toBeVisible()
})

test('UI-10·14 시스템, 수동 모드, 창 간 동기화와 재시작', async ({ page: p, context }) => {
  await p.emulateMedia({ colorScheme: 'light' })
  await p.goto('/tests/')
  await stock(p)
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
  await stock(p)
  await expect(quantity(p)).toHaveValue('1')
  await mode.click()
  await expect(mode).toHaveAttribute('title', /^시스템 자동/)
})

test('합성 일봉의 길이와 날짜 축', async ({ page: p }) => {
  await p.goto('/tests/')
  await stock(p)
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
  await expect(p.locator('.desk')).toHaveCount(0)
  await expect(button(p, '다시 시도')).toBeVisible()
  await action(p, 'settings')
  await expect(p.getByRole('dialog')).toContainText('증권사 연결')
  await p.keyboard.press('Escape')
  await action(p, 'new-tab')
  await expect(p.getByRole('alert')).toBeVisible()
  expect(await snapshotCount(p)).toBe(1)
  await action(p, 'refresh')
  await expect.poll(() => snapshotCount(p)).toBe(2)
  const snapshots = await calls(p, 'workspace_snapshot')
  expect(snapshots[1].workspaceId).not.toBe(snapshots[0].workspaceId)
})

test('UI-15 창에서 조회와 재시도를 공유하고 다른 모듈의 상태를 유지한다', async ({ page: p }) => {
  const respond = () => p.evaluate(() => window.dispatchEvent(new Event('respond')))
  await p.goto('/tests/?recover')
  await expect(p.getByRole('status')).toContainText('불러오는 중')
  await action(p, 'settings')
  await expect(p.getByRole('dialog')).toBeVisible()
  await p.keyboard.press('Escape')
  await button(p, '새 작업 공간').click()
  await button(p, '주식 거래 열기').click()
  await expect(p.getByRole('status')).toBeVisible()
  expect(await snapshotCount(p)).toBe(1)
  await respond()
  await expect(p.getByRole('alert')).toBeVisible()
  await button(p, '새 작업 공간').click()
  await button(p, '카운터 열기').click()
  await button(p, '값 0').click()
  await button(p, '작업 공간 주식 거래').click()
  await button(p, '다시 시도').click()
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(p.getByRole('status')).toBeVisible()
  expect(await snapshotCount(p)).toBe(2)
  await respond()
  await expect(p.locator('.workspace')).toHaveCount(3)
  await button(p, '보유 자산').click()
  await expect(p.locator('.totals')).toContainText('25,261,048원')
  await button(p, '작업 공간 카운터').click()
  await expect(button(p, '값 1')).toBeVisible()
  await button(p, '주식 거래 닫기').click()
  await button(p, '주식 거래 2 닫기').click()
  await button(p, '새 작업 공간').click()
  await button(p, '주식 거래 열기').click()
  await expect(p.locator('.search')).toBeVisible()
  expect(await snapshotCount(p)).toBe(2)
})

test('UI-15 모드 조회 실패 시 저장된 선택 또는 시스템 자동 모드로 시작한다', async ({ page: p }) => {
  await p.emulateMedia({ colorScheme: 'dark' })
  await p.goto('/tests/?mode-error')
  await expect(p.locator('.search')).toBeVisible()
  await expect(p.locator('.mode')).toHaveAttribute('title', /^시스템 자동/)
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark')
  await p.locator('.mode').click()
  await p.reload()
  await expect(p.locator('.mode')).toHaveAttribute('title', /^화이트/)
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'light')
})
for (const [width, height] of [
  [1180, 740],
  [1200, 760],
  [1320, 840],
  [1440, 900],
  [1920, 1200],
])
  for (const mode of ['light', 'dark'] as const) {
    test('UI-08·13 ' + width + ' ' + mode, async ({ page: p }) => {
      await p.setViewportSize({ width, height })
      await p.emulateMedia({ colorScheme: mode })
      await p.goto('/tests/')
      await p.locator('.identity').waitFor()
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
            ['panel', 'sub', 'bg'],
            ['ink', 'muted', 'rise', 'fall', 'brand'],
          ],
          [['selected'], ['brand']],
          [['buy', 'sell'], ['button-ink']],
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
      for (const title of ['stock', 'QQQ', '관심 종목', '보유 자산', '홈']) {
        if (title === 'QQQ') {
          await stock(p, 'QQQ')
          await button(p, '1년').click()
        } else if (title !== 'stock') await button(p, title).click()
        if (title === 'stock' || title === 'QQQ') {
          const chart = p.locator('.plot')
          await expect(chart.locator('canvas').first()).toBeVisible()
          const plot = (await chart.boundingBox())!
          const candles = (await chart.locator('tr').first().boundingBox())!
          const labels = (await chart.locator('tr').last().boundingBox())!
          expect(candles.height).toBeGreaterThan(120)
          expect(labels.height).toBeGreaterThan(12)
          expect(candles.y + candles.height).toBeLessThanOrEqual(labels.y + 1)
          expect(labels.y + labels.height).toBeLessThanOrEqual(plot.y + plot.height + 1)
        }
        const clipped = await p
          .locator(
            'body,header,nav,main,.identity,.desk,.ticket,form,button:visible,.watch-row,.holding-row,.projection,.book,.position',
          )
          .evaluateAll((nodes) =>
            nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className || n.tagName),
          )
        expect(clipped, title).toEqual([])
        if (title === '보유 자산') {
          const rows = p.locator('button.holding-row')
          await checkBalanceLayout(p)
          const padding = await rows.evaluateAll((nodes) =>
            nodes.map((row) => {
              const box = row.getBoundingClientRect()
              const label = row.querySelector('.instrument-label')!.getBoundingClientRect()
              return Math.min(label.top - box.top, box.bottom - label.bottom)
            }),
          )
          expect(Math.min(...padding)).toBeGreaterThanOrEqual(12)
        }
        await p.mouse.move(80, 40)
        if (process.env.FOMO_CAPTURE_DIR && ['stock', 'QQQ', '관심 종목', '보유 자산'].includes(title)) {
          const name = (
            { stock: 'stock', QQQ: 'qqq', '관심 종목': 'watch', '보유 자산': 'accounts' } as Record<
              string,
              string
            >
          )[title]
          await p.screenshot({
            path: process.env.FOMO_CAPTURE_DIR + '/' + width + '-' + mode + '-' + name + '.png',
          })
        }
        if (title === 'stock' && width === 1180)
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
  await stock(p)
  await quantity(p).fill('12')
  await p.clock.runFor(11000)
  await expect(p.getByRole('alert')).toHaveCount(0)
  await p.clock.runFor(5000)
  await expect(p.getByRole('alert')).toContainText('지연')
  await button(p, '다시 시도').click()
  await expect(p.getByRole('alert')).toHaveCount(0)
  await expect(quantity(p)).toHaveValue('12')
})

async function accountTick(p: Page) {
  await p.evaluate(() =>
    Reflect.get(window, 'emit')('account-updated', {
      accountRef: 'demo-01',
      revision: 2,
      sessionId: 'demo-s1',
      dataAt: '2026-12-23T15:20:01+09:00',
      summary: { stocks: '17910200', cash: '3090400', total: '21000600' },
      baseRate: '1400.50',
      exchangeRates: [
        { accountSequence: 1, isOpenapiOrderable: true, buyRate: '1405.15', sellRate: '1402.35' },
        { accountSequence: 2, isOpenapiOrderable: true, buyRate: '1408.80', sellRate: '1398.70' },
      ],
    }),
  )
}

test('UI-07 탭별 수요 해제와 남은 탭의 종목·계좌 갱신', async ({ page: p }) => {
  await p.goto('/tests/')
  await expect(p.locator('.search')).toBeVisible()
  const first = (await calls(p, 'market_watch'))[0].workspaceId
  await button(p, '새 작업 공간').click()
  await stock(p)
  await expect(p.locator('.space')).toHaveCount(2)
  await button(p, '주식 거래 닫기').click()
  await expect.poll(() => calls(p, 'market_unwatch')).toEqual([{ workspaceId: first }])
  await tick(p, 2, '72485')
  await expect(p.locator('.price strong')).toHaveText('72,485원')
  await p.clock.setFixedTime(new Date('2026-12-27T15:04:05Z'))
  await accountTick(p)
  await expect(p.locator('.refresh')).toContainText('00:04:05 KST')
  await button(p, '보유 자산').click()
  await expect(p.locator('.totals')).toContainText('25,261,648원')
  await button(p, '주식 거래 2 닫기').click()
  await expect.poll(async () => (await calls(p, 'market_unwatch')).length).toBe(2)
})

test('UI-18 중복·역순·다른 세션은 폐기하고 누락과 복귀는 한 번씩 재조회한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await stock(p)
  await quantity(p).fill('10')
  await tick(p, 2, '72485')
  await tick(p, 2, '72490')
  await tick(p, 1, '72495')
  await tick(p, 3, '72500', 'old')
  await expect(p.locator('.price strong')).toHaveText('72,485원')
  await expect(p.locator('#total')).toHaveText('724,800원')
  expect(await snapshotCount(p)).toBe(1)
  await p.evaluate(() => Reflect.get(window, 'setRevision')(5))
  await tick(p, 5, '72505')
  await expect(p.locator('.price strong')).toHaveText('72,480원')
  await tick(p, 6, '72490')
  await expect(p.locator('.price strong')).toHaveText('72,490원')
  await preview(p).click()
  await expect(p.getByRole('dialog')).toBeVisible()
  await p.evaluate(() => Reflect.get(window, 'setRevision')(6))
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(quantity(p)).toHaveValue('10')
  expect(await snapshotCount(p)).toBe(3)
  expect((await calls(p, 'market_watch')).length).toBe(4)
})

test('UI-18 늦은 일봉은 마지막 선택을 덮어쓰지 않는다', async ({ page: p }) => {
  await p.goto('/tests/?late')
  await stock(p)
  await stock(p, 'QQQ')
  await expect(p.getByText('차트를 불러오는 중입니다.')).toBeVisible()
  await button(p, '1년').click()
  const graph = p.getByRole('img', { name: 'Invesco QQQ 1년 합성 일봉 차트' })
  await expect(graph).toBeVisible()
  await p.evaluate(() => window.dispatchEvent(new Event('finish-chart')))
  await expect(graph).toHaveAttribute('aria-description', /250개 일봉$/)
  await expect(graph.locator('canvas').first()).toBeAttached()
})

test('UI-10·19 두 탭의 조회 위치만 복원하고 초안과 미리보기는 폐기한다', async ({ page: p }) => {
  await p.goto('/tests/')
  await stock(p)
  await quantity(p).fill('47')
  await button(p, '새 작업 공간').click()
  await stock(p, 'QQQ')
  await button(p, '1년').click()
  await button(p, '작업 공간 주식 거래').click()
  await preview(p).click()
  await expect(p.getByRole('dialog')).toBeVisible()
  const writes = await calls(p, 'workspace_save')
  const saved = writes.at(-1)!.tabs
  expect(saved).toEqual([
    {
      moduleId: 'trading',
      title: '주식 거래',
      view: {
        page: 'stock',
        selected: '069500',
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
      view: { page: 'stock', selected: 'QQQ', stocks: [{ symbol: 'QQQ', market: 'NASDAQ', range: '1y' }] },
    },
  ])
  expect(JSON.stringify(writes)).not.toMatch(/draft|quantity|preview|accountRef|price|side/)
  await p.reload()
  await expect(p.locator('.space')).toHaveCount(2)
  await expect(p.locator('.stock-tab')).toHaveCount(3)
  await expect(quantity(p)).toHaveValue('1')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(p.locator('.plot')).toHaveAccessibleName('Invesco QQQ 1년 합성 일봉 차트')
})

test('UI-19 미지원 버전과 저장 실패를 구별하고 셸을 유지한다', async ({ page: p }) => {
  for (const [scenario, message] of [
    ['newer', '최신 버전'],
    ['readonly', '저장 공간'],
  ]) {
    await p.goto('/tests/?' + scenario)
    await expect(p.getByRole('alert')).toContainText(message)
    await button(p, '보유 자산').click()
    await expect(p.getByText('25,261,048원')).toBeVisible()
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
  await expect(p.locator('.price strong')).toContainText('82,600원')
  await p.evaluate(() => window.dispatchEvent(new Event('finish-first')))
  await p.clock.runFor(100)
  await expect(p.locator('.price strong')).toContainText('82,600원')
  expect(await snapshotCount(p)).toBe(2)
})

test('UI-07 절전으로 타이머가 멈췄다가 재개되면 조회와 구독을 다시 구성한다', async ({ page: p }) => {
  await p.clock.install()
  await p.goto('/tests/')
  await stock(p)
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
  await stock(p)
  const plot = p.getByRole('img', { name: /합성 일봉 차트/ })
  await expect(p.locator('.candle-info')).toContainText('종가 72,480')
  const canvas = await plot.locator('canvas').first().elementHandle()
  const before = await plot.screenshot()
  await tick(p, 2, '72485')
  await expect(p.locator('.candle-info')).toContainText('종가 72,485')
  await expect.poll(async () => (await plot.screenshot()).equals(before)).toBe(false)
  expect(await canvas!.evaluate((el) => el.isConnected)).toBe(true)
  expect(await calls(p, 'market_chart')).toHaveLength(2)
  await button(p, 'KODEX 200 탭 닫기').click()
  await stock(p)
  await quantity(p).fill('2')
  const price = p.getByRole('textbox', { name: '지정가' })
  await expect(price).toHaveValue('72,485')
  await tick(p, 3, '72490')
  await expect(p.locator('.price strong')).toHaveText('72,490원')
  await expect(price).toHaveValue('72,485')
})

test('UI-20 일봉 커서와 거래량을 확인하고 앱의 스타일 정책을 지킨다', async ({ page: p }) => {
  await p.goto('/tests/')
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
  await stock(p)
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
  await p.locator('footer button:last-child').click()
  await expect(p.getByRole('dialog')).toContainText('TradingView Lightweight Charts')
  await p.keyboard.press('Escape')
  await expect(p.getByRole('dialog')).toHaveCount(0)
})

test('UI-21 작은 창에 국내·미국 최우선 호가를 표시하고 지정가만 변경한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await p.goto('/tests/')
  await stock(p)
  const asks = p.locator('.level.ask')
  const bids = p.locator('.level.bid')
  await expect(asks).toHaveCount(10)
  await expect(bids).toHaveCount(10)
  await expect(asks.last()).toBeInViewport({ ratio: 1 })
  await expect(bids.first()).toBeInViewport({ ratio: 1 })
  await expect(asks.last()).toHaveAccessibleName('매도 호가 72,485원, 잔량 8,650주')
  await expect(bids.first()).toHaveAccessibleName('매수 호가 72,480원, 잔량 10,314주')
  await expect(p.locator('.book-total b')).toHaveText(['79,890', '84,413'])
  await stock(p)
  await button(p, '매도').click()
  await quantity(p).fill('7')
  await asks.last().click()
  await expect(p.getByRole('textbox', { name: '지정가' })).toHaveValue('72,485')
  await expect(button(p, '매도')).toHaveAttribute('aria-pressed', 'true')
  await expect(quantity(p)).toHaveValue('7')
  await stock(p, 'QQQ')
  await expect(asks).toHaveCount(10)
  await expect(bids).toHaveCount(10)
  await expect(asks.last()).toBeInViewport({ ratio: 1 })
  await expect(bids.first()).toBeInViewport({ ratio: 1 })
  await expect(asks.last()).toHaveAccessibleName('매도 호가 $540.01, 잔량 8,650주')
  await bids.nth(1).click()
  await expect(p.getByRole('textbox', { name: '지정가' })).toHaveValue('539.99')
  await expect(button(p, '매수')).toHaveAttribute('aria-pressed', 'true')
  await expect(quantity(p)).toHaveValue('1')
})

test('UI-21 짧은 호가는 받은 잔량만 합산한다', async ({ page: p }) => {
  await p.goto('/tests/?shallow')
  await expect(p.locator('.level.ask')).toHaveCount(1)
  await expect(p.locator('.level.bid')).toHaveCount(2)
  await expect(p.locator('.book-total b')).toHaveText(['8,650', '16,905'])
  const levels = (await p.locator('.levels').boundingBox())!
  const bid = (await p.locator('.bid').first().boundingBox())!
  const ask = (await p.locator('.ask').last().boundingBox())!
  expect(Math.abs(ask.y + ask.height - bid.y)).toBeLessThan(1)
  expect(Math.abs(bid.y - levels.y - levels.height / 2)).toBeLessThan(1)
  expect(Math.abs(20 * bid.height - levels.height)).toBeLessThan(3)
})

test('UI-22 새로고침 단축키는 활성 화면만 재조회하고 중복 요청과 화면 초기화를 막는다', async ({
  page: p,
}) => {
  await p.goto('/tests/?manual')
  await expect(button(p, '삼성전자')).toBeVisible()
  await action(p, 'new-tab')
  await expect(button(p, '홈')).toHaveAttribute('aria-pressed', 'true')
  await stock(p, 'QQQ')
  await button(p, '1개월').click()
  await quantity(p).fill('4')
  const refresh = button(p, '새로고침')
  await expect(refresh).toBeEnabled()
  const count = (await calls(p, 'market_chart')).length
  await action(p, 'refresh')
  await expect(refresh).toBeDisabled()
  await action(p, 'refresh')
  expect(await snapshotCount(p)).toBe(2)
  await p.clock.setFixedTime(new Date('2026-12-27T04:56:23Z'))
  await p.evaluate(() => window.dispatchEvent(new Event('finish-refresh')))
  await expect(refresh).toBeEnabled()
  await expect(p.locator('.refresh')).toContainText('13:56:23 KST')
  await expect(quantity(p)).toHaveValue('4')
  await expect(quantity(p)).toBeFocused()
  await expect(button(p, '1개월')).toHaveAttribute('aria-pressed', 'true')
  const snapshots = await calls(p, 'workspace_snapshot')
  expect(snapshots[1].workspaceId).not.toBe(snapshots[0].workspaceId)
  for (const tab of ['관심 종목', '보유 자산']) {
    await button(p, tab).click()
    await action(p, 'refresh')
    await expect(refresh).toBeEnabled()
    await expect(button(p, tab)).toHaveAttribute('aria-pressed', 'true')
  }
  expect(await snapshotCount(p)).toBe(4)
  expect((await calls(p, 'market_chart')).slice(count)).toEqual([
    { market: 'NASDAQ', symbol: 'QQQ', interval: '1d', range: '1m', nextKey: null },
  ])
  await button(p, '작업 공간 주식 거래').click()
  await expect(button(p, '삼성전자')).toHaveAttribute('aria-pressed', 'true')
})

test('UI-22 수동 새로고침은 창당 한 번 실행하고 완료 시 활성 탭의 일봉만 불러온다', async ({ page: p }) => {
  await p.goto('/tests/?manual')
  await stock(p)
  await quantity(p).fill('27')
  await button(p, '매도').click()
  await p.locator('.level.ask').last().click()
  await button(p, '새 작업 공간').click()
  await stock(p, 'QQQ')
  await button(p, '1개월').click()
  await expect(p.getByRole('img', { name: 'Invesco QQQ 1개월 합성 일봉 차트' })).toBeVisible()
  const count = (await calls(p, 'market_chart')).length
  await button(p, '작업 공간 주식 거래').click()
  const refresh = button(p, '새로고침')
  await refresh.click()
  await expect(refresh).toBeDisabled()
  await action(p, 'refresh')
  await refresh.evaluate((el) => (el as HTMLButtonElement).click())
  await expect(quantity(p)).toHaveValue('27')
  await button(p, '작업 공간 주식 거래 2').click()
  await expect(refresh).toBeDisabled()
  await expect(p.getByRole('img', { name: 'Invesco QQQ 1개월 합성 일봉 차트' })).toBeVisible()
  await p.clock.setFixedTime(new Date('2026-12-27T04:56:23Z'))
  await p.evaluate(() => window.dispatchEvent(new Event('finish-refresh')))
  await expect(refresh).toBeEnabled()
  await expect(p.locator('.refresh')).toContainText('13:56:23 KST')
  expect(await snapshotCount(p)).toBe(2)
  const newCalls = (await calls(p, 'market_chart')).slice(count)
  expect(newCalls).toEqual([{ market: 'NASDAQ', symbol: 'QQQ', interval: '1d', range: '1m', nextKey: null }])
  await button(p, '작업 공간 주식 거래').click()
  await expect(quantity(p)).toHaveValue('27')
  await expect(button(p, '매도')).toHaveAttribute('aria-pressed', 'true')
  await expect(p.getByRole('textbox', { name: '지정가' })).toHaveValue('72,485')
  expect(
    await p.evaluate(() => Reflect.get(window, 'commands').filter((s: string) => s.includes('order'))),
  ).toEqual([])
})

test('UI-22 계좌 갱신 실패 후 기존 시세와 초안으로 재시도한다', async ({ page: p }) => {
  await p.goto('/tests/?refresh-error')
  await stock(p)
  await quantity(p).fill('3')
  await button(p, '새로고침').click()
  await expect(p.getByRole('alert')).toContainText('모의 계좌를 불러올 수 없습니다.')
  await expect(quantity(p)).toHaveValue('3')
  await expect(p.locator('.level')).toHaveCount(20)
  await expect(button(p, '다시 시도')).toBeEnabled()
  await action(p, 'refresh')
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

test('HTS-09·11 취소와 초안은 수동 갱신·작업 공간 전환 후에도 한 번만 반영한다', async ({ page: p }) => {
  await p.goto('/tests/?manual')
  await button(p, '매도').click()
  await quantity(p).fill('4')
  await button(p, '6개월').click()
  await button(p, '새로고침').click()
  await p.locator('.history tr').filter({ hasText: '부분 체결' }).click()
  await button(p, '주문 취소').click()
  await button(p, '5주 취소 확정').click()
  await expect(p.locator('.capacity')).toContainText('20주')
  await p.clock.setFixedTime(new Date('2026-12-27T04:56:23Z'))
  await p.evaluate(() => window.dispatchEvent(new Event('finish-refresh')))
  await expect(p.locator('.refresh')).toContainText('13:56:23 KST')
  await expect(p.getByRole('dialog')).toContainText('취소 완료')
  await p.keyboard.press('Escape')
  await expect(quantity(p)).toHaveValue('4')
  await expect(button(p, '6개월')).toHaveAttribute('aria-pressed', 'true')
  await button(p, '새 작업 공간').click()
  await stock(p, '005930')
  await button(p, '매도').click()
  await expect(p.locator('.capacity')).toContainText('20주')
  await expect(p.locator('.history')).not.toContainText('부분 체결')
  await button(p, '새로고침').click()
  await expect(button(p, '새로고침')).toBeEnabled()
  const snapshots = await calls(p, 'workspace_snapshot')
  expect(snapshots[2].workspaceId).not.toBe(snapshots[0].workspaceId)
  await button(p, '작업 공간 주식 거래').click()
  await expect(p.locator('.capacity')).toContainText('20주')
  await expect(quantity(p)).toHaveValue('4')
  await button(p, 'API 트레이스').click()
  await expect(
    p.locator('.trace-index button').filter({ hasText: '주문 취소' }).filter({ hasText: '0000000115' }),
  ).toHaveCount(1)
})
test('HTS-11 수동 조회 이후에도 관심 필터·정렬·환산·예수금 기준이 유지된다', async ({ page: p }) => {
  await p.goto('/tests/')
  for (const [tab, filter, sort] of [
    ['관심 종목', '한국', '등락률 정렬'],
    ['보유 자산', '원화환산', 'D+1'],
  ]) {
    await button(p, tab).click()
    for (const name of [filter, sort, '새로고침']) await button(p, name).click()
    await expect(button(p, '새로고침')).toBeEnabled()
    for (const name of [filter, sort]) await expect(button(p, name)).toHaveAttribute('aria-pressed', 'true')
  }
  await expect(p.locator('.totals .cash b')).toHaveText(['4,738,400원', '1,948,695원'])
  expect(await snapshotCount(p)).toBe(3)
})
for (const target of ['계좌', '종목'])
  test('HTS-11 ' + target + ' 변경 후 도착한 수동 조회 결과를 버린다', async ({ page: p }) => {
    await p.clock.setFixedTime(new Date('2026-12-27T04:56:13Z'))
    await p.goto('/tests/?manual')
    await button(p, '새로고침').click()
    await expect(button(p, '새로고침')).toBeDisabled()
    if (target === '계좌') await p.getByLabel('주문 계좌').selectOption('1')
    else await button(p, 'QQQ').click()
    await p.clock.setFixedTime(new Date('2026-12-27T04:56:23Z'))
    await p.evaluate(() => window.dispatchEvent(new Event('finish-refresh')))
    await expect(button(p, '새로고침')).toBeEnabled()
    await expect(p.locator('.refresh')).toContainText('13:56:13 KST')
  })
test('UI-18 최신 시세보다 오래된 스냅샷은 폐기하고 재시도할 수 있다', async ({ page: p }) => {
  await p.goto('/tests/')
  await stock(p)
  await tick(p, 2, '72485')
  await button(p, '새로고침').click()
  await expect(p.locator('.price strong')).toHaveText('72,485원')
  await p.evaluate(() => Reflect.get(window, 'setRevision')(3))
  await button(p, '다시 시도').click()
  await expect(p.locator('.price strong')).toHaveText('72,480원')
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
            selected: 'QQQ',
            stocks: [{ market: 'NASDAQ', symbol: 'QQQ', range: '1y' }],
          },
        })),
      ),
    )
  })
  await p.goto('/tests/')
  await expect(p.locator('.space')).toHaveCount(9)
  await button(p, '새 작업 공간').click()
  await expect(p.getByRole('alert')).toContainText('8개')
  await expect(p.locator('.manage-row')).toHaveCount(9)
  await p.keyboard.press('Escape')
  await button(p, '작업 공간 주식 거래 9').click()
  await expect(p.locator('.plot')).toHaveAccessibleName('Invesco QQQ 1년 합성 일봉 차트')
  expect(await calls(p, 'workspace_save')).toEqual([])
})

test('UI-23 최소 창과 넓은 화면에서 주문과 내역, 20호가를 함께 읽을 수 있다', async ({ page: p }) => {
  await p.goto('/tests/')
  const bounds = async (selector: string) => {
    const { x, width } = (await p.locator(selector).first().boundingBox())!
    return [x, x + width]
  }
  for (const [width, height] of [
    [1180, 740],
    [1320, 840],
    [1920, 1200],
  ]) {
    await p.setViewportSize({ width, height })
    await button(p, '삼성전자').click()
    const edges = [(await bounds('.chart'))[0], (await bounds('.ticket'))[1]]
    expect(Math.abs(width - edges[0] - edges[1])).toBeLessThan(1)
    if (width === 1920) expect(edges[0]).toBeGreaterThan(260)
    let pricePosition: number[] | undefined
    for (const symbol of ['005930', 'QQQ']) {
      await p.locator('.stock-tab [data-id="' + symbol + '"]').click()
      await expect(p.locator('.plot canvas').first()).toBeVisible()
      for (const [header, panel] of [
        ['.instrument-summary', '.chart'],
        ['.metrics', '.book'],
        ['.exchange-rates', '.ticket'],
      ]) {
        expect(await bounds(header)).toEqual(await bounds(panel))
      }
      const amount = (await p.locator('.price strong').boundingBox())!
      const title = (await p.locator('.instrument-summary').boundingBox())!
      const nav = (await p.locator('nav').boundingBox())!
      expect(title.y - nav.y - nav.height).toBeGreaterThanOrEqual(height === 740 ? 18 : 24)
      const position = [amount.x, amount.y, amount.height]
      if (pricePosition) expect(position).toEqual(pricePosition)
      pricePosition = position
      await expect(p.locator('.price')).not.toContainText('약 ')
      await expect(p.locator('.desk section h2 svg')).toHaveCount(5)
      const layout = await p.evaluate(() => {
        const element = (q: string) => document.querySelector<HTMLElement>(q)!
        const rect = (q: string) => element(q).getBoundingClientRect()
        const style = (q: string) => getComputedStyle(element(q))
        const levels = [...document.querySelectorAll<HTMLElement>('.level')]
        const headings = [...document.querySelectorAll<HTMLElement>('.desk h2')].map((n) =>
          getComputedStyle(n),
        )
        const clipped = [
          ...document.querySelectorAll<HTMLElement>(
            '.identity,.exchange-rates,.metrics,.identity h1,.price,.book,.ticket,.position,.position .row,.history,.level,.table-wrap,.projection,.field',
          ),
        ]
          .filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)
          .map((n) => n.className)
        return {
          align:
            rect('.history').left === rect('.chart').left &&
            rect('.history').right === rect('.chart').right &&
            rect('.position').left === rect('.ticket').left &&
            rect('.position').right === rect('.ticket').right &&
            rect('.book').top === rect('.chart').top &&
            rect('.book').bottom === rect('.position').bottom &&
            rect('.book').bottom <= rect('footer').top &&
            rect('.submit').bottom < rect('.ticket').bottom,
          titles: new Set(headings.map((s) => [s.fontSize, s.fontWeight, s.fontFamily, s.gap].join('/')))
            .size,
          font:
            style('.legend').fontFamily === style('.level strong').fontFamily &&
            style('.level strong').fontFamily === style('.depth').fontFamily,
          size: [style('.level strong').fontSize, style('.depth').fontSize],
          readable:
            levels.length === 20 &&
            levels.every(
              (n) =>
                n.getBoundingClientRect().height >= 20 &&
                getComputedStyle(n).fontVariantNumeric.includes('tabular-nums'),
            ),
          clipped,
        }
      })
      expect(layout, width + 'px ' + symbol).toEqual({
        align: true,
        titles: 1,
        font: true,
        size: ['14px', '13px'],
        readable: true,
        clipped: [],
      })
    }
    await quantity(p).fill('3')
    await button(p, '차트 확대').click()
    await expect(p.locator('.expanded')).toBeVisible()
    await p.keyboard.press('Escape')
    await expect(p.locator('.expanded')).toHaveCount(0)
    expect((await bounds('.chart'))[0]).toBe(edges[0])
    await expect(quantity(p)).toHaveValue('3')
    for (const name of ['관심 종목', '보유 자산']) {
      await button(p, name).click()
      expect(await bounds('.page .sheet')).toEqual(edges)
    }
  }
})

test('UI-23 종목과 상태에 관계없이 당일 주문 열을 고정하고 다섯 건까지 표시한다', async ({ page: p }) => {
  await p.setViewportSize({ width: 1180, height: 740 })
  await p.goto('/tests/')
  const rows = p.locator('.history tbody tr')
  const columns = () =>
    rows
      .first()
      .locator('td')
      .evaluateAll((cells) =>
        cells.map((cell) => {
          const { left, width } = cell.getBoundingClientRect()
          return [left, width]
        }),
      )
  await expect(rows).toHaveCount(2)
  const expected = await columns()
  await button(p, 'QQQ').click()
  await expect(rows).toHaveCount(1)
  expect(await columns()).toEqual(expected)
  await button(p, '삼성전자').click()
  await rows.filter({ hasText: '부분 체결' }).click()
  await button(p, '주문 취소').click()
  await button(p, '5주 취소 확정').click()
  await p.keyboard.press('Escape')
  await expect(rows).toHaveCount(6)
  expect(await columns()).toEqual(expected)
  for (const [width, height] of [
    [1180, 740],
    [1320, 840],
    [1920, 1200],
  ]) {
    await p.setViewportSize({ width, height })
    const visible = await p.locator('.table-wrap').evaluate((container) => {
      const header = container.querySelector('thead')!.getBoundingClientRect()
      const boundary = container.getBoundingClientRect()
      const rows = Array.from(container.querySelectorAll<HTMLTableRowElement>('tbody tr'))
      return rows.map((row) => {
        const box = row.getBoundingClientRect()
        return (
          box.top >= header.bottom - 0.5 &&
          box.bottom <= boundary.bottom + 0.5 &&
          [...row.cells].every((cell) => cell.scrollWidth <= cell.clientWidth + 1)
        )
      })
    })
    expect(visible, width + 'px').toEqual([true, true, true, true, true, false])
    if (width === 1180 && process.env.FOMO_CAPTURE_DIR) {
      await p.mouse.move(4, 3)
      await p.screenshot({ path: process.env.FOMO_CAPTURE_DIR + '/history.png' })
    }
  }
  await rows.last().scrollIntoViewIfNeeded()
  await expect(rows.last()).toBeInViewport({ ratio: 0.99 })
  await p.locator('[data-id=open]').click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toBeInViewport({ ratio: 0.99 })
})

test('UI-24 기본·최소 창의 크기와 상단 바 중심선이 일치한다', async ({ page: p }) => {
  const { width, height, minWidth, minHeight, trafficLightPosition } = config.app.windows[0]
  expect([width, height, minWidth, minHeight]).toEqual([1320, 840, 1180, 740])
  // macOS 검증용 앱에서 세 시스템 버튼의 중심이 26pt인 설정을 측정했다.
  expect(trafficLightPosition).toEqual({ x: 15, y: 28 })
  await p.goto('/tests/')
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
  await p.goto('/tests/')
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
        expect(highlight).toBe(hover)
        expect(minContrast).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
})

async function openAuthentication(p: Page, query = '', visitHome = true) {
  await p.goto('/tests/' + query)
  if (['?token-error', '?token-client', '?token-password'].includes(query))
    return p.getByRole('dialog', { name: '카카오페이증권 인증' })
  await expect(p.locator('.stock-tab.chosen')).toBeVisible()
  await expect(button(p, '인증')).toBeVisible()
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
  expect(await snapshotCount(p)).toBe(1)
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

async function expectAuthColor(p: Page, name: 'muted' | 'brand' | 'rise') {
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

test.describe('한국 시간과 조회 연결', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('UI-22 홈의 버튼과 단축키는 계좌만 갱신하고 인증은 모든 화면에서 제공한다', async ({ page: p }) => {
    await p.clock.setFixedTime(new Date('2026-12-27T15:05:06Z'))
    await p.goto('/tests/?manual')
    for (const tab of ['삼성전자', '관심 종목', '보유 자산', '홈']) {
      await button(p, tab).click()
      const nav = p.getByRole('navigation', { name: '주식 거래 화면' })
      await expect(nav.locator('.auth-button ~ .refresh')).toContainText('00:05:06 KST')
      await button(p, '인증').click()
      await expect(p.getByText('미등록')).toBeVisible()
      await p.keyboard.press('Escape')
    }
    const charts = await calls(p, 'market_chart')
    await button(p, '새로고침').click()
    await expect(button(p, '새로고침')).toBeDisabled()
    await action(p, 'refresh')
    expect(await snapshotCount(p)).toBe(2)
    await p.clock.setFixedTime(new Date('2026-12-27T15:05:08Z'))
    await p.evaluate(() => window.dispatchEvent(new Event('finish-refresh')))
    await expect(p.locator('.refresh')).toContainText('00:05:08 KST')
    await action(p, 'refresh')
    await expect.poll(() => snapshotCount(p)).toBe(3)
    expect(await calls(p, 'market_chart')).toEqual(charts)
    expect(await connections(p)).toBe(0)
  })

  test('UI-27 조회 권한과 한국 발급 시각, 잔여 시간, 재확인과 재설정', async ({ page: p }) => {
    await p.clock.setFixedTime(new Date('2026-12-27T15:05:06Z'))
    const dialog = await openAuthentication(p, '?token-read')
    expect(await connections(p)).toBe(1)
    const details = dialog.locator('.token-details')
    await expect(details).toContainText('조회 전용')
    await expect(details).toContainText('openapi:read')
    await expect(details).toContainText('2026.12.28 00:05:06 KST')
    await expect(details).toContainText('24:00:00')
    await expect(details).toContainText('전체 2개 · 주식계좌 1개')
    await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'read')
    await expectAuthColor(p, 'brand')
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
  expect(await snapshotCount(p)).toBe(0)
  await p.evaluate(() => window.dispatchEvent(new Event('finish-startup')))
  await button(p, '보유 자산').click()
  await expect(p.locator('.live-positions')).toHaveCount(2)
  await action(p, 'new-tab')
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'read')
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
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'read')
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
  await button(p, '조회 연결').click()
  await expect(p.locator('.token-details')).toContainText('조회 전용')
  await p.keyboard.press('Escape')
  await expect(notice).toHaveCount(0)
  expect(await connections(p)).toBe(2)
})

test('UI-27 토큰이 만료되면 재발급 없이 회색 상태로 돌아간다', async ({ page: p }) => {
  await p.clock.install()
  const dialog = await openAuthentication(p, '?token-expiry')
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'read')
  await p.clock.fastForward(6000)
  await expect(dialog.getByText('액세스 토큰 미발급')).toBeVisible()
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'none')
  expect(await connections(p)).toBe(1)
})

test('UI-27 합성 거래 권한은 조회보다 우선하고 삭제 시 초기화한다', async ({ page: p }) => {
  await p.emulateMedia({ colorScheme: 'dark' })
  const dialog = await openAuthentication(p, '?token-trade')
  await expect(dialog.locator('.token-details')).toContainText('거래 권한')
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'trade')
  await expectAuthColor(p, 'rise')
  await button(p, '삭제').click()
  await button(p, '키 삭제').click()
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'none')
})

test('UI-28 Mac 암호 확인을 취소하면 키를 유지하고 직접 재시도할 수 있다', async ({ page: p }) => {
  const dialog = await openAuthentication(p, '?token-password')
  await expect(dialog.getByRole('alert')).toContainText('Mac 암호 확인')
  await expect(dialog.getByText('등록됨')).toBeVisible()
  await expect(dialog.getByText('액세스 토큰 미발급')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(button(p, '조회 연결')).toBeEnabled()
  expect(await connections(p)).toBe(1)
  await button(p, '조회 연결').click()
  await expect(dialog).toHaveCount(0)
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'read')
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
  await button(p, '조회 연결').click()
  await expect(p.locator('.auth-button')).toHaveAttribute('data-access', 'read')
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
  await expect(dialog.locator('.token-details')).toContainText('조회 전용')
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

test('UI-39 모의 화면 전환과 수동 조회는 다음 자동 갱신 시점을 바꾸지 않는다', async ({ page: p }) => {
  const base = new Date('2026-12-27T03:00:00.123Z')
  await p.clock.install({ time: base })
  await p.clock.pauseAt(new Date(+base + 5000))
  await p.goto('/tests/?timer')
  const timer = p.getByRole('timer')
  await expect(timer).toHaveText('8s')
  await p.clock.fastForward(4000)
  for (const tab of ['홈', '보유 자산', '관심 종목', 'QQQ', '홈']) {
    await button(p, tab).click()
    await expect(timer).toHaveText('4s')
    await expect(timer.locator('circle').last()).toHaveAttribute('stroke-dasharray', '4 10')
  }
  expect(await snapshotCount(p)).toBe(1)
  await button(p, '새로고침').click()
  await expect.poll(() => snapshotCount(p)).toBe(2)
  await expect(timer).toHaveText('4s')
  await p.clock.fastForward(3500)
  await expect(timer).toHaveText('갱신 중')
  await accountTick(p)
  await expect(timer).toHaveText('10s')
  await expect(timer.locator('circle').last()).toHaveAttribute('stroke-dasharray', '10 10')
  expect(await snapshotCount(p)).toBe(2)
  expect(await liveCount(p)).toBe(0)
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
  const before = await snapshotCount(p)
  await action(p, 'refresh')
  await expect.poll(() => liveCount(p)).toBe(2)
  expect(await snapshotCount(p)).toBe(before)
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
  await button(p, '조회 연결').click()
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

test('UI-29 탭 전환 직후 늦은 실잔고 응답을 폐기한다', async ({ page: p }) => {
  await openLive(p, '?token-late')
  const auth = p.locator('.auth-button')
  const waiting = (await auth.boundingBox())!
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
  expect(Math.abs((await auth.boundingBox())!.x - waiting.x)).toBeLessThan(1)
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
  await button(p, '기록 복사').click()
  const copied = (await p.locator('body').getAttribute('data-copied'))!
  expect(copied).not.toMatch(/token|client_secret|authorization|cookie/i)
  expect(JSON.parse(copied)).toMatchObject({
    mock: false,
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
  await button(p, '조회 연결').click()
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

test('UI-30 재시작 후 모의 트레이스를 복원하되 취소 상태를 재적용하거나 초기 예시를 중복하지 않는다', async ({
  page: p,
}) => {
  await p.goto('/tests/')
  await p.locator('.history tr').filter({ hasText: '부분 체결' }).click()
  await button(p, '주문 취소').click()
  await button(p, '5주 취소 확정').click()
  await p.keyboard.press('Escape')
  await button(p, 'API 트레이스').click()
  const cancellations = p
    .locator('.trace-index button')
    .filter({ hasText: '주문 취소' })
    .filter({ hasText: '0000000115' })
  const orders = p.locator('.trace-index button').filter({ hasText: '신규 주문' })
  await expect(cancellations).toHaveCount(1)
  await orders.first().click()
  const original = await p.locator('.payload').innerText()
  const orderCount = await orders.count()
  await p.reload()
  await expect(p.locator('.history tr').filter({ hasText: '부분 체결' })).toHaveCount(1)
  await button(p, 'API 트레이스').click()
  await expect(cancellations).toHaveCount(1)
  await expect(orders).toHaveCount(orderCount)
  await orders.first().click()
  await expect(p.locator('.payload')).toHaveText(original, { useInnerText: true })
  await button(p, '비우기').click()
  await expect(p.locator('.trace-drawer')).toContainText('기록이 없습니다')
  await p.reload()
  await button(p, 'API 트레이스').click()
  await expect(p.locator('.trace-index button')).toHaveCount(2)
  await expect(orders).toHaveCount(0)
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
    await button(p, '기록 복사').click()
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
  await button(p, '기록 복사').click()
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
  await button(p, '기록 복사').click()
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
