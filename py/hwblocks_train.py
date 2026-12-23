"""범용 학습 명령 (12-18, 새 도구 - 기존 동작은 그대로).

특징 표(X: 판 x 칸)와 정답(y)을 받아 작은 신경망을 numpy 로만 학습하고(torch 없음 - CPU 만, 폰 CPU 로도 옮길 수 있다)
.hwt 회로로 써서 hw.js 로 실행 결과를 대조한다.

  python3 py/hwblocks_train.py --data 자료.npz --out 모델.hwt [--task cls|reg] [--hidden 16,8] [--history 2]
                               [--range 0,1] [--outside clip|error] [--classes a,b,c]
  자료: .npz (X, y 필수 / tr·va·te 불리언 나눔 / classes / ep = 판(에피소드) 번호, 행은 시간 순) 또는 .csv (마지막 열 = 정답)

  --task cls  분류(y = 종류 번호): 출력 종류·확실·여유·점수k, 손잡이 최소차이
  --task reg  값 맞히기(y = 수 하나 또는 여러 열): 출력 값k
  --hidden    은닉 층 칸 수 쉼표 목록(0 = 선형). 예 16,8 = 2층
  --history K 이전 K 틱 입력도 본다(기억 칸). 입력 '새판'=1 인 틱에 기억을 평균값으로 되돌린다(ep 가 바뀌는 행)
  --outside   clip(기본) = 범위 밖 입력을 학습 범위로 잘라 받음 / error = 범위 밖이면 회로 실행 오류(예전 동작)

나오는 것: 모델.hwt (학습연결 기록 포함), 모델.metrics.json, 모델.test_inputs.json
표준화(평균·표준편차)는 첫 층에, 회귀 정답의 표준화는 끝 층에 흡수해 회로는 원래 값을 그대로 받고 낸다.
"""
import argparse, json, subprocess, sys, time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
WIDE = 1e9   # --outside clip 일 때 입력 칸 선언 범위


def load(path):
    p = Path(path)
    if p.suffix == '.npz':
        d = np.load(p, allow_pickle=False)
        g = lambda k: d[k] if k in d.files else None
        masks = tuple(np.asarray(d[k], bool) for k in ('tr', 'va', 'te')) if all(k in d.files for k in ('tr', 'va', 'te')) else None
        cls = [str(c) for c in d['classes']] if 'classes' in d.files else None
        return np.asarray(d['X'], np.float64), np.asarray(d['y']), masks, cls, g('ep')
    a = np.loadtxt(p, delimiter=',', ndmin=2)
    return a[:, :-1].astype(np.float64), a[:, -1], None, None, None


def split(n, seed):
    idx = np.random.default_rng(seed).permutation(n); a, b = int(n * .7), int(n * .85)
    m = [np.zeros(n, bool) for _ in range(3)]
    m[0][idx[:a]] = True; m[1][idx[a:b]] = True; m[2][idx[b:]] = True
    return tuple(m)


def stack_history(X, start, K, pad):
    """[x_t, x_{t-1}, ..., x_{t-K}] - 판 처음(start)에서는 이전 값 = pad (회로 기억 처음값과 같게)."""
    cols = [X]; prev = X
    for _ in range(K):
        sh = np.vstack([pad[None], prev[:-1]]); sh[start] = pad
        cols.append(sh); prev = sh
    return np.hstack(cols)


def forward(Ws, X):
    acts = [X]
    for li, (W, b) in enumerate(Ws):
        Z = acts[-1] @ W.T + b
        acts.append(np.maximum(Z, 0) if li < len(Ws) - 1 else Z)
    return acts


