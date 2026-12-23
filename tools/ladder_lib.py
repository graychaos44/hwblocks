#!/usr/bin/env python3
"""기초 게임 사다리 공통 틀. 게임 하나를 네 가지(무작위 / 최고 상수 / 손계산 회로 / 학습 반사+배운 심판)로 같은 조건에서 잰다.

측정 이름: "거름 측정 300x3" = 판 300개 x 시드 3개 (규약의 거름 수준. 판정용 1000x3 이 아니다).
  - 시드 {11,22,33}, 판 i 의 환경 시드 = 시드*1000000+i. 네 가지 모두 같은 환경 시드를 쓴다.
  - 점수 = 판당 보상 합. 95% 신뢰구간 = 평균 +- 1.96*표준편차/sqrt(판 수) (900판).
  - 회로 두 개(손계산, 학습)는 노드 서버(tools/ladder_node.js)로 매 틱 돌리고 파이썬 기준 구현과 매 틱 대조한다.
  - 심은 결함: 같은 틱 기록을 결함 회로에 다시 넣어 어긋남이 잡히는지 본다.
학습 반사 = 선형 점수(행동마다 입력 가중합) 가 가장 큰 행동. 교차엔트로피 방법(CEM)으로 점수를 올리며 배운다.
배운 심판 = 반사 행동과 다른 제안(앞보기 롤아웃으로 고른 수)이 있을 때 제안을 받을지의 선형 점수 > 0.
  가중치는 롤아웃 결과(제안 수가 반사 수보다 나은가)로 로지스틱 회귀해 배운다. 손으로 정하지 않는다.
"""
import json
import math
import os
import subprocess
import sys
import time
from multiprocessing import get_context
from pathlib import Path

os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'py'))
import ladder_games as G

SEEDS = [11, 22, 33]
OUT = ROOT / 'out' / 'ladder'
GRID_R, GRID_J = 16, 1024      # 반사 가중치 1/16 칸, 심판 가중치 1/1024 칸 (f32 합이 정확해지도록)
NODE = ['node', str(ROOT / 'tools' / 'ladder_node.js')]


# ---------------------------------------------------------------- 노드 서버
class Node:
    def __init__(self, files):
        self.p = subprocess.Popen(NODE + [str(f) for f in files], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  text=True, bufsize=1, cwd=str(ROOT))
        self.head = json.loads(self.p.stdout.readline())

    def q(self, idx, d):
        self.p.stdin.write(f'{idx}|{json.dumps(d)}\n')
        self.p.stdin.flush()
        r = json.loads(self.p.stdout.readline())
        if 'err' in r:
            raise RuntimeError(r['err'])
        return r['o']

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


# ---------------------------------------------------------------- 학습 반사/심판 (파이썬 기준 구현)
def reflex_scores(game, P, f):
    h = getattr(game, 'scores', None)
    if h:
        return h(P, f)
    return [sum(w * x for w, x in zip(row, f)) + b for row, b in zip(P['W'], P['b'])]


def argmax_first(s):
    best, bi = s[0], 0
    for i in range(1, len(s)):
        if s[i] > best:
            best, bi = s[i], i
    return bi


def reflex_action(game, P, f):
    return argmax_first(reflex_scores(game, P, f))


def judge_in(game, f):
    idx = getattr(game, 'judge_idx', None)
    return [f[i] for i in idx] if idx else f


def judge_score(game, P, f):
    return sum(w * x for w, x in zip(P['jw'], judge_in(game, f))) + P['jb']


def pot(game, e):
    """앞보기 값에만 더하는 진행 가산점(게임이 정의, 없으면 0). 점수 측정에는 쓰지 않는다."""
    h = getattr(game, 'potential', None)
    return h(e) if h else 0.0


def plan(game, P, env, a_r, seed):
    """앞보기(추론 보조): 행동마다 첫 수 뒤 반사로 plan_h 걸음 굴린 보상 합 평균. 반사 수와 같거나 못하면 반사 수를 돌려준다."""
    A, H, K = game.n_actions, game.plan_h, game.plan_k
    vals = np.zeros(A)
    for k in range(K):
        for a in range(A):
            e = env.clone()
            e.reseed(seed * 131 + k)
            r, done = e.step(a)
            tot, t = r, 1
            while not done and t < H:
                r, done = e.step(reflex_action(game, P, e.feats()))
                tot += r
                t += 1
            vals[a] += tot + pot(game, e)
    if vals[a_r] >= vals.max() - 1e-9:
        return a_r
    return int(np.argmax(vals))


