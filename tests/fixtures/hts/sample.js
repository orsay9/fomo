// 화면 검토용 합성 자료. 원화는 원, 달러는 센트, 수량은 주 단위다.
// 고시 기준환율과 계좌별 USD 매도 적용환율은 달러당 0.01원 단위다.
const baseRate = 140050
const universe = [
  [
    '005930',
    '삼성전자',
    'KOSPI',
    82600,
    1100,
    100,
    'S',
    '#1748b9',
    'samsung electronics',
    81700,
    83200,
    81300,
    18432100,
  ],
  ['QQQ', 'Invesco QQQ', 'NASDAQ', 54000, -340, 1, 'Q', '#34478f', '인베스코 나스닥100 큐큐큐'],
  ['069500', 'KODEX 200', 'KOSPI', 72480, 880, 5, 'K', '#057b91', '코덱스 이백'],
  ['AAPL', '애플', 'NASDAQ', 22250, -150, 1, 'A', '#353d53', 'apple'],
  ['000660', 'SK하이닉스', 'KOSPI', 214500, 4500, 500, 'SK', '#cf4236', 'sk hynix 에스케이하이닉스'],
  ['NVDA', '엔비디아', 'NASDAQ', 13612, 278, 1, 'N', '#477c25', 'nvidia'],
  ['035420', 'NAVER', 'KOSPI', 191400, -2200, 100, 'N', '#088557', '네이버'],
  ['MSFT', '마이크로소프트', 'NASDAQ', 41750, 315, 1, 'M', '#3668ac', 'microsoft'],
  ['035720', '카카오', 'KOSPI', 40500, -300, 50, 'K', '#7c6415', 'kakao'],
  ['005380', '현대차', 'KOSPI', 231000, 2500, 500, 'H', '#2f5678', '현대자동차 hyundai'],
  ['TSLA', '테슬라', 'NASDAQ', 36400, -434, 1, 'T', '#b23246', 'tesla'],
  ['GOOGL', '알파벳 A', 'NASDAQ', 18020, 352, 1, 'G', '#2268ae', 'google 구글'],
  ['AMZN', '아마존', 'NASDAQ', 21500, -242, 1, 'a', '#94430d', 'amazon'],
  ['META', '메타', 'NASDAQ', 63000, 235, 1, 'M', '#3570c2', '메타 플랫폼스'],
].map(([id, name, market, price, change, tick, mark, color, alias, open, high, low, volume], index) => ({
  id,
  name,
  market,
  price,
  change,
  tick,
  mark,
  color,
  alias,
  open,
  high,
  low,
  volume,
  us: market === 'NASDAQ',
  seed: index + 1,
}))
// 모의 종목 상세 응답의 상한가. 미국 종목은 상한가가 없다.
const upperLimits = {
  '005930': 105900,
  '069500': 93080,
  '000660': 273000,
  '035420': 251500,
  '035720': 53000,
  '005380': 297000,
}
const lookup = Object.fromEntries(universe.map((stock) => [stock.id, stock]))

// 예수금은 D, D+1, D+2 순서. 매수 여력과 종목별 매도 가능 수량은 따로 둔다.
// 주문번호는 모두 가상 값이다. 미국 예시는 한국 시각 자정 이후의 전 거래일 주문이다.
function sampleOrder(
  symbol,
  serial,
  time,
  side,
  price,
  quantity,
  status,
  fills = [],
  action = 'NEW_ORDER',
  parent,
) {
  const number = (n) =>
    (lookup[symbol].us ? 'US-20261222' : 'KR-20261223') + '-000-' + String(n).padStart(10, '0')
  const filled = fills.reduce((sum, [, qty]) => sum + qty, 0)
  return {
    symbol,
    id: number(serial),
    time,
    side,
    price,
    quantity,
    status,
    fills,
    filled,
    action,
    original: parent ? number(parent) : undefined,
    type: price === null ? 'MARKET' : 'LIMIT',
    remaining: ['NEW', 'PARTIAL_FILLED'].includes(status) ? quantity - filled : 0,
  }
}

