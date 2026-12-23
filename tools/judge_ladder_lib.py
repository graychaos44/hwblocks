#!/usr/bin/env python3
"""심판 사다리: 같은 게임 6종, 같은 반사, 같은 추론(앞보기)에서 심판 갈래를 같은 틀로 잰다.

갈래: B0 반사만 / B1 추론 항상 받음 / B2 무작위 50% / B3 지금 심판(저장된 로지스틱) / B4 정답 심판(진짜 앞날을 굴려 나은 쪽, 천장)
      J1 라벨 고치기 / J2 값 매기기 / J3 추리기(상위 k) / J4 요청 시점(반사 확신) / J5 입력 늘리기 / J6 은닉층 / J56 입력 늘리기+은닉층
용어: 반사 행동 ar = 반사 점수 최고. 제안 sug = 추론 앞보기(plan_full)가 낸 행동. 심판의 일 = 제안을 받을지(또는 후보를 추릴지) 정하기.
측정: 거름 측정(판 수는 결과에 적음). 모든 갈래가 같은 환경 시드를 쓴다. 학습 자료 시드(7,000,000대 / 8,000,000대)는 측정 시드(11, 22, 33 x 1,000,000대)와 다르다.
가중치는 정수 격자(최대 255 안팎)로 양자화해 f32 합이 정확해지게 한다(회로와 파이썬이 같은 값을 낸다).
"""
import json
import math
import os
import pickle
import sys
import time
from pathlib import Path

os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ladder_lib as LL

G = LL.G
ROOT = LL.ROOT
OUT = ROOT / 'out' / 'judge_ladder'
EX = ROOT / 'examples' / 'judge_ladder'
DOCS = ROOT / 'docs' / 'judge_ladder'
SEEDS = [11, 22, 33]
GAMES = ['pong', 'road_cross', 'bricks', 'shooter', 'falling_blocks', 'asterix']
BIG = 1000000000

BRANCHES = [
    {'name': 'B0', 'kind': 'b0', 'desc': '반사만'},
    {'name': 'B1', 'kind': 'b1', 'desc': '추론 제안 항상 받음'},
    {'name': 'B2', 'kind': 'b2', 'desc': '무작위 50% 받음'},
    {'name': 'B3', 'kind': 'logit', 'inp': 'base', 'desc': '지금 심판(저장된 로지스틱)'},
    {'name': 'B4', 'kind': 'b4', 'desc': '정답 심판(진짜 앞날, 천장)'},
    {'name': 'J1', 'kind': 'logit', 'inp': 'base', 'desc': '라벨 고치기(짝 롤아웃 16, 동점·잡음 제외, 균형)'},
    {'name': 'J1u', 'kind': 'logit', 'inp': 'base', 'desc': 'J1 에서 균형 맞춤만 뺌(받아야 비율 그대로 학습)'},
    {'name': 'J2', 'kind': 'val', 'desc': '값 매기기(후보 값 회귀, 큰 쪽)'},
    {'name': 'J3k2', 'kind': 'topk', 'k': 2, 'desc': '추리기 상위 2'},
    {'name': 'J3k3', 'kind': 'topk', 'k': 3, 'desc': '추리기 상위 3'},
    {'name': 'J4q25', 'kind': 'margin', 'q': 25, 'desc': '반사 확신 하위 25%일 때만 추론 부름'},
    {'name': 'J4q50', 'kind': 'margin', 'q': 50, 'desc': '반사 확신 하위 50%일 때만 추론 부름'},
    {'name': 'J4q75', 'kind': 'margin', 'q': 75, 'desc': '반사 확신 하위 75%일 때만 추론 부름'},
    {'name': 'J5', 'kind': 'logit', 'inp': 'ext', 'desc': '입력 늘리기(상태 + 반사 확신 + 후보 차이)'},
    {'name': 'J6h8', 'kind': 'mlp', 'inp': 'base', 'h': 8, 'desc': '은닉층 8'},
    {'name': 'J6h32', 'kind': 'mlp', 'inp': 'base', 'h': 32, 'desc': '은닉층 32'},
    {'name': 'J56', 'kind': 'mlp', 'inp': 'ext', 'h': 32, 'desc': '입력 늘리기 + 은닉층 32 (조합)'},
]
BR = {b['name']: b for b in BRANCHES}
CALLS = {'b0': False, 'b1': True, 'b2': True, 'b4': True}   # 앞보기를 부르는지(참/거짓/조건부)


def env_seed(seed, i):
    return seed * 1000000 + i


# ---------------------------------------------------------------- 기본 부품
def acts(game, env):
    return env.valid() if hasattr(env, 'valid') else list(range(game.n_actions))


