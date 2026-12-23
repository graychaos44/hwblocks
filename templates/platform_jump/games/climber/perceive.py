"""고정된 가로 격자와 몸을 따라가는 세로 격자에서 발판과 보석을 추적한다."""

from math import ceil, floor

import numpy as np

from ...new_cards import advance

UNIT = 4
_BODY = (0x2185D5, 0x49B47E, 0x947F7C, 0xDD4E54)
_TILE = {
    0x303841: (0x2185D5, 0xF3F3F3, 0x3A4750, 0x303841, 0x2493EC),
    0x59A331: (0x2C5460, 0x67BD39, 0x59A331, 0xBBDC2F, 0x97BA3B),
    0x409F6E: (0xFFD944, 0x49B47E, 0x409F6E, 0xFFE580, 0x94DD4D),
    0x4A3632: (0xDD4E54, 0x5D433E, 0x6E553F, 0x4A3632, 0xFF5960),
}


def _blocks(mask, tops):
    patches = mask[tops[:, None] + np.arange(4), 4:60]
    return patches.reshape(len(tops), 4, 14, 4).sum(axis=(1, 3))


def _cells(mask, rows):
    j, i = np.nonzero(mask)
    return set(zip((i + 1).tolist(), rows[j].tolist()))


class Reader:
    def __init__(self, cards=None):
        self.state = None
        self.corner = False
        self.facing = 1
        self.walls = set()
        self.bottom = {}
        self.colors = None

    def read(self, rgb):
        r, g, b = rgb.transpose(2, 0, 1)
        code = (r.astype(np.int32) * 256 + g) * 256 + b
        if self.colors is None:
            theme = max(_TILE, key=lambda c: np.count_nonzero(code[:, :4] == c))
            self.colors = _TILE[theme]
        tiles = np.isin(code, self.colors)
        if self.state is None:
            # 왼쪽 벽과 바닥에 닿은 두 걸음을 기준으로 흔들기 뒤의 속도를 맞춘다.
            here = (
                np.count_nonzero(tiles[56:60, 4:60]) >= 150
                and np.count_nonzero(np.isin(code[52:56, 4:7], _BODY)) >= 4
            )
            if self.corner and here:
                self.state = (1.0, 1.0, 0.0, 0.0)
            self.corner = here
        goal = None
        danger = set()
        if self.state is not None:
            x, y = self.state[:2]
            rows = np.arange(ceil(y - 2), floor(y + 13) + 1)
            tops = np.rint(52 + UNIT * (y - rows)).astype(int)
            wall = _blocks(tiles, tops) >= 8
            # 몸과 겹친 칸에서는 같은 색의 옷을 발판으로 세지 않는다.
            wall[np.abs(rows - y) < 0.99, max(0, floor(x) - 1) : ceil(x)] = False
            self.walls.update(_cells(wall, rows))
            for j in rows.tolist():
                self.walls.update(((0, j), (15, j)))
            for i in range(16):
                self.bottom[i] = min(self.bottom.get(i, int(rows[0])), int(rows[0]))
            gems = _cells(_blocks((code == 0xD7C745) | (code == 0xEAD94C), tops) > 0, rows)
            goal = min(
                (p for p in gems if (p[0], p[1] - 1) in self.walls and p not in self.walls),
                key=lambda p: p[1],
                default=None,
            )
            dark = _blocks(code == 0x4A3632, tops)
            danger = _cells((dark >= 4) & ~wall, rows) - self.walls
        return {
            "player": None if self.state is None else tuple(v * UNIT for v in self.state),
            "unit": UNIT,
            "charged": False,
            "walls": frozenset(self.walls),
            "danger": frozenset(danger),
            "goal": goal,
            "facing": self.facing,
            "verified": goal is not None,
            "bottom": self.bottom.copy(),
            "visible": frozenset(danger),
            "breakable": frozenset(),
            "progress": (0, 1),
            "jump": 1.5 * UNIT,
            "mix": 0.5,
        }

    def update(self, feats, action):
        if self.state is None:
            return
        d = action // 3 - 1 if action < 9 else 0
        self.facing = d or self.facing
        launch = action < 9 and action % 3 == 2
        self.state = advance(self.walls, self.state, d, launch, launch, jump=1.5)
