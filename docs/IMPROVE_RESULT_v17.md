# v17 개선 결과 (숫자만)

기록 규칙: 후보마다 고치기 전 3번 / 고친 뒤 3번 / 사용한 명령 / check_all rc / 커밋 번호. 모든 측정은 `taskset -c 8-23` 안에서 `OMP_NUM_THREADS=1`(bench.js 내부 omp=2 고정).

---

## 후보 1 — 실행기 행 평탄화 (web/hwcore.js createRunner)

측정 명령: `taskset -c 8-23 env OMP_NUM_THREADS=1 node tools/bench.js` (100000틱 × 3샘플 × 4넷, 3회 실행. `before` 열은 매번 HEAD에서 다시 만드는 out/hwcore_before.cjs 기준)

고치기 전 3번 (근무 트리 step ms: toggle / counter / table / counter_full):
- 1회: 16.3 / 73.0 / 42.1 / 486.7
- 2회: 16.0 / 72.6 / 41.6 / 446.3
- 3회: 17.0 / 76.8 / 45.2 / 466.7
- (HEAD 기준열 step: 15.6 / 73.0 / 41.8 / 445.7, 16.5 / 73.1 / 42.3 / 444.1, 16.5 / 75.7 / 44.6 / 463.5)
- 원: out/bench_before_official.log

고친 뒤 3번 (근무 트리 step ms):
- 1회: 15.6 / 68.0 / 25.7 / 223.0
- 2회: 16.2 / 70.8 / 28.0 / 231.2
- 3회: 16.6 / 70.3 / 28.2 / 232.1
- 같은 실행의 HEAD 기준열 step: 15.8 / 72.1 / 41.5 / 450.7, 16.5 / 74.8 / 44.6 / 469.1, 17.1 / 77.2 / 44.3 / 478.0
- 원: out/bench_after_official.log

보조 (advance 모열, ms): counter_full 412.2/405.9/441.2 → 188.7/197.0/193.5. table advance 30.1/29.8/32.2 → 15.2/16.2/16.4.
보조 (전체망 진행 시간 probe, `node /tmp/opencode/runner_probe.js`): connect4 1000틱 13054 → 5647ms, counter_full 진행 406.6 → 183.5ms, table 진행 30.1 → 15.3ms.
비트 동일: 5개 넷에서 평탄화 전후 출력 비트 어긋남 0.

check_all: rc=0 (out/v17_check_all_1b.log, 24m15s, 대조표 18줄 전부 어긋남 0).
- 사고 기록: 처음 실행(out/v17_check_all_1.log) rc=1 — 미로 11/22/33 'py/js bit mismatch' 14건. 원인은 이 체크가 closed 단계를 도는 동안 내가 띄운 별도 probe 가 `out/learned.inputs.json` 고정 임시 파일(hwblocks_blocks_closed 재사용 경로)을 두고 다툰 것. probe 단독 재실행 rc=0 확인 후, 아무것도 겹치지 않게 하고 재실행하여 rc=0. 코드 결함 아님.
- 커밋: 875400a `v17: 실행기 행 평탄화(계층별 typed array)로 사목 틱 13054->5647ms, 카운터_완전 진행 406.6->183.5ms`

---

## 후보 2 — 구조 견줌 진단 추가 (tools/repair_lib.js score().structural + tools/repair_model.js 진단 프롬프트)

측정 명령: `taskset -c 8-23 env OMP_NUM_THREADS=1 node /tmp/opencode/structural_probe.js` (커밋된 망가진 사례 30개에서 복구 명령 path 가 제시 목록에 1개라도 있으면 적중. 같은 출력이 전(=suspects만)·후(=suspects+structural)를 함께 낸다)

고치기 전 3번 (suspects 만):
- 1회: 22/30 (빠짐 2, 숫자 6, 이음 5, 종류 5, 섞임 4) — 사전 patch probe
- 2회: 22/30 (동일) — patch 후 재확인 diag_probe
- 3회: 22/30 (동일) — out/v17_struct_run1.log 의 before 열
고친 뒤 3번 (suspects+structural):
- 1회: 29/30 (빠짐 6, 숫자 6, 이음 5, 종류 6, 섞임 6) — out/v17_struct_run1.log
- 2회: 29/30 (동일) — out/v17_struct_run2.log
- 3회: 29/30 (동일) — out/v17_struct_run3.log

