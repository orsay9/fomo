# 🫧 fomo · 로컬 엔진 구현 계약

## 1. 프로세스 수명

`FOMO.app`이 하나의 `fomo-engine` 자식 프로세스를 소유한다. 여러 창이 동시에 열려도 동일한 supervisor actor가 launch 작업을 공유한다. M0은 프로세스를 띄우지 않는다.

```mermaid
flowchart TD
    A["앱 시작"] --> B["번들 경로·버전·모드 확인"]
    B --> C["Process 시작 후 hello"]
    C --> D{"호환되는 세션인가"}
    D -->|"아니요"| E["전송 차단 · 원인 표시"]
    D -->|"예"| F["저장된 미확정 건 조회"]
    F --> G["사용 가능한 동작만 활성화"]
    G --> H["절전·단절·자식 종료"]
    H --> I["미리보기 무효화 · 전송 중지"]
    I -->|"복구"| B
    G --> J["앱 종료 · 파이프 닫기"]
```

- **실행** — 번들 안 고정 경로 `Contents/MacOS/fomo-engine`을 직접 실행한다. 환경 PATH나 사용자가 바꿀 수 있는 임의 실행 경로를 탐색하지 않는다. 시작 후 5초 안에 버전 협상이 끝나지 않으면 연결 실패를 알린다. 이 시간은 조정 가능하다.
- **입출력** — 양방향 Pipe와 진단용 별도 Pipe를 둔다. 두 읽기 스트림은 동시에 비동기로 소비한다. 한 줄이 한 번의 read와 일치한다고 가정하지 않는다. 쓰기는 한 경로로 직렬화한다. UI 스레드에서 blocking read, waitUntilExit를 호출하지 않는다.
- **종료** — 사용자가 전체 앱을 종료하면 신규 명령을 차단하고 `engine.shutdown`을 요청한다. 기록을 정리하고 stdin을 닫는다. 부모가 죽어 EOF가 오면 자식도 끝난다. 종료 시간이 초과된 명령의 실패 여부는 재시작 후 대조한다. 마지막 창 닫기와 앱 종료를 별도로 처리한다.
- **복구** — 실패 시 1·2·4초 대기 후 최대 3회 재시작하는 것을 초기값으로 둔다. 자식 종료 확인 후 다음 프로세스를 시작한다. 매번 sessionId를 새로 발급하고 이전 세션의 대기 요청과 낡은 알림을 폐기한다. 구독과 읽기만 다시 보낸다. 반복 실패는 수동 재연결로 전환한다. 절전 중 Mac 앱은 주문을 새로 실행하거나 감시를 계속할 수 없다.
- **단일 실행** — 한 사용자·한 실환경에 엔진 한 개만 DB를 소유하도록 프로세스 잠금을 사용한다. 같은 앱을 중복 실행하거나 업데이트한 앱과 기존 빌드를 동시에 실행할 때 두 번째 실행은 실주문을 막는다.

## 2. JSON-RPC 2.0의 앱 전용 규칙

버전 1은 UTF-8 JSON 객체 하나와 LF를 한 프레임으로 한다. 배열 배치 전송은 지원하지 않는다. 본문 줄바꿈은 JSON escaping을 적용한다. stdout에 배너와 로그를 출력하지 않는다. 첫 구현의 최대 프레임은 1 MiB로 하고 큰 종목 목록은 엔진에서 검색해 페이지 단위로 보낸다. 초과 입력과 UTF-8 오류는 세션 중단 후 재연결한다. 프레임 경계가 명확한 JSON 구문 오류는 표준 -32700으로 응답한다.

`id`는 세션 안의 RPC 요청 번호이고 `commandId`는 주문 하나의 재시작 가능한 업무 키다. 응답은 같은 id와 result 또는 error 중 하나만 포함한다. 알림은 id가 없다. 중복된 명령이라도 클라이언트가 결과를 조회할 때는 새 RPC id와 기존 commandId를 사용한다. 알림은 유실될 수 있다. 알림의 sessionId와 갱신 대상별 revision을 검사하며 버전이 건너뛰면 스냅샷을 다시 읽는다.

| 단계 | 메서드 | 인자 → 응답 |
|---|---|---|
| M1 | `engine.hello`, `engine.shutdown` | protocolVersion, expectedMode → sessionId, mode, capabilities / 종료 수락 |
| M1 | `workspace.snapshot` | workspaceId, accountRef → 합성 계좌 요약, 관심종목, 보유 내역, 기준 시각 |
| M1 | `market.watch`, `market.unwatch` | workspaceId, 관심 종목·활성 호가 수요 → 전체 교체 또는 해제. 다른 탭 수요 보존 |
| M1 | `market.chart` | market, symbol, interval=1d, 기간 → 일봉·연속 조회 키 |
| M1 | `market.updated`, `account.updated` | 엔진 알림. sessionId, 대상 식별자, revision, dataAt 포함 |
| M2 | `credential.status`, `credential.set`, `credential.delete` | 로컬 등록/교체/삭제 → 연결 상태·가린 식별자. 실제 비밀값은 허용된 경우 set에만 일시 전달 |
| M2 | `account.list`, `account.positions`, `account.cash` | 계좌 참조 → 마스킹된 목록 또는 기준 시각별 조회 결과 |
| M3 | `order.preview` | accountRef, instrument, side, kind, quantity, price → previewId, 예상 비용, 유효 시각 |
| M3 | `order.submit`, `order.cancel` | commandId, accountRef, previewId 또는 원주문 orderId → 로컬 명령 상태 |
| M3 | `command.get`, `order.list`, `order.detail` | 명령 결과 또는 증권사 주문 상태·체결. 모의 주문 전용 |
| M3 | `order.updated` | 엔진 알림. 계좌, commandId가 있으면 해당 ID, 주문 식별자, revision |
| M4 | 위의 주문 메서드 | 별도 실거래 모드에서 권한 확인, 업무 검증, 사용자 확인 후에만 활성화 |

