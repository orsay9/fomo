import type { LiveSnapshot } from '../src/trading/live'

// 서로 다른 결제일, 소수 수량, 거래 불가 종목을 포함하는 합성 응답.
export function liveFixture(): LiveSnapshot {
  const krw = [0, 1, 2].map((bizDay) => ({
    bizDay,
    bizDate: '2026-12-' + (21 + bizDay),
    deposit: '3000000',
    krwDeposit: '3000000',
  }))
  const usd = [0, 1, 2, 3].map((bizDay) => ({
    bizDay,
    bizDate: '2026-12-' + (20 + bizDay),
    deposit: ['24.1234', '0', '-1.2345', '50'][bizDay],
    krwDeposit: ['33784.82', '0', '-1728.91725', '70025.00'][bizDay],
  }))
  return {
    fetchedAt: Date.now(),
    baseRate: '1400.501',
    receivedAt: '2026-12-21T08:20:00+09:00',
    accounts: [
      {
        accountRef: 'example-a',
        name: '종합계좌',
        accountNumber: '00000000001',
        isOpenapiOrderable: false,
        buyRate: null,
        sellRate: null,
        krw,
        usd: usd.slice(0, 3).map((d) => ({ ...d, deposit: '0', krwDeposit: '0' })),
        positions: [
          {
            symbol: '005930',
            name: '삼성전자',
            market: 'KOSPI',
            currency: 'KRW',
            quantity: '20',
            averagePurchasePrice: '82500.125',
            lastPrice: '90000',
            marketValue: '1800000',
            profitLoss: { amount: '149997.5', rate: '0.0909' },
            tradeStatus: 'TRADABLE',
          },
        ],
      },
      {
        accountRef: 'example-b',
        name: '주식계좌',
        accountNumber: '000-0000-0002',
        isOpenapiOrderable: true,
        buyRate: '1407.20',
        sellRate: '1390.25',
        krw,
        usd,
        positions: [
          {
            name: '인베스코 QQQ',
            symbol: 'QQQ',
            market: 'NASDAQ',
            currency: 'USD',
            quantity: '0.125',
            averagePurchasePrice: '90.50',
            lastPrice: '100.00',
            marketValue: '12.50',
            profitLoss: { amount: '1.1875', rate: '0.1050' },
            tradeStatus: 'TRADABLE',
          },
          {
            name: '시세 없는 종목',
            symbol: 'DEMO',
            market: 'AMEX',
            currency: 'USD',
            quantity: '0.00012345',
            averagePurchasePrice: '0',
            lastPrice: null,
            marketValue: null,
            profitLoss: { amount: null, rate: null },
            tradeStatus: 'INVALID',
          },
          {
            name: '버크셔 해서웨이 B',
            symbol: 'BRK.B',
            market: 'NYSE',
            currency: 'USD',
            quantity: '1',
            averagePurchasePrice: '110',
            lastPrice: '100',
            marketValue: '100',
            profitLoss: { amount: '-10', rate: '-0.0909' },
            tradeStatus: 'INVALID',
          },
        ],
      },
    ],
  }
}

import type { AccountTrace, TraceResponse } from '../src/desktop'

