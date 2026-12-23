"""화면 숫자 읽기 부품: 화면의 고정 위치 숫자(점수·목숨·탄 수·폭탄 수)를 읽는다.

만드는 법(라벨 표본으로 숫자 그림 표 만들기):
  1) 숫자 칸(region)의 글자 색을 정한다(colors: 색 상자 목록, 하나라도 맞으면 글자).
  2) 칸 안에서 글자 열 덩어리를 자리별로 나눈다(`glyphs`). 한 덩어리 = 숫자 한 자리, 가로 cell_w 칸 고정.
  3) 라벨(그 순간의 참값, 예: 게임 메모리에서 읽은 값) 이 붙은 그림 표본으로 자리마다 숫자 0~9 평균 그림 표를 만든다(`train`).
읽는 법: 덩어리마다 표에서 가장 가까운 숫자(합 절대 차이 L1)를 고르고, 가까움이 thr 안이어야 하며, 못 읽으면 UNK(99, 모름).
흔들림 거르기: `ModeFilter(n)` 이 최근 n 번 읽은 값(모름은 건너뜀)의 최빈값을 낸다(동점은 가장 최근 값). 값이 바뀐 직후 한두 틱은 옛 값이 남는 지연이 있다.
화면만 쓴다(게임 메모리는 표본 라벨 만들 때만). numpy 필요.
"""
import json, os, sys

try:
    import numpy as np
except ImportError:
    sys.stderr.write("numpy 가 없는 파이썬입니다 (" + sys.executable + "). numpy 가 있는 파이썬을 HW_PYTHON 으로 알려 주세요.\n")
    raise SystemExit(2)

UNK = 99
# 주황/노랑 글자 또는 흰 글자: [Rmin,Rmax,Gmin,Gmax,Bmin,Bmax] 상자(양 끝 포함). 메탈슬러그 HUD 에서 쓴 값.
COLORS_ORANGE_WHITE = [[201, 255, 91, 255, 0, 119], [216, 255, 216, 255, 216, 255]]