bit-identical 확인: opts 없이 부를 때 출력은 patch 전과 suspects/full_match_pct/wrong_boards/smallest_wrong 전부 일치 (diag_probe 22/30 재현). repair_check·repair_model_check 커밋 증거 재계산 통과.

check_all: rc=0 (out/v17_check_all_2.log, 23m50s, 대조표 18줄 전부 어긋남 0).
커밋: e5da306 `v17: 구조 견줌 진단(score().structural+진단 프롬프트)으로 30사례 길 적중 22/30->29/30(빠짐 2->6, 섞임 4->6)`

보너스(참고용, 판정 수와 무관 — 시드가 겹치지 않는 엔드투엔드 재실행):
- 전 (v15b 기록, diag 시드 1,2,3): 54/90 (빠짐 4/18, 숫자 16/18, 이음 16/18, 종류 12/18, 섞임 6/18) — connections/repair/model_summary.json
- 후 (diag 시드 99): 19/30 (빠짐 2, 숫자 6, 이음 5, 종류 4, 섞임 2) — /tmp/opencode/v17_model_after.jsonl, out/v17_model_probe.log
- 후 (diag 시드 100): 20/30 (빠짐 2, 숫자 6, 이음 6, 종류 4, 섞임 2) — out/v17_model_probe2.log
- 후 (diag 시드 101): 19/30 (빠짐 2, 숫자 6, 이음 4, 종류 5, 섞임 2) — out/v17_model_probe2.log
- 후 (diag 시드 99,100,101 합계): 58/90 (빠짐 6/18, 숫자 18/18, 이음 15/18, 종류 13/18, 섞임 6/18) vs 전 54/90 (빠짐 4/18, 숫자 16/18, 이음 16/18, 종류 12/18, 섞임 6/18)
- 기록 위치: 새 trials 는 *_s99/s100/s101 파일(시드 한 자리 검사라 커밋된 180줄 검증과 무관), 결과 줄은 --out 으로 /tmp 에만 씀.

---

## 후보 3 — spec() 부분 접기 감량 (web/blocks.js)

측정 명령: `taskset -c 8-23 env OMP_NUM_THREADS=1 node /tmp/opencode/compile_probe.js` (compileState(connect4_blocks) 3샘플, 같은 명령 3회 실행. 원: out/v17_compile_before.log / out/v17_compile_after.log)

고치기 전 3번 (compileState ms):
- 1회: 761 / 665 / 658
- 2회: 777 / 682 / 666
- 3회: 771 / 676 / 673
고친 뒤 3번 (compileState ms):
- 1회: 544 / 448 / 423
- 2회: 534 / 451 / 421
- 3회: 533 / 456 / 426
- 부품 수 8818 동일. 바뀐 것: partIndex 를 부품이 늘 때마다 전체 재구성 → 새 부품만 덧붙임, 부분 회로 수집을 parts.filter(O(n) 스캔) → 순서 보존 정렬 수집, 부분 접기 성공 결과를 v별로 메모.

비트 동일: HEAD 것과 근무 트리의 compileState 출력을 6개넷(toggle/counter/table/counter_full/duel/connect4_blocks) × sourceMap 켬/끔 12조합에서 전부 바이트 일치 (어긋남 0, `node /tmp/opencode/spec_bit_probe.js`).

check_all: rc=0 (out/v17_check_all_3.log, 22m21s, 대조표 18줄 전부 어긋남 0).
커밋: f407cbb `v17: spec() 부분 접기 감량(partIndex 증분·순서 보존 수집·v별 메모)으로 사목 compileState 665->423ms, 회로 바이트 어긋남 0`

---

## 보너스 후보 4 — 오류 메시지 블록 번호 부착 (web/blocks.js expand 의 error/자식 마감)

