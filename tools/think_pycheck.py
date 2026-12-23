#!/usr/bin/env python3
"""두 수 앞보기 망(A, B)의 JS 출력 비트와 Python 기준평가(py/hwblocks_load.py -> handwired_core) 비트를 대조한다.
JS 쪽 비트는 tools/think_eval.js 가 out/think/bits_A.json, bits_B.json 에 쓴다(상태마다 처음 기억에서 시작).
B 는 상태마다 같은 판을 K 틱 넣고, 매 틱 열과 준비됨의 비트를 대조한다."""
import os, sys, json, time
from pathlib import Path
os.environ['OMP_NUM_THREADS'] = '1'
sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'py')]
import numpy as np
import hwblocks_load as L

OUT = ROOT / 'out' / 'think'
K = 7
BATCH = 256


def run(name, ticks, key):
    data = json.loads((ROOT / 'examples' / 'think' / (name + '.json')).read_text())
    made = L.build(data)
    states = json.loads((OUT / 'states.json').read_text())
    js = json.loads((OUT / ('bits_' + key + '.json')).read_text())
    ncells = len(data['cells'])
    inputs = [i for i, c in enumerate(data['cells']) if c['policy'] == 1]
    wires = [made['출력'][o['name']] for o in data['outputs']]
    bad = 0
    start = time.time()
    for lo in range(0, len(states), BATCH):
        rows = np.asarray(states[lo:lo + BATCH], dtype=np.float32)
        n = rows.shape[0]
        state = np.repeat(made['초기원천'].astype(np.float32).reshape(-1, 1), n, axis=1)
        for t in range(ticks):
            state[inputs, :] = rows.T
            made['검사기'](state)
            ev = L.H.기준평가(made['회로'], state)
            for j, w in enumerate(wires):
                vals = ev[w]
                for b in range(n):
                    want = js[lo + b][t * len(wires) + j] if ticks > 1 else js[lo + b]
                    if ticks == 1 and j > 0:
                        continue
                    if L.hex32(vals[b]) != want:
                        bad += 1
            state = ev[made['다음원천']].copy()
    return {'states': len(states), 'ticks': ticks, 'bit_mismatch': bad, 'seconds': round(time.time() - start, 1)}


if __name__ == '__main__':
    result = {'A': run('think_flat', 1, 'A'), 'B': run('think_ticks', K, 'B')}
    (OUT / 'pycheck.json').write_text(json.dumps(result, ensure_ascii=False, indent=1))
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result['A']['bit_mismatch'] + result['B']['bit_mismatch'] == 0 else 1)
