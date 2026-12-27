# 🫧 fomo

> **Freedom of Missing Out.**<br>
> A local-first, extensible personal finance platform for macOS.<br>
> *You don’t have to catch every opportunity.*<br>
> `Tauri` `React` `TypeScript` `Rust` `SQLite` `Keychain`

---

fomo는 개인 Mac에서 국내·미국 주식을 함께 다루는 앱이다. 카카오페이증권 조회 전용 연결로 보유 자산, 현재가, 호가와 [TradingView Lightweight Charts™](https://tradingview.github.io/lightweight-charts/) 일봉을 확인한다. 처음 실행할 때 인증 키와 조회 전용 토큰이 필요하다. 실제 주문은 전송하지 않는다.

![🫧 fomo 삼성전자 조회 화면 예시](reference/app/live-stock.png)

[홈](reference/app/home.png) · [보유 자산](reference/app/portfolio.png) · [종목 데이터](reference/app/instrument-data.png) · [자동완성](reference/app/live-search.png) · [미국 주식의 빈 호가](reference/app/live-no-book.png) · [관심 종목](reference/app/live-watch.png) · [갱신 주기](reference/app/poll-help.png)

상단 **fomo → 오픈소스 라이선스**에서 [원문](reference/app/licenses.png)을 읽을 수 있다. 종목 화면 아래의 [차트 출처](reference/app/chart-credit.png)에서 TradingView 공식 사이트를 기본 브라우저로 연다.

**회귀 테스트용 모의투자 화면**

[최소 창](reference/app/1180-light-stock.png) · [기본 창](reference/app/1320-light-stock.png) · [QQQ 기본 창](reference/app/1320-light-qqq.png) · [큰 화면](reference/app/1920-light-qqq.png) · [QQQ 다크 모드](reference/app/1320-dark-qqq.png) · [관심 종목](reference/app/1200-light-watch.png)

[지정가 매수](reference/app/ticket-buy.png) · [지정가 매도](reference/app/ticket-sell.png) · [미국 시장가 매도](reference/app/us-market-sell.png) · [주문 상세](reference/app/order-detail.png) · [API 트레이스](reference/app/trace.png)

## 실행

macOS 14 이상에서 [처음 설치](docs/development.md#처음-설치)와 [개발 인증서 발급](docs/development.md#개발-인증서)을 마친 뒤 저장소 루트에서 실행한다.

```sh
./scripts/dev.sh run
```

**⌘T**로 작업 공간을 추가하고 **⌘K**로 종목을 검색한다. 종목 탭은 좌우로 드래그해 순서를 바꾼다. 모든 주식 거래 탭에서 새로고침 옆에 [다음 조회까지 남은 시간](docs/UI.md#주식-거래-탭-도구)이 표시된다. **⌘R**은 현재 화면 새로고침, **⌘W**는 [탭 닫기](docs/UI.md#탭-닫기), **⌘N**은 새 창, **⌘,**는 설정이다.

### 조회 전용 연결

[개인용 연결 조건](docs/order-domain.md#m2-1-인증-결정)을 확인한 뒤 시작할 때 열리는 [인증 창](reference/app/auth.png)에서 Client ID와 Client Secret을 [macOS 키체인](docs/engine.md#키체인과-인증-명령)에 저장한다. [등록한 키](reference/app/auth-registered.png)는 원문을 다시 볼 수 없으며 [재설정](reference/app/auth-reset-dark.png)하거나 삭제할 수 있다.

키를 처음 저장한 뒤 **조회 연결**을 누르면 토큰 발급 후 화면이 열린다. 다음 실행부터 [조회 전용으로 자동 연결](docs/UI.md#조회-연결과-만료-안내)한다. 앱을 종료하면 토큰을 보관하지 않는다. **새 토큰이 발급되면 같은 키의 기존 토큰이 무효가 된다.** [인증 창](reference/app/auth-read.png)에서 권한과 남은 시간을 확인하고 만료되면 직접 다시 연결한다.

**종목**을 누르면 거래소별 목록 기준일과 갱신 시각을 보고 한국·미국 목록을 직접 갱신할 수 있다. [저장된 종목](docs/UI.md#종목-데이터와-시세)을 이름이나 코드로 찾아 탭을 연다. 새로고침 옆 카운트다운을 누르면 기능별 갱신 주기가 보인다.

홈에서 도넛의 국가를 선택하면 [종목별 비중](reference/app/home-us.png)이 표시된다. 가운데를 누르면 전체로 돌아간다. [보유 자산](reference/app/portfolio-detail.png)에서는 계좌별로 한국과 미국의 투자 금액·평가 금액·평가손익·수익률을 비교한다.

[관심 종목](reference/app/live-watch.png)은 [행 왼쪽 손잡이](reference/app/watch-drag.png)를 끌거나 열 제목을 눌러 정렬한다. 그룹과 정렬은 다음 실행에도 유지된다. [보유 자산](reference/app/live-accounts.png)에서 종목명을 누르면 시세 탭이 열린다. [추정예수금](reference/app/live-us-day3.png)의 정보 버튼으로 일자별 금액을 확인한다.

하단 [API 트레이스](reference/app/account-trace.png)의 [실계좌 기록](docs/engine.md#실계좌-트레이스)은 이 Mac에 암호화해 저장한다. 호출한 화면별로 필터링하고 [호가와 일봉](reference/app/market-trace.png) 요청까지 확인할 수 있다.

[설정(⌘,)](reference/app/settings-backup.png)에서 관심 종목·화면 모드·열린 탭을 백업할 수 있다. 복구할 때는 앱을 종료한 뒤 [복구 명령](docs/development.md#버전-교체와-복구)을 실행한다.

## 앱 화면

[앱 화면](reference/app)은 WebKit에서 앱의 React 모듈을 합성 응답으로 실행해 캡처했다. 시스템 창 버튼은 포함되지 않는다. 기본 창은 재실행 시 [저장한 조회 위치](docs/engine.md#작업-공간-저장)로 돌아간다.

[미국 종목](reference/app/live-no-book.png)과 [보유 자산](reference/app/live-accounts.png) 상단에서 고시환율과 달러 매수·매도 적용환율을 확인한다. 홈과 보유 자산의 `$ → ₩` 버튼으로 미국 주식과 달러 보유 현금의 표시 통화를 함께 바꾼다. 계산 기준은 [환율과 통화 표시](docs/UI.md#환율과-통화-표시)를 따른다.

### 모의 주문 회귀 테스트

모의 주문 화면은 테스트에서만 연다. 가운데 호가를 눌러 오른쪽의 주문 조건을 편집하면서 [당일 주문 내역](reference/app/history.png)을 확인할 수 있다. 모의 주문 취소 결과는 같은 창에서 공유하고 창을 닫으면 초기화한다.

매수 화면에서 [주문 가능 금액 옆 안내 아이콘](reference/app/buying-power.png)에 마우스를 올리면 통합증거금 설명이 나온다. 주문 상세의 [주문 트레이스](reference/app/order-trace.png)와 하단의 [API 트레이스](reference/app/trace.png)에서 왼쪽 기록을 선택하면 오른쪽에 요청과 응답이 함께 보인다. [모의 트레이스](docs/engine.md#모의-트레이스)는 앱을 다시 열어도 남는다.

### 오프라인 시안

[홈 대시보드 시안](reference/home/index.html) 하단에서 예시 잔고 규모를 바꿔 볼 수 있다. [기본](reference/home/screens/all.png) · [1,000억대](reference/home/screens/large.png) · [미국](reference/home/screens/us.png) · [한국 다크 모드](reference/home/screens/kr-dark.png) · [최소 창 원화 환산](reference/home/screens/compact.png)

[확정한 HTS 시안](reference/hts/index.html)은 폴더 안의 `index.html`을 브라우저로 열어 확인한다. [검수 기준](docs/UI.md#종목-탭-시안)에 따라 아래 시안과 앱의 화면을 비교할 수 있다.

- [종목 화면](reference/hts/screens/stock.png) · [1200px 화면](reference/hts/screens/compact.png) · [미국 주식 다크 모드](reference/hts/screens/us-dark.png)
- [지정가 매수](reference/hts/screens/ticket-buy.png) · [지정가 매도](reference/hts/screens/ticket-sell.png) · [국내 시장가](reference/hts/screens/ticket-market.png)
- [미국 지정가 매수](reference/hts/screens/us-limit-buy.png) · [미국 시장가 매수](reference/hts/screens/us-market-buy.png) · [미국 시장가 매도](reference/hts/screens/us-market-sell.png) · [예상 주문 금액과 예상 체결 금액](reference/hts/screens/us-market-preview.png)
- [주문 상세](reference/hts/screens/order-detail.png) · [잔량 취소](reference/hts/screens/cancel.png) · [주문 트레이스](reference/hts/screens/order-trace.png) · [API 트레이스](reference/hts/screens/trace.png)
- [관심종목](reference/hts/screens/watch.png) · [관심종목 원화환산](reference/hts/screens/watch-krw.png) · [그룹 선택](reference/hts/screens/favorite.png) · [등락률 정렬](reference/hts/screens/watch-sorted.png)
- [내 계좌](reference/hts/screens/accounts.png) · [계좌별 정렬과 원화환산](reference/hts/screens/accounts-krw.png)
- [작업 공간 목록](reference/hts/screens/workspace-list.png) · [종목 탭 목록](reference/hts/screens/tab-list.png)

삼성전자에서 별을 눌러 관심 그룹을 편집하거나 부분 체결 행을 열어 잔량 취소를 확인한다. **주문 트레이스**에서 해당 주문과 연결된 요청을 보고 하단 **API 트레이스**에서 전체 기록을 비교한다. 신규 주문은 미리보기까지 진행하며 생성 요청은 미리 준비한 모의 사례다. 팝업은 바깥을 클릭하거나 Esc로 닫을 수 있다.

삼성전자와 QQQ의 주문창에서 **지정가**와 **시장가**를 전환해 가격 칸과 하단 금액을 비교한다. 미리보기에서 [주문 가격과 체결 금액의 추정 기준](docs/UI.md#주문-조건과-미리보기)을 확인한다.

**관심종목**과 **내 계좌**에서 열 제목을 눌러 정렬하고 **기본**과 **원화환산**을 전환한다. [환율과 통화 표시](docs/UI.md#환율과-통화-표시)는 모의 환율로 확인한다. 상단의 예수금 기준일을 바꿔 보유 현금과 비교할 수 있다. 탭 줄 오른쪽 새로고침은 입력값을 유지하면서 해당 화면을 갱신한다. 브라우저에서 페이지 전체를 다시 로드하면 시안이 초기화된다.

## 문서 목록

| 확인할 내용 | 기준 문서 |
|---|---|
| 단계별 인수 조건과 진행 상황 | [작업 목록](TASKS.md) |
| 제품 범위, 아키텍처, 구현 단계 | [설계 본문](FOMO-Design.md) |
| 화면 동작과 검수 시나리오 | [화면 명세](docs/UI.md) · [HTS 시안](reference/hts/index.html) |
| 앱 이름, 소개 문구, 아이콘 | [브랜드 명세](docs/brand.md) |
| Tauri 명령과 이벤트, 상태 수명 | [엔진 계약](docs/engine.md) · [M1 예시](contracts/m1.jsonl) |
| 인증, 시장별 주문, 장애 복구 | [증권사 연동 명세](docs/order-domain.md) |
| 개발 환경, 서명, 빌드와 테스트 | [개발 안내](docs/development.md) |
| 공통 작업 원칙 | [작업 규칙](AGENTS.md) |

[화면과 설계 요약 PDF](FOMO-Guide.pdf)는 앱 사용 흐름과 구현 단계를 소개한다. 현재 표기와 색상은 [브랜드 명세](docs/brand.md)를 따른다. 세부 조건은 위 명세에서 관리한다.