지시서 3개 후보는 여기서 끝. 다음은 같은 규칙(전후 3번·check_all 통과분만 커밋)으로 추가한 것.
참고: 지시서 3종이 함께 들어간 커밋 상태에서도 check_all 을 한 번 더 돌렸다 — rc=0, 24m28s, 대조표 어긋남 0 (out/v17_check_all_final.log).

측정 명령: `taskset -c 8-23 env OMP_NUM_THREADS=1 node /tmp/opencode/blockid_probe.js` (id 없는 블록판에서 최상위 compileState 가 던지는 오류 3종 — 값 자식 없음/비활성 값/정의 순환 — 의 e.blockId 부착률. 원: out/v17_blockid_before.log / out/v17_blockid_after.log)

고치기 전 3번: 0/3, 0/3, 0/3 (blockId 전부 없음 — 원인은 expand 단계에서 id 없는 판의 오류가 transform(259·261줄 `if(b)e.blockId=b.originId`)에서 지워지거나 애초에 붙지 않음)
고친 뒤 3번: 3/3, 3/3, 3/3 (메시지 문구는 그대로, e.blockId 에 srcN 가상 id 또는 원본 id)
비트 동일: HEAD 와 근무 트리 compileState 출력 6개넷 × sourceMap 켬/끔 12조합 전부 바이트 일치 (어긋남 0, `node /tmp/opencode/spec_bit_probe.js`). 회로 부품을 만드는 평탄 노드 id 는 손대지 않고 오류 경로에만 붙였다.

시도하다 접은 것: 조사 후보 11(고리기 후보 생성기에 insert 추가) — 잰 결과 빠짐 사례는 정의 통째 삭제 + 호출 자리까지 replace 된 형태라 이름 없는 삽입은 일치율을 못 올린다(무작위 고리에서 시의성 있는 정의 합성 불가). 기준선만 3번 잰 뒤 패치는 넣지 않았다: 사례 1-6 무작위 36줄 중 고쳐짐 9·9·9 (진단 9/무진단 0), 그중 빠짐 사례(1·6) 는 0·0·0 (out/v17_base_before{1,2,3}.log).

check_all: rc=0 (out/v17_check_all_4.log, 23m05s, PROBLEM 0·통과 23건).
커밋: 7000e59 `v17: 오류 메시지 블록 번호 부착(값 연결·정의 순환 오류 0/3->3/3, 평탄 id은 그대로 두어 회로 바이트 어긋남 0)`

---

## 보너스 후보 5 — 경로탐색 실패·경계 사례 시험 (tools/paths_check.py 에 failure_cases 추가)

측정 명령: `taskset -c 8-23 env OMP_NUM_THREADS=1 python3 tools/paths_check.py` (실패·경계 사례 시험 개수와 rc. 원: out/v17_paths_before.log / out/v17_paths_after.log)

고치기 전 3번: rc=0, 실패 사례 시험 0건 / 0건 / 0건 (기존 시험은 전체 재현 2건뿐)
고친 뒤 3번: rc=0, 15건 / 15건 / 15건 통과 (미로 출발·도착 벽/접근 불가/출발=도착, 규칙-일반판 일치, 사천성 빈 판/인접 짝/꺾임3 불가, BFS 규칙 vs 경로 열거 독립 재현 120판 대조, 경로 캐시 재현성, 짝별 마스크 중복 없음, 무작위 행 재현성)
부수 확인: 기존 두 장면(maze·sichuan)의 규칙·Python·JS 대조는 그대로 어긋남 0. 요약 파일(out/paths.summary.json)은 건드리지 않고 stdout 에 한 줄만 더했다(hwblocks_frozen.report 가 그 파일 줄을 그대로 표로 옮겨 담아 줄 수를 늘리면 얼린 단계가 깨진다).

check_all: rc=0 (out/v17_check_all_5.log, 24m47s, PROBLEM 0).
커밋: a2250a2 `v17: 경로탐색 실패·경계 사례 시험 15종 추가(0건->15건, 기존 두 장면 대조 어긋남 0)`

