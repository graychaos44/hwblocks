"""줄별 장애물과 발판의 이동을 예측해 도약 시점을 정한다."""

from typing import NamedTuple

from .new_cards import crossing_gap, transfer_windows

LEFT, DOWN, WAIT, UP, RIGHT = 1, 3, 4, 5, 7
# 속도가 완전히 사라져 다음 도약을 받아들일 때까지 걸리는 길이다.
JUMP = 6
SHIFTS = sorted(range(-7, 8), key=abs)


def bank_action(shift, aligned):
    if shift < 0:
        return LEFT
    if shift > 0:
        return RIGHT
    return aligned


class Lane(NamedTuple):
    centers: tuple
    speed: float
    support: int


class Decision:
    def __init__(self, cards=None):
        pass

    def _gap(self, k, x, start, end, delay=0):
        lane = self.lanes[k]
        gap = crossing_gap(x, lane.centers, lane.speed, delay + start, delay + end)
        # 진입하는 차가 아직 보이지 않을 때는 경계에서 올 수 있는 거리도 뺀다.
        # 출발 전 대기는 매 걸음 다시 판단하므로 실제 도약 뒤에 필요한 거리만 확보한다.
        if lane.support < 6:
            incoming = min(x, 9 - x)
            fastest = 0.12
        else:
            incoming = x if lane.speed > 0 else 9 - x
            fastest = min(0.12, abs(lane.speed) + 0.16 / lane.support)
        error = 0.12 if not lane.support else 0.14 / lane.support
        seen = gap - 0.9 - 0.16 - error * (end + delay)
        unseen = incoming + 0.12 - fastest * end - 0.9
        return min(seen, unseen)

    def _road(self, x, row):
        if row == self.n:
            return UP
        if row:
            # 시작 동작에 밀려 차로에 남았을 때도 다음 줄을 새로 확인한다.
            if self._gap(row + 1, x, 2, JUMP + 2) > -0.08:
                return UP
            if row == 1 or self._gap(row - 1, x, 1, JUMP + 2) > 0:
                return DOWN
            if self._gap(row, x, 1, 2) >= 0:
                return WAIT
            return UP

        # 한 줄에 진입한 둘째 걸음부터 그 줄을 떠나는 점프의 둘째 걸음까지 겹친다.
        best = (float("inf"), WAIT)
        for shift in SHIFTS:
            target = x + shift
            travel = abs(shift) * JUMP
            if not 1.1 < target < 7.9 or travel >= best[0]:
                continue
            for wait in range(0, 23, 2):
                delay = travel + wait
                if delay >= best[0]:
                    break
                if all(
                    self._gap(k, target, (k - 1) * JUMP + 2, k * JUMP + 2, delay) >= 0
                    for k in range(1, self.n + 1)
                ):
                    action = bank_action(shift, WAIT if wait else UP)
                    score = delay + 0.5 * abs(shift) + 0.3 * abs(target - 4.5)
                    if score < best[0]:
                        best = (score, action)
                    break
        if best[0] < float("inf"):
            return best[1]
        return RIGHT if x < 3.5 else LEFT if x > 5.5 else WAIT

    def _route(self, row, x, delay):
        # 보이는 통나무로 건널 수 있는 경로 가운데 기다림이 가장 짧은 길을 고른다.
        if row == self.n * 2 + 1:
            return 0, UP
        bank = row == self.n + 1
        drift = 0.0 if bank else self.lanes[row].speed
        lane = self.lanes[row + 1]
        if not lane.support or not lane.centers:
            return float("inf"), WAIT
        targets = [c + delay * lane.speed for c in lane.centers]
        best = (float("inf"), WAIT)
        for wait, error in transfer_windows(x, drift, targets, lane.speed, 1, 2, 0.22, 90):
            if wait + JUMP >= best[0]:
                continue
            # 첫 걸음까지는 원래 통나무가, 둘째 걸음부터 새 통나무가 몸을 옮긴다.
            takeoff = x + (wait + 1) * drift
            landing = takeoff + (JUMP - 1) * lane.speed
            if not (0.85 < takeoff < 8.15 and 0.85 < landing < 8.15):
                continue
            tail, _ = self._route(row + 1, landing, delay + wait + JUMP)
            cost = wait + JUMP + tail + error * 2
            if cost < best[0]:
                best = (cost, WAIT if wait else UP)
        return best

    def _water(self, x, row):
        bank = self.n + 1
        if row == bank:
            best = (float("inf"), WAIT)
            for shift in SHIFTS:
                target = x + shift
                delay = abs(shift) * JUMP
                if not 0.85 < target < 8.15 or delay >= best[0]:
                    continue
                cost, action = self._route(row, target, delay)
                cost += delay + abs(shift)
                if cost < best[0]:
                    best = (cost, bank_action(shift, action))
            if best[0] < float("inf"):
                return best[1]
            return RIGHT if x < 2.5 else LEFT if x > 6.5 else WAIT

        cost, action = self._route(row, x, 0)
        if cost < float("inf"):
            return action
        # 방금 지나치려는 마지막 발판은 중심이 조금 어긋나도 탈 수 있다.
        drift = self.lanes[row].speed
        ahead = self.lanes[row + 1]
        if (
            row == 2 * self.n
            and 0.8 < x < 8.2
            and any(transfer_windows(x, drift, ahead.centers, ahead.speed, 1, 2, 0.30, 0))
        ):
            return UP
        # 계획한 길이 막혔으면 바깥으로 떠내려가기 전에 강둑 쪽으로 되돌아간다.
        if row == bank + 1:
            if not 1.3 < x + 12 * drift < 7.7:
                return DOWN
        else:
            behind = self.lanes[row - 1]
            if any(transfer_windows(x, 0, behind.centers, behind.speed, 0, 2, 0.25, 0)):
                return DOWN
        return WAIT

    def choose(self, feats):
        point = feats["player"]
        if point is None:
            return WAIT
        unit = feats["unit"]
        x, y = (z / unit for z in point)
        self.n = feats["lane_count"]
        self.lanes = {
            k: Lane(
                tuple(c / unit for c in centers), feats["speeds"][k] / unit, feats["support"][k]
            )
            for k, centers in feats["centers"].items()
        }
        if not self.n:
            return UP

        if feats["busy"]:
            return WAIT

        row = max(0, round(y - 0.4))
        if row <= self.n:
            action = self._road(x, row)
        elif row <= 2 * self.n + 1:
            action = self._water(x, row)
        else:
            action = UP
        return action
