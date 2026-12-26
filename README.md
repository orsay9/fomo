# 🫧 fomo

> **Freedom of Missing Out.**<br>
> A local-first, extensible personal finance platform for macOS.<br>
> *You don’t have to catch every opportunity.*<br>
> `Tauri` `React` `TypeScript` `Rust` `SQLite` `Keychain`

---

fomo는 개인 Mac에서 국내·미국 주식을 함께 다루는 앱이다. M0은 [등록된 모듈](FOMO-Design.md#6-확장-시점과-근거)로 거래 탭을 열며 모의 계좌만 사용한다. 첫 탭에서 주문을 작성하다가 다른 탭의 차트를 살펴보고 돌아와도 입력한 내용이 남는다.

![🫧 fomo 주식 거래 대시보드](reference/m0/1200-light-dashboard.png)

[다크 모드](reference/m0/1200-dark-dashboard.png), [주문 화면](reference/m0/1200-light-order.png)과 [두 번째 탭의 QQQ 차트](reference/m0/1200-dark-chart.png)는 모의 응답으로 실행한 WebKit 화면 테스트에서 캡처했다. 시스템 창 버튼은 포함되지 않는다.

[오프라인 시안](reference/workspace.html)은 계좌 연결 없이 브라우저에서 열 수 있다.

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

**+** 또는 **⌘T**로 작업 공간을 열고 **주식 거래**를 선택한다. **⌘W**로 현재 탭을 닫고 **⌘N**으로 새 창을 연다. **⌘,**로 설정을 연다. + 왼쪽 버튼은 [화면 모드](docs/UI.md)를 바꾼다. M0은 모의 조회와 미리보기만 제공한다. SQLite와 Keychain은 각각 M1, M2의 설계에 포함된다.

새 내장 모듈은 [셸](src/shell/AppShell.tsx)의 모듈 형식에 맞춰 [앱 진입점](src/main.tsx)에 등록한다. 같은 모듈도 각 탭에서 따로 마운트한다.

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
