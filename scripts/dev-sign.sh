#!/bin/bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
label='fomo Local Development'
identifier=local.fomo.macos

# 로컬 자체 서명은 시스템 신뢰 목록에 넣지 않는다. 중복 이름은 자동 선택하지 않는다.
find_identity() {
    /usr/bin/security find-identity -p codesigning "$keychain" |
        /usr/bin/awk -v name="\"$label\"" 'index($0, name) {print $2}' | /usr/bin/sort -u
}

require_identity() {
    identity=$(find_identity) || return 1
    if [[ ! "$identity" =~ ^[A-Fa-f0-9]{40}$ ]]; then
        echo "로그인 키체인에서 '$label' 인증서와 개인 키 한 쌍을 확인하세요. docs/development.md의 ‘개발 인증서’를 참고하세요." >&2
        return 1
    fi
    # 이름이 비슷한 다른 인증서의 날짜를 잘못 확인하지 않도록 서명에 쓸 지문을 대조한다.
    /usr/bin/security find-certificate -a -c "$label" -p "$keychain" |
        node "$root/scripts/check-dev-certificate.mjs" "$identity" || {
            echo "발급 후 24시간 동안 유효한 개발 인증서가 필요합니다. docs/development.md의 ‘개발 인증서’를 참고하세요." >&2
            return 1
        }
}

sign_development() {
    /usr/bin/codesign --keychain "$keychain" --timestamp=none --force --sign "$identity" \
        --identifier "$identifier" "$1"
    /usr/bin/codesign --verify --strict -R="identifier \"$identifier\" and certificate leaf = H\"$identity\"" "$1"
}

# 별도 키체인에서 위 함수만 검증할 수 있도록 실행부를 구분한다.
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then return; fi
keychain="$HOME/Library/Keychains/login.keychain-db"
debug="$root/src-tauri/target/debug"
case "${1:-}" in
    check) require_identity ;;
    bundle)
        require_identity
        sign_development "$debug/bundle/macos/fomo.app" ;;
    *)
        # Cargo의 개발 실행 경로만 허용한다. Rust 변경으로 재시작할 때도 다시 서명한다.
        if [[ ! -f "$1" || -L "$1" || ! "$1" -ef "$debug/fomo" ]]; then
            echo "fomo 디버그 실행 파일만 서명할 수 있습니다." >&2
            exit 1
        fi
        require_identity
        sign_development "$debug/fomo"
        shift
        exec "$debug/fomo" "$@" ;;
esac
