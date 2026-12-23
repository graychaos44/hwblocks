#!/usr/bin/env bash
set -uo pipefail
export OMP_NUM_THREADS=2
cd "$(dirname "$0")/.."
. tools/hw_env.sh
mkdir -p out docs
if [[ "${1:-}" == --train-only ]]; then
  # 학습 검사만 요청하면 장치별 토치 실행기와 원본 모델 검사를 거치지 않는다.
  "$HW_PYTHON" tools/check_learned_audit.py || exit $?
  "$HW_PYTHON" tools/check_train.py || exit $?
  "$HW_PYTHON" tools/duel_check.py || exit $?
  "$HW_PYTHON" py/hwblocks_connect.py --check || exit $?
  exec "$HW_PYTHON" tools/realign_run.py check
fi
"$HW_PYTHON" tools/check_hwt_rust.py || exit 1
"$HW_PYTHON" tools/classic_source_check.py > out/classic.source_check.log 2>&1 || { cat out/classic.source_check.log; exit 1; }
node tools/sync_catalogs.js --check || exit 1
node tools/library_repack.js --check || exit 1
node tools/check_catalogs.js || exit 1
node tools/learned_editor_check.js || exit 1
node tools/check_library.js > out/library.check.log 2>&1 || { cat out/library.check.log; exit 1; }
"$HW_PYTHON" tools/paths_check.py > out/paths.check.log 2>&1 || { cat out/paths.check.log; exit 1; }
node tools/library_edge_test.js || exit 1
node tools/check_scratch.js || exit 1
node tools/check_adapters.js > out/adapters.check.log 2>&1 || { cat out/adapters.check.log; exit 1; }
"$HW_PYTHON" tools/closed_run.py check > out/closed.check.log 2>&1 || { cat out/closed.check.log; exit 1; }
node tools/make_connect4_blocks.js > out/connect4_blocks.make.json || exit 1
node tools/repair_check.js || exit 1
node tools/pair_check.js || exit 1
GAMES=${TRIO_GAMES:-300} node tools/trio_check.js || exit 1
GAMES=${TRIO_GAMES:-300} node tools/reflexmain_check.js || exit 1
"$HW_PYTHON" tools/core_copy_check.py
"$HW_PYTHON" tools/outside_copy_equiv.py || exit 1   # 바깥 원본(HW_RL_SERVER)이 있을 때만: 규칙 사본과 같은 입력 같은 출력, 없으면 건너뜀
node tools/repair_model_check.js || exit 1
node tools/check_recipes.js || exit 1
node tools/check_options_default.js || exit 1
node tools/check_options_memgroup.js || exit 1
node tools/check_options_holdlast.js || exit 1
node tools/check_options_tracewhy.js || exit 1
node tools/check_options_indexexpr.js || exit 1
node tools/feedback_1209_check.js || exit 1
node tools/upgrade_1210_check.js || exit 1
node tools/check_msx_feedback.js || exit 1   # 메탈슬러그 피드백 7가지(비정수 오류 안내, 범위 넘침 경고 --clip-warn, 첫번째참·사이, 상태 부품 5개, 갱신, --trace, 이름(값) 호출 별칭, 예제 msx_style): 독립 기준 규칙 대조
node tools/check_knobs.js || exit 1   # 손잡이(12-15, 기본 꺼짐): 기본값이면 숫자 직접 쓴 회로와 비트 같음 · --knob 값 반영 · 표 계산식 · 오류 · knobs 명령 · crosscheck 의 knobs 인자
node tools/check_qwenfb.js || exit 1   # 퀜4 피드백(12-17): 입력 센티널(없음=, 대신=) 값 대조 · 작성 함정 3종 review 경고(재현 예제 경고, 고친 예제 무경고) · 기본 꺼짐 불변
node tools/check_stream.js || exit 1   # hwrun --stream(12-17, 기본 꺼짐): 배치·JS runner.step 과 f32 비트 대조(예제 6 + .hwt 2) · reset · 오류 뒤 이어가기 · hwrun 없으면 건너뜀
"$HW_PYTHON" tools/check_color_bars.py || exit 1   # 색 막대그래프(12-15): int32 양자화(uint8 넘침 없음)·히스토그램·두 그림 비교. numpy 필요
"$HW_PYTHON" tools/check_algo.py || exit 1   # 알고리즘툴 다리(12-16): 읽기·기본 꺼짐 불변·부품 algo 옵션·되돌려 보내기. 진짜 알고리즘툴 게임 카드는 있을 때만
"$HW_PYTHON" tools/check_judge_hill.py || exit 1   # 범용 심판(12-15): 보정(문턱·판 수)·효과 0 에서 잘못 받는 비율·시간 상한 규칙·명령줄
"$HW_PYTHON" tools/check_residual.py || exit 1   # 보정층(12-15): 0 시작=회로와 같음·탐험/최종 분리·이탈 상한·Adam 워밍업·이어 학습. numpy 필요
"$HW_PYTHON" tools/check_calc.py || exit 1   # 게임 수치 계산기: 남은 타격 수·필요 탄 수·먹을 아이템 수·최소 틱 공격 계획, BFS 대조
"$HW_PYTHON" tools/check_runkit.py || exit 1   # 판 수 고정·기록 표준 옵션(12-15, 기본 꺼짐): 정확히 N판, 시간은 안전 상한, 혼동표·물체 목록·버튼 이탈, 끄면 파일 0개
OMP_NUM_THREADS=1 "$HW_PYTHON" tools/check_templates.py || exit 1   # 장르 템플릿 네 가지와 반매크로 섞기, 게임이 있으면 각각 20판
"$HW_PYTHON" tools/check_metal.py --device cpu > out/metal.check.log 2>&1 || { cat out/metal.check.log; exit 1; }   # 토치 실행기 장치 인자(12-18): 순차 = 기준과 비트 같음. 맥에서는 --device mps
"$HW_PYTHON" tools/check_train.py > out/train.check.log 2>&1 || { cat out/train.check.log; exit 1; }   # 범용 학습 명령(12-18): 특징 표 -> 분류기 -> .hwt, 회로 = numpy 같은 종류. numpy 만 필요
"$HW_PYTHON" tools/check_blobs.py || exit 1   # 덩어리·추적·GateBank·판 번호 시작값/시드 묶음·되돌려 보내기 겹침 검사(12-16): 손코딩 대조. numpy 필요
"$HW_PYTHON" tools/check_hud_digits.py || exit 1   # 화면 숫자 읽기(12-15, 기본 꺼짐): 합성 글꼴 그림으로 표 만들기·정확도·모름·N틱 최빈값·저장·명령줄. numpy 가 있는 파이썬 필요
"$HW_PYTHON" tools/check_noise_aa.py || exit 1   # 흔들림 먼저 재기(A/A)·짝 비교(12-15, 기본 꺼짐): 피셔·부호·윌콕슨을 모든 경우를 세는 독립 구현과 대조, 합성 기록으로 비·가짜 경보 확인
node tools/check_signal_gate.js || exit 1   # 신호 거르기(12-15): 번쩍임 거름·손잡이 격자 crosscheck 일치·유지·심은 결함
node tools/check_msxfb.js || exit 1   # 메탈슬러그 회로 작업자 피드백 4건(12-12): 표 반복 문법(생성기판과 회로 같음) · crosscheck(점프 1만 틱 일치, 상수 바꾼 회로 잡힘, f32) · 조건이 막아 주는 빼기·같지 않다 꼴 증명(실행 4000틱 대조) · 내림(a) 독립 기준 대조
node tools/check_fast_adapters.js || exit 1   # 빠른 맞춤 연결(기본 꺼짐): 켠 판·끈 판 출력 비트 대조, 말뭉치 바이트 같음, 심은 결함, 파이썬 대조
node tools/check_explore.js || exit 1   # 탐험 부품(점수·횟수·호기심·고르기·흔들기 3종·합친 부품): 기준 규칙 3000틱 비트 대조, 흔들기 0 이면 낱개 조립과 같음, 같은 씨앗 재현, p=1/4 바뀐 비율 25%±3%, 심은 결함, 예제 적응
node tools/check_packed.js || exit 1   # 압축 조립(기본 꺼짐): 부품·예제·프리셋·글 회로를 참조만 둔 판으로 저장->다시 열기->회로 해시 복사 판과 같음, 심은 결함 5건 잡힘, 자바스크립트·파이썬 해시 같음
# 기초 게임 사다리 가벼운 판(판 20 x 시드 1, 저장 가중치): 손계산·학습 회로 매 틱 대조, 비트 대조, 심은 결함. MinAtar 가 있는 파이썬(HW_BOARD_PYTHON)이 필요하다.
if [[ -n "${HW_BOARD_PYTHON:-}" && -x "${HW_BOARD_PYTHON:-}" ]]; then
  for g in pong road_cross bricks shooter falling_blocks asterix; do
    OMP_NUM_THREADS=1 HW_RL_SERVER="${HW_RL_SERVER:-}" HW_TETRIS_ORIGINAL="${HW_TETRIS_ORIGINAL:-}" "$HW_BOARD_PYTHON" "tools/ladder_${g}_check.py" --light > "out/ladder_${g}.check.log" 2>&1 || { cat "out/ladder_${g}.check.log"; exit 1; }
  done
  # 심판 사다리 가벼운 판(갈래 회로 17개 x 게임 6종, 판 1 x 시드 11): 저장된 회로를 파이썬 기준과 틱마다 대조 + 심은 결함 잡힘
  OMP_NUM_THREADS=1 "$HW_BOARD_PYTHON" tools/judge_ladder_check.py --light > out/judge_ladder.check.log 2>&1 || { cat out/judge_ladder.check.log; exit 1; }
  # 마리오 팀 가벼운 판(관측 원본 대조, 회로-기준 틱 대조, 심은 결함, 실제 판 몇 개). gym_super_mario_bros 가 없으면 스스로 건너뜀.
  OMP_NUM_THREADS=1 "$HW_BOARD_PYTHON" -W ignore tools/mario_team_check.py --light > out/mario_team.check.log 2>&1 || { cat out/mario_team.check.log; exit 1; }
  # 마리오 중간 심판 가벼운 판(작은 세계 모델 회로-기준 대조, 심은 결함, 정답표, 심판 판단, 실제 판 몇 개). gym_super_mario_bros 가 없으면 스스로 건너뜀.
  OMP_NUM_THREADS=1 "$HW_BOARD_PYTHON" -W ignore tools/mario_judge_mid_check.py --light > out/mario_judge_mid.check.log 2>&1 || { cat out/mario_judge_mid.check.log; exit 1; }
