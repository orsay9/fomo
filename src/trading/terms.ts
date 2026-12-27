// 키는 저장된 화면 ID다. 선언 순서대로 주식 거래의 고정 탭을 배치한다.
export const fixedPages = {
  home: { title: '홈', icon: 'home' },
  accounts: { title: '보유 자산', icon: 'wallet' },
  watch: { title: '관심 종목', icon: 'star' },
} as const

// 여러 화면이 공유하는 항목명. 예상값과 기준은 화면에서 항목명 앞에 덧붙인다.
export const terms = Object.freeze({
  byAccount: '계좌별',
  searchPlaceholder: '종목명, 종목코드 검색',
  stockTab: '종목 탭',
  holdings: '보유 수량',
  averagePrice: '평균 단가',
  investment: '투자 금액',
  valuation: '평가 금액',
  unrealized: '평가손익',
  returnRate: '수익률',
  buyingPower: '주문 가능 금액',
  sellable: '매도 가능 수량',
  orderPrice: '주문 가격',
  orderAmount: '주문 금액',
  fillPrice: '체결 가격',
  fillAmount: '체결 금액',
  baseRate: '고시환율',
  appliedRate: '실시간 적용환율',
})
