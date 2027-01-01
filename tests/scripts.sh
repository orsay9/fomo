#!/bin/bash
# 실제 프로젝트의 출력물과 로그인 키체인을 사용하지 않는다.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap '/bin/rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home"
mkdir -p "$HOME" "$tmp/project/scripts" "$tmp/outside" "$tmp/bin"
cp scripts/{dev.sh,dev-sign.sh,project.sh,demo.sh,release.sh} "$tmp/project/scripts/"
cp package.json "$tmp/project/"
printf '#!/bin/bash\ntouch "$HOME/pnpm-ran"\nexit 1\n' > "$tmp/bin/pnpm"
chmod +x "$tmp/bin/pnpm"
export PATH="$tmp/bin:$PATH"
cd "$tmp/project"
touch "$tmp/outside/keep"

reject_link() {
    if "$@" > "$tmp/result" 2>&1 || ! grep -q '심볼릭 링크' "$tmp/result"; then
        cat "$tmp/result" >&2
        exit 1
    fi
    [[ -f "$tmp/outside/keep" && ! -e "$HOME/pnpm-ran" ]]
}

debug=src-tauri/target/debug
release=src-tauri/target/release/bundle
mkdir -p "$debug" "$release" dist
touch dist/keep
ln -s "$tmp/outside" test-results
reject_link ./scripts/dev.sh clean
[[ -f dist/keep && -d "$debug" ]]
unlink test-results

ln -s "$tmp/outside" dist-demo
reject_link ./scripts/demo.sh
reject_link ./scripts/dev.sh clean
unlink dist-demo
mkdir -p dist-demo "$release/macos"
ln -s "$tmp/outside" "$release/macos/fomo Demo.app"
reject_link ./scripts/demo.sh
unlink "$release/macos/fomo Demo.app"


ln -s "$tmp/outside" "$debug/bundle"
reject_link ./scripts/dev-sign.sh bundle
reject_link ./scripts/dev.sh build
unlink "$debug/bundle"
app="$debug/bundle/macos/fomo.app"
mkdir -p "$app/Contents/MacOS"
ln -s "$tmp/outside/keep" "$app/Contents/MacOS/fomo"
reject_link ./scripts/dev-sign.sh bundle

if [[ $(uname -m) == arm64 ]]; then
    ln -s "$tmp/outside" "$release/dmg"
    reject_link ./scripts/release.sh
    unlink "$release/dmg"
    mkdir "$release/dmg"
    version=$(node -p "require('./package.json').version")
    ln -s "$tmp/outside/keep" "$release/dmg/fomo-$version-macos-arm64.dmg.sha256"
    reject_link ./scripts/release.sh
fi

./scripts/dev.sh clean
[[ ! -e dist && ! -e dist-demo && ! -e src-tauri/target && -f "$tmp/outside/keep" ]]
echo '출력 경로 검사 통과'
