# 소스 구조와 테스트

[빌드 방법](../README.md#소스에서-빌드하기) · [인증과 데이터 보관](security.md)

## 소스 구조

| 경로 | 역할 |
| --- | --- |
| [src/shell](../src/shell/) | 창 안의 작업 공간, 설정, 앱 정보 |
| [src/trading](../src/trading/) | 홈, 보유 자산, 관심 종목, 시세와 차트 |
| [src/trading/orders](../src/trading/orders/) | 종목별 입력과 검토, 당일 내역, 기간 조회, 화면 복귀와 페이지 탐색 |
| [src-tauri/src/broker/orders.rs](../src-tauri/src/broker/orders.rs) | 검증 본문, 가용값, 내역과 상세의 고정 요청, 공용 호출 간격 |
| [src/demo.ts](../src/demo.ts) | 데모 전용 합성 시세와 계좌, 미접수 검토, 주문내역 |
| [src/desktop.ts](../src/desktop.ts) | 화면에서 사용하는 Tauri 명령과 이벤트 |
| [src-tauri/src](../src-tauri/src/) | macOS 창, 키체인, 증권사 통신, SQLite와 백업 |
| [tests](../tests/) | 합성 응답과 WebKit·macOS 회귀 테스트 |

## 확인 방법

[빌드 도구](../README.md#소스에서-빌드하기)를 설치한 뒤 저장소 루트에서 실행합니다.

```sh
pnpm exec playwright install webkit
pnpm build
pnpm test
./tests/scripts.sh
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

기본 테스트는 실제 계좌와 로그인 키체인에 접근하지 않습니다. 창 동작은 아래 명령으로 별도 빈 창을 열어 확인할 수 있습니다. 다른 창이 있으면 현재 창만 닫히고, 마지막 창을 닫았다가 다시 열면 같은 창이 유지되어야 합니다.

```sh
cargo run --locked --manifest-path src-tauri/Cargo.toml --example window_lifecycle
```

## 배포 후보 검증

[작업 순서와 선행 이슈](orders.md#9-구현-순서와-완료-조건) · [인수 조건](orders.md#91-인수-테스트) · [첫 실행과 복원](specification.md#첫-실행과-복원) · [권한](orders.md#71-사용-권한)

개발 중 화면은 [데모 실행 안내](../README.md#인증-없는-데모)에 따라 확인합니다. `pnpm demo`는 데모 기능과 전용 앱 식별자를 함께 설정합니다. 일반 앱과 데모의 출력 경로가 다르며 네이티브 중간 산출물을 공유하므로 순서대로 빌드합니다.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --features demo
pnpm demo
./scripts/release.sh
(cd src-tauri/target/release/bundle/dmg && shasum -a 256 -c fomo-0.2.1-macos-arm64.dmg.sha256)
```

| 인수 조건 | 범위와 검증 방법 |
| --- | --- |
| A01~A05 | [WebKit](../tests/orders.spec.ts)에서 국내·미국, 두 창 크기와 두 테마, [기본 계좌 선택과 내역 자동 조회](orders.md#22-계좌와-초안), 전체 계좌번호 표시, 양쪽 10호가 스크롤, 방향별 1호가와 [수량 상한·미국 가격 경계](orders.md#23-가격수량비용), 창별 초안 격리를 확인합니다. [숫자 계약](../src-tauri/src/broker/orders/tests.rs)은 실제 JSON 숫자와 본문을 비교합니다. |
| A06~A08 | [토큰 계약](../src-tauri/src/broker.rs)과 [인증 화면](../tests/workspace.spec.ts)에서 권한 누락·초과, 재발급 방지, 세션 교체와 만료를 확인합니다. 지연 응답 폐기와 [인증 잠금](#인증-잠금)은 합성 데이터로 검증합니다. |
| A09~A11 | [페이지 입력 예시](examples/order-cases.json)로 날짜·커서·호출 상한과 재개를 검사합니다. 검색, 하단 스크롤, 빠른 키 이동, 429 대기를 확인합니다. |
| A12~A15 표시 | [합성 기록](../tests/orders.spec.ts)으로 [당일 종목 범위와 목록 확인 실패](orders.md#4-당일-내역과-잔량-취소), [주문 유형별 가격](orders.md#주문-유형과-가격), 주문번호별 체결·잔량, 취소 확인 중과 거부, 직전 번호, 미국 주문일과 한국 접수 시각, 종목 왕복을 확인합니다. |
| UI-49 | [홈 보유 종목 이동](specification.md#홈-보유-종목-이동)과 국가·종목 비중 선택을 [홈 테스트](../tests/dashboard.spec.ts)에서 확인합니다. |
| UI-37 · A14 | [종목 표시명](specification.md#종목-표시명)을 [잔고·관심·탭·검색](../tests/workspace.spec.ts)과 [주문내역·상세·당일 내역](../tests/orders.spec.ts)에서 확인합니다. |
| A18 · UI-43 | [최초 인증](../tests/market.spec.ts)과 [임시 저장소](../src-tauri/src/storage/upgrades.rs)로 신규 설치·v0.1.0~v0.2.0 이전·백업 복구, 저장된 탭과 설정을 검사합니다. 주문 초안은 복원 대상에서 제외합니다. |
| S1~S4 | [입력·응답·내역 회귀](../tests/orders-preflight.spec.ts)와 [추가 경계 조건](../tests/orders-stability.spec.ts)으로 [안정화 인수 조건](orders.md#91-인수-테스트)을 검증합니다. |
| UI-29 · UI-46 | [인증 버튼 위치 및 지연 응답](../tests/workspace.spec.ts)과 [관심 그룹 자동 스크롤](../tests/market.spec.ts)을 반복 확인합니다. |

[데모 빌드](../scripts/demo.sh)는 운영 API와 키체인 경로의 혼입을 검사합니다. [일반 빌드](../scripts/release.sh)는 데모 데이터 혼입, 앱 ID·버전·서명, 마운트한 DMG의 앱·리소스와 체크섬을 검사합니다. 두 앱은 `src-tauri/target/release/bundle/macos/`에 생성됩니다. 일반 앱을 열면 기존 인증 정보를 사용할 수 있습니다.

### 최종 확인

- [격리 데모](../README.md#인증-없는-데모)에서 가격·수량을 잘못 입력한 뒤 검토가 차단되는지, 값을 고친 뒤 미접수 결과가 표시되는지 확인합니다. 당일·기간 내역의 새로고침과 종목 탭 왕복도 확인합니다.
- 일반 앱 교체 전에는 [설정 백업과 업데이트 절차](update.md#설치와-업데이트)를 따릅니다. 창과 탭 순서, 차트 기간, 관심 그룹·정렬, 화면 모드를 비교합니다. 일반 앱 실행은 기존 설정을 바꾸고 인증을 시도할 수 있습니다.
- [v0.2.1 통합 검증 #67](https://github.com/orsay9/fomo/issues/67)에서 자동 검증과 사용자 최종 확인을 구분합니다. 지난 버전의 검증 범위는 [v0.2.0 기록](https://github.com/orsay9/fomo/blob/v0.2.0/docs/development.md)을 참고하세요.

## 다중 창 시세 지연 측정

[#15](https://github.com/orsay9/fomo/issues/15) · [갱신 정책](specification.md#부분-실패와-응답-지연) · macOS 27.3 arm64, Playwright 1.66.1 WebKit, 합성 응답, 조건당 5회. 표는 밀리초 단위의 중앙값(최소~최대)이다. 두 측정의 기준점이 달라 시간을 합산하지 않는다.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml measure_market_access_wait -- --ignored --nocapture
pnpm test tests/market-latency.spec.ts --workers=1 --reporter=dot
```

### 인증 잠금

[Rust 측정](../src-tauri/src/broker/accounts/tests.rs)은 [인증 작업](../src-tauri/src/credentials.rs)과 같은 범위로 합성 세션에 잠금을 건다. 창 A의 계좌 마지막 예수금 또는 대표 환율 마지막 매도 응답을 350ms 지연한다. 해당 요청을 시작할 때 창 B가 현재가 조회를 위해 잠금을 요청하고 획득하기까지 잰다. 계좌 목록은 미리 채우고 실제 조회 코드의 호출 간격과 검증을 유지한다. 실제 키체인·HTTP·창 간 IPC는 사용하지 않는다.

| 버전 | 창 A | 정상 | 응답 지연 |
| --- | --- | --- | --- |
| v0.1.2 | 계좌 | 1.7 (0.3~2.2) | 356.9 (353.3~357.8) |
| v0.1.2 | 미국 환율 | 0.5 (0.1~0.6) | 355.3 (352.1~355.9) |
| v0.1.3 | 계좌 | 0.001 (0.001~0.002) | 0.001 (0~0.071) |
| v0.1.3 | 미국 환율 | 0.001 (0~0.001) | 0.001 (0~0.001) |

[#44](https://github.com/orsay9/fomo/issues/44)에서 계좌·환율 조회를 시작하고 결과를 적용할 때만 인증 잠금을 잡도록 변경했다. 계좌 조회끼리는 호출 간격과 캐시를 공유한다. 세션이 교체되거나 만료되면 이전 결과와 트레이스를 버린다. 0은 측정 단위인 1마이크로초 미만이다.

### 화면 반영

[WebKit 측정](../tests/market-latency.spec.ts)은 독립된 두 페이지에서 A의 계좌 조회 직후 B의 미국 종목을 새로고침한다. 현재가 응답은 10ms 후 돌려준다. 한 번에 A의 계좌 또는 B의 환율만 350ms 지연한다. B의 요청 시작, 합성 응답 반환 직전, 가격 DOM이 바뀐 다음 애니메이션 프레임의 시각을 차례로 출력한다. 잠금은 모의하지 않는다. 매번 현재가·상세·호가·환율·최신 일봉을 각 1회 요청한다.

| 변경 전 조건 | 시작 → 응답 | 응답 → 화면 | 시작 → 화면 |
| --- | --- | --- | --- |
| 정상 | 10 (10~11) | 11 (10~15) | 21 (20~26) |
| 계좌 지연 | 11 (10~11) | 8 (5~18) | 19 (15~29) |
| 환율 지연 | 10 (10~11) | 351 (345~353) | 361 (355~363) |

| 변경 후 조건 | 시작 → 응답 | 응답 → 화면 | 시작 → 화면 |
| --- | --- | --- | --- |
| 정상 | 10 (10~11) | 11 (9~18) | 21 (19~29) |
| 계좌 지연 | 10 (10~11) | 5 (4~12) | 15 (15~22) |
| 환율 지연 | 10 (10~11) | 8 (4~12) | 18 (14~22) |

[#16](https://github.com/orsay9/fomo/issues/16)에서 응답을 개별 반영한 뒤 환율 지연 시 현재가 응답부터 화면까지의 중앙값이 351ms에서 8ms로 줄었다. 두 버전 모두 각 조건에서 항목별 5회씩 요청했다. 이 수치는 합성 응답의 화면 대기만 측정한 결과다.

## 스크립트 권한

- [release.sh](../scripts/release.sh)는 앱을 빌드하고 임시 서명합니다. 생성한 DMG를 읽기 전용으로 열어 앱, 서명, 라이선스와 응용 프로그램 링크를 확인합니다. 같은 버전의 로컬 배포 파일은 교체됩니다.
- [restore.command](../scripts/restore.command)는 [설정 복구](update.md#백업과-복구)에만 사용합니다. 실행 중인 앱이나 지원하지 않는 백업을 감지하면 작업을 중단합니다.
- [dev.sh](../scripts/dev.sh)의 개발 앱 실행과 서명은 선택 사항입니다. 개발 서명에는 유효기간이 24시간인 로컬 인증서와 개인 키가 필요합니다. [키 등록 도구](../scripts/import-dev-identity.m)는 수동으로 실행할 때만 표준 입력의 키를 지정한 키체인에 넣고 `/usr/bin/codesign`에 서명 권한을 줍니다. 소스에서 만든 앱도 같은 Mac 사용자의 설정과 키체인 항목을 사용할 수 있으므로 신뢰할 수 있는 소스만 실행하세요. `clean`은 DMG를 포함한 빌드 산출물과 테스트 결과를 지웁니다.

빌드·서명·정리 스크립트는 지정된 출력 경로에 심볼릭 링크가 있으면 중단합니다. pnpm이 설치되지 않은 경우 `npx`로 저장소에 지정된 버전을 받습니다. 서명 키를 자동으로 발급하거나 갱신하지 않습니다. 변경 사항을 공유할 때 키, 토큰, 계좌번호, 실제 응답이나 개인 인증서를 포함하지 마세요.
