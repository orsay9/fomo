# 🫧 fomo

**Freedom of Missing Out.**

A local-first, extensible personal finance platform for macOS.

*You don’t have to catch every opportunity.*

SwiftUI · Rust · SQLite · Keychain

---

fomo는 개인 Mac에서 국내·미국 주식을 함께 다루는 앱이다. M0은 [등록된 모듈](FOMO-Design.md#6-확장-시점과-근거)로 거래 탭을 열며 모의 계좌만 사용한다. 첫 탭에서 주문을 작성하다가 다른 탭의 차트를 살펴보고 돌아와도 입력한 내용이 남는다.

![🫧 fomo 주식 거래 대시보드](reference/m0/1200-light-dashboard.png)

[다크 모드](reference/m0/1200-dark-dashboard.png), [주문 화면](reference/m0/1200-light-order.png)과 [두 번째 탭의 QQQ 차트](reference/m0/1200-dark-chart.png)는 SwiftUI 테스트 창의 콘텐츠를 캡처했다. 시스템 창 버튼은 포함되지 않는다.

[오프라인 시안](reference/workspace.html)은 계좌 연결 없이 브라우저에서 열 수 있다.

## 문서 목록

| 확인할 내용 | 기준 문서 |
|---|---|
| 단계별 인수 조건과 진행 상황 | [작업 목록](TASKS.md) |
| 제품 범위, 아키텍처, 구현 단계 | [설계 본문](FOMO-Design.md) |
| 화면 동작과 검수 시나리오 | [화면 명세](docs/UI.md) · [대시보드 시안](reference/01-dashboard.png) |
| 앱 이름, 소개 문구, 아이콘 | [브랜드 명세](docs/brand.md) |
| 엔진 수명과 통신 규약 | [엔진 계약](docs/engine.md) · [메시지 예시](contracts/m1.jsonl) |
| 인증, 시장별 주문, 장애 복구 | [증권사 연동 명세](docs/order-domain.md) |
| 공통 작업 원칙 | [작업 규칙](AGENTS.md) |

[화면과 설계 요약 PDF](FOMO-Guide.pdf)는 초기 구상을 담은 자료다. 현재 표기와 색상은 [브랜드 명세](docs/brand.md)를 따른다. 세부 조건은 위 명세에서 관리한다.

## 실행과 탭 추가

프로젝트 루트에서 `./scripts/dev.sh run`을 실행한다. 창 오른쪽의 **+** 또는 **⌘T**로 새 작업 공간을 열고 **주식 거래**를 선택한다. **⌘W**로 현재 탭을 닫는다. 창 오른쪽 **+** 옆의 모니터·해·초승달 버튼으로 [화면 모드](docs/UI.md)를 바꿀 수 있다. 초안은 메모리에만 남고 미리보기에서 실제 주문을 보낼 수 없다.

새 내장 모듈은 [WorkspaceModule](apps/macos/AppShell/WorkspaceStore.swift)에 탭별 모델과 화면 생성 함수를 제공하고 [FomoApp.modules](apps/macos/App/FomoApp.swift)의 목록에 추가한다. [테스트 모듈 예시](apps/macos/Tests/WorkspaceTests.swift)는 동일한 모듈을 두 번 열어 독립성을 확인한다.

## 개발 명령

macOS 14 이상에서 Swift 6과 macOS SDK가 포함된 Xcode 또는 Command Line Tools를 설치하고 프로젝트 루트에서 실행한다. 명령줄에서는 Swift Package Manager로 빌드해 `.build/FOMO.app`에 모의 데이터를 함께 넣는다. Xcode 16 이상에서는 `apps/macos/FOMO.xcodeproj`의 FOMO 스킴을 사용할 수 있다.

| 명령 | 기대 동작 |
|---|---|
| `./scripts/dev.sh doctor` | Swift, Xcode와 빌드 도구의 사용 가능 여부를 확인하고 누락된 도구를 알린다. |
| `./scripts/dev.sh build` | 개발용 앱을 빌드한다. |
| `./scripts/dev.sh run` | 필요한 경우 빌드한 뒤 앱을 실행한다. |
| `./scripts/dev.sh test` | 외부 계좌 연결 없이 테스트를 실행한다. 실패 시 0이 아닌 종료 코드를 반환한다. |
| `./scripts/dev.sh clean` | 이 프로젝트에서 생성한 빌드 산출물만 삭제한다. 사용자 설정과 데이터는 유지한다. |

Swift 6.4.4가 포함된 Command Line Tools 환경의 SwiftPM 기본 빌드 엔진에서 초기화 오류가 발생해 명령줄 도구만 설치된 환경에서는 `--build-system native` 옵션과 Swift Testing 프레임워크 경로를 지정한다. 이 옵션은 폐기 예정이므로 도구를 갱신할 때 기본 엔진을 재검증한다.

M0은 Rust 설치 없이 동작한다. M1부터 도구 확인에 Rust를 추가하고 앱 빌드에 모의 엔진 컴파일과 번들 조립을 포함한다.
