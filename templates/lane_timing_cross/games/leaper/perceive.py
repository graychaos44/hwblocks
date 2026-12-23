"""줄별로 위치와 속도를 추적하고 실제 도약의 남은 시간을 센다."""

from ...decide import DOWN, JUMP, LEFT, RIGHT, UP
from ...new_cards import follow_centers, lane_velocity
from ...perceive import UNIT, frog_position, lane_count, visible_lanes


def position_filter(cards):
    smooth = getattr(cards, "_alpha_beta_filter", None)
    if smooth is not None:
        return lambda obs: float(smooth(obs, alpha=0.36, beta=0.045)[-1])
    # 카드가 없을 때는 현재 시점에 맞춘 좌표들의 산술평균으로 직접 보정한다.
    return lambda obs: sum(obs) / len(obs)


class Lane:
    def __init__(self, water):
        self.water = water
        self.tracks = []
        self.speed = 0.0
        self.support = 0
        self.centers = []

    def update(self, centers, smooth):
        self.tracks = follow_centers(self.tracks, centers)
        velocity, length = lane_velocity(self.tracks)
        if length >= max(4, self.support):
            cap = 0.075 if self.water else 0.12
            self.speed = max(-cap, min(cap, velocity))
            self.support = length
        self.centers = []
        for track in self.tracks:
            if len(track) >= 4:
                # 과거 좌표를 현재 시점으로 옮겨 정속 이동에 따른 지연을 없앤다.
                recent = track[-12:]
                residual = [p + (len(recent) - i - 1) * self.speed for i, p in enumerate(recent)]
                x = smooth(residual)
            else:
                x = track[-1]
            self.centers.append(x)


class Reader:
    def __init__(self, cards=None):
        self.smooth = position_filter(cards)
        self.n = None
        self.lanes = {}
        self.pending = None
        self.busy = 0

    def _observe(self, rgb, x, y):
        if self.n is None:
            self.n = lane_count(rgb)
            for k in range(1, self.n + 1):
                self.lanes[k] = Lane(False)
                self.lanes[k + self.n + 1] = Lane(True)
        for k, centers in visible_lanes(rgb, self.n, x, y).items():
            self.lanes[k].update(centers, self.smooth)

    def read(self, rgb):
        point = frog_position(rgb)
        if point is not None:
            self._observe(rgb, *point)
            # 도약은 실제로 움직인 화면부터 센다. 학생이 고른 걸음도 똑같이 반영한다.
            if self.pending is not None:
                x, y = point
                a, px, py = self.pending
                self.pending = None
                if (
                    (a == UP and y - py > 0.23)
                    or (a == DOWN and py - y > 0.23)
                    or (a == RIGHT and x - px > 0.23)
                    or (a == LEFT and px - x > 0.23)
                ):
                    self.busy = JUMP - 1
        return {
            "player": None if point is None else tuple(v * UNIT for v in point),
            "lane_count": self.n,
            "unit": UNIT,
            "busy": self.busy,
            "support": {k: lane.support for k, lane in self.lanes.items()},
            "centers": {k: tuple(c * UNIT for c in lane.centers) for k, lane in self.lanes.items()},
            "speeds": {k: lane.speed * UNIT for k, lane in self.lanes.items()},
        }

    def update(self, feats, action):
        if feats["player"] is None or not self.n:
            return
        if self.busy:
            self.busy -= 1
        elif action in (LEFT, DOWN, RIGHT, UP):
            self.pending = action, *(v / UNIT for v in feats["player"])
