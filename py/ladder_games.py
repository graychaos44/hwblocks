"""기초 게임 사다리: 게임 어댑터 + 독립 파이썬 기준 규칙.

게임마다 하나의 Game 객체가 있다.
  inputs   : 회로 입력 칸 (이름, 최소, 최대). 전부 정수(격자 1). 관측을 정수로 줄이는 일은 이 어댑터가 한다.
  make(seed): 환경 래퍼 (feats() 정수 목록, step(a) -> (보상, 끝), clone(), reseed(s), ret 누적 점수)
  rule_ref : 손계산 규칙을 회로와 따로 파이썬으로 쓴 기준 구현. 회로와 매 틱 같아야 한다.
  plant    : 손계산 회로 글에 심을 결함 하나 (옛 문자열, 새 문자열)
게임 이름은 일반 이름(pong, road_cross, bricks, shooter, falling_blocks, ...)을 쓴다.
"""
import copy
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'py'))


class Game:
    def __init__(self, name, title, actions, inputs, make, rule_ref, plant, max_steps, plan_h, plan_k, source):
        self.name, self.title, self.actions, self.inputs = name, title, actions, inputs
        self.make, self.rule_ref, self.plant = make, rule_ref, plant
        self.max_steps, self.plan_h, self.plan_k, self.source = max_steps, plan_h, plan_k, source
        self.n_actions = len(actions)
        self.input_names = [i[0] for i in inputs]

    @property
    def rule_hwt(self):
        return ROOT / 'examples' / 'ladder' / getattr(self, 'rule_file', f'{self.name}_rule.hwt')

    @property
    def learned_hwt(self):
        return ROOT / 'examples' / 'ladder' / f'{self.name}_learned.hwt'

    @property
    def weights_json(self):
        return ROOT / 'examples' / 'ladder' / f'{self.name}_weights.json'

    def feat_dict(self, feats):
        return dict(zip(self.input_names, feats))


# ---------------------------------------------------------------- 1. pong (핑퐁)
class PongWrap:
    def __init__(self, seed, max_steps):
        from ladder_pong_env import PongEnv, PongConfig
        self.env = PongEnv(PongConfig(max_steps=max_steps), seed=seed)
        self.env.reset()
        self.ret = 0.0
        self.hits = 0

    def feats(self):
        e = self.env
        q = lambda v, lo, hi: int(min(hi, max(lo, round(v))))
        bx, by = q(e.ball_x * 100, 0, 100), q(e.ball_y * 100, 0, 100)
        py, oy = q(e.paddle_l * 100, 0, 100), q(e.paddle_r * 100, 0, 100)
        toward = 1 if e.ball_vx < 0 else 0
        vy = q(e.ball_vy / 0.002, -12, 12)
        dy = by - py
        return [bx, by, toward, vy, py, oy, dy, dy * toward]

    def step(self, a):
        _, r, done, info = self.env.step(a)
        self.ret += r
        return r, done

    def clone(self):
        return copy.deepcopy(self)

    def reseed(self, s):
        pass  # 핑퐁은 reset 에서만 난수를 쓴다. 판 중간 규칙은 결정적


def pong_rule(f):
    bx, by, toward, vy, py, oy, dy, dyt = f
    e = dy if toward else 50 - py
    return 2 if e > 1 else (0 if e < -1 else 1)


PONG = Game(
    'pong', '핑퐁(상대 패들이 공을 따라감, 한 점 내기)', ['위', '가만', '아래'],
    [('bx', 0, 100), ('by', 0, 100), ('toward', 0, 1), ('vy', -12, 12), ('py', 0, 100), ('oy', 0, 100), ('dy', -100, 100), ('dyt', -100, 100)],
    lambda seed, ms=600: PongWrap(seed, ms), pong_rule, ('크다(e, 1)', '크다(e, 30)'), 600, 12, 1,
    '원본 PongEnv 복사(py/ladder_pong_env.py), 판당 600걸음 상한')



