"""마스크 -> 덩어리(Blobs) -> 번호 붙은 추적(Tracker) 부품. numpy 필요. 새 파일이라 기존 동작은 하나도 안 바뀐다.

만든 이유: 게임 회로마다 "색으로 거른 마스크에서 물체를 뽑고 프레임마다 같은 번호를 붙이는" 60줄을 손으로 다시 짰다(VOIDFALL circuit1).
기본값은 그 손코딩(칸 6, 칸 안 최소 4픽셀, 8방향 이웃 합치기, 가까운 중심 탐욕 매칭, 속도 절반씩 섞기, 3번 놓치면 삭제)과 같은 결과를 낸다(tools/check_blobs.py 가 대조).

Blobs(cell=6, min_mass=4, merge_dist=1, min_blob_mass=1)
  find(mask, exclude=None) -> [Blob]   mask = 2차원 bool/0-1 배열(높이, 너비). exclude 가 있으면 그 칸은 0 으로 본다(HUD·자기 몸 가리기).
  1) 마스크를 cell x cell 칸으로 나눠 칸마다 켜진 픽셀 수를 센다(칸에 안 맞는 가장자리 나머지 픽셀은 버림)
  2) 켜진 픽셀이 min_mass 이상인 칸만 켠 칸으로 본다
  3) 켠 칸끼리 칸 거리 merge_dist 이내(가로세로 어느 쪽이든 최대 거리, 1 = 8방향 이웃)면 한 덩어리로 합친다
  4) 덩어리 질량 = 켜진 픽셀 수 합, 중심 = 질량 가중 평균(칸 중심 기준), 상자 = 켠 칸들의 바깥 테두리
  min_blob_mass 보다 질량이 작은 덩어리는 버린다(기본 1 = 안 버림).
Blob: x, y(중심), w, h(상자 크기), mass, box = (x1, y1, x2, y2), cells(칸 수)

Tracker(match='center', max_dist=26.0, min_iou=0.1, drop_after=3, smooth=0.5, predict=True)
  update(blobs) -> [Track]   틱마다 한 번. 반환 = 이번 틱에 살아 있는 트랙 전부(이번에 못 본 트랙도 miss>0 으로 들어 있음).
  match='center'(기본)  예상 위치(직전 위치 + 속도)와 덩어리 중심 거리가 max_dist 이내인 짝을 가까운 순으로 탐욕 매칭
  match='iou'           예상 상자와 덩어리 상자의 IoU 가 min_iou 이상인 짝을 큰 순으로 탐욕 매칭
  predict=False         예상 없이 직전 위치와 비교
  속도 = (1-smooth) * 옛 속도 + smooth * (새 위치 - 옛 위치)   (smooth 0.5 = 손코딩과 같음)
  못 본 틱마다 miss 가 1 늘고, miss 가 drop_after 에 닿으면 그 틱에 삭제(3 이면 두 번 쉬어도 살고 세 번째에서 삭제). 다시 보이면 miss 0.
  새 덩어리는 새 번호(0 부터 차례로). 번호는 재사용하지 않는다. reset() 으로 번호·트랙을 비운다(판이 바뀔 때).
Track: id, x, y, vx, vy, age(본 횟수), miss, blob(마지막으로 본 덩어리)
  seen = miss==0 인 트랙. 신호 거르기(GateBank)와 잇는 법은 hwblocks_signal.GateBank 설명 참고.
"""
import math

import numpy as np


class Blob:
    __slots__ = ('x', 'y', 'w', 'h', 'mass', 'cells', 'box')

    def __init__(self, x, y, w, h, mass, cells=1, box=None):
        self.x, self.y, self.w, self.h, self.mass, self.cells = x, y, w, h, mass, cells
        self.box = tuple(box) if box is not None else (x - w / 2, y - h / 2, x + w / 2, y + h / 2)   # (x1, y1, x2, y2) 켠 칸들의 바깥 테두리

    def __repr__(self):
        return 'Blob(x=%.1f y=%.1f w=%.1f h=%.1f mass=%g)' % (self.x, self.y, self.w, self.h, self.mass)


