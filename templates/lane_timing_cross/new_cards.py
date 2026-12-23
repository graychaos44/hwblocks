"""가로로 움직이는 물체의 추적과 통과 시점 계산. 거리와 시간은 각각 칸과 화면 단위다."""

from math import ceil, floor


# 입력은 이전 좌표열 목록, 새 중심 목록, 대응 거리 상한과 기록 길이다.
# 출력은 갱신된 좌표열 목록이다. 서로 추월하지 않는 차나 발판을 따라갈 때 쓴다.
def follow_centers(tracks, centers, gate=0.28, history=32):
    if history <= 1:
        return [[x] for x in centers]
    pairs = sorted((abs(x - track[-1]), i, j)
                   for i, track in enumerate(tracks) for j, x in enumerate(centers)
                   if abs(x - track[-1]) <= gate)
    result = [[x] for x in centers]
    used = set()
    for _, i, j in pairs:
        if i not in used and len(result[j]) == 1:
            result[j] = tracks[i][1 - history:] + result[j]
            used.add(i)
    return result


# 입력은 같은 방향으로 움직이는 물체들의 좌표열 목록이다.
# 출력은 공동 속도와 관측 길이다. 이동량이 한 화소보다 작을 때 양자화 오차를 줄인다.
def lane_velocity(tracks):
    weight = moment = 0.0
    longest = 0
    for obs in tracks:
        n = len(obs)
        if n < 4:
            continue
        # 물체마다 시작점이 다르므로 각 시간축을 따로 가운데로 맞춘다.
        mid = (n - 1) / 2
        moment += sum((i - mid) * x for i, x in enumerate(obs))
        weight += n * (n * n - 1) / 12
        longest = max(longest, n)
    return (moment / weight if weight else 0.0), longest


# 입력은 나의 가로 좌표, 장애물 중심 목록, 속도, 진입과 이탈 시각이다.
# 출력은 그동안 가장 가까워지는 거리다. 횡단 중 움직이는 장애물을 피할 때 쓴다.
def crossing_gap(x, centers, speed, enter, leave):
    a = x - speed * enter
    b = x - speed * leave
    lo, hi = min(a, b), max(a, b)
    return min((max(lo - c, c - hi, 0.0) for c in centers), default=float('inf'))


# 입력은 내 위치와 속도, 다음 발판 위치와 속도, 양쪽에 닿는 시간, 허용 오차와 대기 한도다.
# 출력은 발판별 첫 대기 길이와 접촉 오차의 쌍을 내는 반복자다. 움직이는 발판 사이를 건널 때 쓴다.
def transfer_windows(x, drift, targets, speed, release, touch, tolerance, limit):
    relative = drift - speed
    for center in targets:
        offset = x + drift * release - center - speed * touch
        if abs(relative) < 1e-8:
            if abs(offset) <= tolerance:
                yield 0, abs(offset)
            continue
        t = -offset / relative
        slack = tolerance / abs(relative)
        wait = max(0, ceil(t - slack))
        if wait <= min(limit, floor(t + slack)):
            yield wait, abs(offset + wait * relative)
