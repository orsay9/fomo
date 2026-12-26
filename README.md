# 🫧 fomo

> **Freedom of Missing Out.**<br>
> A local-first, extensible personal finance platform for macOS.<br>
> *You don’t have to catch every opportunity.*<br>
> `Tauri` `React` `TypeScript` `Rust` `SQLite` `Keychain`

---

fomo는 개인 Mac에서 국내·미국 주식을 함께 다루는 앱이다. 현재 M1은 모의 계좌만 사용한다. 대시보드에서 일봉과 거래량, 매도·매수 각 10호가를 확인할 수 있다. 여러 창과 탭에서 같은 시세를 보며, 기본 창을 다시 열면 [저장한 조회 위치](docs/engine.md#작업-공간-저장)로 돌아간다. 첫 탭에서 주문을 작성하다가 다른 탭의 차트를 살펴보고 돌아와도 입력한 내용이 남는다.

![🫧 fomo 주식 거래 대시보드](reference/m1/1200-light-dashboard.png)

[다크 모드](reference/m1/1200-dark-dashboard.png), [주문 화면](reference/m1/1200-light-order.png)과 [두 번째 탭의 QQQ 차트](reference/m1/1200-dark-chart.png)는 모의 응답으로 실행한 WebKit 화면 테스트에서 캡처했다. 시스템 창 버튼은 포함되지 않는다.

[새 HTS 종목 탭 시안](reference/hts/index.html)은 폴더 안의 `index.html`을 브라우저로 열어 확인한다. [시안 검수 기준](docs/UI.md#종목-탭-시안)과 [기존 작업 공간 시안](reference/workspace.html)을 비교할 수 있다. 두 시안 모두 계좌 연결이 필요 없다.

- [종목 화면](reference/hts/screens/stock.png) · [1200px 화면](reference/hts/screens/compact.png) · [미국 주식 다크 모드](reference/hts/screens/us-dark.png)
- [지정가 매수](reference/hts/screens/ticket-buy.png) · [지정가 매도](reference/hts/screens/ticket-sell.png) · [국내 시장가](reference/hts/screens/ticket-market.png)
- [미국 지정가 매수](reference/hts/screens/us-limit-buy.png) · [미국 시장가 매수](reference/hts/screens/us-market-buy.png) · [미국 시장가 매도](reference/hts/screens/us-market-sell.png) · [예상 주문 금액과 예상 체결 금액](reference/hts/screens/us-market-preview.png)
- [주문 상세](reference/hts/screens/order-detail.png) · [잔량 취소](reference/hts/screens/cancel.png) · [주문 트레이스](reference/hts/screens/order-trace.png) · [API 트레이스](reference/hts/screens/trace.png)
- [관심종목](reference/hts/screens/watch.png) · [그룹 선택](reference/hts/screens/favorite.png) · [등락률 정렬](reference/hts/screens/watch-sorted.png)
- [내 계좌](reference/hts/screens/accounts.png) · [계좌별 정렬과 원화환산](reference/hts/screens/accounts-krw.png)
- [작업 공간 목록](reference/hts/screens/workspace-list.png) · [종목 탭 목록](reference/hts/screens/tab-list.png)

삼성전자에서 별을 눌러 관심 그룹을 편집하거나 부분 체결 행을 열어 잔량 취소를 확인한다. **주문 트레이스**에서 해당 주문과 연결된 요청을 보고 하단 **API 트레이스**에서 전체 기록을 비교한다. 신규 주문은 미리보기까지 진행하며 생성 요청은 미리 준비한 모의 사례다. 팝업은 바깥을 클릭하거나 Esc로 닫을 수 있다.

삼성전자와 QQQ의 주문창에서 **지정가**와 **시장가**를 전환해 가격 칸과 하단 금액을 비교한다. 미국 주식은 하단 달러 금액에 마우스를 올리면 원화 참고액이 표시된다. 미리보기에서 [주문 가격과 체결 금액의 추정 기준](docs/UI.md#주문-조건과-미리보기)을 확인한다.

**내 계좌**에서 열 제목을 눌러 정렬하고 **기본**과 **원화환산**을 전환한다. 상단의 예수금 기준일을 바꿔 보유 현금과 비교할 수 있다. 탭 줄 오른쪽 새로고침은 입력값을 유지하면서 해당 화면을 갱신한다. 브라우저에서 페이지 전체를 다시 로드하면 시안이 초기화된다.

## 문서 목록

| 확인할 내용 | 기준 문서 |
|---|---|
| 단계별 인수 조건과 진행 상황 | [작업 목록](TASKS.md) |
| 제품 범위, 아키텍처, 구현 단계 | [설계 본문](FOMO-Design.md) |
| 화면 동작과 검수 시나리오 | [화면 명세](docs/UI.md) · [대시보드 시안](reference/01-dashboard.png) |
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

**+** 또는 **⌘T**로 작업 공간을 열고 **주식 거래**를 선택한다. **⌘W**로 현재 탭을 닫고 **⌘N**으로 새 창을 연다. **⌘,**로 설정을 연다. + 왼쪽 버튼은 [화면 모드](docs/UI.md)를 바꾼다. M1에서는 실제 인증·외부 시세·주문 전송 없이 [거래 화면의 흐름](docs/UI.md#3-내부-화면과-이동)을 확인할 수 있다.

1. 대시보드의 호가 잔량과 왼쪽 AAPL 가격, 하단의 모의 기준 시각이 바뀌는지 본다. [TradingView Lightweight Charts™](https://www.tradingview.com/)로 그린 일봉 위에 커서를 올려 해당 거래일의 가격과 거래량을 확인한다.
2. KODEX 200의 **주문하기**를 누르고 수량을 10주로 바꾼다. 호가를 선택해 지정가에 반영한 뒤 메뉴 오른쪽 **새로고침**을 눌러도 입력값이 유지되는지 확인한다.
3. 두 번째 거래 탭에서 QQQ를 선택하고 **차트**에서 **1년**을 누른다. 첫 탭으로 돌아가 주문 초안을 확인한다.
4. 앱을 종료하고 다시 실행한다. 첫 탭은 대시보드에서 시작하고 두 번째 탭에는 차트가 남는다. 주문 화면을 열면 수량은 1주다.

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

직접 실행할 때는 `pnpm tauri dev`, `pnpm tauri build --bundles app`을 사용한다. 배포 서명과 공증은 별도다. `FOMO_CAPTURE_DIR`을 지정해 `./scripts/dev.sh test`를 실행하면 해당 경로에 1200 × 760 화면 네 장을 저장한다. WebKit 테스트는 합성 응답으로 WebView 경계를 대체한다. 실제 명령 연결과 macOS 메뉴·창·접근성은 번들에서 별도 검수한다.
