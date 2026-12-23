#!/usr/bin/env python3
"""색 막대그래프 도구 (py/hwblocks_colorbars.py). 기본 꺼짐(새 도구). 그림은 .npy(높이x너비x3) · .npz(--key) · .png(PIL 이 있을 때).
  hist --image a.npy [--region y0,y1,x0,x1] [--bits 3] [--top 8] [--json]    영역 색 막대그래프(상위 색)
  diff --a a.npy --b b.npy [--region ...] [--bits 3] [--json]                 두 그림 색 분포 거리(l1·chi2·cosine)와 바뀐 픽셀 비율
  count --image a.npy --lo r,g,b --hi r,g,b [--region ...]                    색 상자 안 픽셀 수
"""
import argparse, json, os, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'py'))
import hwblocks_colorbars as CB  # noqa: E402
import numpy as np  # noqa: E402


def load(path, key=None):
    if path.endswith('.npz'):
        z = np.load(path)
        k = key or (z.files[0] if len(z.files) == 1 else None)
        if k is None or k not in z.files:
            raise SystemExit('오류: %s 는 키가 여럿이거나 없습니다 (--key, 있는 키: %s)' % (path, ', '.join(z.files)))
        return z[k]
    if path.endswith('.npy'):
        return np.load(path)
    try:
        from PIL import Image
    except ImportError:
        raise SystemExit('오류: .npy/.npz 가 아니면 PIL 이 필요합니다 (%s)' % path)
    return np.asarray(Image.open(path).convert('RGB'))


def reg(s):
    return tuple(int(v) for v in s.split(',')) if s else None


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest='cmd', required=True)
    h = sp.add_parser('hist'); h.add_argument('--image', required=True); h.add_argument('--key'); h.add_argument('--region'); h.add_argument('--bits', type=int, default=3); h.add_argument('--top', type=int, default=8); h.add_argument('--json', action='store_true')
    d = sp.add_parser('diff'); d.add_argument('--a', required=True); d.add_argument('--b', required=True); d.add_argument('--key'); d.add_argument('--region'); d.add_argument('--bits', type=int, default=3); d.add_argument('--json', action='store_true')
    c = sp.add_parser('count'); c.add_argument('--image', required=True); c.add_argument('--key'); c.add_argument('--lo', required=True); c.add_argument('--hi', required=True); c.add_argument('--region')
    a = ap.parse_args(argv)
    try:
        if a.cmd == 'hist':
            hist = CB.histogram(load(a.image, a.key), reg(a.region), a.bits); bs = CB.bars(hist, a.top, a.bits)
            print(json.dumps({'pixels': int(hist.sum()), 'bits': a.bits, 'bars': bs}, ensure_ascii=False) if a.json else '픽셀 %d, 색 칸 %d (bits %d)\n%s' % (hist.sum(), CB.n_bins(a.bits), a.bits, CB.render_text(bs)))
        elif a.cmd == 'diff':
            r = CB.compare(load(a.a, a.key), load(a.b, a.key), reg(a.region), a.bits)
            print(json.dumps(r, ensure_ascii=False) if a.json else '\n'.join('%s: %s' % (k, ('%.4f' % v) if isinstance(v, float) else v) for k, v in r.items()))
        else:
            print(CB.box_count(load(a.image, a.key), [int(v) for v in a.lo.split(',')], [int(v) for v in a.hi.split(',')], reg(a.region)))
    except ValueError as e:
        print('오류: %s' % e, file=sys.stderr); return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
