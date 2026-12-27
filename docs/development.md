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

## 스크립트 권한

- [release.sh](../scripts/release.sh)는 앱을 빌드하고 임시 서명합니다. 생성한 DMG를 읽기 전용으로 열어 앱, 서명, 라이선스와 응용 프로그램 링크를 확인합니다. 같은 버전의 로컬 배포 파일은 교체됩니다.
- [restore.command](../scripts/restore.command)는 [설정 복구](update.md#백업과-복구)에만 사용합니다. 실행 중인 앱이나 지원하지 않는 백업을 감지하면 작업을 중단합니다.
- [dev.sh](../scripts/dev.sh)의 개발 앱 실행과 서명은 선택 사항입니다. 개발 서명에는 유효기간이 24시간인 로컬 인증서와 개인 키가 필요합니다. [키 등록 도구](../scripts/import-dev-identity.m)는 수동으로 실행할 때만 표준 입력의 키를 지정한 키체인에 넣고 `/usr/bin/codesign`에 서명 권한을 줍니다. 소스에서 만든 앱도 같은 Mac 사용자의 설정과 키체인 항목을 사용할 수 있으므로 신뢰할 수 있는 소스만 실행하세요. `clean`은 DMG를 포함한 빌드 산출물과 테스트 결과를 지웁니다.

빌드·서명·정리 스크립트는 지정된 출력 경로에 심볼릭 링크가 있으면 중단합니다. pnpm이 설치되지 않은 경우 `npx`로 저장소에 지정된 버전을 받습니다. 서명 키를 자동으로 발급하거나 갱신하지 않습니다. 변경 사항을 공유할 때 키, 토큰, 계좌번호, 실제 응답이나 개인 인증서를 포함하지 마세요.
