"""물고기 윤곽과 이전 위치로 크기와 진행 방향을 읽는다."""

from functools import lru_cache

import numpy as np

from .... import sprite


def _codes(rgb):
    r, g, b = rgb[..., :3].transpose(2, 0, 1)
    return (r.astype(np.int32) * 256 + g) * 256 + b


@lru_cache(None)
def _palette():
    table = np.zeros(1 << 24, np.uint8)
    for kind, number in enumerate((72, 74, 78, 80), 1):
        image = sprite(f"fishTile_{number:03}")
        table[_codes(image)[image[..., 3] == 255]] = kind
    return table


def _groups(labels):
    # 몸과 꼬리 사이에 한 화소가 비어도 같은 물고기로 묶는다.
    points = set(np.flatnonzero(labels).tolist())
    flat = labels.ravel()
    while points:
        first = points.pop()
        kind = flat[first]
        group = [first]
        for p in group:
            for delta in (-65, -64, -63, -2, -1, 1, 2, 63, 64, 65):
                q = p + delta
                if q in points and flat[q] == kind and abs(q % 64 - p % 64) <= 2:
                    points.remove(q)
                    group.append(q)
        xs = [z % 64 for z in group]
        left, right = min(xs), max(xs) + 1
        top, bottom = min(group) // 64, max(group) // 64 + 1
        yield kind, (left + right) / 2, (top + bottom) / 2, right - left, bottom - top, len(group)


class Reader:
    def __init__(self, cards=None):
        self.previous = []
        self.pos = None
        self.velocity = (0.0, 0.0)
        self.radius = 3.2

    def read(self, rgb):
        groups = list(_groups(_palette()[_codes(rgb)]))
        me = max((p for p in groups if p[0] == 1), key=lambda p: p[-1], default=None)
        if me:
            _, x, y, w, h, _ = me
            if self.pos:
                self.velocity = tuple(
                    0.6 * (a - b) + 0.4 * v for a, b, v in zip((x, y), self.pos, self.velocity)
                )
            self.pos = x, y
            self.radius = max(3.2, 0.85 * self.radius + 0.15 * (w + h) / 4)
        foes, food, current = [], [], []
        for kind, x, y, w, h, _ in groups:
            if kind == 1:
                continue
            old = min(
                (p for p in self.previous if p[0] == kind and abs(p[2] - y) <= 1.5),
                key=lambda p: abs(p[1] + p[3] - x),
                default=None,
            )
            vx = 0.0
            radius = max(w, h * (1, 1, 1.70, 1.27, 1.86)[kind]) / 2
            if old and abs(old[1] + old[3] - x) < 2:
                vx = 0.55 * old[3] + 0.45 * (x - old[1])
                radius = 0.6 * old[4] + 0.4 * radius
                self.previous.remove(old)
            current.append((kind, x, y, vx, radius))
            # 가장자리에 잘린 물고기는 크기를 확인할 때까지 위험물로 본다.
            if radius > self.radius - 0.25 or x < w / 2 + 0.5 or x > 63.5 - w / 2:
                foes.append((x, y, vx, 0.0, 1000, 0, radius + self.radius))
            else:
                food.append((x, y, vx, 0.0))
        self.previous = current
        return {
            "player": self.pos,
            "velocity": self.velocity,
            "facing": 4,
            "foes": tuple(foes),
            "incoming": (),
            "walls": (),
            "door": None,
            "collectibles": tuple(food),
            "throw": False,
            "wait": 0,
            "pending": frozenset(),
        }

    def update(self, feats, action):
        """위치와 속도는 연속 관측으로만 추정한다."""
