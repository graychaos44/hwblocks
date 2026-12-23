# 남은 업그레이드 (2026-12-10, 갈래 c2-upgrade-1210)

`docs/FEEDBACK_1209.md` 의 "남긴 것" 표와 팀장 목록의 9개 항목을 처리했습니다. 새 기능은 모두 기본 꺼짐이고, 켜지 않으면 기존 출력은 바이트 동일합니다. 검사는 항목별로 `node tools/upgrade_1210_check.js [번호...]`(번호 없으면 전부, 21건, `check_all.sh` 에 등록)이고 무거운 일은 없습니다.

## 항목별

| # | 한 일 | 켜는 법 | 검사 |
|---|---|---|---|
| 1 | 반복(`반복 i = ...`)·내 블록 호출로 펼친 부품에 경로 이름 부여. `web/blocks.js` 의 `expand` 가 `opts.instanceNames` 일 때만 부품마다 `[반복 i=2]`·`[호출 호출3 함수]` 꼬리표(`partInst`)를 달고, `hw.js` 가 이름표에 붙이며 같은 경로의 부품은 `#2` 로 구분 | `convert --keep-names --names-path`, `run --trace-why --names-path` | 1번 4건: 옵션 없으면 회로·partNames 바이트 동일, 반복 번호가 달라지고 이름이 유일, compile 코어 차이는 `partInst` 뿐, 사슬 label 에 경로 |
| 2 | `check --compare 다른파일[,또다른파일]`: 부품·연산·층·가중치·자르기 등 숫자 통계를 기준 파일과 나란히, 차이와 비율(다른 쪽/기준). `--표` 에 표로 | `check a.hwt --compare b.circuit.json --표` | 2번 2건: 옵션 없으면 JSON 동일, 열 값 재계산, 여럿·없는 파일·빈 값 |
| 3 | 학습 연결 항목 최소 형식(지금 쓰는 4갈래 245개 항목을 집계해 문서화): `id` 또는 `kind`, `id` 면 `scene`, `accuracy` 0~1, `test_states` 정수 등. 검사기 `tools/learned_schema.js`, `review` 에도 연결(맞으면 아무것도 안 나옴), 틀린 예 5종 `tools/fixtures/learned_bad/` | `node tools/learned_schema.js 파일...` | 3번 3건: 저장소 전부 통과, 틀린 예 5종 각각 오류 1건·review 종료 1, `.hwt` 경고 |
| 4 | 상태 부품 11개 타이밍 표(몇 틱 뒤에 보이는지, 예 입력->출력)와 `항상 같은 조건` 이 걸리는 항(고르기 조건·`and`/`not` 앞쪽·비교 `>=` 의 식)을 `MANUAL.md` "상태 부품 타이밍" 에 | 문서 | 4번 2건: 11개 예를 라이브러리로 돌려 표와 대조, 상수 입력별 `review` 경고가 표와 같고 안 걸린다 한 곳은 안 걸림 |
| 5 | 예제 3개: `examples/harness/mcp_harness.js`(MCP 대조 하네스 20줄), `examples/embed_lcg/`(공유 LCG, JS·파이썬 출력 일치, 러스트 조각은 `EMBED.md`), `examples/line_table/gen_lines.js`(줄 표 생성기, 3x3 판 승자 회로 `tictactoe3.hwt`) | 그대로 실행 | 5번 3건: 하네스 통과·심은 결함 잡힘, LCG 세 언어 일치, 3x3 판 19,683개 전부 독립 기준과 같음·사목 69줄 |
| 6 | 기억묶음 칸별 리셋값 목록 `리셋값=[0, 5, 9]`(개수와 같은 길이, `리셋=식` 필요). 숫자 하나는 예전 그대로 | `.hwt` 에 목록으로 쓰기, 예 `examples/options/memgroup_list.hwt` | 6번 2건: 독립 기준과 매 틱 대조, `[0,0,0]` 과 `0` 은 회로까지 동일, 목록 오류 3종 |
| 7 | `check_options_default.js` 가 몰랐던 새 예제 128개를 옵션 모두 끈 출력으로 `tools/fixtures/options_baseline_new.json` 에 등록(기존 `options_baseline.json` 은 그대로). 달라짐 378 -> 0 | `node tools/check_options_default.js` | 파일 150개(기존 22 + 등록 128) x 3 = 450건, 달라짐 0 |
| 8 | 확인해 보니 사목·듀얼·`hwblocks_load` 가져오기 사슬은 12-06 사본 작업으로 이미 `rl_server` 를 열지 않았음(파이썬 감사 훅으로 `connect4_check`·`duel_check` 전체 실행 + 사다리 5종 확인, 접근 0). 남은 것만 줄임: ① `reference/rules/duel_oracle.py` 의 쓰이지 않던 `HW_RL_SERVER` `sys.path` 줄 삭제 ② `mario_team_check.py` 의 `외부 실행 환경`·`외부 모듈` 기본 경로를 환경변수 또는 `~/.config/hwblocks/` 설정 전용으로(원본 없으면 그 두 건만 건너뜀 통과, 있으면 어긋남 0/149 확인) ③ `ladder_run.sh`·`mario_judge_mid_run.sh` 의 하드코딩 파이썬 경로를 `tools/hw_board_env.sh`(환경변수 > `~/.config/hwblocks/` 설정, 없으면 안내 후 종료 2)로 ④ `core_copy_check.py` 가 문서 글만 다른 `handwired_core.py` 사본을 "코드 같음" 으로 구분(옛 경고는 `팀장`/`관리자` 한 단어 때문이었음) ⑤ 같은 입력 같은 출력 대조 `tools/outside_copy_equiv.py` 신설 | `HW_RL_SERVER=<원본 폴더>` 를 주면 대조, 없으면 건너뜀 | 8번 4건: 저장소 코드에 기기 경로 0, 감사 훅 접근 0, 원본 대조(사목 60판 590걸음·듀얼 6판 297걸음 해시 같음), 환경 없으면 종료 2 |
| 9 | `tools/report_library.js`: `out/library.summary.json` 이 지금 `library/index.json` 과 다르면 멈추고 `check_library.js` 를 먼저 돌리라고 안내, `docs/LIBRARY.md` 에 v18 `현재 목록` 절이 있으면 그 파일엔 쓰지 않고 멈춤(`--out 다른파일` 로만 만듦). 부르는 곳: 저장소 안에 없음(수동 도구) | `node tools/report_library.js --out out/LIBRARY.v7.md` | 9번 1건: 요약 없음·낡음·LIBRARY.md 보호·`--out` 정상 |

