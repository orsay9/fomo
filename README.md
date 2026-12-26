# 🫧 fomo

> **Freedom of Missing Out.**<br>
> A local-first, extensible personal finance platform for macOS.<br>
> *You don’t have to catch every opportunity.*<br>
> `Tauri` `React` `TypeScript` `Rust` `SQLite` `Keychain`

---

fomo는 개인 Mac에서 국내·미국 주식을 함께 다루는 앱이다. 현재 M1은 모의 계좌 두 개와 14개 종목을 제공한다. 종목 탭에서 일봉·거래량과 양방향 10호가를 보며 주문 조건을 편집하고, 당일 주문과 보유 잔고를 확인할 수 있다. 신규 주문은 미리보기까지 가능하다. 실제 증권사 연결이나 주문 전송은 없다.

![🫧 fomo 삼성전자 종목 화면](reference/app/1320-light-stock.png)

[최소 창](reference/app/1180-light-stock.png) · [QQQ 기본 창](reference/app/1320-light-qqq.png) · [큰 화면](reference/app/1920-light-qqq.png) · [QQQ 다크 모드](reference/app/1320-dark-qqq.png) · [관심종목](reference/app/1200-light-watch.png) · [내 계좌](reference/app/1200-light-accounts.png)

[지정가 매수](reference/app/ticket-buy.png) · [지정가 매도](reference/app/ticket-sell.png) · [미국 시장가 매도](reference/app/us-market-sell.png) · [주문 상세](reference/app/order-detail.png) · [API 트레이스](reference/app/trace.png)

