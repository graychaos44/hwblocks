#!/usr/bin/env python3
"""기초 게임 사다리 5: falling_blocks(떨어지는 블록 쌓기). 네 가지를 같은 조건에서 잰다.
먼저 옮겨 온 환경 조각(py/ladder_tetris_env.py)이 원본 tetris_blocks_1204.py 와 같은 시드, 같은 놓기에서 같은 결과를 내는지 대조한다
(원본 위치 = 환경변수 HW_TETRIS_ORIGINAL, 없으면 이 대조는 건너뜀. 원본의 Game 부분만 잘라 실행해 원본 폴더에 아무것도 쓰지 않는다).
사용: venv_board 파이썬으로  tools/ladder_falling_blocks_check.py [--light] [--retrain]
"""
import os
import random
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
import ladder_lib as LL

ROOT = Path(__file__).resolve().parents[1]


def copy_check():
    orig = os.environ.get('HW_TETRIS_ORIGINAL')
    if not orig or not Path(orig).exists():
        print('[falling_blocks] 원본 tetris_blocks_1204.py 없음(HW_TETRIS_ORIGINAL): 원본 대조 건너뜀')
        return
    src = Path(orig).read_text()
    a, b = src.index('H, W = 20, 10'), src.index('def feats(')
    ns = {'SMOKE': False, 'random': random, 'np': np}
    exec(src[a:b], ns)        # H, W, N_PIECE, GARBAGE, _RAW, ROTS, Game 만 실행된다(파일 쓰기 없음)
    import ladder_tetris_env as M
    games, steps = 0, 0
    for seed in range(20):
        g0, g1 = ns['Game'](seed), M.Game(seed)
        g0.reset(); g1.reset()
        rr = random.Random(seed + 1000)
        while not g0.over and not g1.over:
            c0, c1 = g0.candidates(), g1.candidates()
            ok = (len(c0) == len(c1) and g0.pid == g1.pid and all((x[1], x[2], x[3]) == (y[1], y[2], y[3]) and (x[0] == y[0]).all() for x, y in zip(c0, c1)))
            if not ok:
                print(f'[falling_blocks] 원본과 다름: 시드 {seed} 조각 {steps}'); sys.exit(1)
            if not c0:
                break
            i = rr.randrange(len(c0))
            g0.play(c0[i]); g1.play(c1[i]); steps += 1
        if (g0.b != g1.b).any() or g0.lines != g1.lines or g0.over != g1.over:
            print(f'[falling_blocks] 원본과 다름(끝 상태): 시드 {seed}'); sys.exit(1)
        games += 1
    print(f'[falling_blocks] 원본과 같음: {games}판 {steps}조각(후보 목록·판·지운 줄·끝 여부 전부 일치)')


if __name__ == '__main__':
    LL.main('falling_blocks', copy_check)
