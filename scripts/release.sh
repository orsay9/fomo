#!/bin/bash
# Apple Silicon용 배포 후보를 만들고 실제 마운트한 사본을 검사한다.
set -euo pipefail
source "$(dirname "$0")/project.sh"
cd "$root"
export CARGO_TARGET_DIR="$root/src-tauri/target"
[[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || { echo "Apple Silicon Mac에서 실행하세요." >&2; exit 1; }

# 개발 인증서, Apple 계정과 자동 공증 설정을 배포 후보에 쓰지 않는다.
unset CARGO_BUILD_TARGET TAURI_CONFIG APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID
export RUSTFLAGS="--remap-path-prefix=$HOME=/build"
version=$(node -p "require('./package.json').version")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
output=src-tauri/target/release
bundle="$output/bundle"
app="$bundle/macos/fomo.app"
name="fomo-$version-macos-arm64.dmg"
check_outputs() {
    require_local_paths dist src-tauri/gen "$output/fomo" "$app" "$bundle/dmg/$name" "$bundle/dmg/$name.sha256"
}
check_outputs
use_pnpm
pnpm tauri build --bundles app -- --locked
require_app_bundle "$app"

plist="$app/Contents/Info.plist"
[[ $(plutil -extract CFBundleIdentifier raw "$plist") == local.fomo.macos ]]
[[ $(plutil -extract CFBundleShortVersionString raw "$plist") == "$version" ]]
[[ $(plutil -extract LSMinimumSystemVersion raw "$plist") == 14.0 ]]
[[ $(lipo -archs "$app/Contents/MacOS/fomo") == arm64 ]]
if LC_ALL=C grep -aFq "$HOME/" "$app/Contents/MacOS/fomo" ||
   LC_ALL=C grep -aEq 'workspace_snapshot|mock_traces|market_watch|market_chart|demo-01|FOMO_SYNTHETIC_ONLY' dist/assets/*.js; then
    echo "개발 경로나 모의 명령이 남아 있습니다." >&2
    exit 1
fi
codesign --force --sign - --timestamp=none --options runtime "$app"
codesign --verify --deep --strict "$app"

tmp=$(mktemp -d "$root/$bundle/.image.XXXXXXXX")
mount="$tmp/volume"
mounted=0
cleanup() {
    if [[ $mounted == 1 ]]; then
        hdiutil detach "$mount" >/dev/null || return
    fi
    rm -rf -- "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/layout" "$mount"
ditto --norsrc "$app" "$tmp/layout/fomo.app"
ln -s /Applications "$tmp/layout/Applications"
hdiutil create -volname fomo -srcfolder "$tmp/layout" -format UDZO -fs HFS+ "$tmp/$name"
hdiutil verify "$tmp/$name"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$tmp/$name"
mounted=1
[[ $(readlink "$mount/Applications") == /Applications ]]
codesign --verify --deep --strict "$mount/fomo.app"
diff -rq "$app" "$mount/fomo.app"
node - "$mount/fomo.app/Contents/Resources" <<'NODE'
const fs = require('node:fs')
const path = require('node:path')
const { bundle } = require('./src-tauri/tauri.conf.json')
const root = process.argv[2]
const allowed = new Set([path.basename(bundle.icon[0]), ...Object.values(bundle.resources)])
for (const file of fs.readdirSync(root, {recursive:true})) {
    const entry = fs.lstatSync(path.join(root, file))
    if (!entry.isDirectory() && !(entry.isFile() && allowed.delete(file))) throw Error(file)
}
if (allowed.size) throw Error([...allowed].join(', '))
for (const [source, dest] of Object.entries(bundle.resources)) {
    if (!fs.readFileSync(path.resolve('src-tauri', source)).equals(fs.readFileSync(path.join(root, dest)))) throw Error(dest)
}
NODE
hdiutil detach "$mount"
mounted=0
(cd "$tmp" && shasum -a 256 "$name" > "$name.sha256")
check_outputs
mkdir -p "$bundle/dmg"
mv "$tmp/$name" "$tmp/$name.sha256" "$bundle/dmg/"
(cd "$bundle/dmg" && shasum -a 256 -c "$name.sha256")
printf '%s\n' "$root/$bundle/dmg/$name" "$root/$bundle/dmg/$name.sha256"
