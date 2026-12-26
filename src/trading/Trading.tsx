import { useReducer } from 'react'
import { Icon } from '../shell/Controls'
import { Book, Quote, Trend } from './Market'
import { Order } from './Order'
import {
  changeTrading,
  currentDraft,
  days,
  exchangeRate,
  money,
  pages,
  quote,
  startTrading,
  stockKey,
  units,
  type Page,
  type Range,
  type Snapshot,
} from './model'

export function Trading({ account }: { account: Snapshot }) {
  const [state, change] = useReducer(changeTrading, account.instruments[0], startTrading)
  const { item, page, range } = state
  const navigate = (page: Page) => change({ page })
  const { summary, asOf } = account
  const rate = '환산 기준　1 USD = ' + exchangeRate(account.baseRate)
  function content() {
    switch (page) {
      case '대시보드':
        return (
          <>
            <div className="row summary">
              <div>
                증권 계좌 평가액<b>{money(BigInt(summary.total))}</b>
              </div>
              <div>
                보유 주식<b>{money(BigInt(summary.stocks))}</b>
              </div>
              <div>
                현금<b>{money(BigInt(summary.cash))}</b>
              </div>
              <button className="link" onClick={() => navigate('잔고')}>
                잔고 보기　›
              </button>
            </div>
            <div className="rate muted">{rate}</div>
            <div className="dashboard">
              <section>
                <div className="row">
                  <Quote item={item} />
                  <button className="link" onClick={() => navigate('차트')}>
                    차트 열기　↗
                  </button>
                </div>
                <Trend item={item} range="3개월" asOf={asOf} />
              </section>
              <div className="depth">
                <Book item={item} />
                <button className="cta" onClick={() => navigate('주문')}>
                  주문하기
                </button>
              </div>
            </div>
          </>
        )
      case '차트':
        return (
          <>
            <div className="row chart">
              <Quote item={item} />
              <div>
                <div className="segments" role="group" aria-label="차트 기간">
                  {(Object.keys(days) as Range[]).map((period) => (
                    <button
                      key={period}
                      aria-pressed={period === range}
                      onClick={() => change({ range: period })}
                    >
                      {period}
                    </button>
                  ))}
                </div>
                <button className="link" onClick={() => navigate('주문')}>
                  주문하기　›
                </button>
              </div>
            </div>
            <Trend item={item} range={range} asOf={asOf} />
          </>
        )
      case '주문':
        return (
          <Order
            item={item}
            account={account.accountLabel}
            draft={currentDraft(state)}
            update={(draft) => change({ draft })}
          />
        )
      case '잔고':
        return (
          <section className="list">
            <span className="muted">보유 주식</span>
            <h2>{money(BigInt(summary.stocks))}</h2>
            <div className="columns muted">
              <span>종목</span>
              <span>수량</span>
              <span>평균 단가</span>
              <span>평가 금액</span>
            </div>
            {account.instruments
              .filter((s) => BigInt(s.quantity) > 0)
              .map((s) => (
                <button
                  key={stockKey(s)}
                  className="columns"
                  onClick={() => change({ item: s })}
                  title="차트 열기"
                >
                  <strong>{s.name}　↗</strong>
                  <span>{s.quantity}주</span>
                  <span>{s.average ? money(units(s.average, s.currency), s.currency) : '—'}</span>
                  <span>{money(units(s.price, s.currency) * BigInt(s.quantity), s.currency)}</span>
                </button>
              ))}
            <p>
              현금　{money(BigInt(account.cashKRW))}　·　{money(units(account.cashUSD, 'USD'), 'USD')}
            </p>
            <span className="muted">{rate}</span>
          </section>
        )
      case '주문·체결':
        return (
          <section className="list">
            <h2>오늘의 주문</h2>
            {account.orders.map((o) => {
              const stock = account.instruments.find((s) => s.symbol === o.symbol && s.market === o.market)
              return (
                <div className="columns past" key={o.orderId}>
                  <div>
                    <strong>{stock?.name ?? o.symbol}</strong>
                    <div className="muted">
                      {o.localTime}　·　지정가 {o.side === 'BUY' ? '매수' : '매도'}
                    </div>
                  </div>
                  <span>{o.scope === 'OPEN' ? '진행 · 미체결' : '종료 · 체결 완료'}</span>
                  <span>{o.quantity}주</span>
                  <span>{money(units(o.limitPrice, o.currency), o.currency)}</span>
                </div>
              )
            })}
          </section>
        )
    }
  }

  return (
    <div className="trading">
      <div className="account">
        <Icon name="wallet" />
        {account.accountLabel}
      </div>
      <nav aria-label="주식 거래 메뉴" className="menus">
        {pages.map((name) => (
          <button
            key={name}
            aria-label={'거래 메뉴 ' + name}
            aria-pressed={name === page}
            onClick={() => navigate(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <aside aria-label="관심종목">
        <strong className="muted">관심종목</strong>
        {account.instruments.map((s) => {
          const { price, tint, percent } = quote(s)
          return (
            <button key={stockKey(s)} aria-pressed={item === s} onClick={() => change({ item: s })}>
              <strong>{s.name}</strong>
              <span className="row">
                {price}
                <span className={tint}>{percent}</span>
              </span>
            </button>
          )
        })}
      </aside>
      <main>{content()}</main>
      <footer className="row">
        <span>모의 계좌　·　실제 주문 불가</span>
        <span aria-live="polite">
          주식 거래　/　{page}
          {pages.indexOf(page) < 3 && '　/　' + item.name}
        </span>
      </footer>
    </div>
  )
}