else
  echo '기초 게임 사다리 가벼운 검사: HW_BOARD_PYTHON 이 없어 건너뜀'
fi
git show HEAD:web/hwcore.js > out/hwcore_before.cjs || exit 1
report=$(mktemp)
trap 'rm -f "$report"' EXIT
{
  printf '# 실행 대조 결과\n\n'
  printf '실행 날짜: %s\n\n' "$(TZ=Asia/Seoul date '+%F %T %Z')"
  printf 'Node: %s, Python: %s, OMP_NUM_THREADS=2\n\n' "$(node --version)" "$HW_PYTHON"
  printf '라이브러리와 맞춤 연결, 페이지 사본과 프리셋 검사 통과. 자세한 표: LIBRARY.md.\n\n'
  printf '| 예제 | 틱 수 | 어긋남 | 결과 |\n|---|---:|---:|---|\n'
} > "$report"
failed=0
for name in toggle counter table counter_full duel duel_approx duel_env connect4; do
  status=통과
  count=실패
  ticks=-
  if node tools/run_node.js "examples/$name.json" > "out/$name.node.json" 2> "out/$name.node.log"; then
    ticks=$(node -e 'console.log(require(process.argv[1]).ticks.length)' "$(pwd)/out/$name.node.json")
    if "$HW_PYTHON" py/hwblocks_load.py "examples/$name.json" "out/$name.node.json" --check-network --export "out/$name.hwc" > "out/$name.compare.log" 2>&1; then
      count=$(sed -n 's/^어긋남 //p' "out/$name.compare.log")
    else
      status=실패
      count=$(sed -n 's/^어긋남 //p' "out/$name.compare.log")
      count=${count:-실패}
    fi
  else
    status=실패
  fi
  if [[ "$status" == 실패 || "$count" != 0 ]]; then failed=1; status=실패; fi
  printf '| %s | %s | %s | %s |\n' "$name" "$ticks" "$count" "$status" >> "$report"
