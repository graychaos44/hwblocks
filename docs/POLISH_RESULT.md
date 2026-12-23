# 1차 다듬기 결과

2026-10-27. 새 패키지 설치와 커밋 없음. OMP_NUM_THREADS=2.

| 요구 | 변경 | 실제 확인 상태 |
|---|---|---|
| A 화면 자동 시험 | `tools/ui_test.sh`, `tools/ui_test.js`에 지정 크롬, Node WebSocket, 버튼 마우스 클릭, 파일 입력 왕복, 경고와 SVG 검사 구현 | 크롬 시작 실패로 화면 항목 미실행 |
| B 새 블록 | 그리고, 또는, 아니다, 최소, 최대, 절댓값, 자르기, 상수 나누기, 방향 원핫 입력 | 경계 입력과 JS/Python 부품 및 비트 대조 통과 |
| B 입력 제한 | 논리는 0/1 증명 필요, 나누기는 양수인 2의 거듭제곱 f32 상수만, 원핫은 정확히 하나만 1 | JS 거부 검사 및 Python 12건 거부 통과 |
| C 듀얼 | `examples/duel.json`, 페이지 버튼, `tools/make_duel.js`, `tools/duel_check.py` | 원본 규칙과 13089상태 행동 일치 |
| D 편집 도움 | 블록 주소를 통한 경고, 쉬운 상태줄, 층별 SVG, 한국어 메뉴와 망 연산 툴팁 | 구현 완료. 실제 브라우저 동작은 확인 못 함 |
| 문서 | README, MANUAL, UI_TEST, DUEL_CHECK 갱신 | 실행 결과와 제한 기록 |

검증 결과:

| 검사 | 실행량 | 어긋남 또는 결과 |
|---|---:|---|
| check_all toggle, JS/Python 부품과 비트 | 40틱 | 0, .hwc 내보내기 통과 |
| check_all counter, JS/Python 부품과 비트 | 40틱 | 0, .hwc 내보내기 통과 |
| check_all table, JS/Python 부품과 비트 | 40틱 | 0, .hwc 내보내기 통과 |
| check_all counter_full, JS/Python 부품과 비트 | 40틱 | 0, .hwc 내보내기 통과 |
| check_all duel, JS/Python 부품과 비트 | 40틱 | 0, .hwc 내보내기 통과 |
| edge_test 이전 JS/현재 JS | 19043쌍, 160682비트 | 0 |
| edge_test 현재 JS/Python | 19043쌍 | 비트와 부품 목록 어긋남 0 |
| 위 경계 시험 중 새 블록 | 1328쌍 | 0 |
| Python 새 블록 잘못된 입력 거부 | 12건 | 모두 거부 |
| 듀얼 무작위 | 8000상태 | 행동 어긋남 0 |
| 듀얼 경계 | 80상태 | 행동 어긋남 0 |
| 듀얼 실제 판 | 148판, 5009상태 | 행동 어긋남 0 |
| 듀얼 JS/Python | 13089상태 | 비트와 부품 목록 어긋남 0 |

화면 시험 항목별 결과:

| 항목 | 결과 |
|---|---|
| 크롬에서 편집기 시작 | 미실행 |
| toggle 예제 버튼과 망 통계 | 미실행 |
| toggle 한 틱 비트 | 미실행 |
| toggle N틱 비트 | 미실행 |
| toggle 처음으로 후 재실행 비트 | 미실행 |
| toggle 저장 Blob과 파일 불러오기 왕복 | 미실행 |
| counter 예제 버튼과 망 통계 | 미실행 |
| counter 한 틱 비트 | 미실행 |
| counter N틱 비트 | 미실행 |
| counter 처음으로 후 재실행 비트 | 미실행 |
| counter 저장 Blob과 파일 불러오기 왕복 | 미실행 |
| table 예제 버튼과 망 통계 | 미실행 |
| table 한 틱 비트 | 미실행 |
| table N틱 비트 | 미실행 |
| table 처음으로 후 재실행 비트 | 미실행 |
| table 저장 Blob과 파일 불러오기 왕복 | 미실행 |
| duel 예제 버튼과 망 통계 | 미실행 |
| duel 한 틱 비트 | 미실행 |
| duel N틱 비트 | 미실행 |
| duel 처음으로 후 재실행 비트 | 미실행 |
| duel 저장 Blob과 파일 불러오기 왕복 | 미실행 |
| 코드로 만든 새 블록 연결과 망 실행 | 미실행 |
| 빈 연결의 해당 블록 경고와 상태줄 | 미실행 |
| 잘못된 나눗수의 블록 경고와 이유 | 미실행 |
| 층 SVG 그림 | 미실행 |
| 브라우저 미처리 예외 | 미실행 |

화면 항목 0/26개 실행, 통과 0개. `ui_test.sh` 종료 코드 1. 통과로 계산하지 않았습니다.

| 듀얼 망 | 층 | 크기 | 규칙과 행동 어긋남 |
|---|---:|---|---:|
| 우리 블록 | 33 | CSR 가중치 102개, 편향 제외 | 0 |
| 원래 손배선 | 선형 3층 + 렐루 2개 | 편향 포함 95개, 0 아닌 24개 | 17 |

서로 가중치 집계 기준이 다릅니다. 원래 손배선은 문턱 폭 1e-6의 근사이고, 이번 경계에는 거리 0.25 바로 아래 및 최소 비정규수 쿨다운을 포함했습니다. 원래 망보다 작아지거나 빨라졌다는 주장은 하지 않습니다.

못 한 것과 제한:

- A의 실제 화면 동작 확인은 하지 못했습니다. 지정 크롬에 `--no-sandbox --disable-gpu`를 주어 실행했지만 `sandbox_host_linux.cc:41`, `shutdown: Operation not permitted (1)`로 SIGTRAP 종료했습니다. 별도 `--dump-dom` 실행도 같은 이유로 실패했습니다. 로컬 HTTP 서버도 `listen EPERM`으로 막혀 최종 시험은 서버 없이 file://와 원격 디버깅을 사용하도록 작성했습니다.
- 따라서 블록 편집기의 실제 렌더링, 경고 아이콘, 마우스 버튼, 파일 선택, SVG 화면은 아직 검증되지 않았습니다. 이 환경에서 권한을 우회하거나 패키지를 설치하지 않았습니다.
- 최소와 최대는 기존 비교와 같은 유한 차이 제한을 받습니다. f32 전체 범위의 서로 반대인 극단값은 차이가 넘쳐 오류가 날 수 있습니다.
- 나누기 계수는 정확히 표현되는 역수입니다. 결과가 f32 범위를 벗어나거나 비정규수로 내려갈 때의 넘침 및 반올림은 남습니다.
- 듀얼 대조는 실제 게임 148판의 관측과 별도 무작위 및 경계 표본에 관한 결과입니다. 승률 향상 시험은 하지 않았습니다.

재현:

```bash
OMP_NUM_THREADS=2 tools/check_all.sh
OMP_NUM_THREADS=2 node tools/edge_test.js
OMP_NUM_THREADS=2 tools/ui_test.sh
OMP_NUM_THREADS=2 python3 tools/duel_check.py
```

상세 근거: [CHECK_RESULT](CHECK_RESULT.md), [UI_TEST](UI_TEST.md), [DUEL_CHECK](DUEL_CHECK.md). 원본 결과는 `out/edge.summary.json`, `out/edge/*.compare.log`, `out/reject.summary.json`, `out/ui.summary.json`, `out/duel.summary.json`에 있습니다.