def roll_vals(game, P, env, a, seeds, H=None, reseed=True):
    """첫 수 a 뒤 반사로 H 걸음 굴린 보상 합(+ 진행 가산점). reseed 가 거짓이면 환경 난수를 그대로 둔다(진짜 앞날)."""
    H = H or game.plan_h
    out = []
    for sd in seeds:
        e = env.clone()
        if reseed:
            e.reseed(sd)
        r, done = e.step(a)
        v, t = r, 1
        while not done and t < H:
            r, done = e.step(LL.reflex_action(game, P, e.feats()))
            v += r
            t += 1
        out.append(v + LL.pot(game, e))
    return np.array(out)


def plan_full(game, P, env, ar, seed):
    """추론 앞보기. 반환 (제안 행동, 값 차이 평균). 반사 수와 같거나 못하면 반사 수."""
    K = game.plan_k
    seeds = [seed * 131 + k for k in range(K)]
    A = acts(game, env)
    vals = {a: float(roll_vals(game, P, env, a, seeds).mean()) for a in A}
    if vals[ar] >= max(vals.values()) - 1e-9:
        return ar, 0.0
    best = max(A, key=lambda a: (vals[a], -a))
    return best, vals[best] - vals[ar]


def ref_info(game, P, f, sug):
    """반사 점수, 반사 수, 확신(1등-2등, 255 상한), 제안과 반사 점수 차(-255..255)."""
    s = LL.reflex_scores(game, P, f)
    ar = LL.argmax_first(s)
    sec = max(s[j] for j in range(len(s)) if j != ar)
    mg = min(s[ar] - sec, 255.0)
    gp = min(255.0, max(-255.0, s[sug if sug >= 0 else 0] - s[ar]))
    return s, ar, mg, gp


def pg16_of(pg):
    return int(min(2000, max(-2000, round(16 * pg))))


def judge_x(game, f, mg, gp, pg16, inp):
    x = list(LL.judge_in(game, f))
    return x + [mg, gp, pg16] if inp == 'ext' else x


def ext_names(game):
    return [game.input_names[i] for i in game.judge_idx] if getattr(game, 'judge_idx', None) else list(game.input_names)


def load_P(game):
    return LL.load_weights(game)


# ---------------------------------------------------------------- 값 모델(J2, J3) 점수
def fall_slot(f, k):
    v = f[k * 6:(k + 1) * 6]
    return v[0], v[1:]


def vscores(game, M, f):
    """값 모델 점수 목록(행동마다). 정수 계수 x 정수 입력이라 정확하다."""
    if game.name == 'falling_blocks':
        out = []
        for k in range(40):
            ok, v = fall_slot(f, k)
            out.append(sum(w * x for w, x in zip(M['w'], v)) if ok else -10000000)
        return out
    return [sum(w * x for w, x in zip(row, f)) + b for row, b in zip(M['W'], M['b'])]


def topk_set(js, k):
    return [int(sum(1 for j in range(len(js)) if js[j] > js[a]) < k) for a in range(len(js))]


# ---------------------------------------------------------------- 판단(파이썬 기준 구현)
def mlp_score(M, x):
    h = [max(0.0, sum(w * v for w, v in zip(row, x)) + b) for row, b in zip(M['W1'], M['b1'])]
    return sum(w * v for w, v in zip(M['v'], h)) + M['c']


def lin_score(M, x):
    return sum(w * v for w, v in zip(M['w'], x)) + M['b']


def accept_rule(game, br, M, f, ar, sug, mg, gp, pg16, coin=None, orc=None):
    """제안 sug(>=0)를 받을지. 갈래 종류별 규칙. (J3 는 이 함수 대신 choose 를 쓴다)"""
    k = br['kind']
    if k == 'b0':
        return False
    if k == 'b1':
        return True
    if k == 'b2':
        return bool(coin)
    if k == 'b4':
        return bool(orc)
    if k == 'logit':
        return lin_score(M, judge_x(game, f, mg, gp, pg16, br['inp'])) > 0
    if k == 'mlp':
        return mlp_score(M, judge_x(game, f, mg, gp, pg16, br['inp'])) > 0
    if k == 'val':
        v = vscores(game, M, f)
        return v[sug] > v[ar]
    if k == 'margin':
        return mg < M['thr']
    if k == 'topk':
        js = vscores(game, M, f)
        return js[sug] > js[ar]      # 정확도 계산용(두 후보 순위 비교)
    raise ValueError(k)


def needs_plan_first(br):
    """제안을 먼저 받아야 판단 입력이 생기는 갈래인가."""
    return br['kind'] in ('val',) or (br['kind'] in ('logit', 'mlp') and br.get('inp') == 'ext') or br['kind'] in ('b4',)