# ---------------------------------------------------------------- MinAtar 공통 (게임 이름은 일반 이름으로 바꿔 부른다)
class MinAtarWrap:
    """MinAtar 환경 래퍼. 행동은 minimal_action_set 의 번호. 끈적 행동 0, 난이도 올림 기본값. 관측(상태 배열)만 읽어 특징을 만든다."""

    def __init__(self, gname, seed, max_steps, featfn, open_random=0):
        from minatar import Environment
        self.e = Environment(gname, sticky_action_prob=0.0)
        self.e.seed(seed)
        self.e.reset()
        self.acts = self.e.minimal_action_set()
        self.max_steps, self.t, self.ret, self.featfn = max_steps, 0, 0.0, featfn
        # 결정적 게임은 판마다 같아지므로 시작 open_random 걸음은 (환경 시드로 정한) 무작위 행동을 대신 둔다. 모든 정책에 똑같이 적용된다
        self.open_random, self.orng = open_random, np.random.default_rng(seed)

    def feats(self):
        return self.featfn(self.e.state())

    def step(self, a):
        if self.t < self.open_random:
            a = int(self.orng.integers(len(self.acts)))
        r, done = self.e.act(self.acts[a])
        self.ret += r
        self.t += 1
        return r, bool(done) or self.t >= self.max_steps

    def clone(self):
        return copy.deepcopy(self)

    def reseed(self, s):
        self.e.seed(int(s) % (2 ** 31 - 1))


# ---------------------------------------------------------------- 2. road_cross (길 건너기: MinAtar Freeway)
def road_cross_feats(st):
    cy = int(np.argmax(st[:, 4, 0]))

    def lane(r):
        if r < 1 or r > 8:
            return 9, 0, 0
        x = int(np.nonzero(st[r, :, 1])[0][0])
        spd, back = 1, None
        for ch in range(2, 7):
            nz = np.nonzero(st[r, :, ch])[0]
            if len(nz):
                spd, back = ch - 1, int(nz[0])
        d = 1 if back == (x - 1) % 10 else -1
        return x - 4, d, spd

    nx, nd, ns = lane(cy - 1)
    cx, cd, cs = lane(cy)
    close = lambda dx, d: int((dx < 0 and d > 0) or (dx > 0 and d < 0))
    return [cy, nx, nd, ns, cx, cd, cs, abs(nx), close(nx, nd), abs(cx), close(cx, cd)]


def road_cross_rule(f):
    cy, nx, nd, ns, cx, cd, cs, nadx, nclose, cadx, cclose = f
    danger = nadx == 0 or (nadx == 1 and nclose == 1)
    return 0 if danger else 1


ROAD = Game(
    'road_cross', '길 건너기(차 8줄, 위끝까지 가면 +1)', ['가만', '위', '아래'],
    [('cy', 0, 9), ('nx', -4, 9), ('nd', -1, 1), ('ns', 0, 5), ('cx', -4, 9), ('cd', -1, 1), ('cs', 0, 5), ('nadx', 0, 9), ('nclose', 0, 1),
     ('cadx', 0, 9), ('cclose', 0, 1)],
    lambda seed, ms=600: MinAtarWrap('freeway', seed, ms, road_cross_feats), road_cross_rule,
    ('같다(nadx, 1)', '같다(nadx, 2)'), 600, 10, 2, 'MinAtar Freeway(minatar 패키지), 끈적 행동 0, 판당 600걸음 상한')


# ---------------------------------------------------------------- 3. bricks (벽돌깨기: MinAtar Breakout)
def _land(bx, by, bdx):
    u = bx + bdx * (9 - by)
    u = u % 20          # 벽에서 한 틱 머물렀다 돌아오므로 주기 20 (-0.5 와 9.5 에서 반사)
    return u if u <= 9 else 19 - u


