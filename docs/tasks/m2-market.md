# M2-5 · 종목 데이터와 시세

[전체 작업 목록](../../TASKS.md)

- [x] M2-5 [종목 데이터와 시세](../../docs/UI.md#종목-데이터와-시세)를 연결하고 UI-40~42와 [조회 계약](../../docs/engine.md#종목-조회-계약)을 합성 자료로 검증한다.
- [ ] M2-5 실제 Mac에서 거래소별 목록·현재가·상세·호가·일봉 응답을 확인한다.

## 검증 기록

- [Rust 계약 테스트](../../src-tauri/src/broker/market/tests.rs)에서 목록의 거래소·기준일·중복 검증, DB 재열기, 만료와 수동 갱신, 실패 시 이전 목록 보존을 확인했다.
- [WebKit 시나리오](../../tests/market.spec.ts)에서 [종목 데이터](../../reference/app/instrument-data.png), [검색과 탭 복원](../../reference/app/live-search.png), [현재가와 호가](../../reference/app/live-stock.png), [빈 호가](../../reference/app/live-no-book.png)와 시간외 종가·통신 실패를 합성 응답으로 확인했다. 기본 기간과 확대·드래그, 탭 재진입·종료에 따른 일봉 요청 횟수도 검증했다.
- [관심 종목](../../reference/app/live-watch.png)에서는 환율을 조회하지 않는다. 미국 종목에서 잔고 조회 없이 대표 환율과 고시환율 대체가 동작한다. 실제 키와 운영 API는 자동 검증에 사용하지 않았다.