const accounts = [
  {
    name: '모의 계좌 01',
    accountSequence: 1,
    isOpenapiOrderable: true,
    buyRate: 140515,
    sellRate: 140235,
    deposits: [
      [3090400, 85000],
      [2926600, 85000],
      [2926600, 77400],
    ],
    power: [3640000, 260000],
    holdings: {
      '005930': [20, 78500, 15],
      '069500': [120, 68500, 120],
      QQQ: [10, 52000, 10],
      AAPL: [4, 23180, 4],
    },
    orders: [
      { ...sampleOrder('005930', 128, '14:26:18', 'BUY', 81900, 10, 'NEW'), reserved: [819000, 58500] },
      sampleOrder(
        '005930',
        115,
        '13:12:45',
        'SELL',
        83800,
        8,
        'PARTIAL_FILLED',
        [
          ['13:14:02', 1, 83800, 'KRX'],
          ['13:13:18', 2, 83800, 'NXT'],
        ],
        'REPLACE',
        108,
      ),
      sampleOrder('005930', 108, '13:01:27', 'SELL', 84200, 8, 'REPLACED'),
      {
        ...sampleOrder('005930', 84, '10:32:11', 'BUY', null, 2, 'FILLED', [['10:32:11', 2, 81900, 'KRX']]),
        expectedAmount: 211800,
      },
      sampleOrder('005930', 60, '09:41:22', 'BUY', 0, 5, 'CANCELED', [], 'CANCEL', 54),
      sampleOrder('005930', 54, '09:38:26', 'BUY', 81000, 5, 'CANCELED'),
      { ...sampleOrder('QQQ', 41, '00:12:34', 'BUY', 53500, 1, 'NEW'), reserved: [749000, 53500] },
      { ...sampleOrder('069500', 82, '10:32:00', 'BUY', 71000, 5, 'NEW'), reserved: [355000, 25357] },
    ],
  },
  {
    name: '모의 계좌 02',
    accountSequence: 2,
    isOpenapiOrderable: true,
    buyRate: 140880,
    sellRate: 139870,
    deposits: [
      [1648000, 54100],
      [1648000, 40500],
      [1848000, 40500],
    ],
    power: [1960000, 140000],
    holdings: { '005930': [8, 84000, 8], '000660': [12, 189000, 12], NVDA: [15, 12923, 15] },
    orders: [sampleOrder('NVDA', 38, '01:26:03', 'BUY', 13600, 1, 'FILLED', [['01:26:09', 1, 13600]])],
  },
]

// 거래일마다 한 개의 합성 봉을 만들고 가장 최근 두 종가는 시세에 맞춘다.
function daily(stock) {
  let seed = stock.seed * 179
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const align = (n) => Math.max(stock.tick, Math.round(n / stock.tick) * stock.tick)
  const date = new Date('2026-12-23T00:00:00Z')
  const candles = []
  let close = stock.price
  while (candles.length < 250) {
    if (date.getUTCDay() % 6) {
      const i = candles.length
      const prev =
        i === 0
          ? close - stock.change
          : align(close * (1 + (random() - 0.54) * 0.032 + Math.sin(i / 5 + stock.seed) * 0.003))
      const open = (!i && stock.open) || align(prev * (1 + (random() - 0.5) * 0.012))
      const high = (!i && stock.high) || align(Math.max(close, open) + random() * close * 0.011)
      const low = (!i && stock.low) || align(Math.min(close, open) - random() * close * 0.011)
      const volume = (!i && stock.volume) || Math.floor((0.3 + random() ** 3 * 1.6) * 15000000)
      candles.push({ time: date.toISOString().slice(0, 10), open, high, low, close, volume })
      close = prev
    }
    date.setUTCDate(date.getUTCDate() - 1)
  }
  return candles.reverse()
}
function sampleBook(s) {
  const side = (volumes, sign) =>
    volumes.map((size, i) => ({
      price: s.price + (sign === 1 ? i + 1 : -i) * s.tick,
      size: Math.round((size * 2) / (1 + s.seed)),
    }))
  return {
    asks: side([8650, 12538, 4319, 8715, 5086, 4175, 12243, 3047, 15504, 5613], 1),
    bids: side([10314, 6591, 15780, 3534, 8427, 12451, 9876, 3641, 8382, 5417], -1),
  }
}
for (const stock of universe) {
  stock.initialPrice = stock.price
  stock.days = daily(stock)
  stock.book = sampleBook(stock)
}

// 수동 조회가 끝난 시점에만 새 합성 시세를 반영한다. 이전 요청이 무효화되면 폐기한다.
async function readQuotes(symbols) {
  await new Promise((resolve) => setTimeout(resolve, 430))
  return symbols.map((id) => {
    const s = lookup[id]
    const price = s.price + (s.price === s.initialPrice ? s.tick : -s.tick)
    const last = s.days.at(-1)
    return {
      s,
      price,
      last: {
        ...last,
        close: price,
        high: Math.max(price, last.high),
        low: Math.min(price, last.low),
        volume: last.volume + 127 * s.seed,
      },
      book: sampleBook({ ...s, price }),
    }
  })
}
