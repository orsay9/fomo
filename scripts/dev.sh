#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
app="$root/.build/FOMO.app"
package=(--package-path "$root/apps/macos" --scratch-path "$root/.build/swift")
frameworks="$(xcode-select -p 2>/dev/null || true)/Library/Developer/Frameworks"
if [[ -d "$frameworks/Testing.framework" ]]; then
    # Command Line Tools 환경에서는 테스트 프레임워크를 직접 연결한다.
    package+=(--build-system native -Xswiftc "-F$frameworks" -Xlinker -rpath -Xlinker "$frameworks")
fi

doctor() {
    local tool
    for tool in swift codesign open; do
        command -v "$tool" >/dev/null || { echo "$tool 도구가 필요합니다." >&2; return 1; }
    done
    if ! xcode-select -p >/dev/null 2>&1; then
        echo "Xcode 또는 Command Line Tools를 설치하세요." >&2
        return 1
    fi
    swift --version
    swift package --version
    xcrun --sdk macosx --show-sdk-version
    xcodebuild -version 2>/dev/null || echo "전체 Xcode 사용 불가. 명령줄 빌드는 Command Line Tools를 사용합니다."
}

build() {
    [[ ! -L .build && ! -L "$app" ]] || { echo "빌드 경로가 심볼릭 링크입니다." >&2; exit 1; }
    swift build "${package[@]}"
    local bin
    bin="$(swift build "${package[@]}" --show-bin-path)"
    mkdir -p "$app/Contents/"{MacOS,Resources}
    install -m 755 "$bin/FOMO" "$app/Contents/MacOS/FOMO"
    cp apps/macos/Info.plist "$app/Contents/"
    cp fixtures/workspace.json "$app/Contents/Resources/"
    codesign --force --sign - "$app"
}

case "${1:-}" in
    doctor) doctor ;;
    build) build ;;
    run) build; open "$app" ;;
    test) build; swift test "${package[@]}" --disable-xctest --enable-swift-testing ;;
    clean)
        [[ ! -L .build ]] || { echo "빌드 디렉터리가 심볼릭 링크입니다." >&2; exit 1; }
        rm -rf -- "$app" "$root/.build/swift" ;;
    *) echo "사용법: $0 {doctor|build|run|test|clean}" >&2; exit 2 ;;
esac
