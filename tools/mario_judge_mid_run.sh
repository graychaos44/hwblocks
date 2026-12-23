#!/usr/bin/env bash
# 마리오 중간 심판 판 돌리기 전부 (병렬 4, 자원 슬라이스 안). 먼저 collect 4개 + train 이 끝나 있어야 한다.
# 사용: tools/mario_judge_mid_run.sh   (남겨 둔 1-1, 8-1 은 판 50, 배운 2-1 은 판 20, 시드 3)
cd "$(dirname "$0")/.." || exit 1
. tools/hw_board_env.sh   # HW_BOARD_PYTHON(필수)을 환경변수나 ~/.config/hwblocks/board_python 에서 찾는다
PY=$HW_BOARD_PYTHON
jobs=()
if [[ -n "$1" ]]; then   # 추가 갈래만: tools/mario_judge_mid_run.sh "wm_mid_d1_m60 wm_mid_d2_m60"  (1-1, 8-1 판 50 x 시드 3)
  for stage in 1-1 8-1; do for seed in 1 2 3; do for b in $1; do jobs+=("$b $stage $seed 50"); done; done; done
else
for stage in 1-1 8-1; do for seed in 1 2 3; do for b in oracle wm_large_d2 wm_large_d1 wm_mid_d2 wm_mid_d1 wm_small_d2 wm_small_d1 reflex_only; do
  jobs+=("$b $stage $seed 50"); done; done; done
for seed in 1 2 3; do for b in oracle wm_large_d2 wm_large_d1 wm_mid_d2 wm_mid_d1 wm_small_d2 wm_small_d1 reflex_only; do
  jobs+=("$b 2-1 $seed 20"); done; done
fi
printf '%s\n' "${jobs[@]}" | xargs -P 4 -L 1 bash -c 'sudo systemd-run --slice=autobot.slice --uid="$(id -u)" --gid="$(id -g)" --unit=autobot-mario2-play-$0-$1-$2 -p CPUQuota=100% -p MemoryMax=2G -p RuntimeMaxSec=14400 --same-dir --wait --collect env OMP_NUM_THREADS=1 '"$PY"' -W ignore tools/mario_judge_mid.py play --branch $0 --stage $1 --seed $2 --eps $3 2>&1 | grep -v "^Running\|^Finished\|^Service\|^Running time\|CPU time\|Memory peak\|IO"'