def bricks_feats(st):
    pos = int(np.argmax(st[9, :, 0]))
    by, bx = [int(v) for v in np.argwhere(st[:, :, 1])[0]]
    ly, lx = [int(v) for v in np.argwhere(st[:, :, 2])[0]]
    bdx = (bx > lx) - (bx < lx)
    bdy = (by > ly) - (by < ly)
    # 튕긴 틱은 꼬리(지난 칸)가 옛 방향을 가리키므로 벽, 천장, 패들, 벽돌에서 바뀐 방향으로 고친다
    if bdx == 0:
        bdx = 1 if bx == 0 else -1
    if by == 0:
        bdy = 1
    elif bdy == 0:
        bdy = -1 if by >= 8 else 1
    rel = bx - pos
    dn = 1 if bdy > 0 else 0
    land = _land(bx, by, bdx)
    rland = land - pos
    return [pos, bx, by, bdx, bdy, rel, rland, dn, rland if dn else rel]


def bricks_rule(f):
    pos, bx, by, bdx, bdy, rel, rland, dn, rt = f
    e = rland if (dn and by >= 4) else rel
    return 2 if e > 0 else (1 if e < 0 else 0)


def bricks_rule_v2(f):
    # v1 은 늘 착륙 열에 패들을 맞춰(공이 온 길로 되돌아감) 36틱 고리에 빠져 가장자리 벽돌 2개가 영영 남았다.
    # v2: 착륙 열이 5~7 이고 한 칸 일찍 닿을 수 있으면(|t| <= 8-by) 공 바로 아래(한 칸 앞)에 맞춰 방향을 유지시킨다.
    pos, bx, by, bdx, bdy, rel, rland, dn, rt = f
    e = rel
    if dn and by >= 4:
        e = rland
        land = pos + rland
        t = rland - bdx
        if 5 <= land <= 7 and t + by <= 8 and by - t <= 8:
            e = t
    return 2 if e > 0 else (1 if e < 0 else 0)


BRICKS = Game(
    'bricks', '벽돌깨기(공이 벽돌을 깨면 +1, 바닥에 닿으면 끝)', ['가만', '왼쪽', '오른쪽'],
    [('pos', 0, 9), ('bx', 0, 9), ('by', 0, 9), ('bdx', -1, 1), ('bdy', -1, 1), ('rel', -9, 9), ('rland', -9, 9), ('dn', 0, 1), ('rt', -9, 9)],
    lambda seed, ms=600: MinAtarWrap('breakout', seed, ms, bricks_feats, 2), bricks_rule_v2,
    ('크다(e, 0)', '크다(e, 1)'), 600, 20, 1, 'MinAtar Breakout(minatar 패키지), 끈적 행동 0, 시작 2걸음 무작위(결정적이라), 판당 600걸음 상한')


# ---------------------------------------------------------------- 4. shooter (슈팅: MinAtar Space Invaders)
def shooter_feats(st):
    pos = int(np.argmax(st[9, :, 0]))
    al = st[:, :, 1]
    pts = np.argwhere(al)
    if len(pts):
        ay = int(pts[:, 0].max())
        cols = sorted(set(int(c) for r, c in pts if r == ay), key=lambda c: (abs(c - pos), c))
        tx = cols[0]
    else:
        ay, tx = 0, pos

    def low(col, ch):
        if col < 0 or col > 9:
            return -1
        rows = np.nonzero(st[:, col, ch])[0]
        return int(rows.max()) if len(rows) else -1

    return [pos, tx - pos, ay, low(pos, 5), low(pos - 1, 5), low(pos + 1, 5), int(pos > 0), int(pos < 9),
            max([low(c, 4) for c in range(10)]), min(60, int(al.sum()))]


def shooter_rule(f):
    pos, dx, ay, e0, eL, eR, canL, canR, bmax, ncnt = f
    if e0 >= 5:
        return 1 if (canL and eL < 5) else (2 if (canR and eR < 5) else 0)
    if dx > 0:
        return 0 if eR >= 4 else 2
    if dx < 0:
        return 0 if eL >= 4 else 1
    return 3


