"""화면 좌표는 오른쪽과 아래쪽이 양수이며 왼쪽 위 화소의 중심은 (0.5, 0.5)다."""

from functools import lru_cache

import numpy as np

from .. import sprite

_ME, _FOE, _SHOT = 1, 2, 4
_YELLOW, _WHITE = 0xFFCC00, 0xFFFFFF


def _palette(kind, name, mask):
    # 입력은 그림 이름과 분류 비트, 출력은 불투명 화소의 색 번호 배열이다.
    r, g, b, a = sprite(name).astype(np.int32).transpose(2, 0, 1)
    colors = np.where(a == 255, (r << 16) + (g << 8) + b, 0)
    kind[colors] |= mask
    return colors


def _centers(kind, colors, size, steps, allowed):
    # 입력은 색 배열, 화면 너비, 분할 수, 허용 비트다. 출력은 화소 배치별 중심 보정표다.
    # 원본 그림이 오른쪽으로 돌아가며 화소 중심에서 표본을 뽑는 점을 반영한다.
    h, w = colors.shape
    offsets = np.arange(-2, 3) + 0.5
    samples = (0.5 + np.arange(steps)) / steps
    u = ((0.5 + (offsets - samples[:, None]) / size) * w).astype(int)
    v = ((0.5 - (offsets - samples[:, None]) / size) * h).astype(int)
    colors = np.where(kind[colors] == allowed, colors, 0)
    table = {}
    for ix, row in enumerate(v):
        rasters = colors[row.clip(0, h - 1)[None, None, :], u.clip(0, w - 1)[:, :, None]]
        rasters[:, :, (row < 0) | (row >= h)] = 0
        rasters[(u < 0) | (u >= w)] = 0
        for iy, arr in enumerate(rasters):
            indices = np.flatnonzero(arr)
            if indices.size < 2:
                continue
            yy, xx = divmod(indices, 5)
            xs, ys = xx.tolist(), yy.tolist()
            x0, y0 = min(xs), min(ys)
            key = tuple(
                ((y - y0) * 4 + x - x0, c) for x, y, c in zip(xs, ys, arr.flat[indices].tolist())
            )
            stats = table.setdefault(key, [0.0, 0.0, 0])
            stats[0] += 2 + samples[ix] - x0
            stats[1] += 2 + samples[iy] - y0
            stats[2] += 1
    return {k: (float(x / n), float(y / n)) for k, (x, y, n) in table.items()}


@lru_cache(None)
def _tables():
    # 첫 화면을 읽을 때 한 번만 색과 중심 보정표를 만든다.
    kind = np.zeros(1 << 24, dtype=np.uint8)
    ship = _palette(kind, "playerShip2_blue", _ME)
    fighters = [_palette(kind, f"spaceShips_{i:03}", _FOE) for i in range(1, 8)]
    _palette(kind, "towerDefense_tile295", _SHOT)
    _palette(kind, "towerDefense_tile296", _SHOT)
    # 노란색과 흰색은 폭발과 겹치며 연한 하늘색 한 가지는 배경에도 있다.
    kind[[0, _WHITE, _YELLOW, 0x88D3F3]] = 0
    self_center = _centers(kind, ship, 3.2, 96, _ME)
    enemy_center = {}
    for fighter in fighters:
        enemy_center.update(_centers(kind, fighter, 4, 32, _FOE))

    # 결승선 로켓은 적기와 빨간색 및 회색을 공유한다.
    for i in range(1, 5):
        _palette(kind, f"spaceRockets_{i:03}", 8)
    kind[0] = 0
    return kind, self_center, enemy_center


def mask_finish(label):
    # 입력은 색 분류 비트 배열이다. 출력은 큰 로켓의 조밀한 세로 줄을 지운 분류 배열이다.
    rocket = label >= 8
    if np.count_nonzero(rocket) >= 30:
        cols = rocket.sum(axis=0)
        if cols.max() >= 12:
            label[rocket & (cols >= 4)] = 0
    return label & 7