`contracts/m1.jsonl`은 요청·응답·알림을 시간순으로 묶은 **예시 대화**다. 파일 전체를 stdin에 보내지 않는다. v1은 hello, 가격 구독, 차트 조회 등 조회 기능과 상태 알림부터 붙인다. engine.hello의 capabilities는 엔진이 허용한 동작 목록이며 UI도 이를 따른다. 실모드가 활성화되지 않은 엔진은 UI에서 버튼을 강제로 켜도 실주문을 거절한다. 합성 데이터는 M3의 모의 주문 경로에서만 변경한다.

오류는 표준 메서드 없음(-32601)·인자 오류(-32602)와 업무 오류를 분리한다. 예컨대 -32010은 연결 필요, -32020은 권한 부족, -32030은 조회 지연, -32040은 만료된 미리보기다. error.data의 reason으로 번역 문구를 고르고 원문 요청은 복제하지 않는다. 주문 전송이 불명확하면 `UNKNOWN`을 보존하고 `command.get`으로 재확인한다. RPC 타임아웃은 미접수의 근거가 아니다.

## 3. 인증 및 바이너리 패키징

1. M1에서는 가짜 저장소만 쓴다. M2 전 증권사 인증 정책을 확인한다. Keychain 사용 조건이 충족되면 로그인한 사용자 세션에서 엔진이 Security.framework의 SecItem API를 호출하도록 구현한다. 계정 등록 시 UI는 SecureField를 사용하고 입력을 앱 상태 복원이나 로그에 포함하지 않는다. 일반 RPC 로깅을 하지 않으며 입력은 전달 직후 폼에서 제거한다.
2. 일반 CLI형 helper의 초기 후보는 로컬 파일 기반 로그인 키체인과 해당 실행 파일의 서명 기반 접근 제어다. 서비스명에 앱·연결·환경을 구별하는 접두어를 넣는다. 비밀값을 서비스명이나 계정 라벨에 넣지 않는다. 계정 교체는 새 연결 검증이 완료될 때까지 이전 항목을 유지한다. 삭제는 로컬 항목과 토큰을 지우고 신규 주문을 중단한다.
3. Apple이 권장하는 Data Protection Keychain을 선택하면 별도 앱형 helper 번들과 프로비저닝, 접근 그룹 권한을 검토한다. 이 경우에만 해당 구현 기준으로 기기 한정·잠금 해제 시 접근, 비동기화 정책을 적용한다. 일반 CLI의 기본 접근 제어와 두 방식을 섞지 않는다.
4. 프로세스가 분리되어도 제3자가 엔진을 직접 실행할 수 있다. stdio만으로 호출자를 인증하지 않는다. 실모드에서는 안정적인 서명 ID, 호스트와 helper의 코드 서명, 부모 실행 제약을 검증한다. 부모의 team-identifier와 signing-identifier가 일치할 때만 허용하는 구성을 우선 검토한다. 검증할 수 없는 개발 빌드는 모의 모드로 제한한다.
5. Xcode 빌드에서 현재 Mac 아키텍처에 맞는 Rust 실행 파일을 생성하고 번들에 복사한다. helper를 먼저 서명하고 최종 앱을 서명한다. 빌드 후 최종 바이너리에 서명·권한·제약이 보존되는지 확인한다. App Sandbox를 켰다면 별도로 상속·외부 통신·저장 경로를 검토한다. 별도 launchd 등록은 없다.

### M1과 실모드 전 검수

- 한 프레임을 바이트 단위로 분리, 한 번에 여러 줄 수신, 한글 중간에서 끊김, 역순 응답, 느린 소비자와 stderr 폭주를 재현한다.
- 앱 종료·강제 종료·엔진 충돌·절전 복귀에서 좀비 프로세스, 중복 발급, 중복 주문이 없어야 한다. DB 기록 후 전송 직전 또는 응답 직후 종료도 포함한다.
- 모의 저장소로 등록·교체·삭제·잠금·읽기 거절을 검증한다. 최종 서명 번들로 비민감한 시험 항목의 업데이트 전후 접근을 시험한다. 직접 실행과 위조된 부모의 실모드 사용은 거절되어야 한다.
- 보안 검수에는 더미 문자열만 사용한다. SQLite, 로그, 자동 수집 진단 파일, 복원 상태에 평문이 없는지 확인한다.

[Process](https://developer.apple.com/documentation/foundation/process) · [Apple의 도구 임베딩 안내](https://developer.apple.com/documentation/xcode/embedding-a-helper-tool-in-a-sandboxed-app) · [TN3137](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains) · [Launch Constraints](https://developer.apple.com/documentation/security/defining-launch-environment-and-library-constraints) · [JSON-RPC](https://www.jsonrpc.org/specification)