[앱 화면](reference/app)은 WebKit에서 앱의 React 모듈을 모의 응답으로 실행해 캡처했다. 시스템 창 버튼은 포함되지 않는다. [종목 화면](docs/UI.md#2-배치와-컴포넌트)은 차트 아래에 [당일 주문 내역](reference/app/history.png)을 표시한다. 가운데 호가를 눌러 오른쪽의 주문 조건을 편집하면서 미체결 잔량을 확인할 수 있다. 기본 창은 재실행 시 [저장한 조회 위치](docs/engine.md#작업-공간-저장)로 돌아간다. 같은 창에서 관심 그룹·모의 취소·진단 기록을 공유하고 창을 닫으면 초기화한다.

[종목](reference/app/1180-light-qqq.png)과 [관심종목](reference/app/watch-krw.png) 상단에서 고시환율과 달러 매수·매도 적용환율을 확인한다. 고시환율 옆 [안내 아이콘](reference/app/rate-help.png)에 마우스를 올리면 출처와 기준 계좌가 보인다. [내 계좌](reference/app/accounts.png)에서는 대표 환율을 표시하고 계좌별 환율이 다르면 같은 안내창에서 [계좌별 매수·매도 환율](reference/app/account-rates.png)을 비교할 수 있다. [원화환산](reference/app/accounts-krw.png)을 선택하면 미국 주식과 달러 보유 현금이 함께 전환된다. 계산 기준은 [환율과 통화 표시](docs/UI.md#환율과-통화-표시)를 따른다.

매수 화면에서 [주문 가능 금액 옆 안내 아이콘](reference/app/buying-power.png)에 마우스를 올리면 통합증거금 설명이 나온다. 주문 상세의 [주문 트레이스](reference/app/order-trace.png)와 하단의 [API 트레이스](reference/app/trace.png)에서 왼쪽 기록을 선택하면 오른쪽에 요청과 응답이 함께 보인다.

### 오프라인 시안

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
| 공통 작업 원칙 | [작업 규칙](AGENTS.md) |

[화면과 설계 요약 PDF](FOMO-Guide.pdf)는 앱 사용 흐름과 구현 단계를 소개한다. 현재 표기와 색상은 [브랜드 명세](docs/brand.md)를 따른다. 세부 조건은 위 명세에서 관리한다.

## 실행과 탭 추가

macOS 14 이상에서 Apple Command Line Tools, Rust stable과 Cargo, Node.js 22.12 이상, pnpm 10을 사용한다. 저장소 루트에서 다음 순서로 실행한다. pnpm이 없으면 개발 스크립트가 npx로 `package.json`의 고정 버전을 사용한다. 첫 설치와 빌드에는 패키지 다운로드가 필요하다.

```sh
./scripts/dev.sh doctor
./scripts/dev.sh install
./scripts/dev.sh run
```

저장한 작업 공간이 없으면 삼성전자와 QQQ가 열리고 삼성전자부터 표시된다. **+** 또는 **⌘T**로 주식 거래 작업 공간을 추가한다. **⌘W**를 누르면 [현재 종목을 닫을지 확인](docs/UI.md#탭-닫기)한다. 홈·관심종목·내 계좌에서는 작업 공간 전체를 닫을지 묻는다. 마지막 종목을 닫으면 홈으로 돌아간다.

주식 거래에서 **⌘K**로 종목을 검색하고 **⌘R**로 현재 화면을 다시 조회한다. **⌘N**은 새 창, **⌘,**는 설정이다. 오른쪽 상단의 모드 버튼으로 [화면 모드](docs/UI.md)를 바꾼다.

1. **⌘K**로 삼성전자를 검색해 종목 탭을 연다. [TradingView Lightweight Charts™](https://tradingview.github.io/lightweight-charts/)의 일봉에 커서를 올려 날짜별 가격과 거래량을 확인한다.
2. 수량을 10주로 바꾸고 호가를 눌러 지정가에 반영한다. 탭 줄 오른쪽 **새로고침**을 눌러도 입력값이 유지되는지 확인한다.
3. 새 작업 공간에서 QQQ를 검색하고 **1년**을 누른다. 첫 작업 공간에 돌아가 삼성전자 주문 초안을 확인한다.
4. 앱을 종료하고 다시 실행한다. 두 작업 공간에서 종목과 차트 기간이 복원되며 주문 수량은 1주로 돌아온다.

기본 창은 앱 지원 디렉터리의 `mock.sqlite3`에 조회 위치를 기록한다. `clean`은 이 파일을 삭제하지 않는다. Keychain은 M2에서 연동 조건을 확인한 뒤 검토한다.

새 내장 모듈은 [셸](src/shell/AppShell.tsx)의 모듈 형식에 맞춰 [앱 진입점](src/main.tsx)에 등록한다. 같은 모듈도 각 탭에서 따로 마운트한다. 새 모듈은 기본적으로 메모리에서만 동작한다. 복원이 필요하면 Core에 저장할 항목을 정의하고 등록 시 `persistent`를 켠다.

## 개발 명령

`./scripts/dev.sh` 뒤에 아래 명령을 붙인다.

| 명령 | 동작 |
|---|---|
| `doctor` | 도구와 SDK 버전 확인 |
| `install` | 잠금 파일에 맞춰 pnpm·Cargo 의존성과 테스트용 WebKit 준비 |
| `dev` | 로컬 Vite와 Tauri 개발 창 실행 |
| `build` | 타입 검사, Vite 빌드 후 개발용 `src-tauri/target/debug/bundle/macos/fomo.app` 생성 |
| `run` | 앱을 빌드해 실행 |
| `test` | 타입 검사, Rust 단위 테스트, Playwright 화면·동작 검사 |
| `clean` | 저장소의 빌드·테스트 산출물만 정리 |

직접 실행할 때는 `pnpm tauri dev`, `pnpm tauri build --bundles app`을 사용한다. 배포 서명과 공증은 별도다. `FOMO_CAPTURE_DIR`을 지정해 `./scripts/dev.sh test`를 실행하면 해당 경로에 창 크기 다섯 가지의 밝은 화면과 어두운 화면을 저장한다. `FOMO_APP_CAPTURE_DIR`은 앱의 HTS 검수 화면, `FOMO_HTS_CAPTURE_DIR`은 오프라인 시안 검수 화면을 저장할 경로다. WebKit 테스트는 합성 응답으로 WebView 경계를 대체한다. 실제 명령 연결과 macOS 메뉴·창·접근성은 번들에서 별도 검수한다.