def separate(rgb):
    # 입력은 세로와 가로가 64인 세 채널 바이트 배열, 출력은 기체와 적과 탄의 화소 목록 세 개다.
    # 각 화소는 가로와 세로 정수 인덱스, 색 번호 순서다.
    r, g, b = rgb.transpose(2, 0, 1)
    code = r.astype(np.int32)
    code *= 256
    code += g
    code *= 256
    code += b
    kind, _, _ = _tables()
    label = mask_finish(kind[code])
    y, x = label.nonzero()
    groups = ([], [], [], [], [])
    # 기체와 적의 공통색인 3번 묶음은 양쪽에서 모두 제외한다.
    for i, j, c, k in zip(x.tolist(), y.tolist(), code[y, x].tolist(), label[y, x].tolist()):
        groups[k].append((i, j, c))
    return groups[1], groups[2], groups[4]


def locate(points, centers):
    # 입력은 화소 목록과 중심 보정표, 출력은 가로와 세로 중심 실수, 일치 여부다.
    x0 = min(p[0] for p in points)
    y0 = min(p[1] for p in points)
    key = tuple(((y - y0) * 4 + x - x0, c) for x, y, c in points)
    pos = centers.get(key)
    if pos is not None:
        return x0 + pos[0], y0 + pos[1], True
    n = len(points)
    return sum(p[0] for p in points) / n + 0.5, sum(p[1] for p in points) / n + 0.5, False


def player_position(points, predicted=None):
    # 입력은 내 기체 화소 목록과 선택적 예상 위치 쌍, 출력은 중심 좌표 쌍 또는 미검출 값이다.
    if predicted is not None:
        px, py = predicted
        points = [p for p in points if abs(p[0] + 0.5 - px) < 4 and abs(p[1] + 0.5 - py) < 4]
    if not points:
        return predicted
    x, y, exact = locate(points, _tables()[1])
    if predicted is None or exact:
        return x, y
    return 0.8 * px + 0.2 * x, 0.8 * py + 0.2 * y


def clusters(points, span):
    # 입력은 위에서 아래로 정렬된 화소 목록과 첫 점에서 허용할 축별 최대 간격, 출력은 서로 가까운 화소 묶음의 목록이다.
    groups = []
    for x, y, c in points:
        for group in groups:
            if abs(group[0][0] - x) <= span and y - group[0][1] <= span:
                group.append((x, y, c))
                break
        else:
            groups.append([(x, y, c)])
    return groups


def enemies(points):
    # 입력은 적 화소 목록, 출력은 가로와 세로 중심 좌표 및 배치 일치 여부의 목록이다.
    return [locate(group, _tables()[2]) for group in clusters(points, 3) if len(group) >= 2]


def bullets(points):
    # 입력은 탄 화소 목록, 출력은 중심 좌표와 화소 수의 목록이다.
    shots = []
    for group in clusters(points, 2):
        n = len(group)
        shots.append((sum(p[0] for p in group) / n + 0.5, sum(p[1] for p in group) / n + 0.5, n))
    return shots


def match_near(predictions, detections, radius, card=None):
    # 입력은 예상 좌표 쌍 목록과 검출 목록, 연결 반경, 선택적 추적 함수다. 출력은 대응 인덱스 쌍 목록이다.
    if not predictions or not detections:
        return []
    if card is not None:
        old = [(x - 1, y - 1, x + 1, y + 1) for x, y in predictions]
        new = [(x - 1, y - 1, x + 1, y + 1) for x, y, *_ in detections]
        return card(old, new, max_dist=radius)
    # 카드가 없을 때는 먼저 추적한 물체부터 아직 배정하지 않은 가까운 점에 연결한다.
    pairs = []
    used = set()
    for i, (px, py) in enumerate(predictions):
        nearest = radius**2
        match = -1
        for j, (x, y, *_) in enumerate(detections):
            if j not in used:
                d = (x - px) ** 2 + (y - py) ** 2
                if d < nearest:
                    nearest, match = d, j
        if match >= 0:
            used.add(match)
            pairs.append((i, match))
    return pairs