def train(Xt, yt, Xv, yv, task, sizes, epochs, lr, wd, batch, seed):
    rng = np.random.default_rng(seed)
    Ws = [[rng.standard_normal((o, i)) * np.sqrt((2 if j < len(sizes) - 2 else 1) / i), np.zeros(o)] for j, (i, o) in enumerate(zip(sizes[:-1], sizes[1:]))]
    M = [[np.zeros_like(a) for a in l] for l in Ws]; V = [[np.zeros_like(a) for a in l] for l in Ws]
    score = (lambda W: (forward(W, Xv)[-1].argmax(1) == yv).mean()) if task == 'cls' else (lambda W: -((forward(W, Xv)[-1] - yv) ** 2).mean())
    best, bestW, step = -np.inf, None, 0
    for _ in range(epochs):
        order = rng.permutation(len(Xt))
        for s in range(0, len(order), batch):
            b = order[s:s + batch]; acts = forward(Ws, Xt[b]); out = acts[-1]
            if task == 'cls':
                Z = out - out.max(1, keepdims=True); E = np.exp(Z); G = E / E.sum(1, keepdims=True)
                G[np.arange(len(b)), yt[b]] -= 1; G /= len(b)
            else:
                G = 2 * (out - yt[b]) / out.size
            step += 1
            for li in range(len(Ws) - 1, -1, -1):
                W, bb = Ws[li]
                gW = G.T @ acts[li] + wd * W; gb = G.sum(0)
                if li > 0: G = (G @ W) * (acts[li] > 0)
                for pi, g in ((0, gW), (1, gb)):
                    M[li][pi] = .9 * M[li][pi] + .1 * g; V[li][pi] = .999 * V[li][pi] + .001 * g * g
                    Ws[li][pi] = Ws[li][pi] - lr * (M[li][pi] / (1 - .9 ** step)) / (np.sqrt(V[li][pi] / (1 - .999 ** step)) + 1e-8)
        sc = score(Ws) if len(Xv) else 0.0
        if sc >= best: best, bestW = sc, [[a.copy() for a in l] for l in Ws]
    return bestW


def num(v):
    """f32 로 정확히 되돌아오는 가장 짧은 글자(파일 크기 절반)."""
    s = str(np.float32(v))
    return s[:-2] if s.endswith('.0') else s


def write_hwt(path, Ws, lo, hi, K, mu, task, k, meta, outside):
    d = len(lo); L = []
    L.append(f'# hwblocks_train.py: 입력 {d}' + (f' x 이전 {K}틱' if K else '') + ''.join(f' -> {len(b)}' + (' ReLU' if i < len(Ws) - 1 else '') for i, (W, b) in enumerate(Ws)) + (' 분류' if task == 'cls' else ' 값 맞히기'))
    L.append('제목 "' + meta['id'] + '"')
    L.append('학습연결 ' + json.dumps({'items': [meta]}, ensure_ascii=False))
    if task == 'cls':
        L.append('손잡이 최소차이 = 0 [0..50] "1위-2위 점수 차이가 이 값 이상이면 확실=1"')
    names = []
    for i in range(d):
        if outside == 'clip':
            L.append(f'정하기 r{i} = 입력(x{i}, 최소=-{WIDE:.0f}, 최대={WIDE:.0f}, 정수=거짓)')
            L.append(f'정하기 x{i} = 최소(최대(r{i}, {num(lo[i])}), {num(hi[i])})')
        else:
            L.append(f'정하기 x{i} = 입력(x{i}, 최소={num(lo[i])}, 최대={num(hi[i])}, 정수=거짓)')
    names += [f'x{i}' for i in range(d)]
    if K:
        L.append('정하기 새판 = 입력(새판, 최소=0, 최대=1, 정수=참)')
        for t in range(1, K + 1):
            for i in range(d):
                L.append(f'정하기 m{t}_{i} = 기억(m{t}_{i}, 최소={num(lo[i])}, 최대={num(hi[i])}, 처음={num(mu[i])}, 정수=거짓)')
                L.append(f'정하기 p{t}_{i} = 고르기(새판, {num(mu[i])}, m{t}_{i})')
                L.append(f'기억(m{t}_{i}, 최소={num(lo[i])}, 최대={num(hi[i])}, 처음={num(mu[i])}, 정수=거짓, 다음=' + (f'x{i}' if t == 1 else f'p{t-1}_{i}') + ')')
            names += [f'p{t}_{i}' for i in range(d)]
    src = names
    for li, (W, b) in enumerate(Ws):
        last = li == len(Ws) - 1; pre = 'z' if last else f'h{li}_'
        for j in range(len(b)):
            terms = ', '.join(f'{num(W[j, i])}*{src[i]}' for i in range(len(src)) if np.float32(W[j, i]) != 0)
            body = f'가중합({terms}, 편향={num(b[j])})' if terms else num(b[j])
            L.append(f'정하기 {pre}{j} = ' + (body if last else f'최대({body}, 0)'))
        src = [f'{pre}{j}' for j in range(len(b))]
    if task == 'cls':
        L += ['정하기 i0 = 0', '정하기 m0 = z0', '정하기 s0 = -1000000000']
        for c in range(1, k):
            L += [f'정하기 i{c} = 고르기(크다(z{c}, m{c-1}), {c}, i{c-1})',
                  f'정하기 s{c} = 고르기(크다(z{c}, m{c-1}), m{c-1}, 최대(s{c-1}, z{c}))',
                  f'정하기 m{c} = 최대(z{c}, m{c-1})']
        L += [f'정하기 여유 = 빼기(m{k-1}, s{k-1})', f'출력 종류 = i{k-1}', '출력 확실 = 크거나같다(여유, 최소차이)', '출력 여유 = 여유']
        L += [f'출력 점수{c} = z{c}' for c in range(k)]
    else:
        L += [f'출력 값{c} = z{c}' for c in range(k)]
    Path(path).write_text('\n'.join(L) + '\n', encoding='utf-8')