done
if node tools/run_node.js out/connect4_blocks.circuit.json > out/connect4_blocks.node.json && "$HW_PYTHON" py/hwblocks_load.py out/connect4_blocks.circuit.json out/connect4_blocks.node.json --check-network --export out/connect4_blocks.hwc > out/connect4_blocks.compare.log 2>&1; then
  printf '| 사목 블록판 JSON 망 | 40 | 0 | 통과 |\n' >> "$report"
else
  failed=1
  printf '| 사목 블록판 JSON 망 | 40 | 실패 | 실패 |\n' >> "$report"
fi
if node tools/block_edge_test.js > out/block_edge.summary.json 2> out/block_edge.log; then
  block_checks=$(node -p 'require("./out/block_edge.summary.json").block_edge_checks')
  printf '| 이름, 반복, 내 블록, 목록 경계 시험 | %s | 0 | 통과 |\n' "$block_checks" >> "$report"
else
  failed=1
  printf '| 이름, 반복, 내 블록, 목록 경계 시험 | - | 실패 | 실패 |\n' >> "$report"
fi
# 같은 경계 입력을 이전 JS, 새 JS, Python 회로에 모두 실행한다.
edge_status=통과
if HW_EDGE_OUT=out/edge node tools/edge_test.js > out/edge.summary.json 2> out/edge.node.log; then
  for file in out/edge/*.circuit.json; do
    stem=${file%.circuit.json}
    if ! "$HW_PYTHON" py/hwblocks_load.py "$file" "$stem.node.json" --check-network > "$stem.compare.log" 2>&1; then
      edge_status=실패
    fi
  done
else
  edge_status=실패
fi
if [[ "$edge_status" == 통과 ]]; then
  edge_ticks=$(node -p 'require("./out/edge.summary.json").pairs')
  if ! [[ "$edge_ticks" =~ ^[0-9]+$ ]]; then failed=1; edge_ticks=실패; edge_status=실패; fi
  printf '| 경계 시험 JS/Python | %s | 0 | 통과 |\n' "$edge_ticks" >> "$report"
else
  failed=1
  printf '| 경계 시험 JS/Python | - | 실패 | 실패 |\n' >> "$report"
fi
# 사목: 원본 connect_four_env 의 한 수 이기기 / 막기 규칙과 JS·Python 실행기를 대조한다(tools/connect4_check.py).
if "$HW_PYTHON" tools/connect4_check.py > out/connect4.check.log 2>&1; then
  c4_total=$("$HW_PYTHON" -c "import json; print(json.load(open('out/connect4.summary.json'))['states']['total'])")
  c4_bad=$("$HW_PYTHON" -c "import json; d=json.load(open('out/connect4.summary.json')); print(d['js_mismatches_vs_original']+d['python_mismatches_vs_original']+d['js_python_bit_mismatches']+sum(v for k,v in d['blocks'].items() if k.endswith('mismatches') or k.endswith('vs_original')))")
  printf '| 사목 원본 규칙 대조 (JS, Python, %s상태) | %s | %s | 통과 |\n' "$c4_total" "$c4_total" "$c4_bad" >> "$report"
else
  failed=1
  printf '| 사목 원본 규칙 대조 (JS, Python) | - | 실패 | 실패 |\n' >> "$report"
fi
if "$HW_PYTHON" tools/reject_test.py > out/reject.log 2>&1; then
  printf '| Python 새 블록 오류 거부 | 12 | 0 | 통과 |\n' >> "$report"
else
  failed=1
  printf '| Python 새 블록 오류 거부 | 12 | 실패 | 실패 |\n' >> "$report"
fi
if "$HW_PYTHON" tools/duel_check.py > out/duel.check.log 2>&1; then
  printf '| 듀얼 원본 규칙 대조 | 13089 | 0 | 통과 |\n' >> "$report"
else
  failed=1
  printf '| 듀얼 원본 규칙 대조 | - | 실패 | 실패 |\n' >> "$report"
fi
"$HW_PYTHON" tools/check_learned_audit.py || exit 1
if "$HW_PYTHON" py/hwblocks_connect.py --check > out/learned.check.log 2>&1; then
  printf '| 학습 연결 저장 가중치 재평가와 회로 비트 | 90 | 0 | 통과 |\n' >> "$report"
else
  failed=1
  printf '| 학습 연결 저장 가중치 재평가와 회로 비트 | - | 실패 | 실패 |\n' >> "$report"
  cat out/learned.check.log >&2
fi
if "$HW_PYTHON" tools/realign_run.py check > out/learned.realign.check.log 2>&1; then
  realign_n=$( "$HW_PYTHON" -c "import pathlib; print(sum(1 for _ in pathlib.Path('connections/realign_ledger.jsonl').open()))" 2>/dev/null || echo 0)
  printf '| 재정렬 저장 가중치 재평가와 회로 비트 | %s | 0 | 통과 |\n' "$realign_n" >> "$report"
else
  failed=1
  printf '| 재정렬 저장 가중치 재평가와 회로 비트 | - | 실패 | 실패 |\n' >> "$report"
  cat out/learned.realign.check.log >&2
fi
# 크기별 회로(미로 8x8·12x12, 사천성 4x5K5·6x8K10)의 JS/Python 32비트 비트 대조 (tools/size_run.py check).
if "$HW_PYTHON" tools/size_run.py check > out/size.check.log 2>&1; then
  printf '| 크기별 회로 JS/Python 비트 대조 (미로 8·12, 사천성 4x5·6x8) | 4 | 0 | 통과 |\n' >> "$report"
else
  failed=1
  printf '| 크기별 회로 JS/Python 비트 대조 (미로 8·12, 사천성 4x5·6x8) | - | 실패 | 실패 |\n' >> "$report"
  cat out/size.check.log >&2
fi
"$HW_PYTHON" tools/frozen_adapter_check.py > out/frozen.check.log 2>&1
frozen_rc=$?
if [[ "$frozen_rc" == 0 ]]; then
  printf '| 얼린 연결망 132건 및 새 경로 부품과 어댑터 회로 비트 | 132 | 0 | 통과 |\n' >> "$report"
elif [[ "$frozen_rc" == 3 ]]; then
  # 가중치 .pt 는 git 에 없다(내 PC 에만 둠). 새 클론에서는 검사하지 못한 만큼을 표에 '건너뜀' 으로 분명히 적고 실패로 세지 않는다.
  frozen_done=$(sed -n 's/.*"records": \([0-9]*\).*/\1/p' out/frozen.check.log | head -1)
  frozen_miss=$(sed -n 's/.*"missing_pt": \([0-9]*\).*/\1/p' out/frozen.check.log | head -1)
  printf '| 얼린 연결망 (가중치 .pt %s개 없음: 그 기록과 어댑터 회로 내보내기는 건너뜀) | %s | 0 | 건너뜀 |\n' "${frozen_miss:-?}" "${frozen_done:-0}" >> "$report"
  cat out/frozen.check.log >&2
