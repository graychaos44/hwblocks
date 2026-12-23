#!/usr/bin/env python3
"""기초 게임 사다리: road_cross. 네 가지(무작위, 최고 상수, 손계산 회로, 학습 반사+배운 심판)를 같은 조건에서 잰다.
사용: venv_board 파이썬으로  tools/ladder_road_cross_check.py [--light] [--retrain]
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import ladder_lib as LL


if __name__ == '__main__':
    LL.main('road_cross')
