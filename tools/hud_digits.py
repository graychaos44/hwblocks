#!/usr/bin/env python3
"""화면 숫자 읽기 도구 (py/hwblocks_hud.py). 라벨 표본으로 숫자 그림 표를 만들고, 읽고, 정확도를 잰다. 기본 꺼짐(새 도구).
표본 파일: .npz 에 그림 목록(images, N x 높이 x 너비 x 3)과 라벨 목록(labels, N). 키 이름은 --images-key/--labels-key.
그림이 큰 화면에서 잘라 둔 조각이면 --crop-origin y,x (조각 왼쪽 위가 화면의 어느 좌표인지)를 주면 region 은 화면 좌표로 쓴다.
  train  --samples a.npz[,b.npz] --region y0,y1,x0,x1 [--cell-w 10 --max-digits 2 --thr 14 --auto-thr] -o 표.json
  eval   --table 표.json --samples c.npz [--mode-n 5]     (--mode-n: 표본이 시간 순서일 때 N틱 최빈값을 얹어 같이 잼)
  read   --table 표.json --image 그림.npy               (그림 한 장 읽기)
예: python3 tools/hud_digits.py train --samples cap3291/hud.npz,cap3292/hud.npz --images-key crops --labels-key bombs --crop-origin 12,90 --region 16,27,106,132 -o bombs_tpl.json
"""
import argparse, json, os, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'py'))
import hwblocks_hud as HUD  # noqa: E402
import numpy as np  # noqa: E402


def load_samples(spec, ikey, lkey, origin):
    for f in [s for s in spec.split(',') if s]:
        z = np.load(f)
        if ikey not in z.files or lkey not in z.files:
            raise SystemExit('오류: %s 에 키 %s/%s 가 없습니다 (있는 키: %s)' % (f, ikey, lkey, ', '.join(z.files)))
        yield from zip(z[ikey], z[lkey])


def region_in_crop(region, origin):
    y0, y1, x0, x1 = region
    oy, ox = origin
    return (y0 - oy, y1 - oy, x0 - ox, x1 - ox)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest='cmd', required=True)
    p = sp.add_parser('train'); p.add_argument('--samples', required=True); p.add_argument('--images-key', default='images'); p.add_argument('--labels-key', default='labels')
    p.add_argument('--crop-origin', default='0,0'); p.add_argument('--region', required=True); p.add_argument('--cell-w', type=int, default=10)
    p.add_argument('--max-digits', type=int, default=2); p.add_argument('--thr', type=float, default=14.0); p.add_argument('--min-run', type=int, default=3)
    p.add_argument('--auto-thr', action='store_true', help='표본의 맞는 거리 분포(99.5 백분위 x 1.25)로 thr 을 정한다'); p.add_argument('-o', required=True)
    e = sp.add_parser('eval'); e.add_argument('--table', required=True); e.add_argument('--samples', required=True); e.add_argument('--images-key', default='images')
    e.add_argument('--labels-key', default='labels'); e.add_argument('--crop-origin', default='0,0'); e.add_argument('--mode-n', type=int, default=0)
    r = sp.add_parser('read'); r.add_argument('--table', required=True); r.add_argument('--image', required=True)
    a = ap.parse_args(argv)
    if a.cmd == 'train':
        origin = tuple(int(v) for v in a.crop_origin.split(','))
        region = tuple(int(v) for v in a.region.split(','))
        rd = HUD.HudReader(region_in_crop(region, origin), cell_w=a.cell_w, max_digits=a.max_digits, thr=a.thr, min_run=a.min_run)
        info = rd.train(load_samples(a.samples, a.images_key, a.labels_key, origin))
        if a.auto_thr:
            ds = []
            for im, v in load_samples(a.samples, a.images_key, a.labels_key, origin):
                gl = rd.glyphs(im); s = str(int(v))
                if len(gl) == len(s):
                    ds += [float(np.abs(rd.templates[int(ch)] - g).sum()) for ch, g in zip(s, gl) if int(ch) in rd.templates]
            rd.thr = round(float(np.percentile(ds, 99.5)) * 1.25, 2) if ds else rd.thr; info['auto_thr'] = rd.thr
        rd.region = region   # 표에는 화면 좌표 구역을 적는다(화면 전체 그림에 바로 쓴다). 조각에 쓸 때는 eval --crop-origin 이 조각 좌표로 바꿔 읽는다.
        rd.save(a.o)
        print(json.dumps({'ok': True, 'out': a.o, **info}, ensure_ascii=False))
        return 0
    rd = HUD.HudReader.load(a.table)
    if a.cmd == 'eval':
        origin = tuple(int(v) for v in a.crop_origin.split(','))
        rd.region = region_in_crop(rd.region, origin)   # 표의 구역(화면 좌표)을 조각 좌표로
        samples = list(load_samples(a.samples, a.images_key, a.labels_key, origin))
        res = rd.evaluate(samples)
        if a.mode_n:
            mf = HUD.ModeFilter(a.mode_n); ex = unk = wr = off1 = 0
            for im, v in samples:
                x = mf.push(rd.read(im))
                if x == HUD.UNK: unk += 1
                elif x == int(v): ex += 1
                else: wr += 1; off1 += abs(x - int(v)) == 1
            res['mode'] = {'n': len(samples), 'window': a.mode_n, 'exact_pct': round(100 * ex / len(samples), 2), 'unk_pct': round(100 * unk / len(samples), 2), 'wrong_pct': round(100 * wr / len(samples), 2), 'off_by_one': off1}
        print(json.dumps(res, ensure_ascii=False)); return 0
    im = np.load(a.image)   # 화면 전체 그림(높이 x 너비 x 3)
    print(rd.read(im)); return 0


if __name__ == '__main__':
    sys.exit(main())
