# 🫧 fomo

> **Freedom of Missing Out.**<br>
> A local-first, extensible personal finance platform for macOS.<br>
> *You don’t have to catch every opportunity.*<br>
> `Tauri` `React` `TypeScript` `Rust` `SQLite` `Keychain`

---

**국내·미국 주식의 보유 현황과 시세를 살펴보고 주문을 검토하는 macOS 앱입니다.** v0.2.1에서는 지정가·시장가의 예상 비용과 기존 주문내역을 확인할 수 있습니다. 검토를 마쳐도 주문은 접수되지 않습니다. 실제 매매·취소는 [v0.3.0 후속 범위](docs/orders.md#1-개발-순서와-제품-범위)입니다. 환전은 지원하지 않습니다.

[인증 없는 데모](#인증-없는-데모) · [설치](#설치) · [처음 연결하기](#처음-연결하기) · [업데이트](#업데이트) · [백업과 복구](docs/update.md#백업과-복구) · [일반 삭제](#일반-삭제) · [완전 삭제](#완전-삭제) · [소스 빌드](#소스에서-빌드하기)

[![홈에서 국내·미국 주식 비중과 종목별 평가 금액을 함께 보는 모습](docs/images/orders/home-020.png)](docs/images/orders/home-020.png)

홈에서 미국 영역을 누르면 [미국 주식 안에서의 종목별 비중](docs/images/home-us.png)이 보입니다. 도넛 가운데를 누르면 전체로 돌아옵니다. 이 문서의 화면은 합성 데이터로 촬영했습니다.

## 주요 기능

| 화면 | 할 수 있는 일 | 자동 갱신 |
| --- | --- | --- |
| **[홈](docs/images/orders/home-020.png)** | 전체 평가 금액과 손익, 추정예수금, 통화별 현금을 확인하고 투자 비중을 살펴봅니다. 종목 옆 [차트 버튼](docs/specification.md#홈-보유-종목-이동)으로 종목 화면을 엽니다. | 60초 |
| **[보유 자산](docs/images/portfolio.png)** | 계좌별·국가별 투자 금액과 손익을 비교하고 [일자별 추정예수금](docs/images/live-us-day3.png)을 봅니다. | 60초 |
| **[관심 종목](docs/images/live-watch.png)** | 별을 눌러 그룹에 담고, 직접 만든 그룹과 종목 행을 각각 드래그해 순서를 바꿉니다. 열 제목으로도 정렬할 수 있습니다. 순서는 다음 실행에도 유지됩니다. | 60초 |
| **[종목](docs/images/live-stock.png)** | [종목명·티커](docs/specification.md#종목-표시명)나 코드로 검색해 여러 탭에서 일봉과 매수·매도 호가를 봅니다. 주문 탭에서도 호가를 스크롤해 선택할 수 있습니다. | 현재가·호가 10초 |
| **[주문 검토](docs/images/orders/check-020.png)** | 종목의 호가 또는 **주문**을 누르고 주식계좌, 방향, 주문 유형과 수량을 선택합니다. 가격·수량의 입력 오류를 고친 후 예상 금액·수수료·세금을 검토합니다. | 검토할 때 |
| **[주문내역](docs/images/orders/list-020.png)** | 홈에서 [기본 계좌](docs/orders.md#22-계좌와-초안)의 최근 주문이 바로 보입니다. 계좌와 기간을 바꾸고 [주문 유형과 가격](docs/orders.md#주문-유형과-가격), 개별 체결과 직전 주문을 확인할 수 있습니다. 종목의 **당일 내역**에서는 [Open API 주문 가능 종목](docs/orders.md#4-당일-내역과-잔량-취소) 중 현재 종목과 전체 종목을 전환합니다. | 당일 내역은 누를 때마다 갱신, 진행 중은 30초마다 자동 갱신 |

[![보유 자산의 계좌별 상세 정보](docs/images/portfolio-detail.png)](docs/images/portfolio-detail.png) | [![종목의 일봉 차트와 호가](docs/images/live-stock.png)](docs/images/live-stock.png)
:---: | :---:
계좌별 보유 종목 | 종목별 차트와 호가

보이는 창의 활성 화면만 정기 조회합니다. 일봉은 첫 표시와 과거 탐색 외에도 새로고침, 5분 이상 지난 뒤 복귀, 거래소 현지 날짜 변경 때 갱신합니다. 평일 개장 기준 시각에는 미국은 당일 봉이 있어도, 한국은 당일 봉이 없을 때 한 번 더 확인합니다. [일봉 갱신 기준](docs/specification.md#일봉)을 참고하세요. 남은 시간을 누르면 [기능별 갱신 주기](docs/images/poll-help.png)가 표시됩니다.

## 인증 없는 데모

Apple Silicon Mac에서 [빌드 도구](#소스에서-빌드하기)를 준비한 후 저장소 루트에서 실행하세요.

```sh
pnpm install --frozen-lockfile
pnpm demo
open "src-tauri/target/release/bundle/macos/fomo Demo.app"
```

**fomo Demo**는 키체인과 증권사에 연결하지 않으며 실제 토큰을 발급하지 않습니다. 앱 하단의 **데모 · 합성 데이터** 표시를 확인하세요. 일반 앱과 설정 및 백업 위치가 다릅니다.

1. 처음에는 종목 탭 없이 홈이 열립니다. **주문내역**을 열면 주식계좌의 최근 주문과 상세가 바로 보입니다. QQQ의 MOC와 LOC 주문을 선택해 주문 가격과 평균 체결가를 비교해 보세요.
2. **⌘K**로 삼성전자나 QQQ를 찾아 호가를 누르고 자동 선택된 **주식계좌**를 확인하세요. [주문 탭의 호가](docs/images/orders/form-020.png)를 위아래로 스크롤해 다른 가격을 선택할 수 있습니다. [가능 수량](docs/orders.md#23-가격수량비용) 안에서 수량을 입력하고 **매수 주문 검토**를 누르면 **검증 완료 · 미접수**가 표시됩니다.
3. **DEMO**를 검색하면 1달러 미만의 합성 종목이 열립니다. [매수 1호가 `0.1234`](docs/images/orders/precision-020.png)에서 가격·수량을 바꿔 보세요.
4. **데모 인증**에서 주황색 권한 표시와 설명을 볼 수 있습니다.

## 설치

**Apple Silicon · macOS 14 이상 · 카카오페이증권 Open API 조회·거래 권한**이 필요합니다.

각 사용자가 자신의 API 키를 자신의 Mac 키체인에 등록합니다. 배포 파일에 공용 키나 개발자의 키는 들어 있지 않습니다. 토큰을 발급할 때만 Mac에서 카카오페이증권으로 직접 키를 보냅니다. [인증과 데이터 보관 방식](docs/security.md)을 먼저 확인하세요.

1. [GitHub Releases](https://github.com/orsay9/fomo/releases)에서 같은 버전의 `.dmg`와 `.dmg.sha256`을 다운로드합니다.
2. 두 파일을 같은 폴더에 두고 [SHA-256을 확인합니다](docs/update.md#파일-확인). 검증에 실패하면 설치를 중단하세요.
3. DMG를 열고 **fomo**를 **응용 프로그램**으로 드래그합니다. 디스크를 추출하고 응용 프로그램에서 fomo를 엽니다.

현재 빌드는 로컬 임시 서명을 사용합니다. Apple Developer ID 서명과 공증을 받지 않아 macOS가 실행을 차단할 수 있습니다. [Apple의 앱 안전 안내](https://support.apple.com/ko-kr/102445)를 확인하세요.

## 처음 연결하기

1. [카카오페이증권 커넥트](https://connect.kakaopaysec.com/)에서 API 키를 발급받고 현재 네트워크의 공인 IPv4를 허용 IP로 등록합니다.
2. 인증 창에 Client ID와 Client Secret을 입력하고 **키체인에 저장**을 누릅니다. 저장한 키는 다시 표시되지 않습니다.
3. **조회·거래 연결**을 누르고 macOS에서 본인 인증을 완료합니다. 주문 목록 조회에 거래 권한이 필요해 [두 권한을 한 토큰으로 요청합니다](docs/orders.md#71-사용-권한). 연결되면 [인증 버튼과 권한 안내](docs/images/orders/access-020.png)가 주황색으로 바뀝니다.
4. 첫 실행은 종목 탭이 없는 홈에서 시작합니다. 이후에는 이전에 저장한 기본 창의 탭과 화면을 복원합니다.

**같은 키로 새 토큰을 발급하면 이전 토큰이 즉시 무효화됩니다.** 다른 프로그램과 같은 키를 쓸 때 주의하세요. 다음 실행부터 자동으로 연결을 시도하며, 만료된 뒤에는 인증 창에서 직접 다시 연결합니다.

## 창과 단축키

마지막 창을 닫으면 **Dock에 앱이 남습니다.** 정기 조회는 멈추고 열어 둔 탭과 유효한 세션은 유지됩니다. Dock에서 다시 열면 현재 화면을 갱신합니다.

| 단축키 | 동작 |
| --- | --- |
| ⌘ + K | 종목 검색 |
| ⌘ + R | 현재 화면 새로고침 |
| ⌘ + T · ⌘ + N | 새 작업 공간 · 새 창 |
| ⌘ + W | 현재 종목 탭을 닫습니다. 고정 탭에서는 작업 공간을 닫고, 빈 선택기에서 다시 누르면 창을 닫습니다. |
| ⌘ + Q | 모든 창과 앱을 종료하고 메모리의 토큰을 폐기합니다. |

## 업데이트

fomo는 수동으로 업데이트합니다. 같은 Mac 사용자로 앱만 교체하면 관심 종목, 설정과 키체인 인증 정보가 유지됩니다.

1. [새 버전](https://github.com/orsay9/fomo/releases/latest)의 DMG와 SHA-256 파일을 받고 [체크섬을 확인합니다](docs/update.md#파일-확인).
2. 기존 앱에서 **설정 → 지금 백업**을 누릅니다. 백업이 완료되면 **⌘Q**로 종료합니다.
3. DMG의 **fomo**를 **응용 프로그램**으로 드래그하고 **대치**를 선택합니다. 디스크를 추출한 뒤 새 앱을 열어 관심 종목과 설정을 확인하세요.

[단계별 업데이트](docs/update.md#설치와-업데이트) · [백업과 복구](docs/update.md#백업과-복구)

## 일반 삭제

**⌘Q**로 종료하고 Finder의 **응용 프로그램**에서 `fomo.app`만 휴지통으로 옮기세요. 관심 종목, 설정, 백업, API 트레이스와 키체인 인증 정보는 남아서 재설치할 때 다시 사용할 수 있습니다.

## 완전 삭제

**저장된 백업까지 삭제됩니다.** 보관할 백업이 있다면 먼저 다른 위치에 복사하세요.

1. 앱에서 **인증 → 삭제 → 키 삭제**를 선택해 이 Mac의 키체인 인증 정보와 실계좌 트레이스를 지웁니다.
2. **⌘Q**로 종료하고 `fomo.app`을 휴지통으로 옮깁니다.
3. Finder에서 **⇧ + ⌘ + G**로 `~/Library/Application Support/`를 열고 `local.fomo.macos` 폴더를 삭제합니다. [완전 삭제 안내](docs/update.md#완전-삭제)를 따라 캐시와 이전 버전의 설정도 정리하세요.

이미 앱을 지웠다면 **키체인 접근**에서 `fomo_kakaopaysec_credentials` 항목을 삭제하세요. Mac에서 삭제해도 증권사에서 발급한 API 키는 유효합니다.

## 소스에서 빌드하기

Apple Silicon Mac에서 Xcode Command Line Tools, Rust stable, Node.js 22.12 이상과 pnpm 10.32.1을 준비한 뒤 저장소 루트에서 실행하세요.

```sh
pnpm install --frozen-lockfile && ./scripts/release.sh
```

빌드에는 API 키나 개발 인증서가 필요하지 않습니다. 일반 앱은 설치 전에 `open src-tauri/target/release/bundle/macos/fomo.app`으로 실행할 수 있습니다. 이미 사용하던 일반 앱을 먼저 ⌘Q로 종료하세요. 일반 앱은 기존 설정과 키체인을 사용하고 등록된 키로 연결을 시도합니다. DMG와 SHA-256 파일은 `src-tauri/target/release/bundle/dmg/`에 생성됩니다.

빌드가 끝나면 같은 위치에서 아래 명령으로 **응용 프로그램**에 바로 설치할 수 있습니다. 기존 앱이 있으면 덮어쓰지 않습니다.

```sh
if [ -e /Applications/fomo.app ] || [ -L /Applications/fomo.app ]; then
  echo "이미 설치되어 있습니다. 빌드한 DMG로 업데이트하세요."
else
  /usr/bin/ditto src-tauri/target/release/bundle/macos/fomo.app /Applications/fomo.app &&
    /usr/bin/codesign --verify --deep --strict /Applications/fomo.app &&
    echo "설치 완료. 응용 프로그램에서 fomo를 여세요."
fi
```

기존 앱을 교체하려면 빌드한 DMG로 [업데이트](#업데이트) 2단계부터 진행하세요. 설치 권한이 필요하면 DMG를 열어 Finder에서 [설치](#설치)하세요.

## 문서와 기여

[설치·업데이트·복구·삭제](docs/update.md) · [보안과 데이터 보관](docs/security.md) · [명세와 인수 조건](docs/specification.md) · [주문 검토와 주문내역 명세](docs/orders.md) · [소스 구조와 테스트](docs/development.md)

버그를 보고할 때는 앱과 macOS 버전, 재현 순서, 기대한 동작을 적어 주세요. 계좌번호·보유 내역·인증 정보가 포함된 화면이나 API 트레이스 원문은 공개하지 마세요.

차트는 [TradingView](https://www.tradingview.com/)의 [Lightweight Charts™](https://tradingview.github.io/lightweight-charts/)를 사용합니다. [출처](docs/licenses/lightweight-charts/NOTICE)와 [Apache License 2.0](docs/licenses/lightweight-charts/LICENSE)을 확인할 수 있습니다. 앱에서도 **fomo 정보 → 오픈소스 라이선스**를 열면 원문을 읽을 수 있습니다.