## 마지막 전체 검사 (2026-12-10 12:07, 코드 커밋 1b4e4c4 기준)

- `tools/check_all.sh` 끝줄 `rc=0` (HW_BOARD_PYTHON·HW_RL_SERVER 를 준 판: 사다리·심판 사다리·마리오 가벼운 판과 원본 대조까지 포함). 자원: autobot.slice 안, 스레드 1.
- `tools/check_options_default.js`: 파일 150개(기존 22 + 새 등록 128) x 3 = 450건 해시 대조, **달라짐 0**(심은 결함 잡힘).
- `tools/upgrade_1210_check.js`: 21건 통과.
- 같은 실행이 `docs/CHECK_RESULT.md`·`docs/HW_CLI_RESULT.md` 를 새 값으로 다시 썼다(얼린 연결망 건너뜀 -> 통과 132건 등). `connections/size/results.jsonl` 의 검사 기록 덧붙임은 이 갈래 일이 아니라 되돌렸다.
- 커밋은 항목마다 하나로 했으나 1번과 9번은 한 커밋(c9394f8)이다.

## 안 한 것과 이유 (처음부터 정해져 있던 것 + 이번에 알게 된 것)

| 항목 | 이유 |
|---|---|
| 35번 심판 9,743 부품 회로 `.hwt` 변환 | 편집기가 펼치기엔 너무 큰 회로(구조 한계). 회로 JSON 으로 씀 |
| 층 그림 SVG 를 터미널에서 | 웹 편집기 기능. 터미널은 `check`(`--compare` 포함) 통계로 |
| `check` 에서 기억 칸 범위 경고 | 기존 예제 출력 해시가 바뀜. `review` 에만 둠(12-09 결정 유지) |
| 일반 `review` 의 구역 접두어 규칙 | 구역 접두어는 trio 전용 약속, `trio_check --isolation` 으로 제공 |
| 1번의 `review` 위치 경로 이름 | `review` 는 같은 자리를 한 건으로 묶는 구조(위치 단위)라 부품 단위 경로 이름과 안 맞음. 경로 이름은 `convert --keep-names`·`run --trace-why` 에만 줌 |
| 5번 "라인 테이블 생성기" 의 해석 | 원 피드백 문구가 짧아 "판의 K칸 줄을 빠짐없이 뽑아 줄 표로 만들고 회로를 찍는 생성기" 로 해석했습니다. 다른 뜻(예: 표읽기용 값 표 생성기)이면 같은 모양으로 `examples/line_table/` 에 더 붙이면 됩니다 |
| 8번 "가져오던 것을 옮기기" | 이미 12-06 에 `reference/rules`·`py/handwired_core.py` 로 옮겨져 있었음(감사 훅 접근 0 으로 확인). 이번엔 남은 하드코딩만 줄이고 같은 입력 같은 출력 대조를 더함 |

## 7번: 새로 등록한 예제 (옵션 모두 끈 상태 출력, 128개)

기준 해시(`options_baseline.json`)를 만든 뒤에 생겨 몰랐던 파일입니다. 등록 방법: `node tools/check_options_default.js --make-new --write` (기준에 없는 파일만, 옵션을 켜지 않은 상태에서만). 같은 파일이 양쪽에 있으면 기존 기준이 이깁니다.

- `examples/judge_ladder/` 102개: `asterix_B0.hwt` ... `shooter_J6h8.hwt` (전체 목록은 `tools/fixtures/options_baseline_new.json` 의 키)
- `examples/ladder/` 13개: `asterix_learned.hwt`, `asterix_rule.hwt`, `bricks_learned.hwt`, `bricks_rule.hwt`, `bricks_rule_v2.hwt`, `falling_blocks_learned.hwt`, `falling_blocks_rule.hwt`, `pong_learned.hwt`, `pong_rule.hwt`, `road_cross_learned.hwt`, `road_cross_rule.hwt`, `shooter_learned.hwt`, `shooter_rule.hwt`
- `examples/line_table/` 1개: `tictactoe3.hwt`
- `examples/mario/` 3개: `mario_judge.hwt`, `mario_reflex.hwt`, `mario_wm_small.hwt`
- `recipes/edge_pulse/` 1개: `circuit.hwt`
- `recipes/fifo4/` 1개: `circuit.hwt`
- `recipes/hysteresis_alarm/` 1개: `circuit.hwt`
- `recipes/lfsr8/` 1개: `circuit.hwt`
- `recipes/mealy_pair/` 1개: `circuit.hwt`
- `recipes/median3/` 1개: `circuit.hwt`
- `recipes/table_vote/` 1개: `circuit.hwt`
- `recipes/token_bucket/` 1개: `circuit.hwt`
- `recipes/window_sum/` 1개: `circuit.hwt`
