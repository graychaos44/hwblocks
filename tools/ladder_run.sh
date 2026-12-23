#!/usr/bin/env bash
# 사다리 게임 하나를 자원 상한 안에서 돌린다. 사용: tools/ladder_run.sh <게임> [검사 인자...]
# autobot.slice, CPU 400%, 메모리 8G, 스레드 1개(OMP_NUM_THREADS=1), 병렬은 파이썬 쪽에서 4개.
set -uo pipefail
game=$1; shift
cd "$(dirname "$0")/.."
. tools/hw_board_env.sh   # HW_BOARD_PYTHON(필수), HW_RL_SERVER(선택)을 환경변수나 ~/.config/hwblocks 에서 찾는다
py=$HW_BOARD_PYTHON
hwpy=${HW_PYTHON:-$(cat "$HOME/.config/hwblocks/python" 2>/dev/null)}
exec sudo systemd-run --slice=autobot.slice --unit=autobot-ladder-"$game" --uid="$(id -un)" -p CPUQuota=400% -p MemoryMax=8G --same-dir --wait --collect --pipe \
  env OMP_NUM_THREADS=1 HW_PYTHON="$hwpy" HW_RL_SERVER="${HW_RL_SERVER:-}" HW_TETRIS_ORIGINAL="${HW_TETRIS_ORIGINAL:-}" "$py" "tools/ladder_${game}_check.py" "$@"
