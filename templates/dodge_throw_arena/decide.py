"""이동과 투구 뒤의 충돌을 비교하고 가장 가까운 목표로 향한다."""

from functools import lru_cache
from math import hypot

import numpy as np

from .new_cards import (
    brake_toward,
    first_block,
    floor_clearance,
    inertia_paths,
    lateral_options,
    lead_hits,
    narrow_gap,
    open_segment,
    wave_path,
)

# 한 칸은 3.2화소다. 한 축의 다음 속도는 직전 속도의 0.45배에 방향별로 1.08을 더한 값이다.
# 행동 0부터 8은 왼쪽 아래부터 세로로 세 칸씩 세며 4는 정지, 9는 마지막 이동 방향으로 던지기다.
# 10부터 14까지는 이 게임에서 추가 효과가 없다.
DIR = tuple((a // 3 - 1, 1 - a % 3) for a in range(9))
AIM = (0, 1, 2, 3, 5, 6, 7, 8)
H = 7
FUTURE = np.arange(1.0, H + 1)
WEIGHT = np.array([1.0, 0.9, 0.75, 0.55, 0.36, 0.2, 0.1])


@lru_cache(None)
def candidates(wait):
    """남은 재사용 시간에 따라 이동, 조준, 투구 후보를 만든다. 실제로는 첫 행동만 쓴다."""
    paths, launches, angles = [], [], []
    for a in range(9):
        for b in range(9):
            paths.append([a] + [b] * (H - 1))
            launches.append(0)
            angles.append(4)
    # 던지기는 가속하지 않는다. 던진 뒤 피할 수 있는 방향도 함께 본다.
    if not wait:
        for b in range(9):
            paths.append([9] + [b] * (H - 1))
            launches.append(1)
            angles.append(4)
    if wait <= 1:
        for a in AIM:
            for b in range(9):
                paths.append([a, 9] + [b] * (H - 2))
                launches.append(2)
                angles.append(a)
    for k in range(max(3, wait + 1), min(H, max(wait + 2, 4)) + 1):
        for a in range(9):
            for b in AIM:
                paths.append([a] * (k - 2) + [b, 9] + [4] * (H - k))
                launches.append(k)
                angles.append(b)
    paths = np.asarray(paths)
    move_x, move_y, inertia = inertia_paths(paths, DIR + ((0, 0),), 0.45, 1.08)
    return (
        paths[:, 0],
        move_x,
        move_y,
        inertia,
        np.asarray(launches),
        np.asarray([DIR[a] for a in angles], float).T * 1.6,
    )


@lru_cache(None)
def axis_candidates():
    """한 축에 가능한 모든 가속의 변위를 계산한다."""
    steps = np.indices((3,) * H).reshape(H, -1).T
    offsets, _, inertia = inertia_paths(steps, ((-1, 0), (0, 0), (1, 0)), 0.45, 1.08)
    straight = (steps[:, 1:] == steps[:, 1:2]).all(axis=1)
    straight |= ((steps[:, 1:] == steps[:, :-1]) | (steps[:, 1:] == 1)).all(axis=1)
    return steps[:, 0] - 1, offsets, inertia, np.flatnonzero(straight)


def nearest_cell(grid, pos):
    """시작점과 도착점을 몸이 들어갈 수 있는 가장 가까운 칸에 맞춘다."""
    r, c = (max(0, min(28, round((z - 4) / 2))) for z in reversed(pos))
    if not grid[r, c]:
        return r, c
    rows, cols = np.nonzero(~grid)
    k = np.argmin((rows - r) ** 2 + (cols - c) ** 2)
    return int(rows[k]), int(cols[k])


class Decision:
    def __init__(self, cards=None):
        self.pathfinder = getattr(cards, "_astar_grid", wave_path)
        self.walls = None
        self.route = []
        self.goal = None
        self.realign = None
        self.approach = []

    def _waypoint(self, targets):
        # 바로 보이는 목표를 우선하고 벽 뒤라면 격자 경로를 줄여 쓴다.
        here = self.pos
        goals = [t[:2] for t in targets]
        if not goals:
            goals = [self.exit[:2] if self.exit is not None else (32.0, 32.0)]
        goals.sort(key=lambda p: hypot(p[0] - here[0], p[1] - here[1]))
        for goal in goals:
            if open_segment(here, goal, self.walls, 3.38):
                self.route = []
                return goal
        goal = goals[0]
        if (
            not self.route
            or self.goal is None
            or hypot(goal[0] - self.goal[0], goal[1] - self.goal[1]) > 4.0
        ):
            for grid, pad in self.grids:
                start, end = nearest_cell(grid, here), nearest_cell(grid, goal)
                path = self.pathfinder(grid, start, end)
                if path:
                    break
            self.pad = pad
            self.route = [(4.0 + 2 * c, 4.0 + 2 * r) for r, c in path]
            self.goal = goal
        pad = min(
            self.pad,
            min(
                max(l - here[0], here[0] - r, t - here[1], here[1] - b) for l, t, r, b in self.walls
            )
            - 0.01,
        )
        for i in range(len(self.route) - 1, -1, -1):
            if open_segment(here, self.route[i], self.walls, pad):
                self.route = self.route[i:]
                return self.route[0]
        if self.route:
            nearby = min(self.route, key=lambda p: hypot(p[0] - here[0], p[1] - here[1]))
            self.route = []
            return nearby
        return goal

    def _corridor(self, waypoint):
        if self.gap is None:
            return None
        i, lo, hi, center = self.gap
        j = 1 - i
        if abs(self.pos[j] - center) > 10 or not lo - 10 < self.pos[i] < hi + 10:
            return None
        end = waypoint
        if self.route and lo - 1.5 < waypoint[i] < hi + 1.5:
            for p in self.route:
                if p[i] <= lo - 1.5 or p[i] >= hi + 1.5:
                    end = p
                    break
        if self.pos[i] < hi and end[i] >= hi:
            to = hi + 1.5
        elif self.pos[i] > lo and end[i] <= lo:
            to = lo - 1.5
        else:
            return None
        return (to, center) if i == 0 else (center, to)

    def _unstick(self, slot):
        """좁은 입구에서 진전이 없으면 바깥 경계에서 미끄러짐을 없애고 옆축을 다시 맞춘다."""
        if not self.gap:
            return None
        i, lo, hi, center = self.gap
        j = 1 - i
        p, q = self.pos[i], self.pos[j]
        if not self.realign:
            if abs(q - center) > 5 or not lo - 10 < p < hi + 10:
                self.approach = []
                return None
            if slot is None:
                return None
            self.approach = self.approach[-17:] + [p]
            if (
                lo < p < hi
                or len(self.approach) < 18
                or max(self.approach) - min(self.approach) > 6
            ):
                return None
            self.approach = []
            self.realign = [1 if p <= lo else -1, False]
        sign, anchored = self.realign
        entry, end = (lo, hi) if sign > 0 else (hi, lo)
        if (
            (p - end) * sign > 0.6
            or any(open_segment((x, y), self.pos, self.walls, 1.5) for x, y, *_ in self.incoming)
            or any(
                max(abs(u - self.pos[0]), abs(v - self.pos[1])) < 9.5
                or (
                    hypot(u - self.pos[0], v - self.pos[1]) < 15
                    and open_segment((u, v), self.pos, self.walls, 1.5)
                )
                for u, v, *_ in self.foes
            )
        ):
            self.realign = None
            return None
        edge = 3.2 if center < 32 else 60.8
        before = entry - 4 * sign
        a = brake_toward(p, self.velocity[i], before, 0.45, 1.08)
        b = brake_toward(q, self.velocity[j], center, 0.45, 1.08)
        if not anchored:
            toward_edge = -1 if edge < center else 1
            drift = (q + 0.45 * self.velocity[j] - center) * toward_edge
            if (entry - p) * sign > 2.2 or drift < -0.32:
                b = toward_edge
                if abs(q - edge) < 0.24 and abs(self.velocity[j]) < 0.12:
                    self.realign[1] = True
        else:
            if (abs(q - center) < 0.95 and abs(self.velocity[j]) < 0.12) or (
                p - entry
            ) * sign > -0.5:
                a, b = sign, 0
        return 4 + (3 * a - b if i == 0 else 3 * b - a)

    def _safety(self, x, y, tight=False):
        # 사각형 충돌 영역에 관측 오차만큼 여유를 둔다.
        risk = np.zeros_like(x)
        pad = 3.29 if tight else 3.41
        if tight:
            # 이미 무사히 서 있는 좁은 틈에서는 관측 오차를 피하려고 반대 벽으로 뛰지 않는다.
            i = self.gap[0]
            if self.gap[1] < self.pos[i] < self.gap[2]:
                lateral = (y, x)[i] - self.pos[1 - i]
                pad = np.where(np.abs(lateral) < 0.12, 3.12, 3.39)
        for l, t, r, b in self.walls:
            dist = np.maximum(np.maximum(l - x, x - r), np.maximum(t - y, y - b))
            risk += 3000 * np.maximum(0.0, pad - dist) + 0.55 * np.maximum(0.0, 3.8 - dist)
        for u, v, dx, dy, rest, lost, radius in self.foes:
            ax, ay = np.abs(x - (u + dx * FUTURE)), np.abs(y - (v + dy * FUTURE))
            far = np.maximum(ax, ay)
            risk += 2500 * np.maximum(0.0, radius + 0.54 - far) + 1.1 * np.maximum(
                0.0, radius + 2.9 - far
            )
            if rest <= H:
                # 적은 가로나 세로로만 던진다. 가까운 정면에 오래 서지 않는다.
                risk += (
                    0.42 * np.maximum(0.0, 14.0 - far) * np.maximum(0.0, 4.3 - np.minimum(ax, ay))
                )
        for u, v, dx, dy, _ in self.incoming:
            far = np.maximum(np.abs(x - (u + dx * FUTURE)), np.abs(y - (v + dy * FUTURE)))
            risk += 3000 * np.maximum(0.0, 5.38 - far) + 4.0 * np.maximum(0.0, 6.8 - far)
            # 공 옆에서 피할 여유가 좁아지면 미리 중앙 쪽으로 피한다.
            side, line = (x, u) if dy else (y, v)
            ahead = (y - v) / dy if dy else (x - u) / dx
            if min(line, 64.0 - line) < 11.6:
                edge_dist = side - line if line < 32 else line - side
                risk += 2.0 * np.maximum(0.0, 6.0 - edge_dist) * ((ahead > 0.0) & (ahead < 21.0))
        return risk @ WEIGHT

    def _choose(self, targets):
        actions, mx, my, inertia, delays, angles = candidates(self.wait)
        x0, y0 = self.pos
        x = np.clip(x0 + mx + self.velocity[0] * inertia, 3.2, 60.8)
        y = np.clip(y0 + my + self.velocity[1] * inertia, 3.2, 60.8)
        gx, gy = self._waypoint(targets)
        slot = self._corridor((gx, gy))
        correction = self._unstick(slot)
        if correction is not None:
            return correction
        if slot:
            gx, gy = slot
            i = self.gap[0]
            j = 1 - i
            first, offsets, factors, drive = axis_candidates()
            ids = lateral_options(self.pos[j], self.velocity[j], slot[j], offsets, factors)
            side = self.pos[j] + self.velocity[j] * factors + offsets[ids]
            along = self.pos[i] + self.velocity[i] * factors + offsets[drive]
            along_first = first[drive]
            ax = np.repeat(along, len(ids), axis=0)
            ay = np.tile(side, (len(along), 1))
            a = np.repeat(along_first, len(ids))
            b = np.tile(first[ids], len(along))
            if i:
                ax, ay, a, b = ay, ax, b, a
            x = np.vstack((x, ax))
            y = np.vstack((y, ay))
            actions = np.r_[actions, 4 + 3 * a - b]
            delays = np.r_[delays, np.zeros(len(a), dtype=int)]
        score = -self._safety(x, y, slot is not None)
        score -= (
            0.36 * np.hypot(gx - x[:, 0], gy - y[:, 0])
            + 0.44 * np.hypot(gx - x[:, 3], gy - y[:, 3])
            + 0.3 * np.hypot(gx - x[:, -1], gy - y[:, -1])
        )
        score[delays > 0] -= 0.1
        if targets and self.wait < H:
            # 선회 직후의 발사점에서 벽과 적 중 어디에 먼저 닿는지 비교한다.
            ids = np.flatnonzero(delays)
            delay = delays[ids]
            sx, sy = x[ids, delay - 1], y[ids, delay - 1]
            vx, vy = angles[:, ids]
            if self.wait == 0:
                vx[delay == 1], vy[delay == 1] = (1.6 * d for d in DIR[self.facing])
            blocked = first_block(sx, sy, vx, vy, self.walls, 1.74, 48)
            bonus = np.zeros_like(vx)
            for enemy in targets:
                hit, step, error = lead_hits(sx, sy, vx, vy, delay, blocked, enemy, 4.53)
                value = 71.0 - 5.2 * delay - 0.52 * step - 2.7 * np.maximum(0.0, error - 2.3) ** 2
                bonus = np.maximum(bonus, np.where(hit, value, 0.0))
            score[ids] += bonus
        return int(actions[score.argmax()])

    def choose(self, feats):
        self.pos = feats["player"]
        if self.pos is None:
            return 4
        self.velocity, self.facing = feats["velocity"], feats["facing"]
        self.foes, self.incoming = feats["foes"], feats["incoming"]
        self.exit = feats["door"]
        if self.walls != feats["walls"]:
            self.walls = feats["walls"]
            self.gap = narrow_gap(self.walls, 3.2, 2.5)
            free = floor_clearance(self.walls)
            self.grids = ((free < 5.0, 3.83), (free < 3.36, 3.30))
            self.route = []
        self.wait = feats["wait"] if feats["throw"] else H
        targets = [e for i, e in enumerate(self.foes) if i not in feats["pending"] and e[5] == 0]
        return self._choose(targets if feats["throw"] else feats["collectibles"])