class Fighter:
    def __init__(self, x, y):
        # 입력은 관측 위치 쌍, 출력은 예상 위치와 속도 및 누적 명중 수를 담은 추적 객체다.
        self.x, self.y = x, y
        self.vx, self.vy = -1.2, 0.0
        self.age = 1
        self.lost = self.hits = 0

    def update(self, x, y, exact):
        # 입력은 실측 중심 두 값과 모양 일치 여부, 출력 없이 위치와 속도를 보정한다.
        self.lost = 0
        self.age += 1
        weight = 0.87 if exact else 0.43
        delta = y - self.y
        self.y += weight * delta
        self.x += weight * (x - self.x)
        rate = max(0.025, 2.2 / (self.age + 1) ** 1.65)
        self.vy = max(-0.85, min(0.85, self.vy + rate * delta * weight * 1.65))
        self.vx = -((1.44 - self.vy**2) ** 0.5)


def track_enemies(tracks, detections, card):
    # 입력은 전 화면의 적 추적 목록과 새 검출 목록, 추적 함수다. 출력은 갱신한 적 추적 목록이다.
    for e in tracks:
        e.x += e.vx
        e.y += e.vy
        e.lost += 1
    pairs = match_near([(e.x, e.y) for e in tracks], detections, 2.85, card)
    used = set()
    for i, j in pairs:
        tracks[i].update(*detections[j])
        used.add(j)
    result = [e for e in tracks if e.lost <= 2 and e.x > -2 and -2 < e.y < 66]
    for j, (x, y, exact) in enumerate(detections):
        if j not in used:
            result.append(Fighter(x, y))
    return result


def split_fire(points, shots, fighters, player):
    # 입력은 탄 화소 목록, 내 탄의 예상 좌표 목록과 적 추적 목록, 내 위치다.
    # 출력은 내 탄의 좌표 목록과 나머지 화소 목록이다. 사라진 탄의 명중 후보도 표시한다.
    remaining = []
    seen = set()
    for x, y, c in points:
        for i, (sx, sy) in enumerate(shots):
            if abs(sx - x - 0.5) <= 1.7 and abs(sy - y - 0.5) <= 1.04:
                seen.add(i)
                break
        else:
            remaining.append((x, y, c))
    active = []
    for i, (sx, sy) in enumerate(shots):
        if i in seen or sx - player[0] < 2.45:
            active.append((sx, sy))
        elif sx < 65:
            for e in fighters:
                if abs(e.x - sx) < 4.1 and abs(e.y - sy) < 4.1:
                    e.hits += 1
                    break
            else:
                active.append((sx, sy))
    return active, remaining


class Missile:
    def __init__(self, x, y, px, py):
        # 입력은 탄 중심과 내 위치 네 값이다. 출력은 나를 향해 출발한 탄의 추적 객체다.
        self.x, self.y = x, y
        dx, dy = px - x, py - y
        length = max(0.1, (dx * dx + dy * dy) ** 0.5)
        self.vx, self.vy = 2 * dx / length, 2 * dy / length
        self.age = 1
        self.lost = 0


def track_bullets(tracks, detections, player, card):
    # 입력은 전 화면의 탄 추적 목록, 탄 검출 목록, 내 좌표 쌍과 추적 함수다.
    # 출력은 적탄의 위치와 속도를 담은 추적 목록이다.
    for b in tracks:
        b.x += b.vx
        b.y += b.vy
        b.lost += 1
    pairs = match_near([(b.x, b.y) for b in tracks], detections, 2.4, card)
    used = set()
    for i, j in pairs:
        b = tracks[i]
        x, y, _ = detections[j]
        dx, dy = x - b.x, y - b.y
        b.lost = 0
        b.age += 1
        b.x += 0.62 * dx
        b.y += 0.62 * dy
        rate = max(0.05, 0.55 / b.age)
        vx, vy = b.vx + rate * dx, b.vy + rate * dy
        scale = 2 / max(0.1, (vx * vx + vy * vy) ** 0.5)
        b.vx, b.vy = scale * vx, scale * vy
        used.add(j)
    # 내 탄과 폭발에 짧게 가려진 탄은 그동안 직전 속도로 이동한 것으로 본다.
    result = [b for b in tracks if b.lost <= 6 and -2 < b.x < 66 and -2 < b.y < 66]
    for j, (x, y, _) in enumerate(detections):
        if j not in used:
            result.append(Missile(x, y, *player))
    return result