def choose(game, P, br, M, env, f, seed_ep, steps, rng, A_all=None):
    """한 틱의 행동. 반환 (행동, 앞보기 불렀나, 기록 dict)."""
    k = br['kind']
    s, ar, mg, gp0 = ref_info(game, P, f, 0)
    rec = {'f': f, 'sug': -1, 'ar': ar, 'coin': 0, 'orc': 0, 'pg': 0}
    if k == 'b0':
        return ar, False, rec
    if k == 'topk':
        js = vscores(game, M, f)
        inn = topk_set(js, br['k'])
        masked = [s[a] if inn[a] else -BIG for a in range(len(s))]
        a = LL.argmax_first(masked)
        return a, False, rec
    pseed = env_seed_of(seed_ep, steps)
    if k == 'b2':
        coin = int(rng.random() < 0.5)
        rec['coin'] = coin
        if not coin:
            return ar, False, rec
        sug, pg = plan_full(game, P, env, ar, pseed)
        rec['sug'] = sug
        return sug, True, rec
    if k == 'margin':
        if not mg < M['thr']:
            return ar, False, rec
        sug, pg = plan_full(game, P, env, ar, pseed)
        rec['sug'] = sug
        return sug, True, rec
    if k in ('logit', 'mlp') and br['inp'] == 'base':
        x = judge_x(game, f, mg, 0, 0, 'base')
        sc = lin_score(M, x) if k == 'logit' else mlp_score(M, x)
        if not sc > 0:
            return ar, False, rec
        sug, pg = plan_full(game, P, env, ar, pseed)
        rec['sug'] = sug
        return sug, True, rec
    sug, pg = plan_full(game, P, env, ar, pseed)        # b1, b4, val, ext 갈래
    rec['sug'] = sug
    rec['pg'] = pg16_of(pg)
    if k == 'b1':
        return sug, True, rec
    if k == 'b4':
        if sug == ar:
            return ar, True, rec
        H = 3 * game.plan_h
        va = roll_vals(game, P, env, ar, [0], H, reseed=False)[0]
        vb = roll_vals(game, P, env, sug, [0], H, reseed=False)[0]
        orc = int(vb > va)
        rec['orc'] = orc
        return (sug if orc else ar), True, rec
    _, _, mg, gp = ref_info(game, P, f, sug)
    if accept_rule(game, br, M, f, ar, sug, mg, gp, rec['pg']):
        return sug, True, rec
    return ar, True, rec


def env_seed_of(seed_ep, steps):
    return seed_ep + steps


# ---------------------------------------------------------------- 자료 모으기
def collect_task(args):
    gname, P, seeds_ep, stride, R, cap, follow = args
    game = G.GAMES[gname]
    rows = []
    t0 = time.time()
    for sd in seeds_ep:
        if time.time() - t0 > cap:
            break
        env = game.make(sd)
        done, st = False, 0
        rng = np.random.default_rng(sd)
        while not done and time.time() - t0 <= cap:
            f = env.feats()
            ar = LL.reflex_action(game, P, f)
            a = ar
            if st % stride == 0:
                sug, pg = plan_full(game, P, env, ar, sd + st)
                if sug != ar:
                    rs = [sd * 3 + st + 7 + 17 * k for k in range(R)]
                    A = acts(game, env)
                    per = {x: roll_vals(game, P, env, x, rs) for x in A}
                    d = per[sug] - per[ar]
                    allm = [float(per[x].mean()) if x in per else float('nan') for x in range(game.n_actions)]
                    rows.append({'f': f, 'ar': ar, 'sug': sug, 'pg': pg16_of(pg), 'dm': float(d.mean()),
                                 'dse': float(d.std(ddof=1) / math.sqrt(R)) if R > 1 else 0.0, 'm': allm})
                    if follow and rng.random() < 0.5:
                        a = sug
            r, done = env.step(a)
            st += 1
    return rows


def collect(gname, procs=6, cap_train=420, cap_test=150, R=12, log=print):
    game = G.GAMES[gname]
    P = load_P(game)
    stride = getattr(game, 'judge_stride', 6)
    out = {}
    for tag, base, cap in (('train', 7000000, cap_train), ('test', 8000000, cap_test)):
        tasks = [(gname, P, [base + j * 1000 + k for k in range(400)], stride, R, cap, True) for j in range(procs)]
        res = LL.pool_map(collect_task, tasks, procs)
        out[tag] = [r for rr in res for r in rr]
        log(f'[{gname}] 자료 {tag} {len(out[tag])}개 (제안이 반사와 다른 틱)')
    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / f'{gname}.data.pkl', 'wb') as fo:
        pickle.dump(out, fo)
    return out


# ---------------------------------------------------------------- 학습 부품
def standardize(X):
    mu, sd = X.mean(0), X.std(0)
    sd[sd == 0] = 1.0
    return mu, sd


