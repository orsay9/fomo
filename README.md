# 🫧 FOMO

**Freedom of Missing Out.**

A local-first, extensible personal finance platform for macOS.

*You don’t have to catch every opportunity.*

SwiftUI · Rust · SQLite · Keychain

---

FOMO는 개인 Mac에서 주식 거래와 자산관리를 한곳에 모으는 앱이다. 처음에는 카카오페이증권 한 곳에서 국내·미국 주식을 함께 다룬다. 첫 탭에서 주문을 작성하다가 다른 탭의 차트를 살펴보고 돌아와도 입력한 내용이 남는다.

![🫧 FOMO 주식 거래 대시보드](reference/01-dashboard.png)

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

[화면과 설계 요약 PDF](FOMO-Guide.pdf)는 전체 구성을 빠르게 훑어보는 자료다. 세부 조건은 위 명세에서 관리한다.

## 개발 명령

아래는 M0에서 구현할 명령의 동작 명세다. 현재 설계 묶음에는 실행 스크립트가 없다. 구현 후에는 프로젝트 루트에서 실행한다.

| 명령 | 기대 동작 |
|---|---|
| `./scripts/dev.sh doctor` | Swift, Xcode와 빌드 도구의 사용 가능 여부를 확인하고 누락된 도구를 알린다. |
| `./scripts/dev.sh build` | 개발용 앱을 빌드한다. |
| `./scripts/dev.sh run` | 필요한 경우 빌드한 뒤 앱을 실행한다. |
| `./scripts/dev.sh test` | 외부 계좌 연결 없이 테스트를 실행한다. 실패 시 0이 아닌 종료 코드를 반환한다. |
| `./scripts/dev.sh clean` | 이 프로젝트에서 생성한 빌드 산출물만 삭제한다. 사용자 설정과 데이터는 유지한다. |

M0은 Rust 설치 없이 동작한다. M1부터 도구 확인에 Rust를 추가하고 앱 빌드에 모의 엔진 컴파일과 번들 조립을 포함한다.
