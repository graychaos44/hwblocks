#!/usr/bin/env bash
# 새로 받은(fresh clone) 저장소에서 tools/check_all.sh 전에 한 번 돌리는 준비.
# git 에 안 올라가는 것(out/, connections/frozen/*.npz)을 만든다. 이미 있으면 건너뛴다. --force 면 다시 만든다.
#   a) reference/classic 원본 5개 파일의 sha256 대조 (어긋나거나 없으면 실패로 끝)
#   b) out/connect4.states.json        <- tools/connect4_check.py
#   c) out/duel_duel.states.json       <- tools/duel_check.py        (torch 가 없으면 numpy 사용)
#   d) connections/frozen/{maze,sichuan}.data.npz <- py/hwblocks_frozen.py make_data() (학습 없음, 데이터만)
#   e) out/connect4_blocks.circuit.json <- tools/make_connect4_blocks.js
# 환경변수: HW_PYTHON(파이썬), HW_PIN_CMD(코어 고정 앞붙이, 빈값 또는 none 이면 안 붙임). tools/hw_env.sh 참고.
# 끝 코드: 0 = 전부 됨, 1 = 실패, 3 = 일부 건너뜀(원인은 출력에 표시).
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=2
FORCE=0
case "${1:-}" in --force) FORCE=1;; "") ;; *) echo "사용법: bash tools/bootstrap_out.sh [--force]"; exit 2;; esac
mkdir -p out docs
skipped=()
say() { printf '[bootstrap] %s\n' "$*"; }
die() { printf '[bootstrap] 실패: %s\n' "$*" >&2; exit 1; }
need() { # need <파일> : 이미 있고 --force 가 아니면 0(건너뜀)
  [ "$FORCE" = 0 ] && [ -s "$1" ]
}
say "파이썬 = $HW_PYTHON, 코어 고정 = ${HW_PIN:-없음}"
command -v node >/dev/null 2>&1 || die "node 가 없습니다. Node.js 를 설치하세요."
"$HW_PYTHON" -c 'import sys' >/dev/null 2>&1 || die "파이썬을 실행하지 못했습니다: $HW_PYTHON (HW_PYTHON 으로 파이썬 3 실행 파일을 알려 주세요)"

# a) 원본 대조
say "a) reference/classic 원본 sha256 대조"
"$HW_PYTHON" - <<'PY' || die "reference/classic 이 기대한 원본과 다릅니다. git checkout -- reference/classic 으로 되돌리세요."
import hashlib, pathlib, sys
want = {
 'dt_net_2d.py': '4cebc5026fb34e793bea1ac4dd91b384d83aed6330bd4aa12c5385cdac6122e1',
 'blocks.py': '101e235b949da9392ca9d6af2f1d3729e6634a1601c1c6eb0f8418a6a3bf554d',
 'vin_pytorch.py': 'b1c196851f88668d506551c80794563034a3aa7c1531c77f0cb4240c88e2510c',
 'vin.py': 'a00363e17bce3606d7b2bcda118ac9b390eaabe48b79e34cf86859ed055592fb',
 'DT_LICENSE': '1d5dc09720045ebe642a6352606ec9477a6d2bd0177119126faffd243d39d32e',
}
bad = 0
for name, h in want.items():
    p = pathlib.Path('reference/classic') / name
    got = hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None
    ok = got == h
    print('  %-16s %s' % (name, '일치' if ok else ('없음' if got is None else '어긋남 ' + got)))
    bad += not ok
sys.exit(1 if bad else 0)
PY

# b) 사목 상태
if need out/connect4.states.json; then say "b) out/connect4.states.json 있음, 건너뜀"
else
  say "b) tools/connect4_check.py"
  $HW_PIN "$HW_PYTHON" tools/connect4_check.py > out/connect4.check.log 2>&1 || { cat out/connect4.check.log; die "tools/connect4_check.py"; }
  [ -s out/connect4.states.json ] || die "out/connect4.states.json 이 안 만들어졌습니다"
fi

# c) 듀얼 상태
if need out/duel_duel.states.json; then say "c) out/duel_duel.states.json 있음, 건너뜀"
else
  say "c) tools/duel_check.py"
  $HW_PIN "$HW_PYTHON" tools/duel_check.py > out/duel.check.log 2>&1 || { cat out/duel.check.log; die "tools/duel_check.py"; }
  [ -s out/duel_duel.states.json ] || die "out/duel_duel.states.json 이 안 만들어졌습니다"
fi

# d) 얼린 연결망 데이터 (학습 없음)
if need connections/frozen/maze.data.npz && need connections/frozen/sichuan.data.npz; then say "d) connections/frozen/*.data.npz 있음, 건너뜀"
elif ! "$HW_PYTHON" -c 'import torch, numpy' >/dev/null 2>&1; then
  say "d) 건너뜀(SKIPPED): $HW_PYTHON 에 torch 또는 numpy 가 없습니다. connections/frozen/*.data.npz 를 못 만들었습니다."
  skipped+=("connections/frozen/{maze,sichuan}.data.npz (torch 또는 numpy 없음)")
else
  say "d) py/hwblocks_frozen.py make_data(maze, sichuan)"
  if [ "$FORCE" = 1 ]; then rm -f connections/frozen/maze.data.npz connections/frozen/sichuan.data.npz; fi
  $HW_PIN "$HW_PYTHON" -c "import sys; sys.path.insert(0, 'py'); import hwblocks_frozen as F; [print(s, F.make_data(s)['x'].shape) for s in ('maze', 'sichuan')]" || die "make_data"
fi

# e) 사목 블록판 회로
if need out/connect4_blocks.circuit.json; then say "e) out/connect4_blocks.circuit.json 있음, 건너뜀"
else
  say "e) tools/make_connect4_blocks.js"
  $HW_PIN node tools/make_connect4_blocks.js > out/connect4_blocks.make.json || die "tools/make_connect4_blocks.js"
  [ -s out/connect4_blocks.circuit.json ] || die "out/connect4_blocks.circuit.json 이 안 만들어졌습니다"
fi

if [ "${#skipped[@]}" -gt 0 ]; then
  say "일부 건너뜀(그래서 check_all.sh 는 실패할 수 있음):"
  printf '  - %s\n' "${skipped[@]}"
  exit 3
fi
say "준비 끝. 다음: bash tools/check_all.sh"
