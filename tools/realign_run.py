#!/usr/bin/env python3
"""v9 재정렬 시험 실행기: 스레드 상한을 걸고 hwblocks_connect의 realign 경로를 돌린다.

사용법:
  python3 tools/realign_run.py            # 전체 시험 (run)
  python3 tools/realign_run.py check     # 장부·회로 재검증
"""
import os
import sys

os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("MKL_NUM_THREADS", "2")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")

sys.path.insert(0, str(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "py")))

import hwblocks_connect as hw

if __name__ == "__main__":
    hw.realign_main(sys.argv[1] if len(sys.argv) > 1 else "run")