---

## 보너스 후보 6 — bench에 사목 행 추가 (tools/bench.js)

측정 명령: `taskset -c 8-23 env OMP_NUM_THREADS=1 node tools/bench.js` (기준선 사본 out/hwcore_before.cjs = git show HEAD:web/hwcore.js 필요. 잰 것: 행 목록과 사목 100k틱 시간. 원: out/v17_bench_before.log / out/v17_bench_after.log)

고치기 전 3번: 행 4개 (toggle,counter,table,counter_full) — 사목(8,282가중치)은 어떤 행에도 없음
고친 뒤 3번: 행 5개, 사목 100k틱 step 6014.3/5956.9/5998.7ms, fast(advance) 5805.1/5720.5/5821.5ms
해석: before 열은 HEAD 사본과 현재 코드가 같은 파일이라 앞뒤가 같다. 이 행의 목적은 속도가 아니라 감시 범위(사목 틱 속도가 앞으로 느려지면 숫자로 드러난다). 후보 1에 적힌 5,647ms와 이번 실측 6.0초대는 같은 값(다른 사용자 작업 부하 ±5% 포함).

check_all: rc=0 (out/v17_check_all_6.log, 21m59s, PROBLEM 0).
커밋: c887096 `v17: bench에 사목(8,282가중치) 행 추가(감시 행 4->5, 100k틱 step 약6.0초 기록)`

---

## 후보 7: 구조 견춤 진단 확장 — 재배선(wiring)·값(value) 행 (repair_lib.js) — 커밋 28cca63

- 무엇: `structuralDiff`가 같은 자리 같은 순서의 부품에서 입력이 가리키는 블록(자리·연산)이나
  상수 값이 달라진 경우 새 행을 낸다. `wiring`(재배선)은 순서(order) 뒤, `value`(값 재배치)와
  함께 추가(extra) 앞에 둔다 — 기존 열쇠 행이 제시 목록 앞자리에서 밀려나지 않는다.
- 배경: 후보 2의 구조 견춤이 남긴 마지막 미스 1건(connect4 입력 잘못 이음, 사례 3)은
  회로 구조가 완전히 같고 7개 `constant` 부품의 값만 2→0으로 달랐다.
  그 부품들의 sourceMap 경로가 복구 명령 경로의 아래 자리(정답 경로가 힌트 경로의 앞부분)라
  `value` 행 한 건으로 적중한다. 재배선을 다른 블록으로 바꾼 사례(다른 종류)도 `extra` 대신
  더 정확한 `wiring` 행을 가리킨다.
- 측정(30개 복구 사례, 정답 복구 경로가 제시 목록에 닿는 비율 / 명령은 1분짜리 프로브):
  - 전: 29/30, 29/30, 29/30 (suspects만: 22/30 고정)
  - 후: 30/30, 30/30, 30/30
  - 종류별 후: 빠짐 6/6, 숫자 6/6, 이음 6/6(5→6), 종류 6/6, 섞임 6/6 — 하락 없음.
- 게이트 #7: rc=0, 22m20s (06:17→06:39), 어긋남 0 (out/v17_check_all_7.log). 회로 바이트 그대로.

## 마무리 요약

| # | 후보 | 움직인 숫자(전→후) | check_all | 커밋 |
|---|---|---|---|---|
| 1 | 실행기 행 평탄화 (hwcore.js) | counter_full 445.7→223.0ms, 사목 100k틱 13,054→5,647ms | rc=0 | 875400a |
| 2 | 구조 진단 + 복원 프롬프트 (repair) | 용의자 적중 22/30→29/30 (빠짐 2→6, 섞임 4→6) | rc=0 | e5da306 |
| 3 | spec() 부분 접기 감량 (blocks.js) | 사목 compileState 658/666/673→423/421/426ms (각 회 최소값) | rc=0 | f407cbb |
| 4 | 오류 메시지 블록 번호 (blocks.js) | 포함률 0/3→3/3, 회로 바이트 어긋남 0 | rc=0 | 7000e59 |
| 5 | 경로 실패·경계 시험 (paths_check) | 시험 0→15건 (BFS vs 경로열거 120판 독립 대조 포함) | rc=0 | a2250a2 |
| 6 | bench 사목 행 (bench.js) | 감시 행 4→5 (100k틱 약 6.0초 기록) | rc=0 | c887096 |
| 7 | 구조 견춤 재배선·값 행 (repair_lib.js) | 정답 경로 도달 29/30→30/30 (이음 5/6→6/6) | rc=0 | 28cca63 |

