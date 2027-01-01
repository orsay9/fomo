#!/bin/bash
set -euo pipefail
source "$(dirname "$0")/project.sh"
cd "$root"
export CARGO_TARGET_DIR="$root/src-tauri/target"

manifest=src-tauri/Cargo.toml
debug=src-tauri/target/debug
app="$debug/bundle/macos/fomo.app"
if [[ "${1:-}" == clean ]]; then
    outputs=(src-tauri/target src-tauri/gen dist dist-demo test-results playwright-report)
    require_local_paths "${outputs[@]}"
    /bin/rm -rf -- "${outputs[@]}"
    exit 0
fi

case "${1:-}" in
    dev|build|run)
        require_local_paths dist src-tauri/gen "$debug/fomo" "$app"
        ./scripts/dev-sign.sh check ;;
    test) require_local_paths src-tauri/gen "$debug" test-results playwright-report ;;
esac

for tool in node cargo rustc xcrun; do
    command -v "$tool" >/dev/null || { echo "$tool 도구가 필요합니다." >&2; exit 1; }
done
use_pnpm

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
        ./tests/scripts.sh
        cargo test --locked --manifest-path "$manifest"
        pnpm test ;;
    *) echo "사용법: $0 {doctor|install|dev|build|run|test|clean}" >&2; exit 2 ;;
esac
