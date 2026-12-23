#!/usr/bin/env python3
"""판 크기별 BFS·탐색 기준 시간(회로와 무관한 순수 코드, v10 규칙과 같은 순서).

maze_bfs: 도착에서 BFS(거리표) + 출발의 상하좌우 첫 최소 이웃 — v10 규칙 코드와 같은 순서이되
    deque 대신 리스트 큐·리스트 거리표로 따로 쓴 독립 구현.
sichuan_search: 모든 짝을 조합 순서로 돌고 방향 상태(칸,방향,꺾임) BFS 로 꺾임 2 이하 연결을 찾는다.
    v10 sichuan_rule 과 같은 순서·같은 판정, 별도 구현.
"""
import os
os.environ.setdefault("OMP_NUM_THREADS", "2")
import sys

DIRS4 = [(-1, 0), (1, 0), (0, -1), (0, 1)]


def maze_bfs(walls, s, t, n):
    """walls: 길이 n^2 리스트(1=벽). 답 [있음, 상, 하, 좌, 우]."""
    if walls[s] or walls[t]:
        return [0, 0, 0, 0, 0]
    dist = [-2] * (n * n)
    dist[t] = 0
    q = [t]
    head = 0
    while head < len(q):
        a = q[head]
        head += 1
        r, c = divmod(a, n)
        for dr, dc in DIRS4:
            rr, cc = r + dr, c + dc
            if 0 <= rr < n and 0 <= cc < n:
                b = rr * n + cc
                if not walls[b] and dist[b] == -2:
                    dist[b] = dist[a] + 1
                    q.append(b)
    out = [int(dist[s] >= 0), 0, 0, 0, 0]
    if s != t and dist[s] > 0:
        r, c = divmod(s, n)
        for k, (dr, dc) in enumerate(DIRS4):
            rr, cc = r + dr, c + dc
            if 0 <= rr < n and 0 <= cc < n and dist[rr * n + cc] == dist[s] - 1:
                out[k + 1] = 1
                break
    return out


def sichuan_search(board, h, w):
    """board: 길이 h*w 리스트(0=빈칸). 답 [있음, 짝번호]·[0,-1]."""
    gw = w + 2
    grid = [0] * ((h + 2) * gw)
    for r in range(h):
        for c in range(w):
            grid[(r + 1) * gw + c + 1] = board[r * w + c]
    m = h * w
    idx = 0
    for ai in range(m - 1):
        for bi in range(ai + 1, m):
            va = (ai // w + 1) * gw + ai % w + 1
            vb = (bi // w + 1) * gw + bi % w + 1
            if not grid[va] or grid[va] != grid[vb]:
                idx += 1
                continue
            seen = {}
            q = [(va, -1, 0)]
            head = 0
            found = False
            while head < len(q):
                p, d, n = q[head]
                head += 1
                r, c = divmod(p, gw)
                for nd, (dr, dc) in enumerate(DIRS4):
                    rr, cc = r + dr, c + dc
                    if not (0 <= rr < h + 2 and 0 <= cc < gw):
                        continue
                    turns = n + int(d != -1 and d != nd)
                    if turns > 2:
                        continue
                    v = rr * gw + cc
                    if v == vb:
                        found = True
                        break
                    if grid[v] or seen.get((v, nd), 3) <= turns:
                        continue
                    seen[(v, nd)] = turns
                    q.append((v, nd, turns))
                if found:
                    break
            if found:
                return [1, idx]
            idx += 1
    return [0, -1]


def bench_maze(n, rows, ys, count=2000):
    """rows: (3n^2 배열) 리스트, ys: 규칙 답 — 같은 판·같은 출발도착 순서로 시간 재고 답도 대조."""
    import time
    ans = []
    t0 = time.perf_counter()
    for x in rows[:count]:
        nn = n * n
        ans.append(maze_bfs(list(x[:nn]), int(max(range(nn), key=lambda i: x[nn + i])),
                            int(max(range(nn), key=lambda i: x[2 * nn + i])), n))
    dt = time.perf_counter() - t0
    agree = sum(1 for a, y in zip(ans, ys[:count]) if a == list(y))
    return dt, agree


def bench_sie(h, w, rows, ys, count=2000):
    import time
    ans = []
    t0 = time.perf_counter()
    for x in rows[:count]:
        ans.append(sichuan_search([int(v) for v in x], h, w))
    dt = time.perf_counter() - t0
    agree = sum(1 for a, y in zip(ans, ys[:count]) if a == list(y))
    return dt, agree


if __name__ == "__main__":
    import random
    random.seed(1)
    n = 8
    for trial in range(200):
        walls = [random.random() < 0.4 for _ in range(n * n)]
        s, t = random.sample(range(n * n), 2)
        walls[s] = walls[t] = False
        got = maze_bfs([int(v) for v in walls], s, t, n)
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "py"))
        import hwblocks_paths as P
        row = [0.0] * (3 * n * n)
        for i, v in enumerate(walls):
            row[i] = 1.0 if v else 0.0
        row[n * n + s] = 1.0
        row[2 * n * n + t] = 1.0
        want = P.maze_rule_n(row, n)
        assert got == want, (walls, s, t, got, want)
    print("maze_bfs: 규칙 코드와 200판 완전 일치")
    import hwblocks_paths as P
    for h, w, k in ((4, 5, 5), (6, 8, 10)):
        random.seed(7)
        for trial in range(100):
            b = [random.randint(0, k) if random.random() < 0.7 else 0 for _ in range(h * w)]
            got = sichuan_search(b, h, w)
            want = P.sichuan_rule_n([float(v) for v in b], h, w)
            assert got == want, (b, got, want)
        print("sichuan_search (%d,%d): 규칙 코드와 100판 완전 일치" % (h, w))
