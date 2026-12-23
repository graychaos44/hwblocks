"""범용 학습 명령(py/hwblocks_train.py) 검사(12-18): 합성 자료로 분류·여러 층·값 맞히기·이전 틱 기억·범위 밖 자르기.
판정 = 회로 실행이 numpy 와 같은 답을 내고, 그 과제를 실제로 배웠는가(기억 과제는 기억 없이는 못 맞힘)."""
import json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parents[1]
HW = [sys.executable, str(ROOT / 'py/hwblocks_train.py')]
bad = 0


def run(name, d, args, ok_fn):
    global bad
    r = subprocess.run(HW + ['--data', f'{d}/{name}.npz', '--out', f'{d}/{name}_{len(args)}.hwt', '--epochs', '80'] + args, capture_output=True, text=True)
    try:
        m = json.loads(r.stdout.strip().splitlines()[-1]); ok = r.returncode == 0 and ok_fn(m)
    except Exception:
        ok, m = False, {'err': (r.stderr or r.stdout)[-300:]}
    bad += not ok
    print(('통과' if ok else '실패'), name, ' '.join(args), json.dumps({k: m.get(k) for k in ('quality', 'circuit_vs_numpy_same_class', 'circuit_max_abs_diff', 'err')}, ensure_ascii=False)[:220])
    return m, f'{d}/{name}_{len(args)}.hwt'


same = lambda m: (lambda a, b: a == b)(*m['circuit_vs_numpy_same_class'].split('/'))
rng = np.random.default_rng(0)
with tempfile.TemporaryDirectory() as d:
    n = 400; y = rng.integers(0, 3, n); X = rng.uniform(0, 1, (n, 6)); X[np.arange(n), y] += 1.0; X = np.clip(X / 2, 0, 1)
    np.savez(f'{d}/cls.npz', X=X, y=y)
    run('cls', d, ['--hidden', '0', '--range', '0,1'], lambda m: same(m) and m['quality']['test'] > .8)
    run('cls', d, ['--hidden', '8,4', '--range', '0,1'], lambda m: same(m) and m['quality']['test'] > .8)
    m, f = run('cls', d, ['--hidden', '8', '--range', '0,1', '--outside', 'clip'], lambda m: same(m))
    r = subprocess.run(['node', str(ROOT / 'tools/hw.js'), 'run', f, '--inputs', json.dumps([[5, -3, 0.5, 0.5, 0.5, 0.5]])], capture_output=True, text=True)
    ok = '"ok":true' in r.stdout.replace(' ', ''); bad += not ok; print('통과' if ok else '실패', '범위 밖 입력(5, -3)을 잘라 받음')
    m, f = run('cls', d, ['--hidden', '8', '--range', '0,1', '--outside', 'error'], lambda m: same(m))
    r = subprocess.run(['node', str(ROOT / 'tools/hw.js'), 'run', f, '--inputs', json.dumps([[5, -3, 0.5, 0.5, 0.5, 0.5]])], capture_output=True, text=True)
    ok = '"ok":true' not in r.stdout.replace(' ', ''); bad += not ok; print('통과' if ok else '실패', '--outside error 는 범위 밖이면 오류(예전 동작)')
    X = rng.uniform(-1, 1, (n, 3)); yr = np.stack([X[:, 0] * 2 + X[:, 1] ** 2, np.abs(X[:, 2])], 1)
    np.savez(f'{d}/reg.npz', X=X, y=yr)
    run('reg', d, ['--task', 'reg', '--hidden', '16'], lambda m: m['quality']['test_rmse'] < .2 and m['circuit_max_abs_diff'] < 1e-3)
    # 기억 과제: 정답 = 지금 값이 바로 전 틱보다 큰가. 판 20개 x 20틱, 판 처음 행은 '평균보다 큰가'
    E, T = 20, 20; ep = np.repeat(np.arange(E), T); X = rng.uniform(0, 1, (E * T, 1)); prev = np.vstack([[[np.nan]], X[:-1]])[:, 0]
    first = np.r_[True, ep[1:] != ep[:-1]]; mu = X[:, 0].mean()
    yh = np.where(first, X[:, 0] > np.float32(mu), X[:, 0] > prev).astype(int)
    np.savez(f'{d}/hist.npz', X=X, y=yh, ep=ep)
    m0, _ = run('hist', d, ['--hidden', '8', '--range', '0,1'], lambda m: same(m) and m['quality']['test'] < .8)
    run('hist', d, ['--hidden', '8', '--range', '0,1', '--history', '1', '--epochs', '300'], lambda m: same(m) and m['quality']['test'] > .85)
    # 러스트 hwtrain(폰용 학습기)이 빌드돼 있으면: 같은 자료로 학습 -> 회로 실행이 러스트 점수와 같은 종류
    hb = ROOT / 'rust/hwcore/target/release/hwtrain'
    if hb.exists():
        subprocess.run(HW + ['--data', f'{d}/cls.npz', '--out', f'{d}/cls.hwtr', '--export-bin'], capture_output=True)
        r = subprocess.run([str(hb), f'{d}/cls.hwtr', f'{d}/rs.hwt', '--hidden', '8,4', '--range', '0,1', '--epochs', '80'], capture_output=True, text=True)
        try:
            t = json.loads(subprocess.run(['node', str(ROOT / 'tools/hw.js'), 'run', f'{d}/rs.hwt', '--inputs-file', f'{d}/rs.test_inputs.json'], capture_output=True, text=True).stdout)['ticks']
            ref = np.array(json.load(open(f'{d}/rs.ref.json'))); sc = np.array([[x['outputs'][f'점수{c}'] for c in range(ref.shape[1])] for x in t])
            ok = r.returncode == 0 and (sc.argmax(1) == ref.argmax(1)).all() and json.loads(r.stdout)['quality']['test'] > .8
        except Exception as e:
            ok = False; print(r.stderr[-200:], e)
        bad += not ok; print('통과' if ok else '실패', '러스트 hwtrain: 회로 = 러스트 같은 종류')
    else:
        print('건너뜀 러스트 hwtrain 없음 (cargo build --release --bin hwtrain)')
print('전부 통과' if not bad else f'실패 {bad}건'); sys.exit(1 if bad else 0)
