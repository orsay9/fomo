# 🫧 fomo · Tauri Core 계약

## 1. 실행과 책임

Tauri 2가 앱 수명과 macOS 메뉴·창을 관리한다. React는 WebView별로 시작하며 [데스크톱 연결부](../src/desktop.ts)만 Tauri API를 사용한다. 명령은 `invoke`의 Promise로 결과나 오류를 반환한다. 이벤트는 응답이 필요 없는 알림이다. 메뉴와 조회 알림은 대상 창을 지정한다. 구독자는 마운트 시 등록하고 비동기 등록 도중 화면이 사라진 경우까지 해제한다.

Core의 명령 함수가 호출 창과 인자 범위를 검사하고 Rust 도메인 함수로 위임한다. 도메인은 WebView·앱 핸들에 의존하지 않는다. UI와 Core를 한 번에 빌드하므로 별도 실행 파일이나 버전 협상은 없다. 마지막 창 닫기와 앱 종료를 구별한다. 주 스레드에서 DB나 네트워크 응답을 기다리지 않는다.

## 2. M0에서 노출하는 항목

| 종류 | 이름 | 계약 |
|---|---|---|
| 명령 | `workspace_snapshot` | 인자 없음. [합성 계좌](../fixtures/workspace.json)에 `summary`를 추가한다. `stocks`, `cash`, `total`은 원화 십진 문자열이다. 유효하지 않은 자료는 `INVALID_SNAPSHOT`으로 거절한다. |
| 명령 | `initial_display_mode` | 인자 없음. macOS의 기존 표시 설정 중 system, light, dark만 읽는다. 기본값은 system이다. WebView에 저장된 선택이 우선한다. |
| 이벤트 | `shell-action` | 활성 창에 `new-tab`, `close-tab`, `about`, `settings` 중 하나를 보낸다. 새 창은 Core에서 연다. |

모드 외에는 WebView 저장소를 사용하지 않는다. 모의 데이터는 Rust 바이너리에 포함한다. 창마다 최초 조회 한 번으로 탭별 읽기 모델을 구성한다. 미리보기·입력·앱 정보는 조회를 다시 실행하지 않는다. 미리보기는 화면에서만 계산하고 주문 명령을 등록하지 않는다.

## 3. 이후 계약

[예시](../contracts/m1.jsonl)의 각 행은 호출과 결과 한 쌍 또는 이벤트 하나를 기술하는 테스트 자료다. 실제 전송 형식은 Tauri API를 따른다. 명령 이름은 snake_case, 인자와 DTO 필드는 camelCase, 이벤트 이름은 하이픈으로 구분한다. 금액·수량은 통화가 명확한 십진 문자열로 교환한다.

| 단계 | 명령 또는 이벤트 | 의미 |
|---|---|---|
| M1 | `workspace_snapshot` | workspaceId와 accountRef를 받아 세션·revision·dataAt이 있는 스냅샷으로 확장한다. 앱과 테스트를 함께 전환한다. |
| M1 | `market_watch`, `market_unwatch` | 현재 창·탭의 관심종목과 활성 호가 수요를 전체 교체하거나 해제한다. |
| M1 | `market_chart` | market, symbol, interval=1d, range와 연속 조회 키로 일봉을 조회한다. |
| M1 | `market-updated`, `account-updated` | 대상 계좌 또는 시장·종목, sessionId, revision, dataAt을 포함한다. |
| M2 | `credential_status`, `credential_set`, `credential_delete` | 상태·가린 식별자만 반환한다. 등록·교체 입력은 허용된 경우에만 일시 전달한다. |
| M2 | `account_list`, `account_positions`, `account_cash` | 권한 범위에서 마스킹 목록, 잔고와 현금 조회 |
| M3 | `order_preview`, `order_submit`, `order_cancel` | 모의 전용. 조건이 고정된 previewId와 만료 시각, commandId별 처리 결과 |
| M3 | `command_get`, `order_list`, `order_detail`, `order-updated` | 명령 결과와 주문·체결 상태 대조 |
| M4 | 주문 명령 | 실모드에서 별도 권한과 사용자 확인, 복구 검증 후에만 사용 |

M1부터 앱이 소유한 공유 상태에서 창 식별자와 workspaceId를 묶는다. 창 식별자는 호출 문맥에서 얻는다. 탭 해제와 창 파괴 시 해당 수요만 제거한다. 동일 종목은 한 번 조회하고 남은 관찰자에게만 알린다. 다른 창의 초안과 계좌별 권한을 섞지 않는다.

이벤트는 유실될 수 있다. 수신 등록 후 조회를 시작하고 세션과 대상별 revision을 확인한다. 늦은 응답과 중복은 무시한다. 번호 누락, WebView 재생성, 절전 복귀 시 읽기와 구독만 재구성한다. 종료 시 작업과 저장을 정리한다. 명령 실패는 `{code, reason}` 형태로 제한하고 인증 필요, 권한 부족, 지연, 잘못된 입력, 만료를 구분한다. 주문 결과가 불명확하면 [복구 절차](order-domain.md)를 따른다. 이벤트와 타임아웃만으로 접수를 판정하지 않는다.

## 4. 권한과 검증

- 번들 내부 화면에 필요한 이벤트 수신·해제와 창 드래그 등만 허용한다. 원격 페이지, 셸, 범용 파일 접근을 열지 않는다. 앱 명령도 등록 범위와 호출 창을 확인한다. 이벤트로 주문 실행을 요청하지 않는다.
- M1은 가짜 저장소로 등록·교체·삭제·잠금·거절을 검증한다. M2 전 [인증 정책](order-domain.md)을 확인한다. 허용 시 Rust의 macOS 구현만 Keychain에 접근한다. 서비스는 앱·환경·연결별로 구분하고 검증 후 교체한다. 잠금 시 평문 저장을 금지한다. 삭제 시 토큰과 로컬 항목을 없앤다.
- 실연동 전 최종 앱 서명, 권한, 업데이트 전후 접근과 호출 창 제한을 검증한다. 비밀값은 응답·이벤트·로그·DB·복원 데이터에 넣지 않는다. 미검증 빌드는 모의 모드만 허용한다.
- Rust는 합성 자료와 금액, 프런트엔드는 모의 명령·이벤트로 탭과 초안을 검사한다. 패키징한 앱에서 실제 연결도 확인한다. M1부터 중복 구독·창 파괴·순서 역전·이벤트 누락·취소와 복원 범위를 검사한다.
