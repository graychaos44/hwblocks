#!/usr/bin/env python3
"""기초 게임 사다리 1: 핑퐁. 네 가지(무작위, 최고 상수, 손계산 회로, 학습 반사+배운 심판)를 같은 조건에서 잰다.
사용: venv_board 파이썬으로  tools/ladder_pong_check.py [--light] [--retrain]
"""
import hashlib
import os
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import ladder_lib as LL


def copy_check():
    orig = os.environ.get('HW_RL_SERVER')
    if not orig or not (Path(orig) / 'pong_env.py').exists():
        print('[pong] 원본 pong_env.py 없음(HW_RL_SERVER): 사본 해시 대조 건너뜀')
        return
    mine = Path(__file__).resolve().parents[1] / 'py/ladder_pong_env.py'
    a = ''.join(mine.read_text().splitlines(True)[1:])
    b = (Path(orig) / 'pong_env.py').read_text()
    if a != b:
        print('[pong] 경고: py/ladder_pong_env.py 가 원본과 다릅니다. 사본을 다시 복사하세요.')
        sys.exit(1)
    print('[pong] 원본 pong_env.py 와 사본 같음')


if __name__ == '__main__':
    LL.main('pong', copy_check)