SHOOTER = Game(
    'shooter', '슈팅(아래 포대가 위 적을 쏨, 적탄·적 내려옴에 닿으면 끝)', ['가만', '왼쪽', '오른쪽', '발사'],
    [('pos', 0, 9), ('dx', -9, 9), ('ay', 0, 9), ('e0', -1, 9), ('eL', -1, 9), ('eR', -1, 9), ('canL', 0, 1), ('canR', 0, 1), ('bmax', -1, 9),
     ('ncnt', 0, 60)],
    lambda seed, ms=600: MinAtarWrap('space_invaders', seed, ms, shooter_feats, 6), shooter_rule,
    ('크거나같다(e0, 5)', '크거나같다(e0, 8)'), 600, 10, 2, 'MinAtar Space Invaders(minatar 패키지), 끈적 행동 0, 시작 6걸음 무작위(결정적이라), 판당 600걸음 상한')




# ---------------------------------------------------------------- 5. falling_blocks (떨어지는 블록 쌓기: 테트리스 환경 조각)
# 한 번에 한 조각을 놓을 자리(회전 4 x 열 10 = 40칸 슬롯)를 고른다. 슬롯 k = 회전 k//10, 열 k%10. 없는 자리는 valid=0.
# 슬롯마다 6칸 입력(valid, agg 높이 합, holes 구멍, lines 지운 줄, bump 이웃 높이차 합, maxh 최고 높이) = 놓은 뒤 판의 정수 특징 + 판 입력 4칸.
SLOT_FEATS = ['valid', 'agg', 'holes', 'lines', 'bump', 'maxh']
SLOT_RANGE = {'valid': (0, 1), 'agg': (0, 240), 'holes': (0, 240), 'lines': (0, 4), 'bump': (0, 216), 'maxh': (0, 24)}
NSLOT = 40


class TetrisWrap:
    def __init__(self, seed):
        from ladder_tetris_env import Game as TG
        self.g = TG(seed)
        self.g.reset()
        self.ret = 0.0
        self.over = False
        self._c = None

    def _cands(self):
        if self._c is None:
            self._c = self.g.candidates()
        return self._c

    def feats(self):
        g, cand = self.g, self._cands()
        out = [0] * (NSLOT * 6)
        for nb, ln, ri, x in cand:
            k = ri * 10 + x
            hs = g.heights(nb)
            below = np.maximum.accumulate(nb[::-1], 0)[::-1]
            holes = int((below & ~nb).sum())
            out[k * 6:(k + 1) * 6] = [1, int(hs.sum()), holes, ln, int(np.abs(np.diff(hs)).sum()), int(hs.max())]
        hs = g.heights()
        below = np.maximum.accumulate(g.b[::-1], 0)[::-1]
        return out + [int(hs.max()), int((below & ~g.b).sum()), min(300, g.n), g.pid]

    def valid(self):
        return [ri * 10 + x for _, _, ri, x in self._cands()]

    def step(self, a):
        cand = self._cands()
        pick = [c for c in cand if c[2] * 10 + c[3] == a]
        if not cand:
            return 0.0, True
        ln = self.g.play(pick[0] if pick else cand[0])      # 없는 자리를 고르면 첫 합법 자리로 둔다
        self._c = None
        self.ret += ln
        done = self.g.over or not self._cands()
        return float(ln), bool(done)

    def clone(self):
        return copy.deepcopy(self)

    def reseed(self, s):
        # 앞날을 미리 보지 못하게: 남은 가방 조각 순서와 이후 난수(쓰레기 줄 구멍, 다음 가방)를 새로 섞는다
        self.g.rng = random.Random(int(s))
        self.g.rng.shuffle(self.g.bag)


import random  # noqa: E402


def tetris_names():
    return [f'{f}{k}' for k in range(NSLOT) for f in SLOT_FEATS] + ['bh', 'bholes', 'npiece', 'pid']


def tetris_inputs():
    ins = []
    for k in range(NSLOT):
        for f in SLOT_FEATS:
            ins.append((f'{f}{k}', *SLOT_RANGE[f]))
    return ins + [('bh', 0, 24), ('bholes', 0, 240), ('npiece', 0, 300), ('pid', 0, 6)]


