# 소스 구조와 테스트

[빌드 방법](../README.md#소스에서-빌드하기) · [인증과 데이터 보관](security.md)

## 소스 구조

| 경로 | 역할 |
| --- | --- |
| [src/shell](../src/shell/) | 창 안의 작업 공간, 설정, 앱 정보 |
| [src/trading](../src/trading/) | 홈, 보유 자산, 관심 종목, 시세와 차트 |
| [src/desktop.ts](../src/desktop.ts) | 화면에서 사용하는 Tauri 명령과 이벤트 |
| [src-tauri/src](../src-tauri/src/) | macOS 창, 키체인, 증권사 통신, SQLite와 백업 |
| [tests](../tests/) | 합성 응답과 WebKit·macOS 회귀 테스트 |

## 확인 방법

[빌드 도구](../README.md#소스에서-빌드하기)를 설치한 뒤 저장소 루트에서 실행합니다.

```sh
pnpm exec playwright install webkit
pnpm test
./tests/scripts.sh
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

기본 테스트는 실제 계좌와 로그인 키체인에 접근하지 않습니다. 창 동작은 아래 명령으로 별도 빈 창을 열어 확인할 수 있습니다. 다른 창이 있으면 현재 창만 닫히고, 마지막 창을 닫았다가 다시 열면 같은 창이 유지되어야 합니다.

```sh
cargo run --locked --manifest-path src-tauri/Cargo.toml --example window_lifecycle
```

## 다중 창 시세 지연 측정

[#15](https://github.com/orsay9/fomo/issues/15) · [갱신 정책](specification.md#부분-실패와-응답-지연) · macOS 27.3 arm64, Playwright 1.66.1 WebKit, 합성 응답, 조건당 5회. 표는 밀리초 단위의 중앙값(최소~최대)이다. 두 측정의 기준점이 달라 시간을 합산하지 않는다.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml measure_market_access_wait -- --ignored --nocapture
pnpm test tests/market-latency.spec.ts --workers=1 --reporter=dot
```

### 인증 잠금

[Rust 측정](../src-tauri/src/broker/accounts/tests.rs)은 [인증 작업](../src-tauri/src/credentials.rs)과 같은 범위로 합성 세션에 잠금을 건다. 창 A의 계좌 마지막 예수금 또는 대표 환율 마지막 매도 응답을 350ms 지연한다. 해당 요청을 시작할 때 창 B가 현재가 조회를 위해 잠금을 요청하고 획득하기까지 잰다. 계좌 목록은 미리 채우고 실제 조회 코드의 호출 간격과 검증을 유지한다. 실제 키체인·HTTP·창 간 IPC는 사용하지 않는다.

| 창 A | 정상 | 응답 지연 |
| --- | --- | --- |
| 계좌 | 1.7 (0.3~2.2) | 356.9 (353.3~357.8) |
| 미국 환율 | 0.5 (0.1~0.6) | 355.3 (352.1~355.9) |

### 화면 반영

[WebKit 측정](../tests/market-latency.spec.ts)은 독립된 두 페이지에서 A의 계좌 조회 직후 B의 미국 종목을 새로고침한다. 현재가 응답은 10ms 후 돌려준다. 한 번에 A의 계좌 또는 B의 환율만 350ms 지연한다. B의 요청 시작, 합성 응답 반환 직전, 가격 DOM이 바뀐 다음 애니메이션 프레임의 시각을 차례로 출력한다. 잠금은 모의하지 않는다. 매번 현재가·상세·호가·환율·최신 일봉을 각 1회 요청한다.

| 변경 전 조건 | 시작 → 응답 | 응답 → 화면 | 시작 → 화면 |
| --- | --- | --- | --- |
| 정상 | 10 (10~11) | 11 (10~15) | 21 (20~26) |
| 계좌 지연 | 11 (10~11) | 8 (5~18) | 19 (15~29) |
| 환율 지연 | 10 (10~11) | 351 (345~353) | 361 (355~363) |

환율이 느리면 이미 받은 현재가도 기다리므로 [#16](https://github.com/orsay9/fomo/issues/16)에서 영역별로 반영한다. 인증 잠금은 별도의 지연 원인이므로 후속 작업에서 네트워크 대기 구간을 분리할 필요가 있다. 이때 세션 교체·만료 후 늦은 응답과 기록 폐기, 중복 요청 병합, 조회 그룹별 호출 간격과 429 대기, 캐시와 트레이스 귀속을 먼저 검증한다.

## 스크립트 권한

- [release.sh](../scripts/release.sh)는 앱을 빌드하고 임시 서명합니다. 생성한 DMG를 읽기 전용으로 열어 앱, 서명, 라이선스와 응용 프로그램 링크를 확인합니다. 같은 버전의 로컬 배포 파일은 교체됩니다.
- [restore.command](../scripts/restore.command)는 [설정 복구](update.md#백업과-복구)에만 사용합니다. 실행 중인 앱이나 지원하지 않는 백업을 감지하면 작업을 중단합니다.
- [dev.sh](../scripts/dev.sh)의 개발 앱 실행과 서명은 선택 사항입니다. 개발 서명에는 유효기간이 24시간인 로컬 인증서와 개인 키가 필요합니다. [키 등록 도구](../scripts/import-dev-identity.m)는 수동으로 실행할 때만 표준 입력의 키를 지정한 키체인에 넣고 `/usr/bin/codesign`에 서명 권한을 줍니다. 소스에서 만든 앱도 같은 Mac 사용자의 설정과 키체인 항목을 사용할 수 있으므로 신뢰할 수 있는 소스만 실행하세요. `clean`은 DMG를 포함한 빌드 산출물과 테스트 결과를 지웁니다.

빌드·서명·정리 스크립트는 지정된 출력 경로에 심볼릭 링크가 있으면 중단합니다. pnpm이 설치되지 않은 경우 `npx`로 저장소에 지정된 버전을 받습니다. 서명 키를 자동으로 발급하거나 갱신하지 않습니다. 변경 사항을 공유할 때 키, 토큰, 계좌번호, 실제 응답이나 개인 인증서를 포함하지 마세요.