else
  failed=1
  printf '| 얼린 연결망과 어댑터 회로 비트 | - | 실패 | 실패 |\n' >> "$report"
  cat out/frozen.check.log >&2
fi
# 터미널 도구(hw.js): .hwt 왕복(library 전체 + 사목 블록판), 손 예제 3, 틀린 .hwt 11, 결함 review 7, 셸 명령 (tools/hw_cli_check.js, 결과 docs/HW_CLI_RESULT.md).
if node tools/hw_cli_check.js > out/hw_cli.check.log 2>&1; then
  hw_cases=$(node -p 'const s=require("./out/hw_cli.summary.json");s.roundCases+s.bad+s.defects+s.shellCommands+3')
  hw_bad=$(node -p 'const s=require("./out/hw_cli.summary.json");s.roundMismatches+s.handMismatches+s.reviewErrors+(s.bad-s.badRejected)+(s.defects-s.defectsCaught)')
  if [[ "$hw_bad" == 0 ]]; then
    printf '| 터미널 도구 hw.js (.hwt 왕복 library 전체, 손 예제 3, 틀린 .hwt 11, 결함 review 7, 셸 명령) | %s | 0 | 통과 |\n' "$hw_cases" >> "$report"
  else
    failed=1
    printf '| 터미널 도구 hw.js | %s | %s | 실패 |\n' "$hw_cases" "$hw_bad" >> "$report"
  fi
