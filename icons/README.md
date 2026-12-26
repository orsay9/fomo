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

현재 개발 빌드는 주식 거래를 나타내는 B 후보를 사용한다. 최종 선택은 보류한다. [번들 설정](../src-tauri/tauri.conf.json)의 `bundle.icon`에서 같은 후보의 macOS용 `.icns`와 기본 창용 RGBA PNG를 지정한다. 교체할 때 두 경로와 이 안내를 함께 바꾸고 빌드 후 Finder와 Dock에서 작은 크기도 확인한다.

각 폴더의 `Original.png`와 `AppIcon.appiconset`은 원본과 크기별 PNG 자산이다. 16·32·128·256·512pt의 1× 및 2×를 포함하며 별도 변환 없이 보존한다.
