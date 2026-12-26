import { useEffect, useEffectEvent, useReducer, useState } from 'react'
import type { WorkspaceProps } from '../shell/AppShell'
import { unwatch, watch } from '../desktop'
import { reload, watchFailed } from './account'
import { Icon } from '../shell/Controls'
import { Book, Quote } from './Market'
import { DailyChart } from './DailyChart'
import { Order } from './Order'
import {
  changeTrading,
  currentDraft,
  rangeCodes,
  pageCodes,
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

type TradingProps = WorkspaceProps & {
  account: Snapshot
  refresh: number
  message: string
  retry: boolean
  loading: boolean
}

export function Trading({
  account,
  workspaceId,
  initialView,
  active,
  onNavigate,
  refresh,
  message,
  retry,
  loading,
}: TradingProps) {
  const [chartLoading, setChartLoading] = useState(false)
  const [state, change] = useReducer(changeTrading, account, (initial) => {
    const stock = initial.instruments.find(
      (s) => s.symbol === initialView?.symbol && s.market === initialView?.market,
    )
    return {
      ...startTrading(stock ?? initial.instruments[0]),
      page: pages.find((page) => pageCodes[page] === initialView?.page) ?? '대시보드',
      range:
        (Object.keys(rangeCodes) as Range[]).find((range) => rangeCodes[range] === initialView?.range) ??
        '3개월',
    }
  })
  const { page, range } = state
  const item = account.instruments.find((s) => stockKey(s) === stockKey(state.item)) ?? state.item
  function navigate(page: Page) {
    if (page === '주문') change({ draft: currentDraft({ ...state, item }) })
    change({ page })
  }
  const { summary } = account
  const { market, symbol } = item
  const book = active && (page === '대시보드' || page === '주문')
  const subscribe = useEffectEvent(() => watch(workspaceId, account.instruments, book ? item : undefined))
  useEffect(() => {
    let disposed = false
    void subscribe().catch(() => {
      if (!disposed) watchFailed()
    })
    return () => {
      disposed = true
    }
  }, [workspaceId, market, symbol, book, refresh])
  useEffect(
    () => () => {
      void unwatch(workspaceId).catch(() => {})
    },
    [workspaceId],
  )
  useEffect(() => {
    onNavigate(workspaceId, { market, symbol, page: pageCodes[page], range: rangeCodes[range] })
  }, [workspaceId, market, symbol, page, range, onNavigate])
  const rate = '환산 기준　1 USD = ' + exchangeRate(account.baseRate)
  const chartProps = { item, refresh, active, onLoading: setChartLoading }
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
                <DailyChart {...chartProps} range="3개월" />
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
                  {(Object.keys(rangeCodes) as Range[]).map((period) => (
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
            <DailyChart {...chartProps} range={range} />
          </>
        )
      case '주문':
        return (
          <Order
            key={message ? 'interrupted' : refresh}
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
        <button
          className="refresh"
          aria-label="새로고침"
          aria-busy={loading || chartLoading}
          title="시세와 계좌 새로고침"
          disabled={loading || chartLoading}
          onClick={reload}
        >
          <Icon name="refresh" />
        </button>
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
        <span>
          모의 계좌　·　실제 주문 불가　·　{account.dataAt.slice(11, 19)} 기준
          {message && <span role={retry ? 'alert' : 'status'}>　{message}</span>}
          {retry && (
            <button className="link" onClick={reload}>
              다시 시도
            </button>
          )}
        </span>
        <span aria-live="polite">
          주식 거래　/　{page}
          {pages.indexOf(page) < 3 && '　/　' + item.name}
        </span>
      </footer>
    </div>
  )
}