def fit_logit(X, y, sw, lam=1.0):
    mu, sd = standardize(X)
    Z = np.hstack([np.ones((len(X), 1)), (X - mu) / sd])
    w = np.zeros(Z.shape[1])
    for _ in range(60):
        p = 1 / (1 + np.exp(-np.clip(Z @ w, -30, 30)))
        g = Z.T @ (sw * (p - y))
        H = (Z * (sw * p * (1 - p))[:, None]).T @ Z
        g[1:] += lam * w[1:]
        H[1:, 1:] += lam * np.eye(Z.shape[1] - 1)
        H += 1e-9 * np.eye(len(w))
        step = np.linalg.solve(H, g)
        w -= step
        if np.abs(step).max() < 1e-8:
            break
    raw = w[1:] / sd
    return raw, float(w[0] - (raw * mu).sum())


def fit_mlp(X, y, sw, h, seed=1, iters=500, lam=1e-3):
    rng = np.random.default_rng(seed)
    mu, sd = standardize(X)
    Z = (X - mu) / sd
    n, d = Z.shape
    idx = rng.permutation(n)
    va, tr = idx[:n // 5], idx[n // 5:]
    best = None
    for rs in range(3):
        W1 = rng.standard_normal((h, d)) * (1 / math.sqrt(d))
        b1 = np.zeros(h)
        v = rng.standard_normal(h) * 0.3
        c = 0.0
        m = [np.zeros_like(a) for a in (W1, b1, v, np.zeros(1))]
        s2 = [np.zeros_like(a) for a in (W1, b1, v, np.zeros(1))]
        cc = np.zeros(1)
        for it in range(1, iters + 1):
            Zt, yt, wt = Z[tr], y[tr], sw[tr]
            pre = Zt @ W1.T + b1
            hid = np.maximum(pre, 0)
            o = hid @ v + cc[0]
            p = 1 / (1 + np.exp(-np.clip(o, -30, 30)))
            do = wt * (p - yt) / wt.sum()
            gv = hid.T @ do + lam * v
            gc = np.array([do.sum()])
            dh = np.outer(do, v) * (pre > 0)
            gW1 = dh.T @ Zt + lam * W1
            gb1 = dh.sum(0)
            for i, (par, gr) in enumerate(((W1, gW1), (b1, gb1), (v, gv), (cc, gc))):
                m[i] = 0.9 * m[i] + 0.1 * gr
                s2[i] = 0.999 * s2[i] + 0.001 * gr * gr
                par -= 0.02 * (m[i] / (1 - 0.9 ** it)) / (np.sqrt(s2[i] / (1 - 0.999 ** it)) + 1e-8)
        pv = 1 / (1 + np.exp(-np.clip(np.maximum(Z[va] @ W1.T + b1, 0) @ v + cc[0], -30, 30)))
        loss = float((sw[va] * -(y[va] * np.log(pv + 1e-9) + (1 - y[va]) * np.log(1 - pv + 1e-9))).sum() / sw[va].sum())
        if best is None or loss < best[0]:
            best = (loss, W1.copy(), b1.copy(), v.copy(), float(cc[0]))
    _, W1, b1, v, c = best
    W1r = W1 / sd[None, :]
    b1r = b1 - (W1 * (mu / sd)[None, :]).sum(1)
    return W1r, b1r, v, c


def to_int(arrs, maxv=255):
    m = max(float(np.abs(a).max()) for a in arrs)
    sc = maxv / m if m > 0 else 1.0
    return [np.round(np.asarray(a) * sc).astype(int) for a in arrs], sc


def quant_logit(raw, b):
    (w, bb), _ = to_int([raw, np.array([b])])
    return {'w': [int(x) for x in w], 'b': int(bb[0])}


def quant_mlp(W1, b1, v, c):
    H = len(v)
    W1i, b1i, v2 = [], [], []
    for j in range(H):
        m = max(np.abs(W1[j]).max(), abs(b1[j]), 1e-12)
        sj = 63.0 / m
        W1i.append([int(round(x * sj)) for x in W1[j]])
        b1i.append(int(round(b1[j] * sj)))
        v2.append(v[j] / sj)
    (vi, ci), _ = to_int([np.array(v2), np.array([c])], 31)
    return {'W1': W1i, 'b1': b1i, 'v': [int(x) for x in vi], 'c': int(ci[0])}


def make_xy(game, P, rows, inp, sig):
    X, y, gap = [], [], []
    for r in rows:
        s, ar, mg, gp = ref_info(game, P, r['f'], r['sug'])
        if r['dm'] == 0:
            continue
        if sig and abs(r['dm']) <= r['dse']:
            continue
        X.append(judge_x(game, r['f'], mg, gp, r['pg'], inp))
        y.append(1.0 if r['dm'] > 0 else 0.0)
    return np.array(X, float), np.array(y, float)


def balance(y):
    n1, n0 = y.sum(), len(y) - y.sum()
    return np.where(y == 1, 0.5 * len(y) / max(n1, 1), 0.5 * len(y) / max(n0, 1))


def value_rows(game, P, rows, all_actions):
    """(입력, 행동, 목표) 행. 목표 = 그 행동 값 - 그 틱 행동들의 평균 값(순위만 중요하니 틱 수준 차이를 뺀다)."""
    out = []
    for r in rows:
        ms = np.array(r['m'], float)
        mean = np.nanmean(ms)
        cand = [a for a in range(game.n_actions) if not math.isnan(ms[a])] if all_actions else [r['ar'], r['sug']]
        for a in cand:
            out.append((r['f'], a, float(ms[a] - mean)))
    return out


def fit_values(game, vr, lam_rel=0.05):
    if game.name == 'falling_blocks':
        X = np.array([fall_slot(f, a)[1] for f, a, t in vr], float)
        t = np.array([t for f, a, t in vr])
        mu, sd = standardize(X)
        Z = (X - mu) / sd
        w = np.linalg.solve(Z.T @ Z + lam_rel * len(Z) * np.eye(Z.shape[1]), Z.T @ (t - t.mean()))
        raw = w / sd
        (wi,), _ = to_int([raw])
        return {'w': [int(x) for x in wi]}
    A, n = game.n_actions, len(game.inputs)
    Wr, br_ = np.zeros((A, n)), np.zeros(A)
    X = np.array([f for f, a, t in vr], float)
    mu, sd = standardize(X)
    for a in range(A):
        sel = [i for i, (f, aa, t) in enumerate(vr) if aa == a]
        t = np.array([vr[i][2] for i in sel])
        if len(sel) < 10:
            br_[a] = t.mean() if len(sel) else 0.0
            continue
        Z = (X[sel] - mu) / sd
        w = np.linalg.solve(Z.T @ Z + lam_rel * len(Z) * np.eye(n), Z.T @ (t - t.mean()))
        raw = w / sd
        Wr[a], br_[a] = raw, t.mean() - (raw * mu).sum()
    (Wi, bi), _ = to_int([Wr, br_])
    return {'W': Wi.tolist(), 'b': [int(x) for x in bi]}


# ---------------------------------------------------------------- 갈래마다 학습
def train_branches(gname, log=print):
    game = G.GAMES[gname]
    P = load_P(game)
    data = pickle.load(open(OUT / f'{gname}.data.pkl', 'rb'))
    tr, te = data['train'], data['test']
    models, info = {}, {}
    # 시험 자료(보류) 정답: 제안이 나은가(동점 제외)
    te_rows = [r for r in te if r['dm'] != 0]
    info['n_train_pairs'], info['n_test_pairs'] = len(tr), len(te_rows)
    info['test_accept_pct'] = round(100 * float(np.mean([r['dm'] > 0 for r in te_rows])), 2) if te_rows else None
    # B3: 저장된 현재 심판
    models['B3'] = {'w': P['jw'], 'b': P['jb'], 'saved': True}
    # J1 / J5
    for name, inp in (('J1', 'base'), ('J1u', 'base'), ('J5', 'ext')):
        X, y = make_xy(game, P, tr, inp, True)
        info[name] = {'rows': len(y), 'accept_pct': round(100 * float(y.mean()), 2) if len(y) else None}
        if len(y) < 30 or y.min() == y.max():
            const = 1 if (len(y) >= 30 and y.min() == 1) else -1
            models[name] = {'w': [0] * X.shape[1] if len(y) else [0] * len(judge_x(game, tr[0]['f'], 0, 0, 0, inp)), 'b': const}
            info[name]['fallback'] = '표본 부족 또는 한쪽 정답뿐이라 상수'
        else:
            raw, b = fit_logit(X, y, np.ones(len(y)) if name == 'J1u' else balance(y))
            models[name] = quant_logit(raw, b)
    # J6 / J56
    for name, inp, h in (('J6h8', 'base', 8), ('J6h32', 'base', 32), ('J56', 'ext', 32)):
        X, y = make_xy(game, P, tr, inp, True)
        info[name] = {'rows': len(y)}
        if len(y) < 60 or y.min() == y.max():
            nin = X.shape[1] if len(y) else len(judge_x(game, tr[0]['f'], 0, 0, 0, inp))
            const = 1 if (len(y) >= 60 and y.min() == 1) else -1
            models[name] = {'W1': [[0] * nin for _ in range(h)], 'b1': [0] * h, 'v': [0] * h, 'c': const}
            info[name]['fallback'] = '표본 부족 또는 한쪽 정답뿐이라 상수'
        else:
            W1, b1, v, c = fit_mlp(X, y, balance(y), h)
            models[name] = quant_mlp(W1, b1, v, c)
    # J2 / J3
    if len(tr) >= 30:
        models['J2'] = fit_values(game, value_rows(game, P, tr, False))
        m3 = fit_values(game, value_rows(game, P, tr, True))
    else:
        zero = ({'w': [0] * 5} if gname == 'falling_blocks' else {'W': [[0] * len(game.inputs)] * game.n_actions, 'b': [0] * game.n_actions})
        models['J2'], m3 = zero, zero
        info['J2'] = {'fallback': '표본 부족'}
    models['J3k2'], models['J3k3'] = dict(m3), dict(m3)
    # J4: 반사 확신 분위수(학습 자료의 제안-반사 다른 틱이 아니라 반사 혼자 굴린 판의 모든 틱 분포)
    mgs = margin_dist(game, P)
    for q in (25, 50, 75):
        models[f'J4q{q}'] = {'thr': float(np.percentile(mgs, q))}
    info['margin_quantiles'] = {q: float(np.percentile(mgs, q)) for q in (10, 25, 50, 75, 90)}
    # 시험 자료 정확도
    dec = {}
    rng = np.random.default_rng(5)
    for b in BRANCHES:
        n = b['name']
        if n == 'B4':
            continue
        M = models.get(n, {})
        pred = []
        for r in te_rows:
            s, ar, mg, gp = ref_info(game, P, r['f'], r['sug'])
            pred.append(accept_rule(game, b, M, r['f'], ar, r['sug'], mg, gp, r['pg'], coin=rng.random() < 0.5))
        y = np.array([r['dm'] > 0 for r in te_rows])
        pred = np.array(pred, bool)
        acc = float((pred == y).mean()) if len(y) else float('nan')
        maj = float(max(y.mean(), 1 - y.mean())) if len(y) else float('nan')
        dec[n] = {'acc_pct': round(100 * acc, 2), 'majority_pct': round(100 * maj, 2), 'power_pp': round(100 * (acc - maj), 2),
                  'accept_pred_pct': round(100 * float(pred.mean()), 2) if len(y) else None}
    info['test'] = dec
    for n in ('B3', 'J1', 'J2', 'J3k2', 'J5', 'J6h32'):
        if n in dec:
            log(f'  [{gname}] {n} 시험 정확도 {dec[n]["acc_pct"]}% 다수 {dec[n]["majority_pct"]}% 힘 {dec[n]["power_pp"]:+.2f}%p')
    params = {'game': gname, 'models': models, 'info': info}
    EX.mkdir(parents=True, exist_ok=True)
    (EX / f'{gname}_params.json').write_text(json.dumps(params, indent=1, ensure_ascii=False))
    for b in BRANCHES:
        text, _ = hwt_branch(game, P, b, models.get(b['name'], {}))
        (EX / f'{gname}_{b["name"]}.hwt').write_text(text)
    return params


def margin_dist(game, P, n_eps=12, cap=60):
    mgs = []
    t0 = time.time()
    for i in range(n_eps):
        env = game.make(9000000 + i)
        done = False
        while not done and time.time() - t0 < cap:
            f = env.feats()
            s, ar, mg, gp = ref_info(game, P, f, 0)
            mgs.append(mg)
            r, done = env.step(ar)
    return np.array(mgs)


# ---------------------------------------------------------------- 회로 글
def fnum(x):
    return LL.fnum(x)


def aff(names, ws, b):
    return '가중합(' + ', '.join(f'{fnum(w)}*{n}' for n, w in zip(names, ws)) + f', 편향={fnum(b)})'


def hwt_branch(game, P, br, M):
    """갈래 회로 글. 입력 = 게임 입력 + sug(제안, 없으면 -1) + coin + orc + pg(앞보기 값차 x16). 출력 = 행동, 반사."""
    A = game.n_actions
    k = br['kind']
    L = [f'# {game.title}: 심판 갈래 {br["name"]} ({br["desc"]}). tools/judge_ladder_lib.py 가 만든다(손으로 고치지 않음).',
         '# 반사 = 행동마다 점수 최고. 제안(sug) = 추론 앞보기 행동(없으면 -1). 심판이 제안을 받으면 제안, 아니면 반사.',
         f'제목 "{game.name} 심판 {br["name"]}"']
    for n, lo, hi in game.inputs:
        init = lo if lo > 0 else (hi if hi < 0 else 0)
        L.append(f'정하기 {n} = 입력({n}, 최소={lo}, 최대={hi}, 처음={init}, 정수=참)' if init else f'정하기 {n} = 입력({n}, 최소={lo}, 최대={hi}, 정수=참)')
    L.append(f'정하기 sug = 입력(sug, 최소=-1, 최대={A - 1}, 정수=참)')
    L.append('정하기 coin = 입력(coin, 최소=0, 최대=1, 정수=참)')
    L.append('정하기 orc = 입력(orc, 최소=0, 최대=1, 정수=참)')
    L.append('정하기 pg = 입력(pg, 최소=-2000, 최대=2000, 정수=참)')
    names = game.input_names
    if getattr(game, 'hwt_scores', None):
        L += game.hwt_scores(P)
    else:
        for a in range(A):
            L.append(f'정하기 s{a} = {aff(names, P["W"][a], P["b"][a])}')
    L.append('정하기 m0 = s0')
    L.append('정하기 i0 = 0')
    for a in range(1, A):
        L += [f'정하기 g{a} = 크다(s{a}, m{a - 1})', f'정하기 m{a} = 고르기(g{a}, s{a}, m{a - 1})', f'정하기 i{a} = 고르기(g{a}, {a}, i{a - 1})']
    L.append(f'정하기 ia = i{A - 1}')
    sl = ', '.join(f's{a}' for a in range(A))
    plant = None
    jn = ext_names(game)
    if k in ('margin', 'logit', 'mlp') and (k == 'margin' or br.get('inp') == 'ext'):
        for j in range(A):
            L.append(f'정하기 ex{j} = 고르기(같다(ia, {j}), -{BIG}, s{j})')
        sec = 'ex0'
        for j in range(1, A):
            sec = f'최대({sec}, ex{j})'
        L.append(f'정하기 sec = {sec}')
        L.append(f'정하기 mg = 최소(빼기(m{A - 1}, sec), 255)')
        L.append(f'정하기 gp = 자르기(빼기(표(sug, {sl}), 표(ia, {sl})), 아래=-255, 위=255)')
    has = '크거나같다(sug, 0)'
    if k == 'b0':
        L.append(f'정하기 use = 크다(sug, {A + 5})')
        plant = ('정하기 use = 크다(sug, ', '정하기 use = 아니다(크다(sug, ')
    elif k == 'b1':
        L.append(f'정하기 use = {has}')
    elif k == 'b2':
        L.append(f'정하기 use = 그리고(크다(coin, 0), {has})')
    elif k == 'b4':
        L.append(f'정하기 use = 그리고(크다(orc, 0), {has})')
    elif k == 'logit':
        names_in = jn + (['mg', 'gp', 'pg'] if br['inp'] == 'ext' else [])
        L.append(f'정하기 js = {aff(names_in, M["w"], M["b"])}')
        L.append(f'정하기 use = 그리고(크다(js, 0), {has})')
    elif k == 'mlp':
        names_in = jn + (['mg', 'gp', 'pg'] if br['inp'] == 'ext' else [])
        for j, (row, b) in enumerate(zip(M['W1'], M['b1'])):
            L.append(f'정하기 hid{j} = 최대({aff(names_in, row, b)}, 0)')
        L.append(f'정하기 js = {aff([f"hid{j}" for j in range(len(M["v"]))], M["v"], M["c"])}')
        L.append(f'정하기 use = 그리고(크다(js, 0), {has})')
    elif k == 'margin':
        L.append(f'정하기 use = 그리고(크다({fnum(M["thr"])}, mg), {has})')
    elif k in ('val', 'topk'):
        if game.name == 'falling_blocks':
            for a in range(A):
                L.append(f'정하기 v{a} = 고르기(valid{a}, {aff(["agg%d" % a, "holes%d" % a, "lines%d" % a, "bump%d" % a, "maxh%d" % a], M["w"], 0)}, -10000000)')
        else:
            for a in range(A):
                L.append(f'정하기 v{a} = {aff(names, M["W"][a], M["b"][a])}')
        vl = ', '.join(f'v{a}' for a in range(A))
        if k == 'val':
            L.append(f'정하기 use = 그리고(크다(표(sug, {vl}), 표(ia, {vl})), {has})')
        else:
            L.append(f'정하기 kk = {br["k"]}')
            for a in range(A):
                cnt = ', '.join(f'크다(v{j}, v{a})' for j in range(A))
                L.append(f'정하기 cnt{a} = 가중합({cnt})')
                L.append(f'정하기 in{a} = 크다(kk, cnt{a})')
                L.append(f'정하기 t{a} = 고르기(in{a}, s{a}, -{BIG})')
            L.append('정하기 q0 = t0')
            L.append('정하기 j0 = 0')
            for a in range(1, A):
                L += [f'정하기 h{a} = 크다(t{a}, q{a - 1})', f'정하기 q{a} = 고르기(h{a}, t{a}, q{a - 1})', f'정하기 j{a} = 고르기(h{a}, {a}, j{a - 1})']
            L.append('정하기 use = 0')
            plant = ('정하기 kk = %d' % br['k'], '정하기 kk = 0')
    if k == 'topk':
        L.append('출력 반사 = ia')
        L.append(f'출력 행동 = j{A - 1}')
    else:
        L.append('출력 반사 = ia')
        L.append('출력 행동 = 고르기(use, sug, ia)')
        if plant is None:
            plant = ('정하기 use = ', '정하기 use = 아니다(')
    return '\n'.join(L) + '\n', None


def plant_text(text, br):
    """심은 결함: use 줄을 뒤집는다(J3 는 추릴 개수를 0 으로)."""
    if br['kind'] == 'topk':
        return text.replace('정하기 kk = %d' % br['k'], '정하기 kk = 0', 1)
    out = []
    done = False
    for ln in text.splitlines():
        if not done and ln.startswith('정하기 use = '):
            ln = ln[:len('정하기 use = ')] + '아니다(' + ln[len('정하기 use = '):] + ')'
            done = True
        out.append(ln)
    return '\n'.join(out) + '\n'


# ---------------------------------------------------------------- 측정 작업
def eval_job(job):
    gname, bname, seed, n_eps, cap, rec_n = job['game'], job['br'], job['seed'], job['n'], job['cap'], job['rec']
    game = G.GAMES[gname]
    P = load_P(game)
    br = BR[bname]
    M = json.loads((EX / f'{gname}_params.json').read_text())['models'].get(bname, {})
    if bname == 'B3':
        M = {'w': P['jw'], 'b': P['jb']}
    rng = np.random.default_rng(seed * 13 + 7)
    scores, calls, steps_all, rec = [], 0, 0, []
    t0 = time.time()
    for i in range(n_eps):
        if time.time() - t0 > cap:
            break
        sd = env_seed(seed, i)
        env = game.make(sd)
        done, st = False, 0
        while not done:
            f = env.feats()
            a, called, rc = choose(game, P, br, M, env, f, sd, st, rng)
            calls += int(called)
            steps_all += 1
            if len(rec) < rec_n:
                rc['exp'] = a
                rec.append(rc)
            r, done = env.step(a)
            st += 1
        scores.append(env.ret)
    return {'game': gname, 'br': bname, 'seed': seed, 'scores': scores, 'calls': calls, 'steps': steps_all, 'rec': rec,
            'secs': round(time.time() - t0, 1)}


def mean_ci(xs):
    return LL.mean_ci(xs)


# ---------------------------------------------------------------- 회로 대조
def replay_rec(game, hwt_path, rec):
    node = LL.Node([hwt_path])
    bad = 0
    for r in rec:
        d = game.feat_dict(r['f'])
        d.update({'sug': r['sug'], 'coin': r['coin'], 'orc': r['orc'], 'pg': r['pg']})
        out = node.q(0, d)
        bad += int(int(out['행동']) != r['exp'] or int(out['반사']) != r['ar'])
    node.close()
    return bad


def plant_reflex_text(text):
    """심은 반사 결함: 반사 점수 0번에 큰 수를 더해 반사가 늘 0번이 되게 한다."""
    assert '정하기 m0 = s0\n' in text
    return text.replace('정하기 m0 = s0\n', '정하기 m0 = 더하기(s0, 1000000)\n', 1)


def check_circuits(gname, rec_by_br, log=print, only=None):
    """갈래마다: 기록한 틱을 회로에 넣어 파이썬 기준과 대조, 심은 결함(심판 쪽, 반사 쪽)이 잡히는지."""
    game = G.GAMES[gname]
    res = {}
    OUT.mkdir(parents=True, exist_ok=True)
    for b in BRANCHES:
        n = b['name']
        if only and n not in only:
            continue
        rec = rec_by_br.get(n, [])
        path = EX / f'{gname}_{n}.hwt'
        bad = replay_rec(game, path, rec)
        pj = OUT / f'{gname}_{n}_planted_judge.hwt'
        pj.write_text(plant_text(path.read_text(), b))
        pr = OUT / f'{gname}_{n}_planted_reflex.hwt'
        pr.write_text(plant_reflex_text(path.read_text()))
        jbad, rbad = replay_rec(game, pj, rec), replay_rec(game, pr, rec)
        nprop = sum(1 for r in rec if r['sug'] >= 0 and r['sug'] != r['ar'])
        res[n] = {'ticks': len(rec), 'mismatch': bad, 'proposal_ticks': nprop, 'planted_judge_mismatch': jbad, 'planted_reflex_mismatch': rbad,
                  'judge_caught': bool(jbad > 0), 'reflex_caught': bool(rbad > 0),
                  'planted_caught': bool(rbad > 0 and (jbad > 0 or (nprop == 0 and b['kind'] != 'topk')))}
        log(f'  [{gname}] {n} 틱 {len(rec)} 어긋남 {bad} 심은 결함(심판 {jbad}, 반사 {rbad}) 제안이 반사와 다른 틱 {nprop} ({"잡힘" if res[n]["planted_caught"] else "못 잡음"})')
    return res
