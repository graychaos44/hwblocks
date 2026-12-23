"""화면에서 벽돌, 폭탄, 버섯, 표창을 읽고 카메라 이동에 맞춰 칸에 배치한다."""

from math import ceil, floor

import numpy as np


# 입력은 없다. 출력은 세 채널 색 번호로 찾는 분류표다.
def _palette():
    table = np.zeros(1 << 24, np.uint8)

    # 입력은 종류 번호와 색 목록, 출력 없이 분류표에 기록한다.
    def add(kind, colors):
        for r, g, b in colors:
            table[(r << 16) + (g << 8) + b] = kind

    # 회색과 이끼 낀 벽돌의 줄눈과 표면
    for r in range(109, 154):
        add(
            1,
            [
                (r, g, g + d)
                for g in range(round(1.2 * r) - 2, round(1.2 * r) + 3)
                for d in (1, 2, 3)
            ],
        )
    add(
        1,
        [
            (224, 123, 81),
            (123, 147, 149),
            (215, 113, 71),
            (236, 133, 91),
            (236, 129, 85),
            (180, 140, 120),
            (148, 141, 132),
            (161, 138, 124),
            (137, 145, 142),
            (194, 138, 113),
            (136, 144, 141),
            (199, 129, 98),
            (165, 142, 127),
            (186, 132, 107),
            (230, 128, 86),
            (229, 127, 85),
            (174, 135, 115),
            (235, 132, 90),
            (211, 126, 90),
            (151, 144, 135),
            (222, 121, 79),
            (233, 131, 89),
            (223, 122, 80),
            (216, 114, 72),
            (208, 137, 106),
        ],
    )
    add(2, [(r, r + 20, r + 21) for r in range(172, 181)] + [(192, 207, 208)])
    add(
        3,
        [
            (160, 109, 61),
            (239, 235, 220),
            (232, 106, 23),
            (252, 166, 108),
            (239, 151, 92),
            (214, 205, 179),
            (225, 215, 191),
            (189, 136, 83),
        ],
    )
    add(
        4,
        [
            (135, 164, 166),
            (187, 203, 204),
            (199, 214, 215),
            (100, 122, 123),
            (124, 152, 154),
            (132, 161, 163),
        ],
    )
    add(5, [(66, 245, 135)])
    return table


_PALETTE = _palette()


# 입력은 높이와 너비가 64인 세 채널 바이트 화면, 출력은 같은 크기의 한 채널 종류 번호다.
def classify(rgb):
    codes = rgb[:, :, 0].astype(np.int32)
    codes <<= 8
    codes += rgb[:, :, 1]
    codes <<= 8
    codes += rgb[:, :, 2]
    # 배경은 0, 벽은 1, 폭탄과 바닥 불은 2, 버섯은 3, 표창은 4, 충전 막대는 5다.
    return _PALETTE[codes]


# 입력은 분류 화면, 출력은 주인공의 화면 중심 좌표와 충전 여부다.
def player(labels):
    # 카메라가 주인공을 따라가므로 그림이 좌우로 뒤집혀도 충돌 상자의 중심은 같다.
    return (32, 32), bool(labels[51, 3] == 5)


# 입력은 분류 화면, 출력은 출발 벽과 바닥에 몸이 닿았는지 여부다.
def in_corner(labels):
    return (
        np.count_nonzero(labels[26:35, 27:29] == 1) >= 12
        and np.count_nonzero(labels[35:37, 30:42] == 1) >= 15
    )


# 입력은 분류 화면, 출력은 표창 색이 보이는 화소들의 가로와 세로 좌표 배열이다.
def stars(labels):
    rows, cols = np.nonzero(labels == 4)
    return cols, rows


# 입력은 분류 화면과 칸 단위 카메라 중심, 출력은 벽돌과 위험물, 버섯의 칸 집합과 관측 범위다.
def tiles(labels, x, y):
    # 화면의 한 변이 열 칸이다. 테두리의 잘린 칸도 가운데가 보이면 판독한다.
    x0, x1 = ceil(x - 4.78), floor(x + 4.78)
    y0, y1 = ceil(y - 4.78), floor(y + 4.78)
    u = np.rint(32 + (np.arange(x0, x1 + 1) - x) * 6.4).astype(int)
    v = np.rint(32 - (np.arange(y0, y1 + 1) - y) * 6.4).astype(int)
    cuts = np.lib.stride_tricks.sliding_window_view(labels, (4, 4))
    patches = cuts[(v - 2).clip(0, 60)[:, None], (u - 2).clip(0, 60)]
    patches = patches.reshape(len(v), len(u), 16)

    # 입력은 종류와 최소 화소 수, 출력은 기준을 채운 칸의 좌표 집합이다.
    def cells(kind, votes):
        rows, cols = np.nonzero(np.count_nonzero(patches == kind, axis=2) >= votes)
        return set(zip((cols + x0).tolist(), (rows + y0).tolist()))

    danger = cells(2, 6)
    if abs(round(y) - y) < 0.02 and np.any(labels[:3] == 2):
        # 몸이 칸 중앙에 서면 다섯 칸 위 폭탄의 아래쪽 절반도 화면에 남는다.
        for col, px in enumerate(u):
            if np.count_nonzero(labels[:3, max(0, px - 2) : px + 2] == 2) >= 6:
                danger.add((x0 + col, round(y) + 5))
    return cells(1, 7), danger, cells(3, 1) - danger, (x0, x1, y0, y1)


# 입력은 벽돌 좌표 집합, 출력은 밟을 수 있는 윗면에서 주인공의 중심이 올 수 있는 칸들이다.
def platforms(walls):
    return {(i, j + 1) for i, j in walls if (i, j + 1) not in walls}


# 입력은 버섯 후보와 벽돌의 칸 집합, 관측 범위, 가로 위치, 이전 추정 좌표와 확인 여부다.
# 출력은 목표 칸 좌표와 색으로 확인했는지 여부다. 추정할 수 없으면 좌표는 비워 둔다.
def find_goal(goals, walls, box, x, previous=None, verified=False):
    _, right, low, high = box
    for i, j in goals:
        if (i, j - 1) in walls and (i + 1, j) in walls:
            return (i, j), True
    if not verified:
        for i in range(round(x), right):
            if all((i + 1, j) in walls for j in range(low + 1, high)):
                # 끝 벽 바로 왼쪽에는 버섯 위로 여섯 칸 떨어진 천장이 있다.
                for j in range(low + 1, high):
                    if (i, j) in walls and (i, j + 1) in walls and (i, j - 1) not in walls:
                        return (i, j - 6), False
                break
    return previous, verified