// 실제 DB는 Rust에서 별도로 검증한다. 여기에는 화면 검수용 합성 자료만 남긴다.
export function traceFixture() {
  const records: { summary: AccountTrace; response: TraceResponse }[] = []
  let next = 1
  const accounts = liveFixture().accounts
  function add(
    path: AccountTrace['path'],
    sequence: number | null,
    delay: number,
    result: unknown,
    screen: AccountTrace['screen'] = 'accounts',
    diagnostic?: AccountTrace['diagnostic'],
    status: number | null = 200,
  ) {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (sequence) headers['account-sequence'] = String(sequence)
    records.unshift({
      summary: {
        id: next++,
        screen,
        accountNumber: sequence ? accounts[sequence - 1].accountNumber : undefined,
        startedAt: Date.now() - delay,
        ms: status === null ? 11 : 32 + (sequence ?? 0),
        path,
        status,
        diagnostic,
        request: { headers },
      },
      response: result
        ? { headers: { 'Content-Type': 'application/json' }, body: { result } }
        : { headers: {}, body: null },
    })
    if (records.length > 1000) records.pop()
  }
  return {
    market: (
      path: string,
      result: unknown,
      watch: boolean,
      instruments?: { market: string; symbol: string }[],
    ) => {
      add('/api/v1/instruments' + path, null, 3, result, watch ? 'watch' : 'stock')
      if (instruments) records[0].summary.request.body = { instruments }
    },
    read: () => records.map((r) => r.summary),
    response: (id: unknown) => records.find((r) => r.summary.id === id)?.response,
    clear: () => {
      records.length = 0
    },
    login: () =>
      add(
        '/api/v1/accounts',
        null,
        950,
        {
          accounts: accounts.map((a, i) => ({
            account_sequence: i + 1,
            account_number: a.accountNumber,
            account_type: i ? 'STOCK' : 'MONEY_TWO',
            is_openapi_orderable: a.isOpenapiOrderable,
          })),
        },
        'auth',
      ),
    timeout: () =>
      add(
        '/api/v1/positions',
        1,
        12,
        null,
        'accounts',
        { source: 'TRANSPORT', code: 'REQUEST_TIMEOUT' },
        null,
      ),
    statuses: () => {
      for (const [index, status] of [431, 599, 503, 500, 422, 404, 400].entries()) {
        add(
          '/api/v1/positions',
          2,
          70 - index * 10,
          null,
          'accounts',
          { source: 'SERVER', code: status >= 500 ? 'BROKER_UNAVAILABLE' : 'REQUEST_REJECTED' },
          status,
        )
      }
    },
    failures: () => {
      add('/api/v1/positions', 1, 900, null, 'accounts', undefined, null)
      delete records[0].summary.accountNumber
      records[0].response.body = { error: { code: 'NETWORK' } }
      add('/api/v1/cash-balance', 1, 695, null, 'accounts', { source: 'SERVER', code: 'RATE_LIMITED' }, 429)
      records[0].response.body = { error: { code: 'TOO_MANY_REQUESTS' } }
      add(
        '/api/v1/positions',
        2,
        490,
        null,
        'accounts',
        { source: 'TRANSPORT', code: 'INCOMPLETE_RESPONSE' },
        200,
      )
      add('/api/v1/exchange-rate/base?base_currency=USD', null, 285, null, 'accounts', {
        source: 'APP',
        code: 'INVALID_RESPONSE',
      })
      add(
        '/api/v1/positions',
        1,
        80,
        null,
        'accounts',
        { source: 'TRANSPORT', code: 'CONNECTION_RESET' },
        null,
      )
    },
    record: (snapshot: LiveSnapshot, screen: 'accounts' | 'home' = 'accounts') => {
      const log = (path: AccountTrace['path'], sequence: number | null, delay: number, result: unknown) =>
        add(path, sequence, delay, result, screen)
      log('/api/v1/exchange-rate/base?base_currency=USD', null, 700, {
        base_currency: 'USD',
        exchange_rate: snapshot.baseRate,
        received_at: snapshot.receivedAt,
      })
      const stock = snapshot.accounts[1]
      snapshot.accounts.forEach(({ positions, krw, usd }, i) => {
        if (i && stock?.sellRate)
          log('/api/v1/exchange-rate/applied?sell_currency=USD&buy_currency=KRW', 2, 290, {
            sell_currency: 'USD',
            buy_currency: 'KRW',
            applied_rate: stock.sellRate,
          })
        log('/api/v1/positions', i + 1, i ? 285 : 695, {
          items: positions.map((p) => ({
            symbol: p.symbol,
            name: p.name,
            market: p.market,
            currency: p.currency,
            quantity: p.quantity,
            average_purchase_price: p.averagePurchasePrice,
            trade_status: p.tradeStatus,
            last_price: p.lastPrice,
            market_value: p.marketValue,
            profit_loss: p.profitLoss,
          })),
        })
        if (!i && stock?.buyRate)
          log('/api/v1/exchange-rate/applied?sell_currency=KRW&buy_currency=USD', 2, 495, {
            sell_currency: 'KRW',
            buy_currency: 'USD',
            applied_rate: '0.0007106308',
          })
        log('/api/v1/cash-balance', i + 1, i ? 80 : 490, {
          balances: [krw, usd].map((rows, index) => ({
            currency: index ? 'USD' : 'KRW',
            deposits: rows.map((d) => ({
              biz_day: d.bizDay,
              biz_date: d.bizDate,
              deposit: d.deposit,
              krw_deposit: d.krwDeposit,
            })),
          })),
        })
      })
    },
  }
}

// 두 계좌에 나뉜 종목과 서로 다른 환율이 있는 홈·국가별 비교용 잔고.
// A 계좌에는 자체 환율이 없고 B 계좌만 매도 환율을 제공한다.
export function sharedRateFixture() {
  const view = liveFixture()
  const [a, b] = view.accounts
  view.baseRate = '1500'
  a.isOpenapiOrderable = true
  b.sellRate = '1300'
  const stock = b.positions[0]
  for (const [account, shares] of [
    [a, 1],
    [b, 2],
  ] as const) {
    account.usd[0] = { ...account.usd[0], deposit: String(shares * 10), krwDeposit: String(shares * 15000) }
    account.positions = [
      {
        ...stock,
        quantity: String(shares),
        averagePurchasePrice: '90',
        marketValue: String(shares * 100),
        profitLoss: { amount: String(shares * 10), rate: '0.1111' },
      },
    ]
  }
  return view
}

export function dashboardFixture(multiplier = 1) {
  const view = liveFixture()
  const [a, b] = view.accounts
  const domestic = a.positions[0]
  const overseas = b.positions[0]
  a.positions = []
  b.positions = []
  function stock(
    account: typeof a,
    symbol: string,
    name: string,
    quantity: number,
    price: number,
    cost: number,
  ) {
    const us = !/^\d/.test(symbol)
    const unit = us ? 100 : 1
    const shares = quantity * multiplier
    account.positions.push({
      ...(us ? overseas : domestic),
      symbol,
      name,
      quantity: String(shares),
      lastPrice: String(price / unit),
      averagePurchasePrice: String(cost / unit),
      marketValue: String((price * shares) / unit),
      profitLoss: {
        amount: String(((price - cost) * shares) / unit),
        rate: ((price - cost) / cost).toFixed(4),
      },
    })
  }
  stock(a, '005930', '삼성전자', 65, 82600, 71600)
  stock(b, '005930', '삼성전자', 200, 82600, 71600)
  stock(b, '069500', 'KODEX 200', 200, 72480, 64520)
  stock(b, '000660', 'SK하이닉스', 33, 214500, 172400)
  stock(a, '035420', 'NAVER', 17, 219000, 226500)
  stock(a, '005380', '현대차', 11, 223000, 203000)
  stock(b, 'QQQ', '인베스코 QQQ', 21, 54000, 50750)
  stock(a, 'AAPL', '애플', 10, 22256, 23500)
  stock(b, 'AAPL', '애플', 21, 22256, 23000)
  stock(b, 'NVDA', '엔비디아', 35, 13612, 10830)
  stock(b, 'MSFT', '마이크로소프트', 6, 42730, 40270)
  stock(b, 'TSLA', '테슬라', 5, 32325, 33800)
  return view
}
