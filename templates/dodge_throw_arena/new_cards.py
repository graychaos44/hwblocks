"""화면 좌표와 속도를 받아 길과 충돌 시점을 계산하는 도구들."""

from collections import deque

import numpy as np


def _slab(position, speed, low, high):
    """입력은 한 축의 위치, 속도와 두 경계. 출력은 경계 사이에 있는 시간 구간. 멈춘 축의 충돌도 판별한다."""
    moving = speed != 0
    inside = (low <= position) & (position <= high)
    divisor = np.where(moving, speed, 1.0)
    t, u = (low - position) / divisor, (high - position) / divisor
    left = np.where(moving, np.minimum(t, u), np.where(inside, -np.inf, np.inf))
    right = np.where(moving, np.maximum(t, u), np.where(inside, np.inf, -np.inf))
    return left, right


def ray_window(x, y, vx, vy, left, top, right, bottom):
    """충돌 구간

    입력은 위치와 속도, 사각형 네 경계의 실수나 배열. 출력은 진입과 이탈 시각.
    직선으로 날아가는 공이 장애물이나 움직이는 표적에 닿는 구간을 찾을 때 쓴다.
    """
    tx, ux = _slab(x, vx, left, right)
    ty, uy = _slab(y, vy, top, bottom)
    return np.maximum(tx, ty), np.minimum(ux, uy)


def first_block(x, y, vx, vy, walls, radius, horizon):
    """첫 차단

    입력은 공 위치와 속도 배열, 벽 목록, 반지름, 예측 길이. 출력은 첫 차단 걸음 배열.
    벽 너머의 적을 향해 던지는 일을 줄인다. 막히지 않으면 예측 길이에 하나를 더해 돌려준다.
    """
    end = np.full_like(x, horizon + 1.0)
    for l, t, r, b in walls:
        enter, leave = ray_window(x, y, vx, vy, l - radius, t - radius, r + radius, b + radius)
        step = np.maximum(1, np.ceil(enter))
        end = np.where(step <= leave, np.minimum(end, step), end)
    return end


def lead_hits(x, y, vx, vy, delay, blocked, target, radius):
    """앞질러 겨누기

    입력은 발사 위치와 공 속도, 대기와 차단 걸음 배열, 표적 위치와 속도, 허용 거리.
    출력은 후보마다 명중 여부, 첫 명중 걸음, 빗나가는 거리다. 이동 표적을 미리 겨눈다.
    """
    tx, ty, ux, uy = target[:4]
    dx, dy = tx + delay * ux - x, ty + delay * uy - y
    rx, ry = vx - ux, vy - uy
    enter, leave = ray_window(-dx, -dy, rx, ry, -radius, -radius, radius, radius)
    step = np.maximum(1.0, np.ceil(enter))
    hit = (step <= leave) & (step < blocked)
    speed = np.abs(rx) + np.abs(ry)
    near = (dx * np.sign(rx) + dy * np.sign(ry)) / np.where(speed > 0, speed, 1.0)
    near = np.maximum(1.0, np.minimum(near, blocked - 1))
    early, late = np.floor(near), np.ceil(near)
    error = np.minimum(
        np.maximum(np.abs(dx - early * rx), np.abs(dy - early * ry)),
        np.maximum(np.abs(dx - late * rx), np.abs(dy - late * ry)),
    )
    return hit, step, error


def open_segment(start, end, walls, pad):
    """직행 검사

    입력은 시작점, 끝점, 사각 벽 목록과 여유 폭. 출력은 직행 가능 여부. 경유지를 줄일 때 쓴다.
    """
    x, y = start
    dx, dy = end[0] - x, end[1] - y
    ix, iy = 1 / (dx or 1e-9), 1 / (dy or 1e-9)
    for l, t, r, b in walls:
        a, c = (l - pad - x) * ix, (r + pad - x) * ix
        d, e = (t - pad - y) * iy, (b + pad - y) * iy
        if max(0, min(a, c), min(d, e)) < min(1, max(a, c), max(d, e)):
            return False
    return True


