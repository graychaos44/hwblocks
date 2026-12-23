"""지형과 몸의 이동량으로 도약, 착지, 장애물 제거를 비교한다."""

from functools import partial
from math import floor

from .new_cards import advance, air_steer, crossing_x, shot_time, supported


class Decision:
    def __init__(self, cards=None):
        self.controller = getattr(cards, "_pd_controller", None)
        self.cleared = set()
        self.seen = {}
        self.base = 0.0
        self.takeoff_x = 0.0
        self.shot = None
        self.tried = set()
        self.repositioned = set()
        self.underpass = None

    def plan_terrain(self, x, y):
        # 눈에 보인 발판과 아래쪽이 아직 드러나지 않은 구간을 구분한다.
        self.risk = {(i, j) for i, j in self.danger if x - 5 < i < x + 8}
        # 바로 아래가 위험한 바닥과 천장을 착지 후보에서 뺀다.
        surfaces = {(a, b + 1) for a, b in self.walls if (a, b + 1) not in self.walls}
        ledges = [
            (i, j)
            for i, j in surfaces
            if (self.forward == 0 or 3 < i < x + 7)
            and j <= self.base + floor(self.jump_height)
            and (i, j) not in self.danger
            and (i, j - 2) not in self.walls
        ]
        self.front = max((i for i, j in ledges), default=3)
        self.target = self.goal or max(
            ledges,
            key=lambda z: (
                self.forward * (z[0] + 0.6 * z[1]) + self.up * (z[1] - 0.2 * abs(z[0] - x))
            ),
            default=(x + 4, y),
        )

        self.traps = set()
        for i, j in ledges:
            # 윗칸이 다섯 칸 이상 높으면 바로 아래층에서는 더 올라갈 수 없다.
            if (
                any(
                    (i + 1, h) in self.walls and (i + 1, h + 1) not in self.walls
                    for h in (j + 4, j + 5)
                )
                and (i - 1, j - 1) not in self.walls
            ):
                self.traps.update((z, j) for z in range(i, i + 5))
        self.explore = None
        self.drop = None
        overhead = any(
            (i, j) in self.walls and (i, j + 1) not in self.walls
            for i in range(self.front - 1, self.front + 4)
            for j in range(round(self.base) + 1, round(self.base) + 6)
        )
        if (
            self.forward
            and not overhead
            and self.front <= self.takeoff_x + 0.4
            and self.edge >= self.front + 4
            and not self.goal
        ):
            self.explore = self.front + 5.7
            for i in range(self.front + 1, self.edge + 1):
                for j in range(round(self.base) - 1, round(self.base) + 7):
                    if (
                        (i, j) in self.walls
                        and (i, j + 1) in self.walls
                        and (i, j - 1) not in self.walls
                    ):
                        self.explore = i + 1.35
                        if self.bottom.get(i, 999) > j - 11:
                            self.drop = (i, j - 10)
                        break
                if self.drop:
                    break

    def shoot(self, charged):
        # 충전 중 공격하면 도약이 먼저 일어나므로 투사체는 발이 땅에 닿고 충전하지 않을 때만 쓴다.
        x, y, vx, _ = self.state
        if self.retreat_target is not None:
            return self.retreat(self.state, self.retreat_target)
        if charged or not supported(self.walls, x, y):
            return None
        moved = self.advance(self.state, 0)
        for target in sorted(self.risk):
            i, j = target
            if (
                target not in self.breakable
                or target in self.tried
                or not (-1.2 < i - x < 5.68 and 1 < j - y < 6)
            ):
                continue
            if (
                j - y in (3, 4)
                and 3.4 <= i - x <= 4.8
                and self.facing == -1
                and shot_time(
                    self.walls,
                    (x + 0.35, y),
                    target,
                    (0.70710678, 0.70710678),
                    self.risk - {target},
                )
            ):
                return 7
            if (
                j - y == 5
                and target not in self.repositioned
                and 1.5 < i - x < 5.3
                and all(
                    (k, j - 6) in self.walls and (k, j - 5) not in self.walls
                    for k in range(i - 4, round(x) + 1)
                )
            ):
                if i - x < 4.45:
                    return 1
                if self.facing == -1:
                    self.repositioned.add(target)
                    return 7
            vertical = j - y >= 4 and abs(moved[0] - i) < 0.73
            if j - y == 2 and i - x < 2.85 and (i - x < 1.6 or self.facing == -1):
                # 머리 위 위험물이 도약을 가로막으면 뒤로 물러나 사선을 만든다.
                if all(
                    (k, j - 3) in self.walls and (k, j - 2) not in self.walls
                    for k in range(i - 3, round(x) + 1)
                ):
                    if i - x < 2.25:
                        return 1
                    if self.facing == -1:
                        return 7
                elif (
                    target not in self.repositioned
                    and i - x < 1.5
                    and (i - 2, j - 3) in self.walls
                    and (i - 1, j - 3) in self.walls
                ):
                    if i - x - vx > 1.20 or vx < -0.38:
                        self.repositioned.add(target)
                    return 1
            if vertical:
                hit = shot_time(self.walls, moved[:2], target, (0.0, 1.0), self.risk - {target})
            else:
                if self.facing == -1 or abs((j - y) - (i - moved[0])) > 1.45:
                    continue
                hit = shot_time(
                    self.walls, moved[:2], target, (0.70710678, 0.70710678), self.risk - {target}
                )
            if not hit:
                continue
            # 투사체가 날아가는 동안 뒷걸음칠 발판이 넉넉한지 검사한다.
            s = moved
            for _ in range(hit + 5):
                a = self.retreat(s, target)
                s = self.advance(s, a // 3 - 1)
                if not supported(self.walls, *s[:2]) or any(
                    abs(s[0] - u) < 1.001 and abs(s[1] - v) < 1.001 for u, v in self.risk
                ):
                    break
            else:
                if max(abs(i - s[0]), abs(j - s[1])) > 3.24:
                    self.tried.add(target)
                    self.shot = (target, hit + 5)
                    return 11 if vertical else 10
        return None

    def retreat(self, s, target):
        return 1 if target[1] - s[1] < 3.25 and target[0] - s[0] - s[2] < 3.34 else 4

    def landing(self, s):
        x, y = s[:2]
        # 전진과 높이를 함께 보되 머리 위가 막힌 아래층은 피한다.
        score = x + 0.48 * y
        if self.goal:
            gx, gy = self.goal
            score = x + 0.48 * gy - 0.12 * abs(y - gy)
            if x > gx - 1 and y > gy + 1:
                score -= 2
        # 진행 축을 따라 얻는 거리와 다음 발판의 중심에서 벗어난 거리를 비교한다.
        score = self.forward * score + self.up * (y - 0.65 * abs(x - self.target[0]))
        i, j = round(x), round(y)
        if self.forward and ((i, j) in self.traps or (floor(x + 0.99), j) in self.traps):
            score -= 12.0
        if any(
            (k, h) in self.walls and (k, h + 1) not in self.walls
            for h in range(j + 1, j + 6)
            for k in (floor(x + 0.01), floor(x + 0.99))
        ):
            score -= 6.0 * self.forward
        if (i, j - 1) not in self.walls:
            score -= 0.45
        return score

    def flight(self, s, first, launch, follow):
        # 공중에서 조향할 수 있는 동안만 앞을 살핀다.
        for t in range(21):
            x, y, vx, vy = s
            if t == 0:
                d = first
            elif follow is None:
                d = air_steer(self.target[0] - x, vx, self.controller)
            else:
                d = follow
            s = self.advance(s, d, launch and t == 0)
            x, y, vx, vy = s
            if self.goal and abs(x - self.goal[0]) < 0.999 and abs(y - self.goal[1]) < 0.999:
                return 100 - 0.12 * t
            if self.risk and any(abs(x - i) < 1.005 and abs(y - j) < 1.005 for i, j in self.risk):
                return -100 + t
            if vy <= 0 and supported(self.walls, x, y):
                return self.landing(s) - 0.04 * t
            if self.drop and vy < 0 and x > self.front + 0.99:
                i, height = self.drop
                if y <= height + 0.01 and y - vy > height:
                    across = crossing_x(s, height)
                    if across >= i - 0.94:
                        return (
                            self.front
                            + 0.48 * self.base
                            + 3.0
                            - 0.6 * abs(across - i - 0.35)
                            - 0.04 * t
                        )
            elif self.explore and vy < 0 and y < self.base - 0.1 and x > self.front + 0.99:
                if self.bottom.get(round(x), 999) > y - 1.7:
                    return (
                        self.front + 0.48 * self.base + 2.4 - 0.4 * abs(x - self.explore) - 0.04 * t
                    )
            if y < self.base - 10 and vy < 0:
                break
        # 아직 보지 못한 오른편은 안전한 착지점이 하나도 없을 때만 고른다.
        return -15 + min(x, self.edge + 1) if x > self.edge else -60 + x

    def decide(self, charged):
        s = self.state
        x, y, vx, _ = s
        ground = supported(self.walls, x, y)
        choices = []
        if charged and ground and self.target[1] < y:
            # 낮은 위험물이 있는 넓은 틈은 상승 중에 부딪히지 않는 범위까지 도움닫기한다.
            run = self.advance(s, 1, charging=True)
            if supported(self.walls, *run[:2]) and any(
                1.98 < i - run[0] < 2.30 and j == y + 2 for i, j in self.risk
            ):
                return 8
        # 목표 위로 발판이 이어지면 왼쪽 끝을 돌아 아래 통로로 진입한다.
        if self.goal and self.verified and self.forward:
            self.underpass = None
            gx, gy = self.goal
            for h in range(gy + 1, gy + 6):
                if (gx, h) in self.walls and (gx - 1, h) in self.walls:
                    self.underpass = h
                    break
            if self.underpass is not None and not charged:
                if y >= self.underpass + 0.99:
                    return 1
                if y <= self.underpass - 0.99:
                    return 7
        if ground and not charged:
            # 떨어진 층 위로 지붕이 뻗어 있으면 왼쪽 틈에서 다시 뛰어오른다.
            for h in range(round(y) + 1, round(y) + 5):
                k = floor(x + 0.99)
                if self.forward and (k, h) in self.walls and (k, h + 1) not in self.walls:
                    while (k, h) in self.walls:
                        k -= 1
                    if k < x - 0.05 and all(
                        (i, round(y) - 1) in self.walls for i in range(k, floor(x) + 1)
                    ):
                        return 1
            # 디딜 여유가 있으면 더 가까이 가서 다음 단의 윗면까지 살핀다.
            i, j = round(x), round(y)
            if (
                self.forward
                and x > 3
                and not self.goal
                and (i + 1, j - 1) in self.walls
                and (i + 1, j) not in self.walls
                and (i + 2, j) not in self.walls
                and not any(x - 2 < a < x + 4 and j <= b <= j + 5 for a, b in self.risk)
                and not any((i + 1, h) in self.walls for h in range(j + 1, j + 6))
                and (i, j) not in self.traps
            ):
                return 7
            # 달려서 충전할 때에는 다음 발 디딜 곳까지 확인한다.
            for d in (1, 0, -1):
                takeoff = self.advance(s, d, charging=True)
                if not supported(self.walls, *takeoff[:2]):
                    continue
                best = max(
                    self.flight(takeoff, first, True, follow)
                    for first in (1, 0, -1)
                    for follow in (1, None, 0, -1)
                )
                choices.append((best - 0.1, 5 + 3 * d))
            walking = self.advance(s, 1)
            if self.forward and walking[0] > x + 0.05:
                walk_score = self.flight(s, 1, False, 1)
                if supported(self.walls, *walking[:2]) or (not self.explore and walk_score > x - 6):
                    choices.append((walk_score + 0.45, 7))
        else:
            for d in (1, 0, -1):
                score = max(
                    self.flight(s, d, ground and charged, follow) for follow in (1, None, 0, -1)
                )
                choices.append((score, 4 + 3 * d))
        if (
            ground
            and not charged
            and (not self.forward or not choices or max(choices)[0] < self.landing(s) + 0.35)
        ):
            for d in (-1, 0, 1):
                nxt = self.advance(s, d)
                if supported(self.walls, *nxt[:2]):
                    choices.append((self.landing(nxt) - 0.2, 4 + 3 * d))
        if not choices:
            return 7
        if ground:
            # 같은 자리에서 다시 막혔다면 아직 덜 시도한 도약 방향을 우선한다.
            key = (round(3 * x), round(y), round(vx * 3), charged)
            counts = self.seen.setdefault(key, {})
            _, action = max((score - counts.get(a, 0) * 2, a) for score, a in choices)
            counts[action] = counts.get(action, 0) + 1
            return action
        return max(choices)[1]

    def observe(self, feats):
        """학생이 조작할 때도 착지점과 먼저 날아간 투사체의 경과 시간을 갱신한다."""
        if feats["player"] is None:
            return
        unit = feats["unit"]
        x, y, vx, vy = (v / unit for v in feats["player"])
        # 화소를 칸으로 되돌릴 때 정수 높이의 반올림 오차를 없앤다.
        if abs(y - round(y)) < 1e-12:
            y = round(y)
        self.state = x, y, vx, vy
        self.walls = feats["walls"]
        self.cleared.difference_update(feats["visible"])
        self.danger = feats["danger"] - self.cleared
        self.breakable = feats["breakable"]
        self.goal, self.verified = feats["goal"], feats["verified"]
        self.bottom, self.facing = feats["bottom"], feats["facing"]
        self.edge = max(self.bottom, default=0)
        self.forward, self.up = feats["progress"]
        self.jump_height = (feats["jump"] / unit) ** 2 / 0.4 + 0.5
        self.advance = partial(advance, self.walls, jump=feats["jump"] / unit, mix=feats["mix"])
        x, y = self.state[:2]
        if supported(self.walls, x, y):
            self.base = y
            self.takeoff_x = x
        self.plan_terrain(x, y)
        self.retreat_target = None
        if self.shot:
            target, wait = self.shot
            if wait > 0:
                self.shot = (target, wait - 1)
                self.retreat_target = target
            else:
                self.shot = None
                if target not in feats["visible"]:
                    self.cleared.add(target)
                    self.risk.discard(target)
                    self.seen.clear()

    def choose(self, feats):
        if feats["player"] is None:
            return 1
        self.observe(feats)
        charged = feats["charged"]
        action = self.shoot(charged)
        if action in (1, 7) and not self.shot:
            aim = self.advance(self.state, action // 3 - 1)
            if (
                (action == 1 and self.state[0] <= 0.01)
                or not supported(self.walls, *aim[:2])
                or any(abs(aim[0] - i) < 1.001 and abs(aim[1] - j) < 1.001 for i, j in self.risk)
            ):
                action = None
        if action is None:
            action = self.decide(charged)
        return action
