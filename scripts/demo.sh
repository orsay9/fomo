#!/bin/bash
set -euo pipefail
source "$(dirname "$0")/project.sh"
cd "$root"
unset CARGO_BUILD_TARGET TAURI_CONFIG APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID
export RUSTFLAGS="--remap-path-prefix=$HOME=/build"
export CARGO_TARGET_DIR="$root/src-tauri/target"
app="src-tauri/target/release/bundle/macos/fomo Demo.app"
require_local_paths dist-demo src-tauri/gen src-tauri/target/release/fomo "$app"
use_pnpm
pnpm tauri build --config src-tauri/tauri.demo.conf.json --features demo --bundles app -- --locked
require_app_bundle "$app"
[[ $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == local.fomo.macos.demo ]]
if LC_ALL=C grep -aEq 'openapi.kakaopaysec.com|fomo_kakaopaysec_credentials|fomo_confirm_token_password' "$app/Contents/MacOS/fomo"; then
    echo '데모에 운영 연결 코드가 남았습니다.' >&2
    exit 1
fi
codesign --force --sign - --timestamp=none --options runtime "$app"
codesign --verify --deep --strict "$app"
printf '%s\n' "$root/$app"