def rollout_value(game, P, env, a, seed, rolls):
    tot = 0.0
    for k in range(rolls):
        e = env.clone()
        e.reseed(seed * 977 + k)
        r, done = e.step(a)
        v, t = r, 1
        while not done and t < game.plan_h:
            r, done = e.step(reflex_action(game, P, e.feats()))
            v += r
            t += 1
        tot += v + pot(game, e)
    return tot / rolls


# ---------------------------------------------------------------- 회로 글 만들기 (학습 반사 + 심판)
def fnum(x):
    s = repr(float(x))
    return s[:-2] if s.endswith('.0') else s


def affine_text(names, ws, bias):
    terms = []
    for n, w in zip(names, ws):
        terms.append(f'{fnum(w)}*{n}')
    return f'가중합({", ".join(terms)}, 편향={fnum(bias)})'


def learned_hwt(game, P, title=None):
    L = [f'# {game.title}: 학습 반사(행동마다 선형 점수, 가장 큰 쪽) + 배운 심판(제안을 받을지의 선형 점수 > 0).',
         '# 가중치는 tools/ladder_%s_check.py 가 배워 examples/ladder/%s_weights.json 에 적은 값이다(손으로 정하지 않음).' % (game.name, game.name),
         '# 제안 입력 = 추론 보조(앞보기)가 낸 행동, 없으면 -1. 심판이 받으면 제안, 아니면 반사.',
         f'제목 "{title or game.name + " 학습 반사 + 배운 심판"}"']
    for n, lo, hi in game.inputs:
        init = lo if lo > 0 else (hi if hi < 0 else 0)
        L.append(f'정하기 {n} = 입력({n}, 최소={lo}, 최대={hi}, 처음={init}, 정수=참)' if init else f'정하기 {n} = 입력({n}, 최소={lo}, 최대={hi}, 정수=참)')
    L.append(f'정하기 sug = 입력(sug, 최소=-1, 최대={game.n_actions - 1}, 정수=참)')
    names = game.input_names
    if getattr(game, 'hwt_scores', None):
        L += game.hwt_scores(P)
    else:
        for a in range(game.n_actions):
            L.append(f'정하기 s{a} = {affine_text(names, P["W"][a], P["b"][a])}')
    L.append('정하기 m0 = s0')
    L.append('정하기 i0 = 0')
    for a in range(1, game.n_actions):
        L.append(f'정하기 g{a} = 크다(s{a}, m{a - 1})')
        L.append(f'정하기 m{a} = 고르기(g{a}, s{a}, m{a - 1})')
        L.append(f'정하기 i{a} = 고르기(g{a}, {a}, i{a - 1})')
    last = game.n_actions - 1
    jn = [names[i] for i in game.judge_idx] if getattr(game, 'judge_idx', None) else names
    L.append(f'정하기 js = {affine_text(jn, P["jw"], P["jb"])}')
    L.append('정하기 trust = 크다(js, 0)')
    L.append('정하기 use = 그리고(trust, 크거나같다(sug, 0))')
    L.append(f'출력 반사 = i{last}')
    L.append('출력 신뢰 = trust')
    L.append(f'출력 행동 = 고르기(use, sug, i{last})')
    return '\n'.join(L) + '\n'


# ---------------------------------------------------------------- 판 돌리기
def env_seed(seed, i):
    return seed * 1000000 + i