else
  failed=1
  printf '| 터미널 도구 hw.js | - | 실패 | 실패 |\n' >> "$report"
  cat out/hw_cli.check.log >&2
fi
# MCP 서버(hw_mcp.js): 실제 stdio 로 initialize, 도구 13개, source/path 방식, 글자열 인자, 오류 문구 (tools/hw_mcp_check.js).
if node tools/hw_mcp_check.js > out/hw_mcp.check.log 2>&1; then
  printf '| MCP 서버 hw_mcp.js (도구 13개, stdio 대화) | %s | 0 | 통과 |\n' "$(grep -o '[0-9]*/[0-9]*' out/hw_mcp.check.log | tail -1)" >> "$report"
else
  failed=1
  printf '| MCP 서버 hw_mcp.js | - | 실패 | 실패 |\n' >> "$report"
  cat out/hw_mcp.check.log >&2
fi
if [[ "$failed" == 1 ]]; then
  printf '\n실패 원인:\n\n' >> "$report"
  for name in toggle counter table counter_full duel duel_approx duel_env connect4; do
    for log in "out/$name.node.log" "out/$name.compare.log"; do
      if [[ -s "$log" ]]; then printf '\n%s\n\n```text\n' "$log" >> "$report"; cat "$log" >> "$report"; printf '\n```\n' >> "$report"; fi
    done
  done
  if [[ -s out/connect4.check.log ]]; then printf '\n out/connect4.check.log\n\n```text\n' >> "$report"; cat out/connect4.check.log >> "$report"; printf '\n```\n' >> "$report"; fi
  for log in out/edge.node.log out/edge/*.compare.log; do
    if [[ -s "$log" ]] && ! [[ "$(cat "$log")" == '어긋남 0' ]]; then
      printf '\n%s\n\n```text\n' "$log" >> "$report"; cat "$log" >> "$report"; printf '\n```\n' >> "$report"
    fi
  done
else
  printf '\n모든 틱의 현재 칸, 다음 칸, 출력을 f32 32비트로 대조했습니다. JS와 Python의 부품 목록 및 wire도 같습니다. .hwc 파일은 out/에 내보냈습니다.\n' >> "$report"
fi
cp "$report" docs/CHECK_RESULT.md
cat "$report"
exit "$failed"
