"""벽과 출구를 읽고 양쪽이 던진 공의 위치와 남은 시간을 추적한다."""

from ... import perceive as vision
from ...decide import DIR


class Reader:
    def __init__(self, cards=None):
        self.bg = None
        self.pos = self.facing = self.exit = None
        self.velocity = (0.0, 0.0)
        self.wait = 0
        self.foes = []
        self.incoming = []
        self.outgoing = []
        self.pending = set()

    def _map(self, code):
        self.bg = code
        self.theme = vision.enemy_theme(code)
        self.walls = vision.walls(code)
        self.exit = vision.door(code)

    def _in_play(self, x, y):
        return (
            1.6 <= x <= 62.4
            and 1.6 <= y <= 62.4
            and all(
                x <= l - 1.6 or x >= r + 1.6 or y <= t - 1.6 or y >= b + 1.6
                for l, t, r, b in self.walls
            )
        )

    def _pending(self):
        # 이미 날아가는 공이 맞힐 적은 다음 표적에서 잠시 뺀다.
        pending = set()
        flying = []
        for x, y, vx, vy in self.outgoing:
            x, y = x + vx, y + vy
            if not self._in_play(x, y):
                continue
            u, v = x, y
            for dt in range(42):
                if not self._in_play(u, v):
                    break
                hit = False
                for i, (ex, ey, dx, dy, *_) in enumerate(self.foes):
                    if abs(ex + dx * dt - u) < 4.65 and abs(ey + dy * dt - v) < 4.65:
                        pending.add(i)
                        hit = True
                        break
                if hit:
                    break
                u, v = u + vx, v + vy
            if dt:
                flying.append((x, y, vx, vy))
        self.outgoing = flying
        return pending

    def read(self, rgb):
        code = vision.pack(rgb)
        if self.bg is None:
            self._map(code)
        self.pos, self.velocity, self.facing = vision.locate(
            code, self.facing, self.pos, self.velocity
        )
        if self.pos is not None:
            self.foes, self.incoming = vision.track(
                code, self.bg, self.theme, self.pos, self.foes, self.incoming, self._in_play
            )
            self.pending = self._pending()
            if not self.foes or self.exit is None:
                door = vision.door(code)
                if door is not None:
                    self.exit = door
        return {
            "player": self.pos,
            "velocity": self.velocity,
            "facing": self.facing,
            "foes": tuple((*e, 6.4) for e in self.foes),
            "incoming": tuple(self.incoming),
            "walls": self.walls,
            "door": self.exit,
            "collectibles": (),
            "throw": True,
            "wait": self.wait,
            "pending": frozenset(self.pending),
        }

    def update(self, feats, action):
        if self.pos is None:
            return
        if action < 9 and action != 4:
            self.facing = action
        dx, dy = DIR[action if action < 9 else 4]
        self.velocity = (0.45 * self.velocity[0] + 1.08 * dx, 0.45 * self.velocity[1] + 1.08 * dy)
        if action == 9:
            # 무작위 시작 구간의 마지막 투구 시점은 알 수 없어 직접 시도한 투구부터 간격을 잰다.
            ux, uy = DIR[self.facing]
            self.outgoing.append(
                (self.pos[0] + self.velocity[0], self.pos[1] + self.velocity[1], 1.6 * ux, 1.6 * uy)
            )
            self.wait = 6
        else:
            self.wait = max(0, self.wait - 1)
