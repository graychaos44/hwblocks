"""맥 메탈(mps)·cuda 묶음 실행 대조 (12-18).

기준 평가기(FP32, 원본 순서)와 토치 실행기(행렬·순차)를 같은 입력으로 돌려 살아있는 모든 wire 가
비트까지 같은지 본다. 장치가 cpu 뿐이면 cpu 끼리만 대조하고 끝난다(리눅스 check_all 에서도 돈다).
  python3 tools/check_metal.py                 # 장치 auto(cuda -> mps -> cpu)
  python3 tools/check_metal.py --device mps --bench 1,64,1024,16384
"""
import argparse, glob, json, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'py'))
sys.dont_write_bytecode = True
import hwblocks_load as L
import numpy as np
H = L.H

DEFAULT = ['examples/*.json', 'examples/think/*.json']  # 회로판(version 1, cells) 만 고른다


def sample(c, n, rng):
    """원천 칸마다 선언 범위 안: 절반은 정수 끝값·정수, 절반은 범위 안 소수(유한값만)."""
    x = np.zeros((c.원천수, n), dtype=np.float32)
    for w in range(c.원천수):
        lo, hi = (float(v) for v in c.범위들[w])
        lo2, hi2 = max(lo, -1e4), min(hi, 1e4)
        h = n // 2
        ints = rng.integers(int(np.ceil(lo2)), int(np.floor(hi2)) + 1, h) if np.floor(hi2) >= np.ceil(lo2) else np.full(h, lo2)
        x[w, :h] = ints
        x[w, h:] = rng.uniform(lo2, hi2, n - h)
        x[w] = np.clip(x[w], np.float32(lo), np.float32(hi))
    return x


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--device', default='auto')
    ap.add_argument('--batch', type=int, default=512)
    ap.add_argument('--bench', default='', help='묶음 크기 목록(쉼표). 비우면 속도 재기 안 함')
    ap.add_argument('--circuits', nargs='*', default=DEFAULT)
    a = ap.parse_args()
    from hwblocks_torch import load_torch
    torch = load_torch(f'{a.device} 장치용 토치 실행기 검사')
    dev = H.장치고르기(a.device)
    print(f'torch {torch.__version__} 장치 {dev}')
    files = sorted({f for g in a.circuits for f in glob.glob(str(ROOT / g))})
    def is_circuit(f):
        try: d = json.loads(Path(f).read_text())
        except ValueError: return False
        return isinstance(d, dict) and d.get('version') == 1 and 'cells' in d
    files = [f for f in files if is_circuit(f)]
    rng = np.random.default_rng(0)
    bad = 0; ftz_all = 0; rows = []; rows_c = {}
    for f in files:
        made = L.build(json.loads(Path(f).read_text()))
        c = made['회로']
        prog = H.컴파일(c)
        nsrc = prog.원천수
        x = sample(c, a.batch, rng)
        ref = H.기준평가(c, x)
        live = np.asarray(prog.wire순서, dtype=np.int64)
        line = [Path(f).name, f'wire {len(live)}']
        # 순차 = 기준과 비트까지 같아야 한다(판정). 행렬 = 원래 근사라 같은 방식 cpu 값과의 최대 차만 적는다.
        got = H.토치실행기(prog, '순차', False, dev).wire값(x)
        r, g = ref[live], got[live]
        neq = r.view(np.uint32) != g.view(np.uint32)
        # 맥 메탈은 아주 작은 수(비정규수, 1.2e-38 미만)를 0 으로 만든다 - 하드웨어 동작이라 따로 센다
        ftz = neq & (np.abs(r) < np.finfo(np.float32).tiny) & (g == 0)
        diff = int((neq & ~ftz).any(1).sum()); nftz = int(ftz.any(1).sum())
        bad += diff; ftz_all += nftz
        line.append(f'순차 어긋난wire {diff}' + (f' (아주작은수->0 {nftz})' if nftz else ''))
        m_dev = H.토치실행기(prog, '행렬', False, dev).wire값(x)[live]
        m_cpu = H.토치실행기(prog, '행렬', False, 'cpu').wire값(x)[live] if dev != 'cpu' else m_dev
        line.append(f'행렬 기준대비 최대차 {np.nanmax(np.abs(m_dev - ref[live])):.3g} cpu대비 {np.nanmax(np.abs(m_dev - m_cpu)):.3g}')
        rows.append((f, prog)); rows_c[f] = c
        print(' | '.join(line))
    print(f'합계 순차 어긋난 wire {bad} · 아주작은수->0 {ftz_all} (회로 {len(files)}, 묶음 {a.batch})')
    if a.bench:
        sizes = [int(s) for s in a.bench.split(',')]
        f, prog = max(rows, key=lambda r: len(r[1].wire순서))
        print(f'속도: {Path(f).name} (wire {len(prog.wire순서)}), 판/초')
        for way, d in [(w_, d_) for w_ in ('순차', '행렬') for d_ in dict.fromkeys(['cpu', dev])]:
            ex = H.토치실행기(prog, way, False, d)
            for n in sizes:
                x = sample(rows_c[f], n, rng)
                ex.run(x)
                if d != 'cpu': getattr(torch, d.split(':')[0]).synchronize()
                reps = max(3, int(2e5 // n)); reps = min(reps, 200)
                t0 = time.perf_counter()
                for _ in range(reps): ex.run(x)
                dt = (time.perf_counter() - t0) / reps
                print(f'  {way} {d:5s} 묶음 {n:6d}: {n / dt:12.0f} 판/초 ({dt * 1e3:.2f} ms/회)')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