TET_W_RULE = [-51, -36, 76, -18, 0]    # agg, holes, lines, bump, maxh 에 곱하는 정수 가중치(손으로 정한 흔한 휴리스틱, x100)
TET_FS = ['agg', 'holes', 'lines', 'bump', 'maxh']


def tetris_scores_with(w, f):
    out = []
    for k in range(NSLOT):
        v = f[k * 6:(k + 1) * 6]
        out.append(sum(wi * x for wi, x in zip(w, v[1:])) if v[0] else -1000000)
    return out


def tetris_rule(f):
    sc = tetris_scores_with(TET_W_RULE, f)
    best, bi = sc[0], 0
    for i in range(1, NSLOT):
        if sc[i] > best:
            best, bi = sc[i], i
    return bi


def tetris_unpack(v):
    return {'w': [float(x) for x in v[:5]]}


def tetris_hwt_scores(P):
    L = []
    for k in range(NSLOT):
        terms = ', '.join(f'{fnum_(w)}*{f}{k}' for w, f in zip(P['w'], TET_FS))
        L.append(f'정하기 s{k} = 고르기(valid{k}, 가중합({terms}), -1000000)')
    return L


def fnum_(x):
    s = repr(float(x))
    return s[:-2] if s.endswith('.0') else s


FALL = Game(
    'falling_blocks', '떨어지는 블록 쌓기(조각마다 회전x열 고르기, 8조각마다 쓰레기 줄, 300조각, 점수 = 지운 줄)',
    [f'회전{k // 10}열{k % 10}' for k in range(NSLOT)], tetris_inputs(),
    lambda seed: TetrisWrap(seed), tetris_rule, None, 300, 2, 1,
    '테트리스 환경 조각(py/ladder_tetris_env.py, 원본 tetris_blocks_1204.py 에서 옮김), 한 판 300조각')
FALL.plant = ('정하기 s39 = 고르기(valid39,', '정하기 s39 = 고르기(크다(2, 1),')
FALL.scores = lambda P, f: tetris_scores_with(P['w'], f)
FALL.hwt_scores = tetris_hwt_scores
FALL.unpack = tetris_unpack
def tetris_plant_reflex(P):
    return {**P, 'w': [-x for x in P['w']]}


FALL.plant_reflex = tetris_plant_reflex
FALL.dim = 5
FALL.judge_idx = [NSLOT * 6 + i for i in range(4)]
FALL.n_eps_full = 100
FALL.n_const_eps = 100
FALL.cem_iters = 20
FALL.judge_eps = 24
FALL.judge_stride = 3


# ---------------------------------------------------------------- 6. asterix (보물 먹기: MinAtar Asterix)
def asterix_feats(st):
    py, px = [int(v) for v in np.argwhere(st[:, :, 0])[0]]
    ent = {}
    for r in range(1, 9):
        g = np.nonzero(st[r, :, 3])[0]
        e = np.nonzero(st[r, :, 1])[0]
        t = np.nonzero(st[r, :, 2])[0]
        if len(g) or len(e):
            x = int((g if len(g) else e)[0])
            ty = 1 if len(g) else 2
            d = 0
            if len(t):
                d = 1 if int(t[0]) == x - 1 else -1       # 꼬리가 왼쪽이면 오른쪽으로 감
            ent[r] = (ty, x, d)

    def row(r):
        if r not in ent:
            return 0, 0, 0
        ty, x, d = ent[r]
        return ty, x - px, d

    tU, xU, dU = row(py - 1)
    tC, xC, dC = row(py)
    tD, xD, dD = row(py + 1)
    best = None
    for r, (ty, x, d) in ent.items():
        if ty == 1:
            key = (abs(r - py) + abs(x - px), r)
            if best is None or key < best[0]:
                best = (key, r - py, x - px)
    hasg, gdy, gdx = (1, best[1], best[2]) if best else (0, 0, 0)
    return [px, py, tU, xU, dU, tC, xC, dC, tD, xD, dD, hasg, gdy, gdx]


