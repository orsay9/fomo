#!/bin/zsh -f
# macOS 기본 도구만 사용한다. 백업 원본은 SQLite로 열지 않는다.
set -eu
umask 077
export PATH=/usr/bin:/bin

fail() {
    print -u2 -r -- "$1"
    exit 1
}

require_stopped() {
    if pgrep -ix fomo >/dev/null 2>&1; then
        fail 'fomo가 실행 중입니다. ⌘Q로 완전히 종료한 뒤 다시 실행해 주세요.'
    elif [[ $? != 1 ]]; then
        fail 'fomo의 종료 여부를 확인할 수 없어 복구를 중단했습니다.'
    fi
}

sql() {
    sqlite3 -batch -bail -init /dev/null "$@"
}

# DB와 같은 시점의 부속 파일만 함께 복사한다. 링크를 따라가지 않는다.
copy_state() {
    local src=$1 dest=$2 suffix
    for suffix in '' -wal -shm -journal; do
        [[ ! -L $src$suffix ]] || fail '설정 파일에 심볼릭 링크가 있어 중단했습니다.'
        [[ -z $suffix || -e $src$suffix ]] || continue
        [[ -f $src$suffix ]] || fail '설정 파일을 확인할 수 없습니다.'
        cat "$src$suffix" > "$dest$suffix" || fail '설정 복사에 실패했습니다. 디스크 공간을 확인해 주세요.'
    done
}