class HudReader:
    def __init__(self, region, colors=None, cell_w=10, min_run=3, max_digits=2, thr=14.0, templates=None, algo=None):
        """region=(y0, y1, x0, x1) 반열림(y0:y1, x0:x1). colors: 색 상자 목록. cell_w: 숫자 한 자리 가로 칸. min_run: 글자 덩어리 최소 가로.
        max_digits: 이보다 덩어리가 많으면 못 읽음. thr: 가장 가까운 숫자까지 L1 거리 한도.
        algo: 알고리즘툴 digit_read 카드 키(기본 None = 꺼짐, 지금 읽기 그대로). 주면 덩어리 하나를 숫자로 읽는 일(nearest)을 그 카드가 한다
        (알고리즘툴 규약 digit_read(patch uint8[H,W], templates uint8[10,H,W]) -> 0~9, 모름 -1. 표에 없는 숫자 자리는 0 으로 채워 넘긴다.
        카드가 고른 숫자까지 거리는 우리 L1 로 재서 thr 규칙은 그대로 쓴다). 카드 키가 없으면 만들 때 바로 오류."""
        self.region = tuple(int(v) for v in region)
        if len(self.region) != 4 or self.region[0] >= self.region[1] or self.region[2] >= self.region[3]:
            raise ValueError('region 은 (y0, y1, x0, x1) 이고 y0<y1, x0<x1 이어야 합니다')
        self.colors = [list(c) for c in (colors or COLORS_ORANGE_WHITE)]
        self.cell_w, self.min_run, self.max_digits, self.thr = int(cell_w), int(min_run), int(max_digits), float(thr)
        self.templates = {int(k): np.asarray(v, np.float32) for k, v in (templates or {}).items()}
        self.algo = algo
        self._algo_card = None
        if algo is not None:
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            import hwblocks_algo as _A
            self._algo_card = _A.resolve(algo, 'digit_read')

    # ---- 그림 -> 덩어리
    def mask(self, im):
        y0, y1, x0, x1 = self.region
        reg = np.asarray(im)[y0:y1, x0:x1]
        if reg.ndim != 3 or reg.shape[2] < 3:
            raise ValueError('그림은 높이 x 너비 x 3(RGB) 여야 합니다 (받은 모양 %s)' % (tuple(np.asarray(im).shape),))
        R, G, B = (reg[..., i].astype(np.int16) for i in range(3))
        m = np.zeros(R.shape, bool)
        for c in self.colors:
            m |= (R >= c[0]) & (R <= c[1]) & (G >= c[2]) & (G <= c[3]) & (B >= c[4]) & (B <= c[5])
        return m

    def glyphs(self, im):
        m = self.mask(im)
        cols = m.any(0)
        runs, x, W = [], 0, len(cols)
        while x < W:
            if cols[x]:
                s = x
                while x < W and cols[x]:
                    x += 1
                if x - s >= self.min_run:
                    runs.append((s, x))
            else:
                x += 1
        out = []
        for s, e in runs:
            c = np.zeros((m.shape[0], self.cell_w), np.float32)
            w = min(e - s, self.cell_w)
            c[:, :w] = m[:, s:s + w]
            out.append(c)
        return out

    # ---- 읽기
    def nearest(self, g):
        if self._algo_card is not None:
            tpl = np.zeros((10,) + g.shape, np.uint8)
            for k, v in self.templates.items():
                if not 0 <= k <= 9:
                    raise ValueError('algo 를 켜면 숫자 표의 숫자는 0~9 여야 합니다(받은 %d)' % k)
                tpl[k] = np.clip(np.asarray(v) * 255.0, 0, 255).astype(np.uint8)
            d = int(self._algo_card((np.asarray(g) * 255.0).astype(np.uint8), tpl))
            if d < 0 or d not in self.templates:
                return UNK, float('inf')          # 카드가 모름(-1)이거나 표에 없는 숫자 -> 모름
            return d, float(np.abs(self.templates[d] - g).sum())
        best = min(self.templates, key=lambda k: float(np.abs(self.templates[k] - g).sum()))
        return best, float(np.abs(self.templates[best] - g).sum())

    def read(self, im):
        if not self.templates:
            return UNK
        gl = self.glyphs(im)
        if not gl or len(gl) > self.max_digits:
            return UNK
        v = 0
        for g in gl:
            best, dist = self.nearest(g)
            if dist > self.thr:
                return UNK
            v = v * 10 + best
        return v

    # ---- 표 만들기
    def train(self, samples):
        """samples: (그림, 참값 정수) 반복자. 덩어리 수가 참값 자리 수와 다른 표본은 건너뛴다. 반환 dict(표본 수, 건너뜀, 자리별 표본 수).
        표는 self.templates 에 들어간다."""
        acc, n, skipped, cnt = {}, 0, 0, {}
        for im, v in samples:
            s = str(int(v)); n += 1; cnt[int(v)] = cnt.get(int(v), 0) + 1
            gl = self.glyphs(im)
            if len(gl) != len(s):
                skipped += 1
                continue
            for ch, g in zip(s, gl):
                acc.setdefault(int(ch), []).append(g)
        self.templates = {k: np.mean(v, 0).astype(np.float32) for k, v in acc.items()}
        return {'samples': n, 'skipped': skipped, 'by_value': dict(sorted(cnt.items())), 'digits_with_template': sorted(self.templates), 'glyphs_per_digit': {k: len(v) for k, v in sorted(acc.items())}}

    def evaluate(self, samples):
        """samples: (그림, 참값). 반환 dict(n, exact, unk, wrong, off_by_one, 정확 비율 ...). 못 읽음(99)은 틀림과 따로 센다."""
        n = exact = unk = wrong = off1 = 0
        confusion = {}
        for im, v in samples:
            r = self.read(im); n += 1
            if r == UNK:
                unk += 1
            elif r == int(v):
                exact += 1
            else:
                wrong += 1; off1 += abs(r - int(v)) == 1
                confusion[(int(v), r)] = confusion.get((int(v), r), 0) + 1
        return {'n': n, 'exact': exact, 'unk': unk, 'wrong': wrong, 'off_by_one': off1,
                'exact_pct': round(100 * exact / max(1, n), 2), 'unk_pct': round(100 * unk / max(1, n), 2), 'wrong_pct': round(100 * wrong / max(1, n), 2),
                'confusion': {'%d->%d' % k: c for k, c in sorted(confusion.items(), key=lambda kv: -kv[1])[:20]}}

    # ---- 저장
    def to_json(self):
        d = {'hwblocks_hud': 1, 'region': list(self.region), 'colors': self.colors, 'cell_w': self.cell_w, 'min_run': self.min_run, 'max_digits': self.max_digits,
             'thr': self.thr, 'templates': {str(k): v.tolist() for k, v in sorted(self.templates.items())}}
        if isinstance(self.algo, str):
            d['algo'] = self.algo          # 카드 키를 켰을 때만 적는다(꺼져 있으면 저장 파일이 예전과 같다)
        return d

    def save(self, path):
        with open(path, 'w', encoding='utf8') as f:
            json.dump(self.to_json(), f, ensure_ascii=False)

    @classmethod
    def load(cls, path, region=None, **kw):
        """저장 파일 읽기. 예전 꼴(숫자 -> 그림 표만 있는 JSON)이면 region 을 따로 줘야 한다."""
        d = json.load(open(path, encoding='utf8'))
        if isinstance(d, dict) and d.get('hwblocks_hud') == 1:
            args = {k: d[k] for k in ('colors', 'cell_w', 'min_run', 'max_digits', 'thr', 'algo') if k in d}
            args.update(kw)
            return cls(region or d['region'], templates=d['templates'], **args)
        if region is None:
            raise ValueError('예전 꼴 표 파일은 region=(y0, y1, x0, x1) 을 같이 줘야 합니다')
        return cls(region, templates=d, **kw)


class ModeFilter:
    """최근 n 번 읽은 값의 최빈값(모름은 건너뜀). 동점이면 가장 최근 값. max_age 틱 넘게 읽힌 값이 없으면 모름(UNK)."""

    def __init__(self, n=5, max_age=10, unk=UNK):
        self.n, self.max_age, self.unk = int(n), int(max_age), unk
        self.hist, self.age = [], 10 ** 9

    def push(self, v):
        if v != self.unk:
            self.hist.append(v); del self.hist[:-self.n]; self.age = 0
        else:
            self.age += 1
        if not self.hist or self.age > self.max_age:
            return self.unk
        best, bc = None, 0
        for x in reversed(self.hist):   # 최근 것부터 훑어 동점이면 최근 값이 남게
            c = self.hist.count(x)
            if c > bc:
                best, bc = x, c
        return best

    def reset(self):
        self.hist, self.age = [], 10 ** 9
