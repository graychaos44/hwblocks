#!/usr/bin/env python3
"""규칙 코드(기준)로 판을 만들고 답을 고른다. 원본 알고리즘은 그대로 두고 판만 바꾼다.

미로: v10.hwblocks_classic_problem large_data 의 표집 그대로 — 벽 밀도 U(0.1,0.65),
    출발·도착 원핫 강제 + 그 칸 벽 비트 0(v10 동일), 있음/없음 반반, 판 중복 제외.
    보드는 3n^2 배열: 벽 n^2(1=벽) + 출발 원핫 + 도착 원핫. 답 [있음, 상, 하, 좌, 우].
사천성: v10 random_rows 사천성 방식(칸값 0..kinds, 선택 밀도 U(0.2,1)) — 짝이 없어 없음이 잘 나오지
    않으므로 없음 쪽은 종류당 최대 1개(홀수 패)로 보정. 보드=h*w 칸, 답 [있음, 짝번호]·[0,-1].
"""
import os
os.environ.setdefault("OMP_NUM_THREADS", "2")
import sys
import time
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "py"))
import hwblocks_paths as P  # noqa: E402


def maze_boards(n, count, seed):
    rng = np.random.default_rng(10028 + seed)
    half = count // 2
    xs, ys, counts, seen = [], [], [0, 0], set()
    t0 = time.perf_counter()
    guard = 0
    while min(counts) < half and guard < count * 200:
        guard += 1
        g = np.random.default_rng(int(rng.integers(2**31)))
        x = np.zeros(3 * n * n, np.float32)
        x[: n * n] = g.random(n * n) < g.uniform(0.1, 0.65)
        s, t = g.integers(n * n, size=2)
        x[n * n + s] = 1.0
        x[2 * n * n + t] = 1.0
        x[s] = 0.0
        x[t] = 0.0            # v10 처럼 출발·도착 칸은 빈칸으로 (row[0].flat[s]=row[0].flat[t]=0)
        key = x.tobytes()
        if key in seen:
            continue
        y = P.maze_rule_n(x, n)
        k = int(y[0])
        if counts[k] >= half:
            continue
        counts[k] += 1
        seen.add(key)
        xs.append(x)
        ys.append(y)
    return np.array(xs, np.float32), np.array(ys, np.float32), dict(
        있음=counts[1], 없음=counts[0], tries=guard, seconds=round(time.perf_counter() - t0, 2))


def sie_boards(h, w, kinds, count, seed):
    hw = h * w
    rng = np.random.default_rng(10028 + seed)
    half = count // 2
    xs, ys, counts, seen = [], [], [0, 0], set()
    t0 = time.perf_counter()
    guard = 0
    while min(counts) < half and guard < count * 400:
        guard += 1
        g = np.random.default_rng(int(rng.integers(2**31)))
        if counts[0] > counts[1]:  # 없음 보정: 종류당 1개 이하(짝 없음)
            m = int(hw * g.uniform(0.2, 1.0))
            pos = g.permutation(hw)[: min(m, kinds)]
            x = np.zeros(hw, np.float32)
            x[pos] = g.permutation(np.arange(1, kinds + 1))[: len(pos)]
        else:
            x = (g.integers(0, kinds + 1, hw) * (g.random(hw) < g.uniform(0.2, 1))).astype(np.float32)
        key = x.tobytes()
        if key in seen:
            continue
        y = P.sichuan_rule_n(x, h, w)
        k = int(y[0])
        if counts[k] >= half:
            continue
        counts[k] += 1
        seen.add(key)
        xs.append(x)
        ys.append(y)
    return np.array(xs, np.float32), np.array(ys, np.float32), dict(
        있음=counts[1], 없음=counts[0], tries=guard, seconds=round(time.perf_counter() - t0, 2))


if __name__ == "__main__":
    r, y, info = maze_boards(8, 20, 8)
    print("maze8", r.shape, info)
    r, y, info = maze_boards(24, 8, 24)
    print("maze24", r.shape, info)
    r, y, info = sie_boards(4, 5, 5, 20, 455)
    print("sie455", r.shape, info)
    r, y, info = sie_boards(6, 8, 10, 20, 681)
    print("sie681", r.shape, info)