class Blobs:
    def __init__(self, cell=6, min_mass=4, merge_dist=1, min_blob_mass=1):
        if int(cell) != cell or cell < 1:
            raise ValueError('cell 은 1 이상의 정수여야 합니다 (받은 값 %r)' % (cell,))
        if min_mass < 1:
            raise ValueError('min_mass 는 1 이상이어야 합니다 (받은 값 %r)' % (min_mass,))
        if int(merge_dist) != merge_dist or merge_dist < 1:
            raise ValueError('merge_dist 는 1 이상의 정수(칸 거리)여야 합니다. 1 = 8방향 이웃 (받은 값 %r)' % (merge_dist,))
        self.cell, self.min_mass, self.merge_dist, self.min_blob_mass = int(cell), min_mass, int(merge_dist), min_blob_mass

    def counts(self, mask, exclude=None):
        """칸마다 켜진 픽셀 수(정수 배열 [칸 행, 칸 열])."""
        m = np.asarray(mask)
        if m.ndim != 2:
            raise ValueError('mask 는 2차원(높이, 너비)이어야 합니다 (받은 모양 %s)' % (m.shape,))
        m = m.astype(bool)
        if exclude is not None:
            ex = np.asarray(exclude, bool)
            if ex.shape != m.shape:
                raise ValueError('exclude 모양 %s 이 mask 모양 %s 와 다릅니다' % (ex.shape, m.shape))
            m = m & ~ex
        c = self.cell
        gh, gw = m.shape[0] // c, m.shape[1] // c
        if gh == 0 or gw == 0:
            return np.zeros((gh, gw), int)
        return m[:gh * c, :gw * c].reshape(gh, c, gw, c).sum(axis=(1, 3))

    def find(self, mask, exclude=None):
        cnt = self.counts(mask, exclude)
        c, d = self.cell, self.merge_dist
        cells = [tuple(int(v) for v in p) for p in np.argwhere(cnt >= self.min_mass)]
        cs, seen, out = set(cells), set(), []
        for start in cells:
            if start in seen:
                continue
            st, comp = [start], []
            seen.add(start)
            while st:
                a, b = st.pop()
                comp.append((a, b))
                for da in range(-d, d + 1):
                    for db in range(-d, d + 1):
                        n = (a + da, b + db)
                        if n in cs and n not in seen:
                            seen.add(n); st.append(n)
            ws = np.array([cnt[a, b] for a, b in comp], float)
            ys = np.array([(a + .5) * c for a, b in comp]); xs = np.array([(b + .5) * c for a, b in comp])
            mass = float(ws.sum())
            if mass < self.min_blob_mass:
                continue
            out.append(Blob(float((xs * ws).sum() / mass), float((ys * ws).sum() / mass), float(xs.max() - xs.min() + c), float(ys.max() - ys.min() + c), mass, len(comp),
                            (float(xs.min() - c / 2), float(ys.min() - c / 2), float(xs.max() + c / 2), float(ys.max() + c / 2))))
        return out


def iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


class Track:
    __slots__ = ('id', 'x', 'y', 'vx', 'vy', 'age', 'miss', 'blob')

    def __init__(self, i, b):
        self.id, self.x, self.y, self.vx, self.vy, self.age, self.miss, self.blob = i, b.x, b.y, 0.0, 0.0, 1, 0, b

    @property
    def box(self):
        return self.blob.box

    def __repr__(self):
        return 'Track(id=%d x=%.1f y=%.1f v=(%.1f,%.1f) age=%d miss=%d)' % (self.id, self.x, self.y, self.vx, self.vy, self.age, self.miss)


class Tracker:
    def __init__(self, match='center', max_dist=26.0, min_iou=0.1, drop_after=3, smooth=0.5, predict=True):
        if match not in ('center', 'iou'):
            raise ValueError("match 는 'center' 또는 'iou' 입니다 (받은 값 %r)" % (match,))
        if int(drop_after) != drop_after or drop_after < 1:
            raise ValueError('drop_after 는 1 이상의 정수여야 합니다 (받은 값 %r)' % (drop_after,))
        if not 0.0 <= smooth <= 1.0:
            raise ValueError('smooth 는 0..1 이어야 합니다 (받은 값 %r)' % (smooth,))
        if max_dist <= 0 or not 0.0 <= min_iou <= 1.0:
            raise ValueError('max_dist 는 0 보다 커야 하고 min_iou 는 0..1 이어야 합니다')
        self.match, self.max_dist, self.min_iou, self.drop_after, self.smooth, self.predict = match, float(max_dist), float(min_iou), int(drop_after), float(smooth), bool(predict)
        self.reset()

    def reset(self):
        self.tracks, self.next_id = [], 0

    def _pairs(self, blobs):
        pairs = []
        for ti, t in enumerate(self.tracks):
            px, py = (t.x + t.vx, t.y + t.vy) if self.predict else (t.x, t.y)
            if self.match == 'center':
                for bi, b in enumerate(blobs):
                    d = math.hypot(b.x - px, b.y - py)
                    if d <= self.max_dist:
                        pairs.append((d, ti, bi))
            else:
                bx = t.blob.box; dx, dy = px - t.x, py - t.y
                tb = (bx[0] + dx, bx[1] + dy, bx[2] + dx, bx[3] + dy)
                for bi, b in enumerate(blobs):
                    v = iou(tb, b.box)
                    if v >= self.min_iou and v > 0:
                        pairs.append((-v, ti, bi))
        pairs.sort()
        return pairs

    def update(self, blobs):
        blobs = list(blobs)
        used_t, used_b, out = set(), set(), []
        for _, ti, bi in self._pairs(blobs):
            if ti in used_t or bi in used_b:
                continue
            used_t.add(ti); used_b.add(bi)
            t, b = self.tracks[ti], blobs[bi]
            k = self.smooth
            t.vx = (1 - k) * t.vx + k * (b.x - t.x); t.vy = (1 - k) * t.vy + k * (b.y - t.y)
            t.x, t.y, t.blob = b.x, b.y, b
            t.age += 1; t.miss = 0
            out.append(t)
        for ti, t in enumerate(self.tracks):
            if ti in used_t:
                continue
            t.miss += 1
            if t.miss < self.drop_after:
                out.append(t)
        for bi, b in enumerate(blobs):
            if bi in used_b:
                continue
            out.append(Track(self.next_id, b)); self.next_id += 1
        self.tracks = out
        return list(out)

    def seen(self):
        """이번 틱에 덩어리와 이어진(새로 생긴 것 포함) 트랙."""
        return [t for t in self.tracks if t.miss == 0]