def asterix_rule(f):
    px, py, tU, xU, dU, tC, xC, dC, tD, xD, dD, hasg, gdy, gdx = f
    hit = lambda t, x, d: t == 2 and (x == 0 or x + d == 0)
    okU = py > 1 and not hit(tU, xU, dU)
    okD = py < 8 and not hit(tD, xD, dD)
    if hit(tC, xC, dC):
        return 2 if okU else (4 if okD else 0)
    if not hasg:
        return 0
    if gdy > 0:
        return 4 if okD else 0
    if gdy < 0:
        return 2 if okU else 0
    return 3 if gdx > 0 else (1 if gdx < 0 else 0)


ASTERIX = Game(
    'asterix', '보물 먹기(옆에서 오는 보물 +1, 적에 닿으면 끝, 시간이 갈수록 빨라짐)', ['가만', '왼쪽', '위', '오른쪽', '아래'],
    [('px', 0, 9), ('py', 1, 8), ('tU', 0, 2), ('xU', -9, 9), ('dU', -1, 1), ('tC', 0, 2), ('xC', -9, 9), ('dC', -1, 1),
     ('tD', 0, 2), ('xD', -9, 9), ('dD', -1, 1), ('hasg', 0, 1), ('gdy', -7, 7), ('gdx', -9, 9)],
    lambda seed, ms=600: MinAtarWrap('asterix', seed, ms, asterix_feats), asterix_rule,
    ('크다(gdy, 0)', '크다(gdy, 1)'), 600, 15, 2, 'MinAtar Asterix(minatar 패키지), 끈적 행동 0, 판당 600걸음 상한')
ASTERIX.cem_iters, ASTERIX.cem_pop, ASTERIX.surv_bonus = 60, 48, 0.001

GAMES = {g.name: g for g in [PONG, ROAD, BRICKS, SHOOTER, FALL, ASTERIX]}
for _g in (ROAD, BRICKS, SHOOTER):
    _g.cem_iters = 40
for _g in (BRICKS, SHOOTER):
    _g.cem_iters, _g.cem_pop, _g.surv_bonus = 60, 48, 0.001
BRICKS.rule_file = 'bricks_rule_v2.hwt'
ROAD.plan_h = 40
ROAD.potential = lambda e: -0.1 * e.feats()[0]     # 앞보기에서만: 위로 갈수록 가산점(건넌 보상 1 보다 작게)


def write_tetris_rule():
    L = ['# 떨어지는 블록 쌓기 손계산 규칙(흔한 휴리스틱): 슬롯(회전 x 열) 40곳마다 점수 = -51*높이합 - 36*구멍 + 76*지운 줄 - 18*이웃 높이차, 없는 자리는 -1000000.',
         '# 가장 큰 점수의 슬롯(같으면 앞 번호)을 낸다. 입력은 어댑터가 놓은 뒤 판에서 센 정수. 틱 사이 기억 없음.', '제목 "떨어지는 블록 쌓기 손계산 규칙"']
    for n, lo, hi in tetris_inputs():
        L.append(f'정하기 {n} = 입력({n}, 최소={lo}, 최대={hi}, 정수=참)')
    for k in range(NSLOT):
        L.append(f'정하기 s{k} = 고르기(valid{k}, 가중합(-51*agg{k}, -36*holes{k}, 76*lines{k}, -18*bump{k}), -1000000)')
    L += ['정하기 m0 = s0', '정하기 i0 = 0']
    for a in range(1, NSLOT):
        L += [f'정하기 g{a} = 크다(s{a}, m{a - 1})', f'정하기 m{a} = 고르기(g{a}, s{a}, m{a - 1})', f'정하기 i{a} = 고르기(g{a}, {a}, i{a - 1})']
    L.append(f'출력 행동 = i{NSLOT - 1}')
    FALL.rule_hwt.write_text('\n'.join(L) + '\n')


if __name__ == '__main__':
    write_tetris_rule()