validate() {
    local file=$1 version=$2 checks
    # v1은 앱의 v2 이전과 같은 방식으로 읽기 전용 검사 대상 뷰를 구성한다.
    if [[ $version == 1 ]]; then
        checks="CREATE TEMP VIEW views_to_check AS
                SELECT position,CASE WHEN page='balance' THEN 'accounts' ELSE 'stock' END AS page,
                       CASE WHEN page='balance' THEN NULL ELSE symbol END AS selected FROM trading_views;
                CREATE TEMP VIEW stocks_to_check AS SELECT position,market,symbol,range FROM trading_views;"
    else
        checks='CREATE TEMP VIEW views_to_check AS SELECT position,page,selected FROM workspace_views;
                CREATE TEMP VIEW stocks_to_check AS SELECT position,slot,market,symbol,range FROM stock_tabs;
                SELECT slot FROM stocks_to_check LIMIT 0;'
    fi
    checks+='CREATE TEMP TABLE instruments_to_check(market TEXT,symbol TEXT);
             INSERT INTO instruments_to_check SELECT market,symbol FROM stocks_to_check;'
    if [[ $version == 4 ]]; then
        checks+=$(cat <<'SQL'
SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM installation WHERE id=1 AND typeof(release)='text' AND length(release)>0);
SELECT 1 FROM preferences WHERE typeof(revision)!='integer' OR revision<1 OR typeof(data)!='text'
    OR NOT json_valid(data) OR name IS NULL OR name NOT IN ('mode','watch')
    OR (name='mode' AND (json_type(data)!='text' OR json_extract(data,'$') NOT IN ('system','light','dark'))) LIMIT 1;

-- Rust의 Watch, Sort, Group과 동일한 필수 필드와 참조를 확인한다.
CREATE TEMP TABLE watch_to_check AS SELECT data FROM preferences WHERE name='watch';
SELECT 1 FROM watch_to_check WHERE json_type(data)!='object'
    OR (SELECT count(*) FROM json_each(data))!=3
    OR json_type(data,'$.favorites') IS NOT 'array' OR json_type(data,'$.groups') IS NOT 'array'
    OR json_type(data,'$.sort') IS NOT 'object' OR (SELECT count(*) FROM json_each(data,'$.sort'))!=2
    OR json_type(data,'$.sort.key') IS NOT 'text'
    OR json_extract(data,'$.sort.key') NOT IN ('','name','market','id','price','change','rate')
    OR json_type(data,'$.sort.dir') IS NOT 'integer' OR json_extract(data,'$.sort.dir') NOT IN (1,-1);
CREATE TEMP TABLE favorites_to_check AS
    SELECT f.type,f.value AS id FROM watch_to_check,json_each(data,'$.favorites') f;
SELECT 1 FROM favorites_to_check WHERE type!='text' OR instr(id,':')=0 LIMIT 1;
SELECT 1 FROM favorites_to_check GROUP BY id HAVING count(*)>1 LIMIT 1;
INSERT INTO instruments_to_check SELECT substr(id,1,instr(id,':')-1),substr(id,instr(id,':')+1) FROM favorites_to_check;

CREATE TEMP TABLE groups_to_check AS
    SELECT g.type,g.value AS obj,json_extract(g.value,'$.id') AS id,
           json_extract(g.value,'$.name') AS name FROM watch_to_check,json_each(data,'$.groups') g;
SELECT 1 FROM groups_to_check WHERE type!='object' OR (SELECT count(*) FROM json_each(obj))!=3
    OR json_type(obj,'$.id') IS NOT 'text' OR length(CAST(id AS BLOB)) NOT BETWEEN 1 AND 64
    OR id IN ('all','none') OR json_type(obj,'$.name') IS NOT 'text' OR length(name)>24
    OR json_type(obj,'$.members') IS NOT 'array' LIMIT 1;
-- Rust str::trim의 공백 문자 집합을 사용한다.
UPDATE groups_to_check SET name=trim(name,char(9,10,11,12,13,32,133,160,5760,8192,8193,8194,8195,
                                              8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288));
SELECT 1 FROM groups_to_check WHERE name IN ('','미분류','모든 종목') LIMIT 1;
SELECT 1 FROM groups_to_check GROUP BY id HAVING count(*)>1 LIMIT 1;
SELECT 1 FROM groups_to_check GROUP BY name HAVING count(*)>1 LIMIT 1;
SELECT 1 FROM groups_to_check g,json_each(g.obj,'$.members') m
    WHERE m.type!='text' OR m.value NOT IN (SELECT id FROM favorites_to_check) LIMIT 1;
SELECT 1 FROM groups_to_check g,json_each(g.obj,'$.members') m
    GROUP BY g.id,m.value HAVING count(*)>1 LIMIT 1;
SQL
)
    fi
    checks+=$(cat <<'SQL'
SELECT 1 FROM tabs WHERE module_id IS NOT 'trading' OR typeof(position)!='integer' OR typeof(title)!='text'
    OR NOT (title='주식 거래' OR (substr(title,1,6)='주식 거래 '
        AND length(substr(title,7)) BETWEEN 1 AND 9 AND substr(title,7) NOT GLOB '*[^0-9]*')) LIMIT 1;
SELECT 1 FROM stocks_to_check WHERE range IS NULL OR range NOT IN ('1m','3m','6m','1y') LIMIT 1;
SELECT 1 FROM stocks_to_check GROUP BY position HAVING count(*)>12 LIMIT 1;
SELECT 1 FROM stocks_to_check GROUP BY position,market,symbol HAVING count(*)>1 LIMIT 1;
SELECT 1 FROM views_to_check v WHERE CASE
    WHEN v.page='stock' THEN (SELECT count(*) FROM stocks_to_check s WHERE s.position=v.position
        AND (v.selected=s.symbol OR v.selected=s.market||':'||s.symbol))!=1
    WHEN v.page IN ('home','watch','accounts') THEN v.selected IS NOT NULL
    ELSE 1 END LIMIT 1;
SELECT 1 FROM instruments_to_check WHERE symbol IS NULL OR instr(symbol,char(0))>0 OR CASE
    WHEN market IN ('KOSPI','KOSDAQ') THEN length(symbol) NOT IN (6,9) OR symbol GLOB '*[^A-Z0-9]*'
    WHEN market IN ('NYSE','NASDAQ','AMEX') THEN length(symbol) NOT BETWEEN 1 AND 32 OR symbol GLOB '*[^A-Z0-9./-]*'
    ELSE 1 END LIMIT 1;
SQL
)
    local result
    result=$(sql "$file" "PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE;
        PRAGMA integrity_check; PRAGMA foreign_key_check; $checks" 2>/dev/null) || return 1
    [[ $result == $'delete\nok' ]]
}

