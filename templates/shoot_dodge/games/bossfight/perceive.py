"""위쪽을 사격 축으로 맞추고 기체, 장애물, 회전하는 탄을 추적한다."""

from functools import lru_cache
from math import hypot

import numpy as np

from .... import sprite
from ...decide import MOVES, advance
from ...perceive import clusters, match_near

GAIN = 3.2 * 0.85 * 0.45
BOUNDS = (1.8, 2.4, 62.2, 61.6)


def _codes(rgb):
    r, g, b = rgb[..., :3].transpose(2, 0, 1)
    return (r.astype(np.int32) * 256 + g) * 256 + b


@lru_cache(None)
def _palette():
    table = np.zeros(1 << 24, np.uint8)
    for kind, names in enumerate(
        (
            ("playerShip1_blue", "playerShip1_green", "playerShip2_orange", "playerShip3_red"),
            ("enemyShipBlack1", "enemyShipBlue2", "enemyShipGreen3", "enemyShipRed4"),
            ("spaceMeteors_001", "meteorGrey_big1"),
            ("laserGreen14", "laserRed11", "laserBlue09"),
        ),
        1,
    ):
        for name in names:
            image = sprite(name)
            table[_codes(image)[image[..., 3] == 255]] = kind
    return table


def _points(mask, code):
    rows, cols = np.nonzero(mask)
    return zip(cols.tolist(), rows.tolist(), code[rows, cols].tolist())


def _center(group):
    # 가로는 위쪽으로 전진한 거리, 세로는 오른쪽으로 이동한 거리다.
    n = len(group)
    return 63.5 - sum(y for x, y, c in group) / n, 0.5 + sum(x for x, y, c in group) / n


def _player(label, code, prediction):
    groups = clusters(_points(label == 1, code), 4)
    if prediction is None:
        # 시작 흔들기가 끝났을 때에도 내 기체는 큰 적 아래에 있다.
        groups = [g for g in groups if g[0][1] >= 44]
        if not groups:
            return None
        return _center(max(groups, key=len))
    x, y = prediction
    candidates = [_center(g) for g in groups if len(g) >= 2]
    u, v = min(candidates, key=lambda p: hypot(p[0] - x, p[1] - y), default=prediction)
    if hypot(u - x, v - y) > 3:
        return prediction
    return 0.73 * x + 0.27 * u, 0.73 * y + 0.27 * v


def _target(label, last):
    rows, cols = np.nonzero(label == 2)
    if len(rows) < 15:
        return last
    x, y = 63.5 - float(rows.mean()), 0.5 + float(cols.mean())
    if last is None:
        return x, y, 0.0, 0.0
    u, v, dx, dy = last
    return x, y, 0.58 * dx + 0.42 * (x - u), 0.58 * dy + 0.42 * (y - v)


def _track(previous, points, origin):
    # 근처의 탄과 연결한다. 잔상이 가리면 두 걸음까지 같은 속도로 진행시킨다.
    predicted = [(x + dx, y + dy) for x, y, dx, dy, _ in previous]
    pairs = dict(match_near(predicted, points, 2.1))
    used = set(pairs.values())
    result = []
    for i, (x, y, dx, dy, lost) in enumerate(previous):
        u, v = predicted[i]
        if i in pairs:
            a, b = points[pairs[i]]
            dx += 0.32 * (a - u)
            dy += 0.32 * (b - v)
            scale = 1.6 / max(0.1, hypot(dx, dy))
            result.append((0.3 * u + 0.7 * a, 0.3 * v + 0.7 * b, dx * scale, dy * scale, 0))
        elif lost < 2 and 0 < u < 64 and 0 < v < 64:
            result.append((u, v, dx, dy, lost + 1))
    for i, (x, y) in enumerate(points):
        if i not in used:
            dx, dy = x - origin[0], y - origin[1]
            scale = 1.6 / max(0.1, hypot(dx, dy))
            result.append((x, y, dx * scale, dy * scale, 0))
    return result


class Reader:
    def __init__(self, cards=None):
        self.pos = self.target = None
        self.velocity = (0.0, 0.0)
        self.bullets = []
        self.shots = []
        self.cooldown = 0

    def read(self, rgb):
        code = _codes(rgb)
        label = _palette()[code]
        self.pos = _player(label, code, self.pos)
        self.target = _target(label, self.target)
        rocks = [
            (*_center(g), 0.0, 0.0, 4.32)
            for g in clusters(_points(label == 3, code), 3)
            if len(g) >= 3
        ]
        points = []
        for group in clusters(_points(label == 4, code), 2):
            if not any(c != 0xFFFFFF for _, _, c in group):
                continue
            x, y = _center(group)
            if self.pos and hypot(x - self.pos[0], y - self.pos[1]) < 3.0:
                continue
            if any(abs(x - a) < 1.5 and abs(y - b) < 1.5 for a, b in self.shots):
                continue
            points.append((x, y))
        self.bullets = _track(self.bullets, points, self.target or (32, 32))
        shells = [(*b[:4], 4.0) for b in self.bullets]
        return {
            "player": self.pos,
            "velocity": self.velocity,
            "fighters": ((*self.target, 0, 0, 12.0),) if self.target else (),
            "shells": tuple(shells + rocks),
            "shots": tuple(self.shots),
            "forward": (0, -1),
            "bounds": BOUNDS,
            "acceleration": GAIN,
        }

    def update(self, feats, action):
        if self.pos is None:
            return
        dx, dy = MOVES[action if action < 9 else 4]
        x, vx = advance(self.pos[0], self.velocity[0], -dy, BOUNDS[0], BOUNDS[2], GAIN)
        y, vy = advance(self.pos[1], self.velocity[1], dx, BOUNDS[1], BOUNDS[3], GAIN)
        self.pos, self.velocity = (x, y), (vx, vy)
        self.shots = [(a + 3.2, b) for a, b in self.shots if a < 61]
        self.cooldown = max(0, self.cooldown - 1)
        if action == 9 and not self.cooldown:
            self.shots.append(self.pos)
            self.cooldown = 3
