# 🫧 fomo · macOS 앱 아이콘

**Freedom of Missing Out.** 네 후보 중 사용할 아이콘 한 개를 고른다. 이 폴더는 비교와 보관용이다.

![fomo 아이콘 비교](FOMO-Icons.png)

| 후보 | 금융 기능 | 폴더 |
|---|---|---|
| A · Allocation | 자산 배분 | [A-Allocation](A-Allocation/) |
| B · Market | 주식 거래 | [B-Market](B-Market/) |
| C · Growth | 자산 증식 | [C-Growth](C-Growth/) |
| D · Pocket | 지갑과 자금 관리 | [D-Pocket](D-Pocket/) |

비교 이미지의 아래 두 줄은 밝은 배경과 어두운 배경에서 각각 64·32·16pt로 배치한 예시다. [Preview.html](Preview.html)을 브라우저에서 열면 크기를 직접 바꿔 볼 수 있다. 두 미리보기 모두 실제 Dock 캡처는 아니다.

## 프로젝트에서 사용하는 방법

1. 원본과 후보는 `fomo/reference/icons/`에 보관한다. 각 폴더의 `Original.png`는 원본이고, `.icns`는 Mac에서 미리 확인할 수 있는 아이콘 파일이다.
2. FOMO 앱 타깃에 연결된 `Assets.xcassets`를 Finder에서 연다. 아직 타깃이 없다면 M0에서 프로젝트를 만들 때 진행한다. 새 프로젝트의 권장 경로는 `apps/macos/FOMO/Assets.xcassets/`다.
3. 선택한 후보의 **`AppIcon.appiconset` 폴더 한 개만** 그 안에 복사한다. 기존 세트가 비어 있다면 바꿔도 된다. 사용 중인 아이콘이 있으면 기존 세트를 보존하고 새 세트 이름을 `FomoIcon.appiconset` 등으로 바꾼 뒤 그 이름으로 지정한다.
4. Xcode의 FOMO 타깃에서 **General → App Icons and Launch Screen → App Icons Source**를 확인한다. 기본 이름은 `AppIcon`이다. 경로나 확장자는 입력하지 않는다.
5. Asset Catalog에서 누락된 크기가 없는지 확인하고 빌드한다. Dock과 Finder에서 작게 표시했을 때도 형태가 알아보기 쉬운지 확인한다.

PNG 세트는 macOS용 16·32·128·256·512pt의 1× 및 2×를 포함한다. 512pt의 2× 파일은 1024×1024px이다. 이 패키지는 PNG 자산 카탈로그 방식으로 만들었다. Icon Composer의 레이어 원본은 포함하지 않는다.

[Apple의 앱 아이콘 설정 안내](https://developer.apple.com/documentation/xcode/configuring-your-app-icon)
