# 🫧 FOMO

**Freedom of Missing Out.**

A local-first, extensible personal finance platform for macOS.

*You don’t have to catch every opportunity.*

SwiftUI · Rust · SQLite · Keychain

## 표기

FOMO는 ‘Freedom of Missing Out’의 첫 글자를 딴 이름이다. 모든 기회를 잡아야 한다는 부담을 덜고 스스로 고른 투자에 집중한다는 뜻을 담았다. 한국어로는 ‘포모’라고 읽는다.

| 대상 | 이름 | 사용 시점 |
|---|---|---|
| 화면과 문서에 쓰는 이름 | 🫧 FOMO | 창 상단, 앱 정보, README |
| 저장소와 프로젝트 폴더 | `fomo` | 지금 |
| macOS 앱과 Xcode 프로젝트 | `FOMO.app`, `FOMO.xcodeproj` | M0부터 |
| 로컬 엔진 | `fomo-engine` | M1부터 |
| 공통 기능과 주식 거래 | `FomoCore`, `FomoTrading` | 모듈 분리가 필요할 때 |
| 자산관리와 플러그인 SDK | `FomoPortfolio`, `FomoKit` | 향후 확장 시 |

모듈은 필요한 시점에 분리한다.

## 적용 위치

- **README와 앱 정보**　위 다섯 줄을 같은 순서로 쓴다. 문장부호와 ‘don’t’의 아포스트로피, 기술 목록의 가운뎃점을 유지한다. 좁은 창에서는 긴 문장을 자연스럽게 줄바꿈한다.
- **거래 화면**　창 버튼과 첫 작업 공간 탭 사이에 🫧 FOMO를 한 번만 표시한다. 시세·호가 표와 주문 확인창에는 소개 문구를 반복하지 않는다. 작업 공간은 ‘주식 거래’, ‘자산관리’처럼 기능으로 구분한다.
- **앱 정보 열기**　macOS에서 앱 메뉴의 ‘FOMO 정보’와 창 상단의 🫧 FOMO가 같은 정보 화면을 연다. 모의 HTML에서는 상단 이름을 누른다. 닫은 뒤 이전 탭과 초안, 차트 범위, 키보드 포커스를 유지한다.
- **접근성**　정보 버튼의 읽기 이름은 ‘FOMO 정보’다. 이모지는 장식으로 취급하고 별도로 읽지 않는다. 이모지가 표시되지 않는 환경에서도 FOMO라는 글자가 남도록 한다.
- **코드와 시스템 이름**　앱 타깃과 메뉴 이름은 `FOMO`다. 경로·실행 파일·번들 식별자에는 이모지를 쓰지 않는다. 앱 번들 식별자는 실제 서명 설정과 맞춰 정한다.

## 앱 아이콘

사용자가 선택한 아이콘을 우선하고 기존 설정을 보존한다. 후보 자료가 있는 경우 `reference/icons/`에 보관한다. 선택한 세트만 앱 타깃의 `Assets.xcassets/AppIcon.appiconset`에 포함한다. 아이콘이 미정이어도 화면과 상태 테스트를 진행할 수 있다.
