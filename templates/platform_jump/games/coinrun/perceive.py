"""카메라 중심에서 흙길, 용암, 톱날, 상자와 동전의 칸을 복원한다."""

from math import ceil, floor

import numpy as np

from ...new_cards import advance, supported

UNIT = 64 / 13
_TABLE = np.zeros(1 << 24, np.uint8)
_TABLE[[0xB1C0C1, 0xBBCBCC, 0xC5D1D2, 0xC58F5C, 0xA2B5B6, 0xCFA67C]] = 1
_TABLE[[0xE06616, 0xE86A17, 0xF0721E, 0xBD5816, 0x87A4A6, 0xC7D6D7, 0x647A7B, 0x7C989A]] = 2
_TABLE[[0xFFCC00, 0xE3B602, 0xFEE481, 0xCAA202]] = 3
_TABLE[[0xAE7640, 0xA06D3D, 0xBB844D]] = 4


def _tiles(labels, x, y):
    # 몸의 반높이가 반 칸보다 0.0787칸 커서 발을 기준으로 중심을 맞춘다.
    cols = np.arange(ceil(x - 6.05), floor(x + 6.05) + 1)
    rows = np.arange(ceil(y - 5.95), floor(y + 6.05) + 1)
    u = np.rint(32 + UNIT * (cols - x)).astype(int)
    v = np.rint(32 + UNIT * (y - rows + 0.0787)).astype(int)
    patches = np.lib.stride_tricks.sliding_window_view(labels, (4, 4))[
        (v - 2).clip(0, 60)[:, None], (u - 2).clip(0, 60)
    ]

    def cells(kind, limit):
        j, i = np.nonzero((patches == kind).sum(axis=(2, 3)) >= limit)
        return set(zip(cols[i].tolist(), rows[j].tolist()))

    bottom = dict.fromkeys(cols.tolist(), int(rows[0]))
    return cells(1, 8), cells(2, 1), cells(3, 1), cells(4, 5), bottom


class Reader:
    def __init__(self, cards=None):
        self.state = None
        self.corner = False
        self.facing = 1
        self.goal = None
        self.ground = set()
        self.crates = set()
        self.bottom = {}
        self.danger = set()

    def read(self, rgb):
        r, g, b = rgb.transpose(2, 0, 1)
        labels = _TABLE[(r.astype(np.int32) * 256 + g) * 256 + b]
        if self.state is None:
            # 흔들기 뒤에 왼쪽 벽과 바닥이 함께 붙어 보이면 출발점이다.
            here = (
                np.count_nonzero(labels[20:35, 26:29] == 1) > 36
                and np.count_nonzero(labels[35:38, 30:42] == 1) > 29
            )
            if self.corner and here:
                self.state = (0.0, 0.0, 0.0, 0.0)
            self.corner = here
        danger = set()
        walls = self.ground
        if self.state is not None:
            x, y = self.state[:2]
            ground, danger, goals, crates, bottom = _tiles(labels, x, y)
            self.ground.update(ground)
            self.danger.update(danger)
            self.crates.update(crates)
            # 상자는 아래에서 통과하고 위에서만 밟는다.
            walls = self.ground | {(i, j) for i, j in self.crates if j + 1 <= y + 0.01}
            if goals:
                self.goal = max(goals)
            for i, j in bottom.items():
                self.bottom[i] = min(self.bottom.get(i, j), j)
        return {
            "player": None if self.state is None else tuple(v * UNIT for v in self.state),
            "unit": UNIT,
            "charged": False,
            "walls": frozenset(walls),
            "danger": frozenset(self.danger),
            "goal": self.goal,
            "facing": self.facing,
            "verified": self.goal is not None,
            "bottom": self.bottom.copy(),
            "visible": frozenset(danger),
            "breakable": frozenset(),
            "progress": (1, 0),
            "jump": 1.5 * UNIT,
            "mix": 0.2,
        }

    def update(self, feats, action):
        if self.state is None:
            return
        x, y, vx, vy = self.state
        ground = supported(feats["walls"], x, y)
        d = action // 3 - 1 if action < 9 else 0
        self.facing = d or self.facing
        launch = action < 9 and action % 3 == 2 and ground and vy == 0
        # 작은 가로 속도는 사라진다. 공통 이동 계산을 거친 뒤 속도가 영이 되게 역산한다.
        mix = 0.2 if ground else 0.03
        if abs(vx * (1 - mix) + d * mix * 0.5) < mix * 0.5:
            vx = -d * mix * 0.5 / (1 - mix)
        if ground:
            vy = 0.0
        self.state = advance(
            feats["walls"], (x, y, vx, max(vy, -1.3)), d, launch, launch, jump=1.5, mix=0.2
        )