def run_task(task):
    """한 (정책, 시드) 묶음. 반환: 점수 목록, 어긋남 수, 틱 수, 기록 행(첫 판들)."""
    gname, kind, seed, n_eps, P = task['game'], task['kind'], task['seed'], task['n'], task.get('P')
    game = G.GAMES[gname]
    rng = np.random.default_rng(seed * 7 + 1)
    node, idx = None, 0
    if kind == 'rule':
        node = Node([game.rule_hwt])
    elif kind == 'learned':
        node = Node([task['learned_hwt']])
    scores, mism, ticks, rec, planned = [], 0, 0, [], 0
    t0 = time.time()
    for i in range(n_eps):
        if time.time() - t0 > task.get('cap', 1e9):
            break
        env = game.make(env_seed(seed, i))
        done, steps = False, 0
        while not done:
            f = env.feats()
            if kind == 'random':
                a = int(rng.choice(env.valid())) if hasattr(env, 'valid') else int(rng.integers(game.n_actions))
            elif kind.startswith('const'):
                a = int(kind[5:])
            elif kind == 'reflex':
                a = reflex_action(game, P, f)
            elif kind == 'rule':
                ref = game.rule_ref(f)
                out = node.q(0, game.feat_dict(f))
                a = int(out['행동'])
                ticks += 1
                mism += int(a != ref)
                if len(rec) < task.get('rec', 0):
                    rec.append({'f': f, 'sug': -1, 'exp': ref})
            else:  # learned
                ar = reflex_action(game, P, f)
                trust = judge_score(game, P, f) > 0
                sug = -1
                if trust:
                    sug = plan(game, P, env, ar, env_seed(seed, i) + steps)
                    planned += 1
                exp = sug if (trust and sug >= 0) else ar
                d = game.feat_dict(f)
                d['sug'] = sug
                out = node.q(0, d)
                a = int(out['행동'])
                ticks += 1
                mism += int(a != exp) + int(int(out['반사']) != ar) + int(int(out['신뢰']) != int(trust))
                if len(rec) < task.get('rec', 0):
                    rec.append({'f': f, 'sug': sug, 'exp': exp, 'ar': ar, 'trust': int(trust)})
            r, done = env.step(a)
            steps += 1
        scores.append(env.ret)
    if node:
        node.close()
    return {'kind': kind, 'seed': seed, 'scores': scores, 'mism': mism, 'ticks': ticks, 'rec': rec, 'planned': planned,
            'secs': time.time() - t0}


def mean_ci(xs):
    xs = np.asarray(xs, float)
    n = len(xs)
    m = float(xs.mean())
    ci = 1.96 * float(xs.std(ddof=1)) / math.sqrt(n) if n > 1 else float('nan')
    return m, ci, n


def pool_map(fn, tasks, procs=4):
    ctx = get_context('fork')
    with ctx.Pool(min(procs, len(tasks))) as p:
        return p.map(fn, tasks, chunksize=1)


# ---------------------------------------------------------------- 학습
def quant(w, g):
    return np.round(np.asarray(w) * g) / g


def unpack(game, v):
    if getattr(game, 'unpack', None):
        return game.unpack(quant(v, GRID_R))
    A, n = game.n_actions, len(game.inputs)
    v = quant(v, GRID_R)
    W = v[:A * n].reshape(A, n)
    b = v[A * n:A * n + A]
    return {'W': W.tolist(), 'b': b.tolist()}


def eval_cand(args):
    gname, v, seeds, cap_steps = args
    game = G.GAMES[gname]
    P = unpack(game, v)
    tot = 0.0
    for s in seeds:
        env = game.make(s)
        done, steps = False, 0
        while not done:
            r, done = env.step(reflex_action(game, P, env.feats()))
            steps += 1
        tot += env.ret + getattr(game, 'surv_bonus', 0.0) * steps    # 학습 목표만: 점수 + 살아남은 걸음 x 보너스(0점 정책끼리 가르기)
    return tot / len(seeds)


