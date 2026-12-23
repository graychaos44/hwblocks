"""기체와 탄의 위치를 추적하고 실제 입력으로 다음 위치를 예측한다."""

from ... import perceive
from ...decide import MOVES, advance


class Reader:
    def __init__(self, cards=None):
        self.matcher = getattr(cards, "_centroid_nearest_track", None)
        self.pos = None
        self.vx, self.vy = 0.0, 0.0
        self.fighters = []
        self.shells = []
        self.shots = []

    def read(self, rgb):
        me, red, orange = perceive.separate(rgb)
        pos = perceive.player_position(me, self.pos)
        if pos is not None:
            self.fighters = perceive.track_enemies(
                self.fighters, perceive.enemies(red), self.matcher
            )
            self.shots, other = perceive.split_fire(orange, self.shots, self.fighters, pos)
            self.shells = perceive.track_bullets(
                self.shells, perceive.bullets(other), pos, self.matcher
            )
        return {
            "player": pos,
            "velocity": (self.vx, self.vy),
            "fighters": tuple((e.x, e.y, e.vx, e.vy, e.hits, e.lost, 3.6) for e in self.fighters),
            "shells": tuple((b.x, b.y, b.vx, b.vy, 3.2) for b in self.shells),
            "shots": tuple(self.shots),
            "forward": (1, 0),
            "bounds": (1.6, 1.6, 62.4, 62.4),
            "acceleration": 1.35,
        }

    def update(self, feats, action):
        if feats["player"] is None:
            return
        x, y = feats["player"]
        ax, ay = MOVES[action if action < 9 else 4]
        nx, self.vx = advance(x, self.vx, ax)
        ny, self.vy = advance(y, self.vy, ay)
        self.pos = nx, ny
        self.shots = [(sx + 3.2, sy) for sx, sy in self.shots if sx < 63]
        if action == 9 or action >= 11:
            self.shots.append((nx + 1.6, ny))