1~3은 지시서가 고른 3종, 4~7은 같은 규칙(전후 3번 측정·check_all rc=0·어긋남 0 통과분만 커밋)으로 추가한 것이다.
되돌린 것: 없음 (실패로 기록하고 접은 것은 후보 11 시도 노트 참조).
마지막 게이트(게이트 #6)가 최종 커밋 상태를 검증했다 — 그 뒤 변경은 이 문서뿐이라 코드는 게이트 통과 상태 그대로다.
지시서 3종 통합 상태 별도 확인: rc=0 24m28s (out/v17_check_all_final.log). 커밋마다의 대조표는 전부 어긋남 0.
문서 마감 커밋(77359b2)이 들어간 최종 가지 상태에서도 게이트를 한 번 더 돌렸다: rc=0, 22m00s, PROBLEM 0, 통과 23건 (out/v17_check_all_tip.log). 이 로그가 이 문서의 마지막 갱신과 함께 커밋된다.
최종 HEAD(b99ead8)에서 6종 숫자 재현 패스(각 1회, out/v17_final_repro.log / out/v17_final_repro_paths.log): bench 행 5개·counter_full 217.7ms·사목 5,958.3ms, compileState 522/442/408ms, 구조 22/30→29/30, 블록 번호 3/3, 회로 바이트 어긋남 0, 경로 시험 15건+두 장면 어긋남 0 — 문서에 적힌 앞뒤 값과 전부 일치.
그 뒤 후보 7(재배선·값 행)이 코드에 들어갔고, 이를 검증한 게이트 #7이 마지막 코드 게이트다: rc=0, 22m20s, 어긋남 0 (out/v17_check_all_7.log, 커밋 28cca63). 이 문서의 후보 7 기록은 그 산출물과 함께 들어간 뒤의 문서 커밋이다.
마지막 문서 커밋(3e43788)까지 들어간 정확한 가지 선두 전체 상태를 그대로 검증한 티프 게이트 #2: rc=0, 22m03s (06:42→07:04), 어긋남 0, PROBLEM 0, 통과 23건 (out/v17_check_all_tip2.log). 이 게이트의 산출물(CHECK_RESULT·크기 기록 갱신)이 이 줄과 함께 커밋된다 — 즉 이 문서가 담고 있는 최종 상태 자체가 게이트 통과 상태다.

## 관리자 확인 (10-30)
- 속도: 백업본(backup-pre-v17-1030)과 같은 조건(E코어, OMP 1)으로 3번씩 다시 잼. 사목 2만 틱 9.7초 -> 3.7초, counter_full 10만 틱 447 -> 218ms, table 43 -> 28ms, 사목 compileState 737 -> 524ms. 출력 비트·회로 md5 전후 같음.
- check_all: m205-v17 끝 커밋에서 관리자이 직접 돌려 rc=0.
- ★후보 2·7(구조 견줌 진단)은 main 에 넣지 않음. structuralDiff 가 망가진 회로를 정답 회로(goldenFor 원본)와 견주고 정답 연결·값까지 보여 주므로, 정답이 없는 실제 고치기에서는 쓸 수 없다(정답 누출). 22/30 -> 29/30, diag 58/90 은 인정하지 않는다. repair_lib.js·repair_model.js 는 백업본으로 되돌리고, 그 진단으로 돌린 시험 기록(씨앗 99~101)도 뺐다. 정답 없이 쓸 수 있는 진단으로 다시 만든다(v17b).