def train_reflex(game, iters, pop, n_eps, seed=1, time_cap=900, procs=4, log=print):
    rng = np.random.default_rng(seed)
    dim = game.dim if getattr(game, 'dim', None) else game.n_actions * (len(game.inputs) + 1)
    mu, sd = np.zeros(dim), np.full(dim, 1.0)
    ctx = get_context('fork')
    best_v, best_s, hist = mu.copy(), -1e18, []
    t0 = time.time()
    with ctx.Pool(procs) as pool:
        for it in range(iters):
            if time.time() - t0 > time_cap:
                break
            seeds = [5000000 + it * 100 + j for j in range(n_eps)]   # 학습용 환경 시드(평가 시드와 다른 대역)
            cands = [mu + sd * rng.standard_normal(dim) for _ in range(pop)]
            cands[0] = mu.copy()
            scs = pool.map(eval_cand, [(game.name, c, seeds, 0) for c in cands], chunksize=2)
            order = np.argsort(scs)[::-1]
            el = [cands[i] for i in order[:max(2, pop // 5)]]
            mu = np.mean(el, axis=0)
            sd = np.maximum(np.std(el, axis=0), 0.05)
            hist.append(float(np.mean(sorted(scs)[-max(2, pop // 5):])))
            if scs[order[0]] > best_s:
                best_s, best_v = scs[order[0]], cands[order[0]].copy()
            log(f'  반사 학습 {it + 1}/{iters} 상위평균 {hist[-1]:.2f} 최고 {best_s:.2f} ({time.time() - t0:.0f}s)')
    # 마지막 평균과 최고 후보 중 새 시드 40판에서 나은 쪽
    seeds = [6000000 + j for j in range(40)]
    sa, sb = eval_cand((game.name, mu, seeds, 0)), eval_cand((game.name, best_v, seeds, 0))
    v = mu if sa >= sb else best_v
    P = unpack(game, v)
    return P, {'iters_done': len(hist), 'hist': hist, 'pick_eval40': max(sa, sb), 'secs': time.time() - t0}


def collect_task(args):
    gname, P, ep_seeds, stride, ctrl, cap = args
    game = G.GAMES[gname]
    rows = []
    t0 = time.time()
    for s in ep_seeds:
        if cap and time.time() - t0 > cap:
            break
        env = game.make(s)
        done, st = False, 0
        while not done:
            if cap and time.time() - t0 > cap:
                break
            f = env.feats()
            ar = reflex_action(game, P, f)
            if st % stride == 0:
                sug = plan(game, P, env, ar, s + st)
                if sug != ar:
                    A = rollout_value(game, P, env, ar, s * 3 + st + 7, ctrl)
                    B = rollout_value(game, P, env, sug, s * 3 + st + 7, ctrl)
                    if A != B:
                        rows.append((judge_in(game, f), 1 if B > A else 0, B - A))
            r, done = env.step(ar)
            st += 1
    return rows


def fit_judge(rows, n_in, lam=1e-2):
    X = np.array([r[0] for r in rows], float)
    y = np.array([r[1] for r in rows], float)
    mu, sd = X.mean(0), X.std(0)
    sd[sd == 0] = 1.0
    Z = np.hstack([np.ones((len(X), 1)), (X - mu) / sd])
    w = np.zeros(Z.shape[1])
    for _ in range(50):
        p = 1 / (1 + np.exp(-Z @ w))
        g = Z.T @ (p - y)
        H = (Z * (p * (1 - p))[:, None]).T @ Z
        reg = lam * len(X) * 0.01
        g[1:] += reg * w[1:]
        H[1:, 1:] += reg * np.eye(n_in)
        H += 1e-9 * np.eye(len(w))
        step = np.linalg.solve(H, g)
        w -= step
        if np.abs(step).max() < 1e-8:
            break
    raw = w[1:] / sd
    bias = w[0] - float((raw * mu).sum())
    scale = 8.0 / max(1e-9, max(np.abs(raw).max(), abs(bias)))   # 부호만 중요: 가장 큰 값이 8 이 되게 키워 1/1024 칸에 담는다
    return quant(raw * scale, GRID_J).tolist(), float(quant(bias * scale, GRID_J))


def train_judge(game, P, n_ep, stride, ctrl=6, procs=4, time_cap=900, log=print):
    t0 = time.time()
    chunks = [[7000000 + j * 1000 + k for k in range(max(1, n_ep // procs))] for j in range(procs)]
    res = pool_map(collect_task, [(game.name, P, c, stride, ctrl, time_cap) for c in chunks], procs)
    rows = [r for rr in res for r in rr]
    n = len(rows)
    pos = sum(r[1] for r in rows)
    info = {'samples': n, 'accept_label_pct': round(100 * pos / n, 2) if n else None, 'secs': time.time() - t0}
    n_in = len(game.judge_idx) if getattr(game, 'judge_idx', None) else len(game.inputs)
    if n < 30 or pos in (0, n):
        const = 1.0 if (n >= 30 and pos == n) else -1.0      # 근거가 없으면 제안을 받지 않는다(반사 그대로)
        P.update({'jw': [0.0] * n_in, 'jb': const})
        info['fallback'] = '표본 부족 또는 한쪽 정답뿐이라 상수 심판'
        info['acc_pct'] = None
        return P, info
    jw, jb = fit_judge(rows, n_in)
    P.update({'jw': jw, 'jb': jb})
    acc = np.mean([(sum(w * x for w, x in zip(P['jw'], r[0])) + P['jb'] > 0) == (r[1] == 1) for r in rows])
    maj = max(pos, n - pos) / n
    info.update({'acc_pct': round(100 * acc, 2), 'majority_pct': round(100 * maj, 2)})
    log(f'  심판 학습 표본 {n} 받아야 {info["accept_label_pct"]}% 정확도 {info["acc_pct"]}% (다수 {info["majority_pct"]}%)')
    return P, info


# ---------------------------------------------------------------- 대조 검사 부품
def hw_python():
    p = os.environ.get('HW_PYTHON')
    if p:
        return p
    cfg = Path.home() / '.config/hwblocks/python'
    if cfg.exists() and os.access(cfg.read_text().strip(), os.X_OK):
        return cfg.read_text().strip()
    return 'python3'


def replay(game, hwt, rows, with_sug):
    """기록한 틱을 회로에 다시 넣어 기대값(파이썬 기준 구현)과 다른 틱 수를 센다."""
    node = Node([hwt])
    bad = 0
    for r in rows:
        d = game.feat_dict(r['f'])
        if with_sug:
            d['sug'] = r['sug']
        out = node.q(0, d)
        if with_sug:
            bad += int(int(out['행동']) != r['exp'] or int(out['반사']) != r['ar'] or int(out['신뢰']) != r['trust'])
        else:
            bad += int(int(out['행동']) != r['exp'])
    node.close()
    return bad


def bitcheck(game, hwt, rows, with_sug, tag):
    """회로 JSON 으로 바꿔 JS 틱 결과를 파이썬 로더(py/hwblocks_load.py)와 f32 비트로 대조한다. 어긋남 수 반환."""
    OUT.mkdir(parents=True, exist_ok=True)
    cj, nj = OUT / f'{tag}.circuit.json', OUT / f'{tag}.node.json'
    subprocess.run(['node', str(ROOT / 'tools/hw.js'), 'convert', str(hwt), '-o', str(cj)], check=True, cwd=ROOT, capture_output=True)
    node = Node([hwt])
    names = node.head[0]['inputs']
    node.close()
    c = json.loads(cj.read_text())
    inp = []
    for r in rows:
        d = game.feat_dict(r['f'])
        if with_sug:
            d['sug'] = r['sug']
        inp.append([d[n] for n in names])
    c['inputs'] = inp
    cj.write_text(json.dumps(c))
    with open(nj, 'w') as fo:
        subprocess.run(['node', str(ROOT / 'tools/run_node.js'), str(cj)], check=True, cwd=ROOT, stdout=fo)
    r = subprocess.run([hw_python(), str(ROOT / 'py/hwblocks_load.py'), str(cj), str(nj), '--check-network'],
                       cwd=ROOT, capture_output=True, text=True)
    for line in r.stdout.splitlines():
        if line.startswith('어긋남 '):
            return int(line.split()[1])
    return -1


def load_weights(game):
    return json.loads(game.weights_json.read_text())['P']


def run_game(gname, mode='full', retrain=False, procs=4, n_eps=None, seeds=None, cap=None, log=print):
    game = G.GAMES[gname]
    light = mode == 'light'
    n_eps = n_eps or (20 if light else getattr(game, 'n_eps_full', 300))
    n_const = min(n_eps, getattr(game, 'n_const_eps', n_eps))
    seeds = seeds or ([11] if light else SEEDS)
    cap = cap or (60 if light else 1500)       # 정책 한 묶음의 시간 상한(초). 넘으면 판 수를 줄이고 결과에 적는다
    t_all = time.time()
    OUT.mkdir(parents=True, exist_ok=True)
    train_info = {}
    if (retrain or not game.weights_json.exists()) and not light:
        if retrain == 'judge' and game.weights_json.exists():
            old = json.loads(game.weights_json.read_text())
            P, ti = {k: v for k, v in old['P'].items() if k in ('W', 'b', 'w')}, old['train'].get('reflex', {})
            log(f'[{gname}] 반사는 저장된 것을 쓰고 심판만 다시 학습')
        else:
            log(f'[{gname}] 반사 학습')
            P, ti = train_reflex(game, iters=game.cem_iters if hasattr(game, 'cem_iters') else 25, pop=getattr(game, 'cem_pop', 32), n_eps=6, procs=procs, log=log)
        log(f'[{gname}] 심판 학습 (롤아웃)')
        P, ji = train_judge(game, P, n_ep=getattr(game, 'judge_eps', 48), stride=getattr(game, 'judge_stride', 6), procs=procs, time_cap=420, log=log)
        train_info = {'reflex': ti, 'judge': ji}
        game.weights_json.write_text(json.dumps({'P': P, 'train': train_info}, indent=1, ensure_ascii=False))
    P = load_weights(game)
    train_info = json.loads(game.weights_json.read_text()).get('train', {})
    game.learned_hwt.write_text(learned_hwt(game, P))
    # ---- 측정
    tasks = []
    for s in seeds:
        tasks.append({'game': gname, 'kind': 'learned', 'seed': s, 'n': n_eps, 'P': P, 'cap': cap, 'learned_hwt': game.learned_hwt,
                      'rec': 3000 if s == seeds[0] else 0})
    for s in seeds:
        tasks.append({'game': gname, 'kind': 'rule', 'seed': s, 'n': n_eps, 'cap': cap, 'rec': 3000 if s == seeds[0] else 0})
        tasks.append({'game': gname, 'kind': 'reflex', 'seed': s, 'n': n_eps, 'P': P, 'cap': cap})
        tasks.append({'game': gname, 'kind': 'random', 'seed': s, 'n': n_eps, 'cap': cap})
        for a in range(game.n_actions):
            tasks.append({'game': gname, 'kind': f'const{a}', 'seed': s, 'n': n_const, 'cap': cap})
    log(f'[{gname}] 측정 {"거름 측정 %dx%d" % (n_eps, len(seeds))} 작업 {len(tasks)}개')
    t0 = time.time()
    res = pool_map(run_task, tasks, procs)
    log(f'[{gname}] 측정 끝 {time.time() - t0:.0f}s')
    agg = {}
    for r in res:
        a = agg.setdefault(r['kind'], {'scores': [], 'per_seed': {}, 'mism': 0, 'ticks': 0, 'secs': 0, 'planned': 0})
        a['scores'] += r['scores']
        a['per_seed'][r['seed']] = float(np.mean(r['scores'])) if r['scores'] else None
        a['mism'] += r['mism']
        a['ticks'] += r['ticks']
        a['secs'] += r['secs']
        a['planned'] += r['planned']
    out = {'game': gname, 'title': game.title, 'source': game.source, 'mode': mode, 'seeds': seeds, 'episodes_per_seed': n_eps,
           'max_steps': game.max_steps, 'measure': f'거름 측정 {n_eps}x{len(seeds)}', 'actions': game.actions, 'policies': {}}
    for k, a in agg.items():
        m, ci, n = mean_ci(a['scores'])
        out['policies'][k] = {'mean': m, 'ci95': ci, 'n': n, 'per_seed': a['per_seed'], 'mism': a['mism'], 'ticks': a['ticks'],
                              'secs': round(a['secs'], 1), 'planned_steps': a['planned']}
    consts = {k: v for k, v in out['policies'].items() if k.startswith('const')}
    bk = max(consts, key=lambda k: consts[k]['mean'])
    out['best_const'] = {'name': bk, 'action': game.actions[int(bk[5:])], **{x: consts[bk][x] for x in ('mean', 'ci95', 'n')}}
    rule, bc = out['policies']['rule'], out['best_const']
    out['easy_suspect'] = bool(bc['mean'] + bc['ci95'] >= rule['mean'] - rule['ci95'])
    # ---- 회로 대조
    rec_rule = [x for r in res if r['kind'] == 'rule' for x in r['rec']]
    rec_lrn = [x for r in res if r['kind'] == 'learned' for x in r['rec']]
    chk = {'tick_mismatch_rule': out['policies']['rule']['mism'], 'ticks_rule': out['policies']['rule']['ticks'],
           'tick_mismatch_learned': out['policies']['learned']['mism'], 'ticks_learned': out['policies']['learned']['ticks']}
    nb = 300 if not light else 100
    chk['bitcheck_rule'] = bitcheck(game, game.rule_hwt, rec_rule[:nb], False, f'{gname}_rule')
    chk['bitcheck_learned'] = bitcheck(game, game.learned_hwt, rec_lrn[:nb], True, f'{gname}_learned')
    chk['bitcheck_ticks'] = min(nb, len(rec_rule))
    # ---- 심은 결함
    old, new = game.plant
    txt = game.rule_hwt.read_text()
    assert old in txt, f'심을 자리 없음: {old}'
    pr = OUT / f'{gname}_rule_planted.hwt'
    pr.write_text(txt.replace(old, new, 1))
    Pj = json.loads(json.dumps(P))
    Pj['jw'] = [-x for x in Pj['jw']]     # 심판 부호를 뒤집음(상수 심판이면 늘 받음 <-> 늘 안 받음이 된다)
    Pj['jb'] = -Pj['jb'] if Pj['jb'] != 0 else 1.0
    pl = OUT / f'{gname}_learned_planted.hwt'
    pl.write_text(learned_hwt(game, Pj))
    Pr = json.loads(json.dumps(P))
    if getattr(game, 'plant_reflex', None):
        Pr = game.plant_reflex(Pr)
    else:
        Pr['b'][0] += 1000.0   # 반사가 늘 0번
    pq = OUT / f'{gname}_learned_planted_reflex.hwt'
    pq.write_text(learned_hwt(game, Pr))
    chk['planted_rule_mismatch'] = replay(game, pr, rec_rule, False)
    chk['planted_judge_mismatch'] = replay(game, pl, rec_lrn, True)
    chk['planted_reflex_mismatch'] = replay(game, pq, rec_lrn, True)
    chk['planted_rule_change'] = f'{old} -> {new}'
    chk['planted_replay_ticks'] = len(rec_rule)
    chk['planted_caught'] = bool(chk['planted_rule_mismatch'] > 0 and chk['planted_judge_mismatch'] > 0 and chk['planted_reflex_mismatch'] > 0)
    chk['ok'] = bool(chk['tick_mismatch_rule'] == 0 and chk['tick_mismatch_learned'] == 0 and chk['bitcheck_rule'] == 0
                     and chk['bitcheck_learned'] == 0 and chk['planted_caught'])
    out['check'] = chk
    out['train'] = train_info
    out['seconds_total'] = round(time.time() - t_all, 1)
    (OUT / f'{gname}.{mode}.json').write_text(json.dumps(out, indent=1, ensure_ascii=False))
    if not light:
        (ROOT / 'docs' / 'ladder').mkdir(exist_ok=True)
        (ROOT / 'docs' / 'ladder' / f'{gname}.json').write_text(json.dumps(out, indent=1, ensure_ascii=False))
    return out


def summarize(out, log=print):
    p = out['policies']
    f = lambda k: f'{p[k]["mean"]:.2f} +-{p[k]["ci95"]:.2f}'
    chk = out['check']
    log(f'[{out["game"]}] {out["measure"]} (판당 최대 {out["max_steps"]}걸음)')
    log(f'  무작위 {f("random")} | 최고 상수 {out["best_const"]["action"]} {out["best_const"]["mean"]:.2f} +-{out["best_const"]["ci95"]:.2f}'
        f' | 손계산 {f("rule")} | 학습반사 단독 {f("reflex")} | 학습반사+심판 {f("learned")}')
    log(f'  어긋남 손계산 {chk["tick_mismatch_rule"]}/{chk["ticks_rule"]}틱 학습 {chk["tick_mismatch_learned"]}/{chk["ticks_learned"]}틱 '
        f'비트대조 {chk["bitcheck_rule"]},{chk["bitcheck_learned"]} | 심은 결함 잡힘 {chk["planted_caught"]} '
        f'(손계산 {chk["planted_rule_mismatch"]}, 심판 {chk["planted_judge_mismatch"]}, 반사 {chk["planted_reflex_mismatch"]}) | 쉬움 의심 {out["easy_suspect"]}')
    return chk['ok']


def main(gname, extra=None):
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('--light', action='store_true', help='가벼운 판(check_all): 20판x시드 1, 저장 가중치 사용')
    ap.add_argument('--retrain', action='store_true')
    ap.add_argument('--rejudge', action='store_true', help='반사는 저장된 것을 쓰고 심판만 다시 학습')
    ap.add_argument('--procs', type=int, default=4)
    ap.add_argument('--eps', type=int)
    ap.add_argument('--cap', type=float)
    a = ap.parse_args()
    if extra:
        extra()
    out = run_game(gname, 'light' if a.light else 'full', 'judge' if a.rejudge else a.retrain, a.procs, a.eps, None, a.cap)
    ok = summarize(out)
    sys.exit(0 if ok else 1)
