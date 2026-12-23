"""관성과 충돌 범위가 있는 게임용 계산 조각."""

from functools import lru_cache

import numpy as np


def lane_contact(dx, dy, vx, vy, radius):
    # 입력은 표적의 상대 위치와 상대 속도, 합친 반경이다.
    # 출력은 다음 걸음부터 네모 충돌 범위로 들어오는 첫 걸음 수다. 빗나가면 0이다.
    # 수평 사격에서 움직이는 표적을 앞질러 겨누고 이미 날아가는 탄의 명중을 예측한다.
    closing = -vx
    if closing <= 0:
        return 0
    t = max(1, int((dx - radius) / closing) + 1)
    while dx - t * closing > -radius:
        if abs(dy + vy * t) < radius:
            return t
        t += 1
    return 0


def brake_point(position, velocity, decay):
    # 입력은 현재 위치, 속도와 한 걸음 뒤 남는 속도 비율이다. 출력은 관성 이동이 끝날 위치다.
    # 제동 거리를 고려해 사격선에 맞출 때 쓴다.
    return position + velocity * decay / (1 - decay)


@lru_cache(maxsize=8)
def _paths(directions, decay, acceleration, horizon):
    # 입력은 방향 쌍 튜플과 감쇠율, 가속량, 예측 길이다. 출력은 방향 전환별 이동량 배열이다.
    # 반복되는 회피 경로 계산에서 위치와 초기 속도에 무관한 부분을 재사용한다.
    t = np.arange(1, horizon + 1, dtype=float)
    residual = (1 - decay**t) / (1 - decay)
    start = acceleration * residual
    follow = acceleration * (t - residual) / (1 - decay)
    moves = np.asarray(directions, dtype=float)
    paths = moves[:, None, :, None] * start + moves[None, :, :, None] * follow
    return t, decay * residual, paths[:, :, 0], paths[:, :, 1]


def escape_cost(state, hazards, directions, bounds, decay, acceleration, horizon=6):
    # 입력은 내 위치와 속도 네 값, 위험물별 위치와 속도와 충돌 반경과 여유 폭 여섯 값,
    # 방향 쌍 튜플, 이동 범위 네 값, 감쇠율, 가속량, 예측 길이다.
    # 출력은 첫 방향별 최소 위험 점수 배열이다. 탄막에서 다음에 꺾을 공간까지 살핀다.
    if not hazards:
        return np.zeros(len(directions))
    # 첫 방향과 그 직후의 방향 조합을 모두 비교한다. 매 화면에서 첫 행동만 채택한다.
    x, y, vx, vy = state
    left, top, right, bottom = bounds
    t, rest, dx, dy = _paths(directions, decay, acceleration, horizon)
    xs = np.clip(x + rest * vx + dx, left, right)
    ys = np.clip(y + rest * vy + dy, top, bottom)
    # 가로와 세로 거리가 모두 반경보다 작을 때 부딪친다. 가까운 미래에 더 큰 비용을 준다.
    risk = 0.0
    for hx, hy, ux, uy, radius, gap in hazards:
        d = np.maximum(np.abs(xs - (hx + t * ux)), np.abs(ys - (hy + t * uy))) - radius
        danger = (
            300 * np.maximum(0.0, 0.8 - d)
            + 1800 * (d < 0.04)
            + 7 * np.maximum(0.0, 1.0 - d / gap) ** 2
        )
        risk = risk + danger
    return (risk / (t**1.15)).sum(axis=2).min(axis=1)
