"""색 막대그래프 부품: 색 양자화 · 영역 막대그래프(색 히스토그램) · 두 그림 비교. numpy 필요.

그림은 (높이, 너비, 3) 의 RGB 이고 uint8 이어도 된다. 모든 계산은 int32/int64 로 올려서 한다
(uint8 로 `(r*8+g)*8+b` 를 하면 255 근처에서 조용히 넘쳐 엉뚱한 칸에 들어간다 - 메탈슬러그 lock 시험에서 두 번 났던 실수. 시험: tools/check_color_bars.py 1번).

양자화: 채널마다 상위 bits 비트만 남겨 색 번호 = (r' << 2 bits) | (g' << bits) | b'  (0 .. 8^bits 가 아니라 (2^bits)^3 - 1).
bits=3 이면 512 칸, 칸 하나의 대표색은 그 칸 구간의 가운데 값.
"""
import numpy as np


def _rgb(im):
    a = np.asarray(im)
    if a.ndim != 3 or a.shape[2] < 3:
        raise ValueError('그림은 (높이, 너비, 3) 이어야 합니다 (받은 모양 %s)' % (a.shape,))
    return a[..., :3].astype(np.int32)       # 넘침 방지: 먼저 int32 로


def _crop(a, region):
    if region is None:
        return a
    y0, y1, x0, x1 = (int(v) for v in region)
    if not (0 <= y0 < y1 <= a.shape[0] and 0 <= x0 < x1 <= a.shape[1]):
        raise ValueError('region (y0,y1,x0,x1)=%s 이(가) 그림 크기 %dx%d 밖이거나 비었습니다' % ((y0, y1, x0, x1), a.shape[0], a.shape[1]))
    return a[y0:y1, x0:x1]


def _check_bits(bits):
    if not (1 <= int(bits) <= 8):
        raise ValueError('bits 는 1..8 이어야 합니다')
    return int(bits)


def quantize(im, bits=3, region=None):
    """픽셀마다 색 번호(int32, 모양 = 높이 x 너비)."""
    bits = _check_bits(bits)
    a = _crop(_rgb(im), region)
    s = 8 - bits
    return ((a[..., 0] >> s) << (2 * bits)) | ((a[..., 1] >> s) << bits) | (a[..., 2] >> s)


def n_bins(bits=3):
    return (1 << _check_bits(bits)) ** 3


def histogram(im, region=None, bits=3, mask=None):
    """영역 안 색 번호별 픽셀 수(길이 n_bins 의 int64). mask(높이 x 너비 bool, 영역 안 크기)가 있으면 참인 픽셀만."""
    q = quantize(im, bits, region)
    if mask is not None:
        mask = np.asarray(mask, bool)
        if mask.shape != q.shape:
            raise ValueError('mask 모양 %s 이(가) 영역 모양 %s 과 다릅니다' % (mask.shape, q.shape))
        q = q[mask]
    return np.bincount(q.reshape(-1), minlength=n_bins(bits)).astype(np.int64)


def index_to_rgb(idx, bits=3):
    """색 번호 -> 그 칸 구간의 가운데 대표색 (r, g, b)."""
    bits = _check_bits(bits); s = 8 - bits; m = (1 << bits) - 1
    half = (1 << s) // 2
    return (((idx >> (2 * bits)) & m) << s) + half, (((idx >> bits) & m) << s) + half, ((idx & m) << s) + half


def bars(hist, top=8, bits=3):
    """많은 순 상위 칸: [{index, rgb, count, fraction}]. 0 픽셀 칸은 뺀다."""
    h = np.asarray(hist); tot = int(h.sum())
    order = np.argsort(-h, kind='stable')[:top]
    return [{'index': int(i), 'rgb': tuple(int(v) for v in index_to_rgb(int(i), bits)), 'count': int(h[i]), 'fraction': (int(h[i]) / tot if tot else 0.0)} for i in order if h[i] > 0]


def render_text(bs, width=40):
    """막대그래프 글. 한 줄 = 색 하나."""
    top = max((b['fraction'] for b in bs), default=0.0) or 1.0
    return '\n'.join('%3d,%3d,%3d  %6.2f%%  %s' % (*b['rgb'], 100 * b['fraction'], '#' * max(1, round(width * b['fraction'] / top))) for b in bs)


def distance(h1, h2, metric='l1'):
    """두 히스토그램의 거리(0 = 같은 색 분포). 합이 다르면 비율로 바꿔서 잰다.
    l1: 전체 변동 거리 = 1/2 x 합|p-q| (0..1, 1 이면 색이 하나도 안 겹침) / intersection: 1 - 합 min(p,q) (l1 과 같은 값, 확인용) /
    chi2: 합 (p-q)^2/(p+q) (0..2) / cosine: 1 - cos (0..1)."""
    a = np.asarray(h1, np.float64); b = np.asarray(h2, np.float64)
    if a.shape != b.shape:
        raise ValueError('히스토그램 칸 수가 다릅니다 (%s 대 %s). bits 를 같게 하세요' % (a.shape, b.shape))
    sa, sb = a.sum(), b.sum()
    if sa == 0 or sb == 0:
        raise ValueError('한쪽 영역에 센 픽셀이 없습니다(mask 가 다 거짓이거나 빈 영역)')
    p, q = a / sa, b / sb
    if metric == 'l1': return float(0.5 * np.abs(p - q).sum())
    if metric == 'intersection': return float(1.0 - np.minimum(p, q).sum())
    if metric == 'chi2':
        d = p + q; ok = d > 0
        return float(((p - q)[ok] ** 2 / d[ok]).sum())
    if metric == 'cosine':
        return float(1.0 - (p @ q) / (np.linalg.norm(p) * np.linalg.norm(q)))
    raise ValueError("metric 은 l1, intersection, chi2, cosine 중 하나입니다")


def compare(im1, im2, region=None, bits=3, metrics=('l1', 'chi2', 'cosine')):
    """두 그림의 같은 영역 색 분포 비교 + 픽셀 단위로 바뀐 비율. 두 그림 크기가 같아야 픽셀 비교가 된다."""
    h1, h2 = histogram(im1, region, bits), histogram(im2, region, bits)
    out = {'bits': bits, 'pixels': [int(h1.sum()), int(h2.sum())], **{m: distance(h1, h2, m) for m in metrics}}
    a, b = np.asarray(im1), np.asarray(im2)
    if a.shape == b.shape:
        out['changed_fraction'] = pixel_diff(im1, im2, region)
    return out


def pixel_diff(im1, im2, region=None, tol=0):
    """영역 안에서 어느 채널이든 |차이| > tol 인 픽셀의 비율(int32 로 뺌: uint8 끼리 빼면 0-250 이 6 이 됨)."""
    a, b = _crop(_rgb(im1), region), _crop(_rgb(im2), region)
    if a.shape != b.shape:
        raise ValueError('두 그림(영역)의 크기가 다릅니다: %s 대 %s' % (a.shape, b.shape))
    return float((np.abs(a - b).max(axis=2) > tol).mean())


def box_count(im, lo, hi, region=None):
    """색 상자 안(채널마다 lo <= v <= hi, 양 끝 포함) 픽셀 수. 예: 올리브 본체 색 픽셀 수."""
    a = _crop(_rgb(im), region)
    lo = np.asarray(lo, np.int32); hi = np.asarray(hi, np.int32)
    return int(((a >= lo) & (a <= hi)).all(axis=2).sum())