def main():
    ap = argparse.ArgumentParser(description='특징 표 -> 작은 신경망 -> .hwt 회로 (numpy 만)')
    ap.add_argument('--data', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--task', choices=['cls', 'reg'], default='cls')
    ap.add_argument('--hidden', default='16', help='은닉 층 칸 수 쉼표 목록, 0 = 선형')
    ap.add_argument('--history', type=int, default=0, help='이전 K 틱 입력도 본다(기억 칸)')
    ap.add_argument('--outside', choices=['clip', 'error'], default='clip')
    ap.add_argument('--epochs', type=int, default=400); ap.add_argument('--lr', type=float, default=3e-3)
    ap.add_argument('--wd', type=float, default=1e-3); ap.add_argument('--batch', type=int, default=64)
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--range', default='', help='입력 범위 lo,hi (모든 칸 같게). 비우면 자료의 칸별 최소·최대')
    ap.add_argument('--classes', default=''); ap.add_argument('--id', default='')
    ap.add_argument('--no-verify', action='store_true', help='hw.js 회로 실행 대조를 건너뜀')
    ap.add_argument('--export-bin', action='store_true', help='학습하지 않고 --out 에 러스트 hwtrain(폰 등)용 .hwtr 자료만 쓴다')
    a = ap.parse_args()
    X, y, masks, classes, ep = load(a.data)
    n, d = X.shape
    tr, va, te = masks or split(n, a.seed)
    if a.export_bin:
        # "HWTR1\0\0\0" n d ycols ncls | X f32 | y f32[n*ycols] | split u8 (0 학습 1 검증 2 시험) | ep i32
        yy = np.asarray(y, np.float64).reshape(n, -1); ncls = int(yy.max()) + 1 if a.task == 'cls' else 0
        sp = np.where(tr, 0, np.where(va, 1, 2)).astype(np.uint8); e = np.zeros(n, np.int32) if ep is None else np.asarray(ep, np.int32)
        with open(a.out, 'wb') as f:
            f.write(b'HWTR1\0\0\0' + np.array([n, d, yy.shape[1], ncls], '<u4').tobytes() + X.astype('<f4').tobytes() + yy.astype('<f4').tobytes() + sp.tobytes() + e.astype('<i4').tobytes())
        print(json.dumps({'export_bin': a.out, 'rows': n, 'dim': d, 'ycols': yy.shape[1], 'classes': ncls})); return
    if a.range:
        r = [float(v) for v in a.range.split(',')]; lo = np.full(d, r[0]); hi = np.full(d, r[1])
    else:
        lo, hi = X.min(0), X.max(0)
    lo = lo.astype(np.float32).astype(np.float64); hi = hi.astype(np.float32).astype(np.float64)
    X = np.clip(X, lo, hi)
    mu1 = np.clip(X[tr].mean(0).astype(np.float32).astype(np.float64), lo, hi)
    start = np.zeros(n, bool); start[0] = True
    if ep is not None: start[1:] = np.asarray(ep)[1:] != np.asarray(ep)[:-1]
    Xf = stack_history(X, start, a.history, mu1) if a.history else X
    mu = Xf[tr].mean(0); sd = Xf[tr].std(0) + 1e-6
    if a.task == 'cls':
        y = y.astype(np.int64); k = int(y.max()) + 1
        classes = a.classes.split(',') if a.classes else (classes or [str(c) for c in range(k)])
        yt_, yv_ = y[tr], y[va]
    else:
        y = np.asarray(y, np.float64).reshape(n, -1); k = y.shape[1]
        ymu, ysd = y[tr].mean(0), y[tr].std(0) + 1e-9
        yt_, yv_ = (y[tr] - ymu) / ysd, (y[va] - ymu) / ysd
    hidden = [int(h) for h in a.hidden.split(',') if int(h) > 0]
    sizes = [Xf.shape[1]] + hidden + [k]
    Xs = (Xf - mu) / sd
    t0 = time.perf_counter()
    Ws = train(Xs[tr], yt_, Xs[va], yv_, a.task, sizes, a.epochs, a.lr, a.wd, a.batch, a.seed)
    t_train = time.perf_counter() - t0
    # 흡수: 첫 층 (x-mu)/sd, 회귀면 끝 층 * ysd + ymu
    W0, b0 = Ws[0]; W0f = W0 / sd; Ws[0] = [W0f, b0 - W0f @ mu]
    if a.task == 'reg':
        Wl, bl = Ws[-1]; Ws[-1] = [Wl * ysd[:, None], bl * ysd + ymu]
    pred = lambda Z: forward(Ws, Z)[-1]
    if a.task == 'cls':
        quality = {nm: float((pred(Xf[m]).argmax(1) == y[m]).mean()) for nm, m in (('train', tr), ('val', va), ('test', te))}
    else:
        quality = {nm: float(np.sqrt(((pred(Xf[m]) - y[m]) ** 2).mean())) for nm, m in (('train_rmse', tr), ('val_rmse', va), ('test_rmse', te))}
    nparam = int(sum(W.size + b.size for W, b in Ws))
    meta = {'id': a.id or Path(a.out).stem, 'scene': Path(a.data).stem, 'seed': a.seed, 'test_states': int(te.sum()),
            'task': a.task, 'input_dim': d, 'history': a.history, 'hidden': hidden, 'params': nparam, 'tool': 'py/hwblocks_train.py', 'outside': a.outside}
    if a.task == 'cls':
        meta.update(accuracy=round(quality['test'], 6), train_accuracy=round(quality['train'], 6), val_accuracy=round(quality['val'], 6), classes=classes)
    else:
        meta.update(test_rmse=round(quality['test_rmse'], 6))
    out = Path(a.out); write_hwt(out, Ws, lo, hi, a.history, mu1, a.task, k, meta, a.outside)
    # 대조 입력: 기억이 없으면 시험 행만, 있으면 모든 행을 시간 순으로(새판 칸 포함)
    rows = np.nonzero(te)[0] if not a.history else np.arange(n)
    raw = np.load(a.data)['X'][rows] if Path(a.data).suffix == '.npz' else np.loadtxt(a.data, delimiter=',', ndmin=2)[rows, :-1]
    ticks = [[float(np.float32(v)) for v in row] + ([int(start[i])] if a.history else []) for i, row in zip(rows, raw)]
    ins = out.with_suffix('.test_inputs.json'); ins.write_text(json.dumps(ticks))
    res = {'task': a.task, 'params': nparam, 'train_sec': round(t_train, 3), 'quality': quality, 'hwt_bytes': out.stat().st_size}
    if not a.no_verify:
        t1 = time.perf_counter()
        r = subprocess.run(['node', str(ROOT / 'tools/hw.js'), 'run', str(out), '--inputs-file', str(ins)], capture_output=True, text=True)
        res['hw_run_sec'] = round(time.perf_counter() - t1, 3)
        try:
            outs = json.loads(r.stdout)['ticks']; ref = pred(Xf[rows])
            if a.task == 'cls':
                kinds = np.array([t['outputs']['종류'] for t in outs]); sc = np.array([[t['outputs'][f'점수{c}'] for c in range(k)] for t in outs])
                res['circuit_vs_numpy_same_class'] = f'{int((kinds == ref.argmax(1)).sum())}/{len(kinds)}'
                res['circuit_test_accuracy'] = float((kinds == y[rows]).mean()) if not a.history else float((kinds[te] == y[te]).mean())
            else:
                sc = np.array([[t['outputs'][f'값{c}'] for c in range(k)] for t in outs])
            res['circuit_max_abs_diff'] = float(np.abs(sc - ref).max())
        except Exception as e:
            res['verify_error'] = (r.stderr or r.stdout or str(e))[:400]
    out.with_suffix('.metrics.json').write_text(json.dumps(res, ensure_ascii=False, indent=1))
    print(json.dumps(res, ensure_ascii=False))
    sys.exit(1 if 'verify_error' in res else 0)


if __name__ == '__main__':
    main()
