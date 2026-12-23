"""출발 벽을 원점으로 맞추고 시야가 이동해도 칸의 위치를 유지한다."""

from ...new_cards import advance
from ...perceive import classify, find_goal, in_corner, player, tiles

UNIT = 6.4


class Reader:
    def __init__(self, cards=None):
        self.corner = False
        # 출발점에 선 몸의 중심을 원점으로 삼는다. 위치와 속도는 화면과 직전 입력으로 추정한다.
        self.state = None
        self.walls = set()
        self.danger = set()
        self.goal = None
        self.verified = False
        self.bottom = {}
        self.facing = -1
        self.visible_danger = set()

    def observe(self, labels):
        x, y, _, _ = self.state
        walls, danger, goals, box = tiles(labels, x, y)
        self.walls.update(walls)
        self.visible_danger = danger
        self.danger.update(danger)
        x0, x1, y0, _ = box
        for i in range(x0, x1 + 1):
            self.bottom[i] = min(y0, self.bottom.get(i, y0))
        self.goal, self.verified = find_goal(goals, self.walls, box, x, self.goal, self.verified)

    def read(self, rgb):
        # 가로 이동은 왼쪽 1, 정지 4, 오른쪽 7이다. 충전은 각각 2, 5, 8이다.
        # 표창은 10으로 앞쪽 대각선 위에, 11로 바로 위에 던진다.
        labels = classify(rgb)
        _, charged = player(labels)
        if self.state is None:
            # 무작위 시작 동작으로 생긴 속도와 높이를 왼쪽 벽과 바닥에서 맞춘다.
            ready = in_corner(labels) and not charged
            if self.corner and ready:
                self.state = (0.0, 0.0, 0.0, 0.0)
            self.corner = ready
        self.labels = labels
        if self.state is not None:
            self.observe(labels)
        return {
            "player": None if self.state is None else tuple(v * UNIT for v in self.state),
            "unit": UNIT,
            "charged": charged,
            "walls": frozenset(self.walls),
            "danger": frozenset(self.danger),
            "goal": self.goal,
            "facing": self.facing,
            "verified": self.verified,
            "bottom": self.bottom.copy(),
            "visible": frozenset(self.visible_danger),
            "breakable": frozenset(self.danger),
            "progress": (1, 0),
            "jump": 1.25 * UNIT,
            "mix": 0.5,
        }

    def update(self, feats, action):
        if self.state is None:
            return
        charged = feats["charged"]
        steer = action // 3 - 1 if action < 9 else 0
        if steer:
            self.facing = steer
        charging = action % 3 == 2
        self.state = advance(self.walls, self.state, steer, charged and not charging, charging)
