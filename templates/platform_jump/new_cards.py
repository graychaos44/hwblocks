"""칸 중심을 정수 좌표로 두고 오른쪽과 위쪽이 양수인 발판 게임에 쓴다."""

from math import floor, sqrt


# 입력은 벽돌 집합과 몸 중심 좌표, 출력은 발밑 지지 여부다. 끝에 살짝 걸친 착지도 찾는다.
def supported(walls, x, y):
    low = floor(y - 0.01)
    return (floor(x + 0.01), low) in walls or (floor(x + 0.99), low) in walls


# 입력은 벽돌 집합과 몸 중심 좌표, 출력은 한 칸짜리 몸과 벽이 겹치는지 여부다. 벽과 천장 검사에 쓴다.
def blocked(walls, x, y):
    i, j = floor(x + 0.01), floor(y + 0.01)
    k, l = floor(x + 0.99), floor(y + 0.99)
    return (i, j) in walls or (k, j) in walls or (i, l) in walls or (k, l) in walls


# 입력은 벽돌 집합, 위치와 속도 네 값, 가로 입력, 도약 및 충전 여부다.
# 출력은 다음 위치와 속도 네 값이다. 관성, 천장, 모서리 충돌까지 반영해 점프 후보를 비교한다.
def advance(walls, state, direction, launch=False, charging=False, *, jump=1.25, mix=0.5):
    x, y, vx, vy = state
    ground = supported(walls, x, y)
    mix = mix if ground else mix * 0.15
    vx += mix * (0.5 * direction - vx)
    if ground and launch:
        vy = jump
    if not ground and vy > -2:
        vy -= 0.2
    if abs(vy) < 1.0e-7:
        vy = 0.0
    if (not vy or not vx) and not blocked(walls, x + vx, y + vy):
        return x + vx, y + vy, vx, vy
    n = max(4, int(4 * sqrt(vx * vx + vy * vy)))
    dx, dy = vx / n, vy / n
    horizontal = (direction or abs(vx) >= abs(vy)) and not charging
    free_x = free_y = 0
    for _ in range(n):
        if not horizontal:
            if dy and blocked(walls, x, y + dy):
                y = floor(y + dy) if dy > 0 else -floor(-y - dy)
            else:
                y += dy
                free_y += 1
        if dx and blocked(walls, x + dx, y):
            x = floor(x + dx) if dx > 0 else -floor(-x - dx)
        else:
            x += dx
            free_x += 1
        if horizontal:
            if dy and blocked(walls, x, y + dy):
                y = floor(y + dy) if dy > 0 else -floor(-y - dy)
            else:
                y += dy
                free_y += 1
    return x, y, vx * free_x / n, vy * free_y / n


# 입력은 목표까지의 거리, 현재 가로 속도, 선택한 제어 함수다.
# 출력은 왼쪽, 정지, 오른쪽을 나타내는 정수다. 공중에서 좁은 발판을 지나치지 않도록 감속한다.
def air_steer(distance, velocity, controller):
    if controller is None:
        return 1 if distance > 0.3 else -1 if distance < -0.3 else 0
    force = controller(distance, distance + velocity, 0.0, 1.0, kp=1.0, kd=3.1)
    return 1 if force > 0.09 else -1 if force < -0.09 else 0


# 입력은 발판과 사수, 표적 좌표, 조준 방향과 사선의 장애물 칸 집합이다. 출력은 맞기까지 걸리는 걸음 수이며 빗나가면 영이다.
# 대각선 투사체가 벽에 막히기 전에 표적 칸에 들어오는지 판단할 때 쓴다.
def shot_time(walls, origin, target, direction, obstacles=()):
    x, y = origin
    a, b = target
    dx, dy = direction
    for t in range(1, 9):
        for _ in range(4):
            x += dx * 0.25
            y += dy * 0.25
            if any(
                (floor(x + u), floor(y + v)) in walls
                for u in (0.255, 0.745)
                for v in (0.255, 0.745)
            ):
                return 0
        if any(abs(x - u) < 0.75 and abs(y - v) < 0.75 for u, v in obstacles):
            return 0
        if abs(x - a) < 0.745 and abs(y - b) < 0.745:
            return t
    return 0


# 입력은 이동 뒤의 가로와 세로 위치, 두 속도로 된 묶음과 발판 높이다.
# 출력은 그 높이를 통과할 때의 가로 위치다. 빠른 낙하에서 한 걸음 안의 착지 지점을 찾는다.
def crossing_x(state, height):
    x, y, vx, vy = state
    return x - vx * (y - height) / vy if vy else x
