"""알고리즘툴(algo-fusion) 카드를 신경망툴에서 바로 쓰는 다리 (읽기만, 알고리즘툴 저장소는 안 고친다).

위치: 환경변수 AF_ROOT 가 우선, 없으면 신경망툴 옆 algo-fusion, 그다음 ~/algo-fusion (tools/algo2hwt.py 와 같은 규칙).
카드 목록: 1) AF_ROOT/algo_fusion/library/export_hwblocks.json (version 1, cards 목록)  2) 없으면 algo_fusion.library.registry.load_all()
          3) 둘 다 없으면 AlgoError("알고리즘툴 없음 ...") 한 줄로 멈춘다(조용히 넘어가지 않는다).
쓰는 법:
    lib = AlgoLib()
    lib.find(shape='persist') / lib.find(tag='game') / lib.find(query='SPSA')   # 카드 목록(복사본)
    f = lib.get('카드키')        # 부를 수 있는 함수(시간 재기 + NaN 검사). f.slow, f.calls, f.max_s 로 상태 확인
    lib.best('persist')           # 카드 점수(score.value) 가장 큰 것. 점수 있는 카드가 없으면 오류
    lib.info('카드키')            # 카드 정보 + 부른 횟수·느린 횟수
시간 상한: 한 번 부르는 데 limit_s(기본 0.05초) 를 넘으면 경고를 세기만 한다(결과는 그대로 돌려줌, 경고는 카드마다 한 번만 stderr).
NaN 검사: 결과(숫자·배열·튜플 안 숫자)에 NaN/무한이 있으면 AlgoError.

모양(shape) 별 부르는 규약 - 부품들이 이 모양으로 부른다(카드는 이 모양을 지켜야 한다. 추가 인자는 이름으로 받는 것만 넘긴다):
    digit_read   fn(glyph(높이 x cell_w 0/1 배열), templates{숫자: 같은 모양 배열}) -> (숫자, 거리) 또는 숫자만
    persist      fn(strong(0/1 열), [weak], [n_on], [m_off], [hold]) -> 켜짐(0/1 열, 길이 같음)
    noisy_opt    fn(x, lo, hi, step, rng, history[(x, 점수)...]) -> 다음에 볼 x (같은 길이)
    residual_fit fn(H(n x d), Y(n x k)) -> W((d+1) x k, 마지막 줄 = 편향)
    track_life   fn(frames[[ [x,y,w,h] ... ] ...]) -> 틱마다 아이디 목록 (되돌려 보내기 기록용)
numpy 필요.
"""
import importlib, inspect, json, math, os, sys, time

sys.dont_write_bytecode = True      # 알고리즘툴 폴더에 __pycache__ 를 남기지 않는다(읽기만)
try:
    import numpy as np
except ImportError:
    sys.stderr.write("numpy 가 없는 파이썬입니다 (" + sys.executable + "). numpy 가 있는 파이썬을 HW_PYTHON 으로 알려 주세요.\n")
    raise SystemExit(2)

EXPORT_REL = os.path.join('algo_fusion', 'library', 'export_hwblocks.json')
HERE = os.path.dirname(os.path.abspath(__file__))


class AlgoError(Exception):
    pass


def find_root():
    env = os.environ.get('AF_ROOT')
    if env:
        return env
    cands = (os.path.join(os.path.dirname(os.path.dirname(HERE)), 'algo-fusion'), os.path.expanduser('~/algo-fusion'))
    return next((d for d in cands if os.path.isdir(d)), cands[1])


def _check_finite(key, out):
    if isinstance(out, (bool, str, bytes)) or out is None:
        return
    if isinstance(out, (int, float, np.number)):
        if not math.isfinite(float(out)):
            raise AlgoError('카드 %s 의 결과에 NaN/무한이 있습니다: %r' % (key, out))
    elif isinstance(out, np.ndarray):
        if out.dtype.kind in 'fc' and not np.all(np.isfinite(out)):
            raise AlgoError('카드 %s 의 결과 배열에 NaN/무한이 있습니다(모양 %s)' % (key, out.shape))
    elif isinstance(out, (list, tuple)):
        for v in out:
            _check_finite(key, v)
    elif isinstance(out, dict):
        for v in out.values():
            _check_finite(key, v)


