import { traceTime, traceDate } from './clock'
import type { AccountTrace } from '../desktop'

const accountTitles: Record<AccountTrace['path'], string> = {
  '/api/v1/instruments': '종목 목록 조회',
  '/api/v1/instruments/detail': '종목 상세 조회',
  '/api/v1/instruments/orderbook': '호가 조회',
  '/api/v1/instruments/charts': '일봉 조회',
  '/api/v1/instruments/prices': '현재가 조회',
  '/api/v1/accounts': '계좌 목록 조회',
  '/api/v1/positions': '보유 주식 조회',
  '/api/v1/cash-balance': '추정예수금 조회',
  '/api/v1/exchange-rate/base?base_currency=USD': '고시환율 조회',
  '/api/v1/exchange-rate/applied?sell_currency=KRW&buy_currency=USD': '달러 매수 환율 조회',
  '/api/v1/exchange-rate/applied?sell_currency=USD&buy_currency=KRW': '달러 매도 환율 조회',
}
export function accountEntry(entry: AccountTrace) {
  return {
    ...entry,
    method: entry.path === '/api/v1/instruments/prices' ? 'POST' : 'GET',
    date: traceDate(entry.startedAt),
    time: traceTime(entry.startedAt),
    title: accountTitles[entry.path] ?? accountTitles[entry.path.split('?')[0]] ?? 'API 조회',
  }
}
export type DisplayTrace = ReturnType<typeof accountEntry>
