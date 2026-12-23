"""가로세로 아홉 칸인 화면을 읽는다. 왼쪽 아래가 원점이고 한 칸을 1로 센다.

화면 배열은 높이 64, 너비 64, 빨강과 초록과 파랑 순의 부호 없는 8비트 정수다.
"""

import numpy as np

UNIT = 64 / 9


# 입력은 화면 배열이다. 출력은 차로 수이자 물길 수인 0부터 3까지의 정수다.
def lane_count(rgb):
    # 결승선은 바탕 그림 위에 밝은 격자무늬로 그려진다.
    rows = [int(64 - (2 * n + 2.5) * UNIT) for n in range(4)]
    tiles = rgb[rows]
    finish = (tiles[:, :, 0] == 223) & (tiles[:, :, 1] == 223) & (tiles[:, :, 2] == 231)
    hits = finish.sum(axis=1)
    if hits.max() >= 20:
        return int(hits.argmax())
    # 결승선이 희미하면 차로 위쪽의 밝은 선과 안쪽의 회색 바닥을 함께 확인한다.
    for n in range(3, 0, -1):
        mid = int(64 - (n + 0.5) * UNIT)
        curb = (rgb[mid - 3] == (208, 202, 178)).all(axis=1)
        asphalt = (rgb[mid] == 87).all(axis=1)
        if curb.sum() > 40 and asphalt.sum() > 8:
            return n
    return 0


# 입력은 화면 배열이다. 출력은 개구리 중심의 가로와 높이를 담은 실수 쌍이며 못 찾으면 없음이다.
def frog_position(rgb):
    r, g, b = rgb.transpose(2, 0, 1)
    # 등과 발의 연두색 농담을 묶고 눈과 발의 진초록 테두리도 찾는다.
    body = ((r >= 84) & (r < 195) & (b >= 44) & (b <= 65)
            & (g >= 156) & (g - b >= 93) & (g < 211) & (g - r >= 18) & (g - r <= 80))
    border = (r == 0) & (g == 106) & (b == 48)
    ys, xs = np.nonzero(body | border)
    if not len(xs):
        return None
    # 바탕에 비슷한 점이 있으면 가장 조밀한 아홉 화소 폭 안에서만 잰다.
    if xs.max() - xs.min() > 8 or ys.max() - ys.min() > 8:
        x = np.convolve(np.bincount(xs, minlength=64), np.ones(9), 'same').argmax()
        y = np.convolve(np.bincount(ys, minlength=64), np.ones(9), 'same').argmax()
        keep = (abs(xs - x) <= 4) & (abs(ys - y) <= 4)
        xs, ys = xs[keep], ys[keep]
        if not len(xs):
            return None
    x = (int(xs.min()) + int(xs.max()) + 1) * 0.5
    y = (int(ys.min()) + int(ys.max()) + 1) * 0.5
    return x / UNIT, (64 - y) / UNIT


# 입력은 가로 방향 참거짓 배열과 화소 단위 너비다. 출력은 왼쪽부터 칸 단위로 잰 실수 좌표 목록이다.
def stripe_centers(mask, width):
    cuts = np.flatnonzero(np.diff(mask, prepend=False, append=False))
    centers = []
    for left, right in zip(cuts[::2].tolist(), cuts[1::2].tolist()):
        length = right - left
        count = max(1, round(length / width))
        if left == 0 or right == len(mask):
            # 화면에 일부만 보이는 물체도 가장자리에서부터 추적한다.
            count = 1 + int((length - 1.4) / width)
            for i in range(count):
                d = (i + 0.5) * width
                centers.append((right - d if left == 0 else left + d) / UNIT)
        else:
            for i in range(count):
                centers.append((left + length * (i + 0.5) / count) / UNIT)
    return sorted(centers)


# 입력은 화면 배열과 아래부터 센 차로 번호다. 출력은 차 중심의 가로 좌표를 담은 실수 목록이다.
def car_centers(rgb, row):
    mid = int(64 - (row + 0.5) * UNIT)
    # 검은 차와 녹색 차도 놓치지 않도록 차선 안쪽 회색 바닥과 구분한다.
    band = rgb[mid - 1:mid + 2]
    occupied = ((band[:, :, 0] != 87) | (band[:, :, 1] != 87) | (band[:, :, 2] != 87))
    return stripe_centers(occupied.any(axis=0), UNIT)


# 입력은 화면 배열과 아래부터 센 물길 높이다. 출력은 통나무 중심의 가로 좌표를 담은 실수 목록이다.
def log_centers(rgb, row):
    mid = int(64 - (row + 0.5) * UNIT)
    r, g, b = rgb[mid - 1:mid + 2].transpose(2, 0, 1)
    wood = ((r >= 113) & (r <= 195) & (g >= 76) & (g <= 148)
            & (b >= 42) & (b <= 93) & (r - g >= 27) & (r - g <= 80))
    return stripe_centers(wood.any(axis=0), 0.9 * UNIT)


# 입력은 화면 배열, 차로 수, 개구리의 가로와 높이다. 출력은 줄 번호에 가로 좌표 목록을 연결한 사전이다.
def visible_lanes(rgb, count, x, y):
    found = {}
    for k in range(1, count + 1):
        for row, detect in ((k, car_centers), (k + count + 1, log_centers)):
            if row + 0.5 < y - 1.5:
                continue
            centers = detect(rgb, row)
            if abs(row + 0.5 - y) < 0.86:
                # 개구리에 가려서 윤곽이 끊긴 물체는 속도 계산에서 뺀다.
                centers = [c for c in centers if abs(c - x) > 0.59]
            found[row] = centers
    return found
