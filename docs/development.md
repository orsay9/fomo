# 개발 안내

## 처음 설치

macOS 14 이상에서 Apple Command Line Tools, Rust stable과 Cargo, Node.js 22.12 이상이 필요하다. pnpm 10이 없으면 `npx`로 저장소에 지정된 버전을 사용한다.

```sh
./scripts/dev.sh doctor   # 도구와 SDK 확인
./scripts/dev.sh install  # 의존성과 테스트용 WebKit 설치
```

## 개발 인증서

[개발 서명](engine.md#개발-서명과-배포-인증)은 24시간 유효하며 직접 갱신한다. 설치와 테스트에는 필요 없다.

**교체하거나 개발을 마칠 때**는 앱을 종료하고 **키체인 접근 → 로그인**에서 다음 두 항목을 정리한다.

- `fomo_kakaopaysec_credentials`의 **접근 제어**에서 이전 개발 앱의 허용만 해제한다. 증권사 키는 삭제하지 않는다.
- **나의 인증서**에서 `fomo Local Development`와 그 아래의 개인 키를 삭제한다.

**발급할 때**는 신뢰할 수 있는 [가져오기 코드](../scripts/import-dev-identity.m)인지 확인한다. 저장소 루트에서 같은 터미널로 아래 두 블록을 순서대로 실행한다. 개인 키가 화면에 노출되지 않도록 OpenSSL 명령은 파이프까지 통째로 실행한다.

```sh
workdir=$(mktemp -d)
xcrun clang -fobjc-arc -Wno-deprecated-declarations -framework Foundation \
  -framework Security scripts/import-dev-identity.m -o "$workdir/import"
```

```sh
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 1 -sha256 \
  -subj '/CN=fomo Local Development/' -addext 'basicConstraints=critical,CA:FALSE' \
  -addext 'keyUsage=critical,digitalSignature' -addext 'extendedKeyUsage=critical,codeSigning' \
  -keyout /dev/stdout | "$workdir/import" "$HOME/Library/Keychains/login.keychain-db"
```

`./scripts/dev-sign.sh check`로 서명을 확인한 뒤 [앱을 실행한다](../README.md#실행). 같은 서명으로 빌드한 코드가 기존 키체인 권한을 사용할 수 있으므로 외부 변경 사항은 실행 전에 검토한다.

## 개발 명령

| 명령 | 동작 |
|---|---|
| `./scripts/dev.sh dev` | Vite와 Tauri 개발 창 실행 |
| `./scripts/dev.sh build` | 개발 앱 빌드와 서명 |
| `./scripts/dev.sh test` | Rust, 타입 검사, WebKit 테스트 |
| `./scripts/dev.sh clean` | 빌드·테스트 산출물 정리. 사용자 DB와 키체인은 유지 |

테스트 화면을 저장하려면 `FOMO_CAPTURE_DIR`(앱), `FOMO_APP_CAPTURE_DIR`(앱 HTS), `FOMO_HTS_CAPTURE_DIR`(오프라인 시안)에 경로를 지정한다.

[유휴 연결과 재전송](engine.md#실계좌-조회)은 로컬 HTTP 서버에서 별도로 검증한다.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml idle_connection_expires_and_disconnect_is_not_retried -- --ignored
```

## 인증 테스트

서명과 키체인 검사는 임시 키체인만 사용한다. 번들 검사는 개발 앱을 빌드한 뒤 실행한다.

```sh
# 개발 서명과 만료
./tests/dev-signing.sh

# 키체인 등록·재설정·삭제
cargo test --locked --manifest-path src-tauri/Cargo.toml credentials::tests::isolated_keychain_lifecycle -- --ignored --exact

# 번들 화면 출처
cargo test --locked --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol credentials::tests

# 배포판의 암호 확인
cargo test --locked --release --manifest-path src-tauri/Cargo.toml --features local-development,tauri/custom-protocol credentials::tests
```

## 모듈 추가

[셸](../src/shell/AppShell.tsx)의 모듈 형식에 맞춰 [진입점](../src/main.tsx)에 등록한다. 탭마다 별도로 실행되며 [조회 위치 복원](engine.md#작업-공간-저장)이 필요하면 Core에 저장할 항목을 정의하고 `persistent`를 켠다.
