# 🫧 fomo · 단계별 작업 목록

M2-6까지 구현과 분리 환경 검증을 마쳤다. [종목·시세 실응답 확인](docs/tasks/m2-market.md)이 남아 있다. 작업할 단계의 문서에서 인수 조건과 검증 기록을 확인한다.

구현 범위는 [설계 3절](FOMO-Design.md), UI 번호는 [화면 명세 4절](docs/UI.md)을 따른다. 통과한 항목을 체크하고 필요한 경우 검증 근거를 해당 항목 아래에 남긴다.

| 단계 | 작업 | 상태 |
|---|---|---|
| M0 | [화면과 로컬 실행](docs/tasks/m0.md) | VoiceOver 수동 검수 보류 |
| M1 | [공유 조회와 저장, HTS 이식](docs/tasks/m1.md) | 완료 |
| HTS | [HTS 종목 탭 시안](docs/tasks/hts.md) | 완료 |
| M2-1~3 | [인증과 조회 전용 토큰](docs/tasks/m2-auth.md) | 배포 앱 검수 남음 |
| M2-4 | [보유 자산과 공통 탭](docs/tasks/m2-assets.md) | 완료 |
| M2-5 | [종목 데이터와 시세](docs/tasks/m2-market.md) | 실응답 확인 남음 |
| M2-6 | [다중 창과 조회 병합](docs/tasks/m2-polling.md) | 완료 |
| M2 후속 | [조회 화면과 인증](docs/tasks/m2-review.md) | 분리 환경 검증 완료 |
| 0.1.0 준비 | [사용자 설정과 버전 교체](docs/tasks/storage.md) | 분리 환경 검증 완료 |
| 0.1.0 | [홈 대시보드](docs/UI.md#홈-대시보드-시안)와 [보유 자산](docs/UI.md#보유-자산-배치) | [합성 데이터 검증](tests/dashboard.spec.ts)·[갱신 주기와 라이선스 확인](tests/market.spec.ts) 완료, [배포 후보](docs/development.md#배포-후보) 실기기 검수와 첫 배포 남음 |
| M3 | [모의 주문과 복구](docs/tasks/m3.md) | 0.1.0 배포 후 |
| M4 | [실거래 준비](docs/tasks/m4.md) | 별도 요청 시 검토 |
