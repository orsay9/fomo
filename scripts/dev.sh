#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

manifest=src-tauri/Cargo.toml
app=src-tauri/target/debug/bundle/macos/fomo.app
if [[ "${1:-}" == clean ]]; then
    for path in src-tauri/target src-tauri/gen dist test-results playwright-report; do
        [[ ! -L src-tauri && ! -L "$path" ]] || { echo "심볼릭 링크는 정리하지 않습니다."; exit 1; }
        rm -rf -- "$path"
    done
    exit 0
fi

case "${1:-}" in
    dev|build|run) ./scripts/dev-sign.sh check ;;
esac

for tool in node cargo rustc xcrun; do
    command -v "$tool" >/dev/null || { echo "$tool 도구가 필요합니다." >&2; exit 1; }
done
if ! command -v pnpm >/dev/null; then
    package=$(node -p "require('./package.json').packageManager")
    path_to_pnpm=$(npx --yes --package="$package" -c 'command -v pnpm')
    export PATH="${path_to_pnpm%/*}:$PATH"
fi

case "${1:-}" in
    doctor)
        node --version
        pnpm --version
        rustc --version
        cargo --version
        xcrun --sdk macosx --show-sdk-version ;;
    install)
        pnpm install --frozen-lockfile
        cargo fetch --locked --manifest-path "$manifest" --target "$(rustc -vV | awk '/^host:/ {print $2}')"
        pnpm exec playwright install webkit ;;
    dev)
        export CARGO_TARGET_AARCH64_APPLE_DARWIN_RUNNER=../scripts/dev-sign.sh
        export CARGO_TARGET_X86_64_APPLE_DARWIN_RUNNER=../scripts/dev-sign.sh
        pnpm tauri dev --features local-development ;;
    build|run)
        pnpm tauri build --debug --features local-development --bundles app -- --locked
        ./scripts/dev-sign.sh bundle
        if [[ "$1" == run ]]; then open "$app"; fi ;;
    test)
        cargo test --locked --manifest-path "$manifest"
        pnpm test ;;
    *) echo "사용법: $0 {doctor|install|dev|build|run|test|clean}" >&2; exit 2 ;;
esac
