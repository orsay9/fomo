#!/bin/bash
# 스크립트를 호출한 디렉터리나 CDPATH와 무관하게 실제 저장소를 기준으로 검사한다.
root=$(CDPATH= cd -P -- "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)

require_local_paths() {
    local path
    for path in "$@"; do
        while :; do
            if [[ -L "$root/$path" ]]; then
                echo "출력 경로에 심볼릭 링크가 있어 중단합니다. $path" >&2
                return 1
            fi
            [[ $path == */* ]] || break
            path=${path%/*}
        done
    done
}

require_app_bundle() {
    local bundle=$1
    require_local_paths "$bundle"
    [[ -d "$root/$bundle" && -f "$root/$bundle/Contents/MacOS/fomo" ]] || return 1
    local links
    links=$(/usr/bin/find "$root/$bundle" -type l -print -quit) || return 1
    [[ -z $links ]] || { echo "앱 안에 심볼릭 링크가 있어 서명하지 않습니다." >&2; return 1; }
}

use_pnpm() {
    command -v pnpm >/dev/null && return 0
    local package path_to_pnpm
    package=$(node -p "require('./package.json').packageManager")
    [[ $package =~ ^pnpm@[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "pnpm 버전을 확인하세요." >&2; return 1; }
    path_to_pnpm=$(npx --yes --package="$package" -c 'command -v pnpm')
    export PATH="${path_to_pnpm%/*}:$PATH"
}
