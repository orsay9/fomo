#!/bin/bash
# 로그인 키체인과 실제 증권사 키를 사용하지 않는 macOS 통합 검사.
set -euo pipefail
source "$(dirname "$0")/../scripts/dev-sign.sh"
umask 077
tmp=$(mktemp -d)
keychain="$tmp/test.keychain"
security create-keychain -p '' "$keychain"
trap 'security delete-keychain "$keychain"; rm -f "$tmp/first" "$tmp/second" "$tmp/probe.m" "$tmp/import" "$tmp/clock.cjs"; rmdir "$tmp"' EXIT
security unlock-keychain -p '' "$keychain"
xcrun clang -fobjc-arc -Wno-deprecated-declarations -framework Foundation \
    -framework Security "$root/scripts/import-dev-identity.m" -o "$tmp/import"

# 합성 인증서는 이 테스트가 생성한 일회용 키체인에만 등록한다.
fixture() {
    /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days "$1" -sha256 \
        -subj "/CN=$label/" -addext 'basicConstraints=critical,CA:FALSE' \
        -addext 'keyUsage=critical,digitalSignature' -addext 'extendedKeyUsage=critical,codeSigning' \
        -keyout /dev/stdout 2>/dev/null | "$tmp/import" "$tmp/test.keychain"
}

expect_rejection() {
    local before
    before=$(find_identity)
    if require_identity 2>/dev/null; then
        echo "부적합한 서명이 허용되었습니다." >&2
        exit 1
    fi
    [[ "$(find_identity)" == "$before" ]]
}

expect_rejection
fixture 2
expect_rejection
security delete-identity -Z "$(find_identity)" "$keychain"
fixture 1
require_identity
# 시스템 시계는 그대로 두고 공개 인증서를 검사하는 Node 프로세스의 시각만 고정한다.
expires=$(security find-certificate -c "$label" -p "$keychain" |
    node -e 'const cert = new (require("node:crypto").X509Certificate)(require("node:fs").readFileSync(0)); console.log(cert.validToDate.getTime())')
(
    export NODE_OPTIONS="--require=$tmp/clock.cjs"
    echo 'Date.now = () => Number(process.env.TEST_TIME)' > "$tmp/clock.cjs"
    TEST_TIME=$((expires - 86400001)) expect_rejection
    TEST_TIME=$((expires - 86400000)) require_identity
    TEST_TIME=$((expires - 1)) require_identity
    TEST_TIME=$expires expect_rejection
)
cat > "$tmp/probe.m" <<'M'
#import "token_password.m"
int main(int argc, char **argv) {
    SecKeychainRef keychain = NULL;
    if (argc != 2 || SecKeychainOpen(argv[1], &keychain) ||
        SecKeychainSetUserInteractionAllowed(false)) return 1;
    CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
    if (!fomo_valid_development_signature()) return 3;
    if (validDevelopmentSignatureAt(now - 86400) || validDevelopmentSignatureAt(now + 86400)) return 4;
#if CREATE_ITEM
    return SecKeychainAddGenericPassword(keychain, 4, "demo", 4, "test", 1, "x", NULL) != 0;
#else
    UInt32 size = 0;
    void *data = NULL;
    if (SecKeychainFindGenericPassword(keychain, 4, "demo", 4, "test", &size, &data, NULL)) return 2;
    return size != 1 || *(char *)data != 'x';
#endif
}
M
for version in first second; do
    create=0
    if [[ "$version" == first ]]; then create=1; fi
    xcrun clang -fobjc-arc -fblocks -Wno-deprecated-declarations -framework Security \
        -framework Foundation -framework LocalAuthentication -I "$root/src-tauri/src" \
        -DCREATE_ITEM="$create" "$tmp/probe.m" -o "$tmp/$version"
    sign_development "$tmp/$version"
    "$tmp/$version" "$keychain"
done
if cmp -s "$tmp/first" "$tmp/second"; then exit 1; fi
fixture 1
expect_rejection
echo '수동 개발 서명과 실행 중 만료, 재빌드 후 임시 키체인 접근을 확인했습니다.'