class Card:
    """카드 한 장을 부르는 껍데기: 시간 재기 + NaN 검사. 함수처럼 부르면 된다."""

    def __init__(self, meta, fn, limit_s=0.05):
        self.meta, self.fn, self.limit_s = meta, fn, float(limit_s)
        self.key = meta['key']
        self.calls = self.slow = 0
        self.max_s = self.total_s = 0.0
        self._warned = False
        try:
            self._params = set(inspect.signature(fn).parameters)
            self._varkw = any(p.kind == p.VAR_KEYWORD for p in inspect.signature(fn).parameters.values())
        except (TypeError, ValueError):
            self._params, self._varkw = set(), True

    def accepts(self, name):
        return self._varkw or name in self._params

    def __call__(self, *args, **kw):
        t0 = time.perf_counter()
        out = self.fn(*args, **kw)
        dt = time.perf_counter() - t0
        self.calls += 1; self.total_s += dt; self.max_s = max(self.max_s, dt)
        if dt > self.limit_s:
            self.slow += 1
            if not self._warned:
                self._warned = True
                sys.stderr.write('경고: 카드 %s 한 번 부르는 데 %.4f초(상한 %.3f초)가 걸렸습니다. 느린 횟수를 세어 둡니다(card.slow).\n' % (self.key, dt, self.limit_s))
        _check_finite(self.key, out)
        return out

    def stats(self):
        return {'calls': self.calls, 'slow': self.slow, 'max_s': round(self.max_s, 6), 'mean_s': round(self.total_s / self.calls, 6) if self.calls else None, 'limit_s': self.limit_s}


