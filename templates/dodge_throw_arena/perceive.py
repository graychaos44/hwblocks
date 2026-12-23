"""화면의 왼쪽 위를 원점으로 삼는다. 오른쪽과 아래가 양의 방향이고 단위는 화소다."""

from functools import lru_cache
from math import hypot

import numpy as np

from .. import sprite
from . import new_cards

# 예전 화면 읽기 조각 이름으로도 같은 계산을 쓸 수 있다.
floor_clearance = new_cards.floor_clearance

DIRECTIONS = tuple((a // 3 - 1, 1 - a % 3) for a in range(9))
CARDINAL = (1, 3, 5, 7)


def pack(rgb):
    """색 번호 변환

    입력은 세 색 채널을 가진 영상, 출력은 같은 높이와 너비의 정수 색 번호 배열.
    """
    code = rgb[..., 0].astype(np.int32)
    code <<= 8
    code |= rgb[..., 1]
    code <<= 8
    code |= rgb[..., 2]
    return code


@lru_cache(None)
def _sprite(number):
    """입력은 그림 번호, 출력은 불투명한 색 번호와 나머지를 구분한 이차원 배열."""
    rgba = sprite(f"character{number}")
    return np.where(rgba[..., 3] == 255, pack(rgba), -1)


@lru_cache(None)
def _palette():
    """입력 없음. 출력은 모든 등장 그림에서 공유하는 색 변환표와 색 수."""
    colors = np.unique(np.concatenate([_sprite(k).ravel() for k in (1, 2, 3, 4, 5, 6, 7, 12)]))
    colors = colors[colors >= 0]
    palette = np.zeros(1 << 24, dtype=np.uint16)
    palette[colors] = np.arange(1, len(colors) + 1)
    return palette, len(colors) + 1


@lru_cache(None)
def _votes(number, poses, divisions):
    """입력은 그림 번호와 방향 묶음, 분할 수. 출력은 색별 중심 후보와 방향별 보정량."""
    sprite = _sprite(number)
    h, w = sprite.shape
    y, x = np.mgrid[-4:5, -4:5]
    offsets = {}
    poses_xy = []
    for a in poses:
        dx, dy = DIRECTIONS[a]
        scale = 6.4 * hypot(dx, dy)
        for i in range(divisions):
            for j in range(divisions):
                fx, fy = (i + 0.5) / divisions, (j + 0.5) / divisions
                u, v = x + 0.5 - fx, y + 0.5 - fy
                col = np.floor(w * (0.5 + (dx * u + dy * v) / scale)).astype(int)
                row = np.floor(h * (0.5 + (dx * v - dy * u) / scale)).astype(int)
                ok = (col >= 0) & (col < w) & (row >= 0) & (row < h)
                index = len(poses_xy)
                poses_xy.append((fx, fy, a))
                for color, delta in zip(sprite[row[ok], col[ok]], (64 * y + x)[ok]):
                    if color >= 0:
                        offsets.setdefault(int(color), []).append(index * 4096 - int(delta))
    # 한 화소가 가리킬 수 있는 모든 중심을 한꺼번에 더하기 위한 표다.
    palette, size = _palette()
    lookup = np.zeros(size, np.uint16)
    sizes = np.zeros(len(offsets) + 1, np.int32)
    starts = sizes.copy()
    flat = []
    for k, (color, values) in enumerate(offsets.items(), 1):
        lookup[palette[color]] = k
        starts[k] = len(flat)
        sizes[k] = len(values)
        flat.extend(values)
    return lookup, sizes, starts, np.asarray(flat, np.int32), poses_xy


def _match(code, number, poses, divisions, threshold, single=False):
    """회전 대조

    입력은 색 번호 화면, 그림 번호, 방향들, 분할 수, 최소 표수와 단일 여부. 출력은 가로, 세로, 방향, 표수의 목록.
    """
    lookup, sizes, starts, offsets, poses_xy = _votes(number, poses, divisions)
    ids = lookup[_palette()[0][code.ravel()]]
    idx = np.flatnonzero(ids)
    if idx.size < threshold:
        return []
    keys = ids[idx]
    counts = sizes[keys]
    # 색이 일치한 위치만 역으로 투표한다. 화면 양 끝에 빈 띠를 둬 음수 색인을 막는다.
    base = np.cumsum(counts, dtype=np.int32) - counts
    slots = np.arange(base[-1] + counts[-1], dtype=np.int32) + np.repeat(starts[keys] - base, counts)
    votes = np.bincount(offsets[slots] + np.repeat(idx + 320, counts))
    if single:
        peaks = [votes.argmax()]
    else:
        peaks = np.flatnonzero(votes >= threshold)
        peaks = peaks[np.argsort(-votes[peaks])]
    found = []
    for k in peaks:
        orientation, pixel = divmod(int(k) - 320, 4096)
        if not 0 <= orientation < len(poses_xy):
            continue
        fx, fy, direction = poses_xy[orientation]
        x, y = pixel % 64 + fx, pixel // 64 + fy
        if min(x, y, 64 - x, 64 - y) < 2.3 or int(votes[k]) < threshold:
            continue
        if any(abs(x - u) < 4.3 and abs(y - v) < 4.3 for u, v, *_ in found):
            continue
        found.append((x, y, direction, int(votes[k])))
    return found


def player(code, facing=None):
    """내 위치

    입력은 색 번호 화면과 직전 이동 방향 또는 없음. 출력은 내 가로, 세로, 방향 또는 없음.
    """
    poses = (facing,) if facing is not None else (0, 1, 2, 3, 5, 6, 7, 8)
    matches = _match(code, 12, poses, 5 if facing is not None else 3, 5, True)
    return matches[0][:3] if matches else None


def enemy_theme(code):
    """적 모습

    입력은 첫 색 번호 화면, 출력은 적의 그림 번호 한 개.
    """
    marks = (
        (0x414141, 0x2E2E2E, 0xFFD0A3, 0xECECEC),
        (0x414141, 0x2E2E2E, 0xC48647, 0x916233),
        (0x2F95D0, 0x277CAD, 0x333333, 0xC48647),
        (0xCD8C4A, 0xB17940, 0xA6713B, 0xC28446),
        (0x414141, 0x2E2E2E, 0xFFD0A3, 0xCCCCCC),
        (0xE86A17, 0xB45211, 0x666666, 0xFFD0A3),
        (0xB3D9DB, 0x9CC0C2, 0x728C8E, 0xF77118),
    )
    counts = [sum(np.count_nonzero(code == c) for c in colors) for colors in marks]
    return 1 + int(np.argmax(counts))


def enemies(code, theme):
    """적 위치

    입력은 색 번호 화면과 그림 번호. 출력은 적마다 가로, 세로, 바라보는 방향을 담은 목록.
    """
    return [item[:3] for item in _match(code, theme, CARDINAL, 3, 10)]


def door(code):
    """문

    입력은 색 번호 화면, 출력은 문 중심과 열림 여부 또는 없음.
    """
    green = code == 0x49B47E
    opened = np.count_nonzero(green) >= 5
    y, x = np.nonzero(green if opened else code == 0xDD4E54)
    if len(x) < 3:
        return None
    return float(x.mean() + 0.5), float(y.mean() + 0.5), opened


def _splits(room):
    """입력은 방의 왼쪽, 위, 오른쪽, 아래 경계. 출력은 가능한 벽과 나뉜 방 묶음의 반복자."""
    left, top, right, bottom = room
    for swap in (False, True):
        x, y, u, v = (top, left, bottom, right) if swap else room
        middle = (x + u) / 2
        for i in (1, 2, 3):
            p = y + i * (v - y) / 4
            for a, b, c, d in ((y, p, p, v), (p, v, y, p)):
                l, r = middle - 1.92, middle + 1.92
                wall = l, a, r, b
                rooms = [(x, a, l, b), (r, a, u, b), (x, c, u, d)]
                if swap:
                    wall = a, l, b, r
                    rooms = [(j, i, m, k) for i, j, k, m in rooms]
                yield wall, rooms


@lru_cache(None)
def _layouts():
    """입력 없음. 출력은 방 분할 규칙에서 나오는 두 벽의 후보 목록."""
    layouts = []
    for wall, parts in _splits((0, 0, 64, 64)):
        for part in parts:
            w, h = part[2] - part[0], part[3] - part[1]
            if min(w, h) < 18.24 or max(w, h) < 27.2:
                continue
            for other, _ in _splits(part):
                layouts.append((wall, other))
    return layouts


def walls(code):
    """벽

    입력은 색 번호 화면. 출력은 벽마다 왼쪽, 위, 오른쪽, 아래 경계를 담은 묶음.
    """
    r, g, b = code >> 16, (code >> 8) & 255, code & 255
    stone = (r >= 156) & (r <= 180) & (abs(g - r - 20) <= 2) & (b - g == 6)
    area = np.zeros((65, 65), int)
    area[1:, 1:] = stone.cumsum(0).cumsum(1)
    best, answer = -1, ()
    for pair in _layouts():
        value = 0
        for rect in pair:
            x, y, u, v = (int(t + 0.5) for t in rect)
            hits = area[v, u] - area[v, x] - area[y, u] + area[y, x]
            value += 2 * hits - (u - x) * (v - y)
        if value > best:
            best, answer = value, pair
    return answer


def balls(code, background=None):
    """공

    입력은 색 번호 화면과 첫 화면 또는 없음. 출력은 밝은 공 후보의 가로, 세로, 화소 수 목록.
    """
    r = code >> 16
    mask = (r >= 175) & (code == r * 65793)
    if background is not None:
        mask &= code != background
    index = np.flatnonzero(mask)
    if index.size < 2:
        return []
    points = [(k % 64, k // 64) for k in index.tolist()]
    found = []
    while points:
        x, y = points.pop()
        cluster = [(x, y)]
        for i in range(len(points) - 1, -1, -1):
            u, v = points[i]
            if abs(x - u) <= 2 and abs(y - v) <= 3:
                cluster.append(points.pop(i))
        n = len(cluster)
        if n >= 2 and any(code[v, u] >= 0xF2F2F2 for u, v in cluster):
            found.append((sum(u for u, v in cluster) / n + 0.5, sum(v for u, v in cluster) / n + 0.5, n))
    return found


def locate(code, facing, previous, velocity):
    """위치 보정

    입력은 색 번호 화면, 방향, 직전 중심과 예상 속도. 출력은 보정된 중심, 속도, 방향의 묶음.
    """
    obs = player(code, facing)
    if obs is None and facing is not None:
        obs = player(code)
    if previous is None:
        if obs is None:
            return None, velocity, facing
        return obs[:2], velocity, obs[2]
    # 앞 화면에서 선택한 가속에 따른 예상값을 현재 그림에 맞춘다.
    pos, vel = [], []
    for axis in (0, 1):
        speed = velocity[axis]
        p = previous[axis] + speed
        if p < 3.18 or p > 60.82:
            p, speed = max(3.2, min(60.8, p)), 0.0
        if obs is not None:
            delta = obs[axis] - p
            p += (0.34 if abs(delta) < 0.4 else 0.94) * delta
            speed += (0.05 if abs(delta) < 0.4 else 0.44) * delta
        pos.append(p)
        vel.append(speed)
    return tuple(pos), tuple(vel), facing


def track(code, background, theme, position, previous_foes, previous_balls, in_play):
    """이동 추적

    입력은 색 번호 화면과 첫 화면, 그림 번호, 내 중심, 직전 적과 공 목록, 공 유효 위치 판별 함수.
    출력은 현재 적 목록과 날아오는 공 목록이다. 각 항목은 가로와 세로 위치, 두 축 속도,
    적이면 재투구까지 남은 시간, 마지막으로 가려진 걸음 수를 담는다.
    """
    # 그림 방향으로 속도를 읽고 가까운 관측끼리 연결한다.
    previous = list(previous_foes)
    foes = []
    for x, y, a in enemies(code, theme):
        dx, dy = DIRECTIONS[a]
        cooldown = 0
        if previous:
            prior = min(previous, key=lambda e: (x - e[0]) ** 2 + (y - e[1]) ** 2)
            u, v, vx, vy, rest, lost = prior
            if abs(u - x) < 1.8 and abs(v - y) < 1.8:
                previous.remove(prior)
                cooldown = max(0, rest - 1)
                x = 0.55 * x + 0.45 * (u + vx)
                y = 0.55 * y + 0.45 * (v + vy)
        foes.append([x, y, 0.16 * dx, 0.16 * dy, cooldown, 0])
    # 적끼리는 겹쳐 지나간다. 다른 적 뒤에 숨은 동안에는 기존 진행 방향을 잠시 유지한다.
    visible = list(foes)
    for x, y, vx, vy, rest, lost in previous:
        covered = any(max(abs(x - u), abs(y - v)) < 5.5 for u, v, *_ in visible)
        if lost < 2 or (covered and lost < 36):
            foes.append([x + vx, y + vy, vx, vy, max(0, rest - 1), lost + 1])

    # 발사 직후 흰 공이 적을 가려도 직전 위치로 발사점을 추정할 수 있다.
    blobs = balls(code, background)
    live = []
    for x, y, vx, vy, missed in previous_balls:
        x, y = x + vx, y + vy
        if not in_play(x, y):
            continue
        match = min(blobs, key=lambda b: (b[0] - x) ** 2 + (b[1] - y) ** 2, default=None)
        if match and hypot(x - match[0], y - match[1]) < 1.5:
            blobs.remove(match)
            x, y = 0.78 * x + 0.22 * match[0], 0.78 * y + 0.22 * match[1]
            missed = 0
        elif missed >= 3:
            continue
        else:
            missed += 1
        live.append((x, y, vx, vy, missed))
    for x, y, _ in blobs:
        for enemy in foes:
            u, v, vx, vy, rest, lost = enemy
            if rest or hypot(u - x, v - y) > 2.25:
                continue
            dx, dy = position[0] - x, position[1] - y
            if abs(dx) < 5.3 and abs(dy) >= 5:
                vel = (0.0, 1.6 if dy > 0 else -1.6)
            elif abs(dy) < 5.3 and abs(dx) >= 5:
                vel = (1.6 if dx > 0 else -1.6, 0.0)
            else:
                continue
            live.append((x, y, *vel, 0))
            enemy[4] = 48
            break
    return foes, live