restore() {
    local action=${1:-} db=fomo.sqlite3 root="$HOME/Library/Application Support/local.fomo.macos"
    [[ $# -le 1 && ( -z $action || $action == --latest || $action == --undo ) ]] ||
        fail '사용법: restore.command [--latest | --undo]'
    require_stopped
    [[ -d $root && ! -L $root ]] || fail 'fomo 설정 폴더를 찾을 수 없습니다.'
    cd "$root"
    [[ ! -L backups && ! -L before-restore && ! -L .restore.lock ]] || fail '복구 경로를 확인해 주세요.'
    zmodload zsh/system
    local lock
    : >> .restore.lock
    zsystem flock -t 0 -f lock .restore.lock || fail '다른 복구가 진행 중입니다.'

    local -a files labels
    local file stamp version expected='' choice=1
    if [[ $action == --undo ]]; then
        files=(before-restore/<->-*.saved(NOn))
        (( $#files )) || fail '되돌릴 복구 기록이 없습니다.'
        [[ -d $files[1] && ! -L $files[1] ]] || fail '복구 기록 경로를 확인해 주세요.'
        file=$files[1]/$db
        [[ -f $file ]] || fail '직전 복구 전에는 설정 DB가 없었습니다.'
    else
        local pattern='^fomo-([0-9]{20})-v([0-9]+)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.sqlite3$'
        for file in backups/fomo-*.sqlite3(NOn); do
            [[ $file:t =~ $pattern ]] || continue
            [[ -f $file && ! -L $file ]] || fail '백업 경로에 일반 파일이 아닌 항목이 있어 중단했습니다.'
            stamp=$(TZ=Asia/Seoul date -r "$((10#${match[1][1,14]}))" '+%Y-%m-%d %H:%M:%S') || fail '백업 시각을 확인할 수 없습니다.'
            files+=("$file")
            labels+=("$stamp.${match[1][15,17]} KST  ·  v$match[2]")
        done
        (( $#files )) || fail '저장된 백업이 없습니다.'
        if [[ -z $action ]]; then
            print 'fomo 설정 백업  ·  최신순'
            local i
            for ((i=1; i<=$#files; ++i)); do print "  $i. $labels[i]"; done
            read -r 'choice?복구할 번호를 입력하세요 (Enter로 취소) ' || return 0
            [[ -n $choice ]] || return 0
            [[ $choice == [1-9] && $choice -le $#files ]] || fail '목록에 있는 번호를 입력해 주세요.'
        fi
        file=$files[choice]
        expected=${${file##*-v}%%-*}
        print "선택한 백업  ·  $labels[choice]"
        [[ ! -e $file-wal && ! -e $file-shm && ! -e $file-journal ]] || fail '단일 파일 백업만 복구할 수 있습니다.'
    fi

    local tmp
    tmp=$(mktemp -d .restore.XXXXXXXX)
    trap "rm -rf -- '$tmp'" EXIT
    copy_state "$file" "$tmp/$db"
    version=$(sql "$tmp/$db" 'PRAGMA trusted_schema=OFF; PRAGMA user_version' 2>/dev/null) || fail '손상된 백업입니다.'
    [[ $version == [1-4] && ( -z $expected || $version == $expected ) ]] || fail '지원하지 않거나 이름과 일치하지 않는 백업 버전입니다.'
    validate "$tmp/$db" "$version" || fail '백업의 무결성 또는 설정 형식을 확인할 수 없습니다.'
    if [[ $version != 4 && $action != --undo ]]; then
        [[ -z $action ]] || fail '이 백업에는 탭만 있습니다. 옵션 없이 실행해서 직접 선택해 주세요.'
        read -r 'choice?관심 종목과 화면 모드가 없는 백업입니다. 탭만 복구하려면 "복구"를 입력하세요. ' || return 0
        [[ $choice == 복구 ]] || return 0
    fi

    require_stopped
    mkdir "$tmp/previous"
    if [[ -e $db ]]; then
        copy_state "$db" "$tmp/previous/$db"
        local current
        current=$(sql -readonly "$tmp/previous/$db" 'PRAGMA trusted_schema=OFF; PRAGMA user_version' 2>/dev/null) || current=''
        [[ -z $current || $current == [0-4] ]] || fail '현재 DB 버전을 지원하는 복구 명령을 사용해 주세요.'
    elif [[ -L $db || -e $db-wal || -e $db-shm || -e $db-journal ]]; then
        fail '기존 설정 파일 구성을 확인해 주세요.'
    fi

    # 복구 실패로 직전 되돌리기 지점이 바뀌지 않게 성공한 사본만 목록에 넣는다.
    require_stopped
    [[ ! -L before-restore && ! -L $db && ! -L $db-wal && ! -L $db-shm && ! -L $db-journal ]] ||
        fail '복구 경로에 심볼릭 링크가 있어 중단했습니다.'
    mkdir -p before-restore
    zmodload zsh/datetime
    local archive="before-restore/${EPOCHREALTIME/./}-${tmp:t:e}"
    mv "$tmp/previous" "$archive"
    if [[ -e $db-wal || -e $db-shm || -e $db-journal ]]; then
        # 부속 파일이 있으면 SQLite 트랜잭션으로 교체해 이전 WAL의 재적용을 막는다.
        sql "$db" 'PRAGMA trusted_schema=OFF;' ".restore $tmp/$db" || fail 'SQLite 복구를 완료할 수 없습니다.'
    else
        mv -f "$tmp/$db" "$db" || fail '설정 파일을 교체할 수 없습니다.'
    fi
    mv "$archive" "$archive.saved" || fail "복구됐지만 되돌리기 등록에 실패했습니다. 이전 파일은 $archive 에 있습니다."
    print '복구가 완료됐습니다. fomo를 다시 열어 주세요.'
}

if [[ $ZSH_EVAL_CONTEXT == toplevel ]]; then restore "$@"; fi