class AlgoLib:
    def __init__(self, root=None, export_path=None, limit_s=0.05):
        self.root = root or find_root()
        self.limit_s = float(limit_s)
        self.source = None
        self._cards, self._fns, self._wrapped = {}, {}, {}
        path = export_path or os.path.join(self.root, EXPORT_REL)
        if os.path.isfile(path):
            self._load_export(path)
        else:
            self._load_registry()

    # ---- 읽기
    def _load_export(self, path):
        try:
            d = json.load(open(path, encoding='utf8'))
        except (OSError, ValueError) as e:
            raise AlgoError('알고리즘툴 내보내기 목록을 못 읽음: %s (%s)' % (path, e))
        if not isinstance(d, dict) or d.get('version') != 1 or not isinstance(d.get('cards'), list):
            raise AlgoError('알고리즘툴 내보내기 목록 형식이 다릅니다(version 1 + cards 목록 필요): %s' % path)
        for c in d['cards']:
            if not c.get('key'):
                raise AlgoError('내보내기 목록에 key 없는 카드가 있습니다: %s' % path)
            self._cards[c['key']] = dict(c)
        self.source = path
        if self.root not in sys.path:
            sys.path.insert(0, self.root)

    def _load_registry(self):
        if not os.path.isdir(os.path.join(self.root, 'algo_fusion')):
            raise AlgoError('알고리즘툴 없음: %s 에 algo_fusion 폴더가 없습니다(AF_ROOT 환경변수로 위치를 알려 주세요)' % self.root)
        if self.root not in sys.path:
            sys.path.insert(0, self.root)
        try:
            reg = importlib.import_module('algo_fusion.library.registry').load_all()
        except Exception as e:      # 알고리즘툴 안쪽 오류도 그대로 알린다
            raise AlgoError('알고리즘툴 없음: 카드 모음을 못 읽음 (%s: %s)' % (type(e).__name__, e))
        for key, c in reg.items():
            fn = c['fn']
            self._cards[key] = {'key': key, 'name': c.get('name', key), 'category': c.get('category'), 'subcategory': c.get('subcategory'), 'shape': c.get('shape'),
                                'module': getattr(fn, '__module__', None), 'func': getattr(fn, '__name__', None), 'tags': list(c.get('tags', [])), 'roles': list(c.get('roles', [])),
                                'source': c.get('source'), 'license': c.get('license'), 'score': c.get('score')}
            self._fns[key] = fn
        self.source = 'registry.load_all()'

    # ---- 찾기
    def keys(self):
        return sorted(self._cards)

    def find(self, shape=None, tag=None, category=None, query=None):
        out = []
        q = (query or '').lower().strip()
        for key in sorted(self._cards):
            c = self._cards[key]
            if shape and c.get('shape') != shape:
                continue
            if category and c.get('category') != category:
                continue
            if tag and not any(tag.lower() in str(t).lower() for t in c.get('tags') or []):
                continue
            if q:
                hay = ' '.join([key, str(c.get('name', '')), str(c.get('subcategory', '')), ' '.join(map(str, c.get('tags') or [])), ' '.join(map(str, c.get('roles') or []))]).lower()
                if not all(tok in hay for tok in q.split()):
                    continue
            out.append(dict(c))
        return out

    def _meta(self, key):
        if key not in self._cards:
            near = [k for k in self._cards if key and (key in k or k in key)][:5]
            raise AlgoError('알고리즘툴에 카드 %r 가 없습니다%s (전체 %d 장)' % (key, ' (비슷한 이름: %s)' % ', '.join(near) if near else '', len(self._cards)))
        return self._cards[key]

    def info(self, key):
        c = dict(self._meta(key))
        if key in self._wrapped:
            c['stats'] = self._wrapped[key].stats()
        return c

    def get(self, key, shape=None):
        """부를 수 있는 카드(Card). shape 를 주면 카드의 모양이 그것인지 확인한다."""
        m = self._meta(key)
        if shape and m.get('shape') != shape:
            raise AlgoError('카드 %s 의 모양은 %r 입니다(%r 이 필요합니다)' % (key, m.get('shape'), shape))
        if key not in self._wrapped:
            fn = self._fns.get(key)
            if fn is None:
                try:
                    fn = getattr(importlib.import_module(m['module']), m['func'])
                except Exception as e:
                    raise AlgoError('카드 %s 의 함수를 못 불러옴 (%s.%s): %s: %s' % (key, m.get('module'), m.get('func'), type(e).__name__, e))
                if not callable(fn):
                    raise AlgoError('카드 %s 의 %s.%s 가 함수가 아닙니다' % (key, m.get('module'), m.get('func')))
            self._wrapped[key] = Card(m, fn, self.limit_s)
        return self._wrapped[key]

    def best(self, shape, higher_better=True):
        """카드 점수(score.value)가 가장 좋은 카드 키. 점수가 있는 카드가 없으면 오류(조용히 아무거나 고르지 않는다)."""
        sc = [(c['score']['value'], c['key']) for c in self.find(shape=shape) if isinstance(c.get('score'), dict) and isinstance(c['score'].get('value'), (int, float))]
        if not sc:
            raise AlgoError('모양 %r 카드 중 점수(score)가 있는 것이 없습니다(전체 %d 장)' % (shape, len(self.find(shape=shape))))
        sc.sort(key=lambda t: (-t[0] if higher_better else t[0], t[1]))
        return sc[0][1]


_LIB = None


def resolve(algo, shape, lib=None):
    """부품 옵션 algo(카드 키 문자열 · Card · 부를 수 있는 함수 · None) 를 Card/함수로. None 이면 None(기능 꺼짐)."""
    if algo is None:
        return None
    if isinstance(algo, Card):
        return algo
    if callable(algo):
        return Card({'key': getattr(algo, '__name__', 'fn')}, algo)
    global _LIB
    if lib is None:
        if _LIB is None:
            _LIB = AlgoLib()
        lib = _LIB
    return lib.get(str(algo), shape=shape)


def call_with(card, *args, **opt):
    """카드가 이름으로 받는 추가 인자만 골라 부른다."""
    return card(*args, **{k: v for k, v in opt.items() if card.accepts(k)})
