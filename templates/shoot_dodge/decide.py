"""사격 방향을 첫 축으로 삼아 요격과 회피를 함께 비교한다."""

from typing import NamedTuple

from .new_cards import brake_point, escape_cost, lane_contact

# 0부터 8은 이동이며 가운데 4는 정지다.
# 9와 11부터 14는 전방 사격, 10은 후방 사격이다. 사격 중에는 관성만 남는다.
MOVES = tuple((a // 3 - 1, 1 - a % 3) for a in range(9))


class Target(NamedTuple):
    x: float
    y: float
    vx: float
    vy: float
    hits: int
    lost: int
    radius: float


DECAY = 0.45


def advance(x, vx, ax, lo=1.6, hi=62.4, gain=1.35):
    v = DECAY * vx + gain * ax
    p = x + v
    if p < lo:
        return lo, 0.0
    if p > hi:
        return hi, 0.0
    return p, v


def targets(fighters, shots):
    # 앞에 있는 적이 먼저 탄을 막는다. 한 발의 명중을 둘 이상에 중복 배정하지 않는다.
    live = [e for e in fighters if e.lost == 0 and e.hits < 2]
    left = [2 - e.hits for e in live]
    for x, y in shots:
        best, match = 999, -1
        for i, e in enumerate(live):
            if left[i] and e.x > x:
                t = lane_contact(e.x - x, e.y - y, e.vx - 3.2, e.vy, e.radius - 0.2)
                if t and t < best:
                    best, match = t, i
        if match >= 0:
            left[match] -= 1
    return [(e, n) for e, n in zip(live, left) if n]


def aim(x, y, vx, vy, fighters, shots, bounds, stride):
    # 탄은 다음 걸음의 기체 위치에서 출발한다. 그 뒤 표적과 겹치는 높이를 구한다.
    goal, best = 32.0, 1e6
    ready = False
    stop_y = brake_point(y, vy, DECAY)
    sx, sy = (
        advance(x, vx, 0, bounds[0], bounds[2])[0] + 1.6,
        advance(y, vy, 0, bounds[1], bounds[3])[0],
    )
    for e, hp in targets(fighters, shots):
        dx = e.x + e.vx - sx
        if dx < 0.4 or e.vx >= 3.2:
            continue
        t = 1 + max(1, (dx - 1.5) / (3.2 - e.vx))
        yy = e.y + e.vy * t
        if not -1 < yy < 65:
            continue
        if lane_contact(dx, e.y + e.vy - sy, e.vx - 3.2, e.vy, e.radius - 0.25):
            ready = True
        gap = abs(yy - stop_y)
        # 세로 이동에 걸릴 시간 동안 표적이 더 움직일 거리도 조준에 반영한다.
        eta = max(0.0, (gap - 2) / stride)
        yy += e.vy * eta * 0.74
        if dx + eta * e.vx < 2 or yy < -1 or yy > 65:
            continue
        score = gap + 0.28 * dx + 3 * hp
        if score < best:
            best, goal = score, yy
    return max(2.0, min(62.0, goal)), ready


def steer(state, fighters, shells, shots, bounds, gain):
    stride = gain / (1 - DECAY)
    x, y, vx, vy = state
    goal, ready = aim(x, y, vx, vy, fighters, shots, bounds, stride)
    # 멀리서는 전진해 탄의 비행 시간을 줄이고 가까이서는 뒤로 빠질 자리를 남긴다.
    limit = min((e.x - (e.radius - 3.6) for e in fighters if e.x > x - 4), default=65.0)
    anchor = max(8.0, min(43.0, limit - 16.0))
    dx = brake_point(x, vx, DECAY) - anchor
    dy = brake_point(y, vy, DECAY) - goal
    # 한 걸음 가속 후 관성으로 멎는 지점을 비교한다. 맞힐 수 있는 경우에만 사격을 우대한다.
    costs = [0.5 * abs(dx + ax * stride) + abs(dy + ay * stride) for ax, ay in MOVES]
    if ready:
        costs[4] -= 4.7
    # 가림과 측정 오차에 대비해 충돌 반경에 여유를 더한다.
    hazards = []
    for u, v, dx, dy, radius in shells:
        if abs(x - u) < 32 and abs(y - v) < 32:
            hazards.append((u, v, dx, dy, radius + 0.35, 3.8))
    for e in fighters:
        if abs(x - e.x) < 28 and abs(y - e.y) < 28:
            hazards.append((e.x, e.y, e.vx, e.vy, e.radius + 0.75, 6.5))
    if hazards:
        risk = escape_cost(state, hazards, MOVES, bounds, DECAY, gain)
        action = int((risk + costs).argmin())
    else:
        action = costs.index(min(costs))
    return 9 if action == 4 and ready else action


class Decision:
    def __init__(self, cards=None):
        pass

    def choose(self, feats):
        if feats["player"] is None:
            return 9
        action = steer(
            feats["player"] + feats["velocity"],
            [Target(*t) for t in feats["fighters"]],
            feats["shells"],
            feats["shots"],
            feats["bounds"],
            feats["acceleration"],
        )
        if action >= 9:
            return action
        # 전방과 옆 방향의 이동량을 실제 조작 축에 투영한다.
        fx, fy = feats["forward"]
        a, b = MOVES[action]
        return 4 + 3 * (a * fx - b * fy) - (a * fy + b * fx)