def wave_path(grid, start, goal):
    """너비 우선 탐색

    입력은 막힌 칸이 참인 격자와 두 행열 쌍. 출력은 시작부터 목표까지 칸 목록.
    외부 길 찾기 카드 없이 상하좌우로 같은 비용의 길을 찾을 때 쓴다.
    """
    h, w = grid.shape
    parent = {start: None}
    queue = deque([start])
    while queue:
        cell = queue.popleft()
        if cell == goal:
            path = []
            while cell is not None:
                path.append(cell)
                cell = parent[cell]
            return path[::-1]
        r, c = cell
        for nxt in ((r - 1, c), (r + 1, c), (r, c - 1), (r, c + 1)):
            i, j = nxt
            if 0 <= i < h and 0 <= j < w and not grid[i, j] and nxt not in parent:
                queue.append(nxt)
                parent[nxt] = cell
    return []


def inertia_paths(actions, directions, decay, gain):
    """관성 경로

    입력은 후보별 방향 번호 행렬, 방향표, 감쇠율, 가속량. 출력은 누적 변위 두 배열과 초기 속도 계수.
    관성이 있는 캐릭터가 가속하거나 멈출 때 여러 이동 후보가 지나갈 자리를 미리 비교한다.
    """
    controls = np.asarray(directions)[actions]
    v = np.zeros((len(actions), 2))
    paths = np.empty_like(controls, dtype=float)
    for k in range(actions.shape[1]):
        v = decay * v + gain * controls[:, k]
        paths[:, k] = v
    paths = paths.cumsum(axis=1)
    inertia = np.cumsum(decay ** np.arange(1, actions.shape[1] + 1))
    return paths[:, :, 0].copy(), paths[:, :, 1].copy(), inertia


def narrow_gap(walls, radius, slack):
    """좁은 틈

    입력은 사각 벽 둘, 몸의 반지름, 추가 여유다. 출력은 통과 축, 입구, 출구, 옆축 중심 또는 없음.
    두 벽의 끝이 마주 보는 좁은 문에서 어느 축의 흔들림을 줄일지 찾는다.
    """
    if len(walls) != 2:
        return None
    first, second = walls
    for i in (0, 1):
        j = 1 - i
        start, end = max(first[i], second[i]), min(first[i + 2], second[i + 2])
        low, high = min(first[j + 2], second[j + 2]), max(first[j], second[j])
        if start < end and 2 * radius < high - low < 2 * radius + slack:
            return i, start - radius, end + radius, 0.5 * (low + high)
    return None


def lateral_options(position, velocity, center, offsets, inertia):
    """옆축 조향

    입력은 옆축 위치, 속도, 틈 중심, 후보별 변위 행렬, 관성 계수다. 출력은 유망한 후보 번호 배열.
    좁은 통로에 들어가는 시점을 바꿔 가며 가장 크게 흔들리는 폭이 작은 조향을 고른다.
    """
    delta = np.abs(position - center + velocity * inertia + offsets)
    peaks = np.maximum.accumulate(delta[:, ::-1], axis=1)[:, ::-1]
    cost = peaks + 0.025 * np.sum(delta, axis=1, keepdims=True)
    if len(cost) <= 4:
        return np.arange(len(cost))
    return np.unique(np.argpartition(cost, 3, axis=0)[:4])


def brake_toward(position, speed, target, decay, gain):
    """감속 조절

    입력은 한 축의 위치, 속도, 목표, 감쇠율과 가속량. 출력은 음수 방향, 정지, 양수 방향 중 하나.
    미끄러지는 바닥에서 감속 뒤 멈출 위치를 기준으로 다음 입력을 고른다.
    """
    residual = (target - position) * (1 - decay) - speed * decay
    return int(residual > gain * 0.5) - int(residual < -gain * 0.5)


def floor_clearance(walls):
    """바닥 여유

    입력은 사각 벽 목록, 출력은 두 화소 간격의 이동 격자에서 각 칸과 가장 가까운 벽 사이의 거리 배열.
    """
    y, x = np.mgrid[4:61:2, 4:61:2]
    free = np.full(x.shape, 100.0)
    for l, t, r, b in walls:
        dist = np.maximum(np.maximum(l - x, x - r), np.maximum(t - y, y - b))
        free = np.minimum(free, dist)
    return free
