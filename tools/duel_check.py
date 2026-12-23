#!/usr/bin/env python3
"""읽기 전용 원본 규칙과 실제 JS 망, Python 기준평가를 함께 대조한다.

같은 상태 표본(무작위 8000 + 경계 80 + 실제 판)을 모든 듀얼 변형에 넣는다.
변형 = examples/duel.json(정확), duel_env.json(격자 선언), duel_approx.json(허용 폭 1e-6),
그리고 같은 회로에 허용 폭만 1e-4, 1e-2 로 바꾼 임시 판(out/ 에만 쓴다).
격자를 선언한 칸(duel_env 의 쿨다운 0.5)은 그 격자에 맞는 상태만 넣는다(망이 격자 밖 입력을 거부한다).
근사 판의 어긋남은 '애매 구간' 상태(허용 폭 안에 든 비교)에서만 나와야 한다. 그 밖의 어긋남은 실패다.
"""
import os
os.environ['OMP_NUM_THREADS'] = '2'
import sys
sys.path[:0] = [str(__import__('pathlib').Path(__file__).resolve().parents[1] / 'reference/rules'), str(__import__('pathlib').Path(__file__).resolve().parents[1] / 'py')]
import json
import subprocess
from pathlib import Path
import hwblocks_load as L
from hwblocks_torch import load_torch
import numpy as np
from duel_env import DuelEnv
from duel_oracle import duel_oracle
root = Path(__file__).resolve().parents[1]
rng = np.random.default_rng(20261027)
rows, kinds, labels = [], [], []
def record(o, kind):
    rows.append(np.asarray(o, dtype=np.float32).tolist())
    kinds.append(kind)
    labels.append(int(duel_oracle(o)))
for i in range(8000):
    record([rng.random(), *np.eye(4)[rng.integers(4)], rng.random()*2, rng.random(), rng.choice([0, .5, 1, rng.random()])], '무작위')
# 문턱 바로 양옆과 쿨다운 최소 비정규수까지 포함한다.
for dist in [0, np.nextafter(np.float32(.25),np.float32(0)), .25, np.nextafter(np.float32(.25),np.float32(1)), 1]:
    for state in range(4):
        for cd in [0, np.nextafter(np.float32(0),np.float32(1)), .5, 1]:
            record([dist,*np.eye(4)[state],1,1,cd], '경계')
episodes = 0
while sum(k == '실제 판' for k in kinds) < 5000 and episodes < 1000:
    env = DuelEnv(seed=6102700+episodes)
    obs, done = env.reset(), False
    while not done:
        record(obs, '실제 판')
        action = duel_oracle(obs) if episodes % 3 == 0 or (episodes % 3 == 2 and rng.random() > .3) else rng.integers(5)
        obs, _, done, _ = env.step(int(action))
    episodes += 1
out = root/'out'; out.mkdir(exist_ok=True)
base = json.loads((root/'examples/duel.json').read_text())
if sys.argv[1:] == ['--states-only']:
    # 개별 학습 검사에서는 전체 듀얼 보고서와 다른 변형을 다시 쓰지 않는다.
    base['inputs'] = rows
    (out/'duel_duel.states.json').write_text(json.dumps(base))
    raise SystemExit(0)

def variant_data(name):
    if name in ('duel', 'duel_env', 'duel_approx'):
        return json.loads((root/'examples'/(name+'.json')).read_text())
    eps = float(name.split('_eps')[1])
    data = json.loads(json.dumps(base)); data['title'] = name
    for p in data['parts']:
        if p['op'] == 'compare': p['epsilon'] = eps
    return data

def on_grid(row, data):
    for cell, v in zip([c for c in data['cells'] if c['policy'] == 1], row_inputs(row, data)):
        g = cell.get('grid')
        if g is not None and float(np.float32(v)) % g != 0: return False
    return True

def row_inputs(row, data):
    names = [c['name'] for c in data['cells'] if c['policy'] == 1]
    assert len(names) == len(row) == 8
    return row

def ambiguous(row, eps):
    # 애매 구간: '>=' 비교 d = a - b 가 -eps < d < 0 (상대 행의 두 비교 모두 확인)
    d1 = float(np.float32(np.float32(row[0]) - np.float32(0.25)))   # 거리 >= 0.25
    d2 = float(np.float32(0.0 - np.float32(row[7])))                # 0 >= 쿨다운
    return any(-eps < d < 0 for d in (d1, d2))

VARIANTS = ['duel', 'duel_env', 'duel_approx', 'duel_eps0.0001', 'duel_eps0.01']
results = {}
for name in VARIANTS:
    data = variant_data(name)
    eps = None
    for p in data['parts']:
        if p['op'] == 'compare' and 'epsilon' in p: eps = p['epsilon']
    sel = [i for i, row in enumerate(rows) if on_grid(row, data)]
    sub_rows = [rows[i] for i in sel]
    data['inputs'] = sub_rows
    source = out/f'duel_{name}.states.json'; source.write_text(json.dumps(data))
    result = json.loads(subprocess.check_output(['node', 'tools/run_node.js', str(source)], cwd=root))
    (out/f'duel_{name}.states.node.json').write_text(json.dumps(result))
    made = L.build(data)
    bit_mismatches = L.compare(data, result, made)
    network_mismatches = int(result['network'] != L.network(made))
    sub_kinds = [kinds[i] for i in sel]; sub_labels = [labels[i] for i in sel]
    counts = {}
    for kind in dict.fromkeys(kinds):
        idx = [j for j, k in enumerate(sub_kinds) if k == kind]
        counts[kind] = {'states': len(idx), 'mismatches': sum(result['ticks'][j]['outputs']['행동'] != sub_labels[j] for j in idx)}
    wrong = [j for j in range(len(sub_rows)) if result['ticks'][j]['outputs']['행동'] != sub_labels[j]]
    unexplained = 0
    if eps is not None:
        unexplained = sum(1 for j in wrong if not ambiguous(sub_rows[j], eps))
    stats = result['statistics']
    results[name] = dict(states=len(sub_rows), excluded_off_grid=len(rows)-len(sub_rows), counts=counts,
        mismatches=len(wrong), ambiguous_states=(sum(ambiguous(r, eps) for r in sub_rows) if eps is not None else 0),
        unexplained_mismatches=unexplained, epsilon=eps, bit_mismatches=bit_mismatches,
        network_mismatches=network_mismatches, statistics=dict(layers=stats['layers'], weights=stats['weights'],
        approximateComparisons=stats.get('approximateComparisons', 0)))
# 원래 손배선 망도 같은 표본(전체 13,089)에 실행한다. 저장, 학습, 원본 수정 없음.
import duel_net as lab  # 원본 scopelib/handwired_lab.py 의 듀얼망만들기 사본
torch = load_torch()
if torch is None:
    from hwblocks_train import forward
    layers = [(np.zeros((n, d), np.float32), np.zeros(n, np.float32))
              for d, n in ((8, 6), (6, 3), (3, 5))]
    lab.듀얼가중치채우기(layers)
    predictions = forward(layers, np.asarray(rows, dtype=np.float32))[-1].argmax(1)
    original_total = sum(p.size for layer in layers for p in layer)
    original_nonzero = sum(int(np.count_nonzero(p)) for layer in layers for p in layer)
else:
    torch.set_num_threads(2)
    original = lab.듀얼망만들기()
    with torch.no_grad():
        predictions = original(torch.tensor(np.asarray(rows, dtype=np.float32))).argmax(1).numpy()
    params = list(original.parameters())
    original_total = sum(p.numel() for p in params)
    original_nonzero = sum(int(torch.count_nonzero(p)) for p in params)
original_wrong = int(np.sum(predictions != np.asarray(labels)))
summary = dict(episodes=episodes, states=len(rows), results=results,
    original=dict(total=original_total, nonzero=original_nonzero, mismatches=original_wrong, states=len(rows)))
(out/'duel.summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2))
L_rows = ['| 변형 | 상태 수 | 격자 밖 제외 | 층 | 가중치 | 근사 비교 | 애매 구간 상태 | 행동 어긋남 | 애매 구간 밖 어긋남 | JS-Python 비트 어긋남 |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
for name in VARIANTS:
    r = results[name]; s = r['statistics']
    L_rows.append(f"| {name} | {r['states']} | {r['excluded_off_grid']} | {s['layers']} | {s['weights']} | {s['approximateComparisons']} | {r['ambiguous_states']} | {r['mismatches']} | {r['unexplained_mismatches']} | {r['bit_mismatches']} + 망 {r['network_mismatches']} |")
L_rows.append(f"| 원래 손배선(편향 포함 {original_total}, 0 아닌 {original_nonzero}) | {len(rows)} | 0 | 선형 3층 + 렐루 2개 | - | - | - | {original_wrong} | - | - |")
report = ['# 듀얼 규칙 대조', '', f'OMP_NUM_THREADS=2. 씨앗 20261027. 실제 판 {episodes}판. 표본 총 {len(rows)}상태 (무작위 8000 + 경계 80 + 실제 판).',
    '원본 duel_oracle.py와 DuelEnv는 읽기만 했습니다.', '', *L_rows, '',
    '근사 판의 어긋남은 허용 폭 안의 애매 구간 상태에서만 나와야 합니다. "애매 구간 밖 어긋남"이 0이어야 정상입니다.',
    '격자를 선언한 판(duel_env)은 격자 밖 입력을 망이 거부하므로, 격자에 맞는 상태만 넣었습니다(제외 수 표시).',
    '원래 95개는 편향 포함 매개변수 수입니다. 우리 CSR 가중치는 편향과 표 후보 주소를 제외하므로 같은 집계 단위가 아닙니다.',
    '행동 일치는 이 표본에 관한 결과이며 승률 개선을 뜻하지 않습니다.', '',
    '재현: `OMP_NUM_THREADS=2 python3 tools/duel_check.py`',
    '상태와 JS 결과, 집계는 `out/duel_*.states.json`, `out/duel_*.states.node.json`, `out/duel.summary.json`에 남깁니다.']
(root/'docs/DUEL_CHECK.md').write_text('\n'.join(report)+'\n')
print(json.dumps(summary, ensure_ascii=False))
exact_ok = all(results[n]['mismatches'] == 0 for n in ('duel', 'duel_env'))
bits_ok = all(results[n]['bit_mismatches'] == 0 and results[n]['network_mismatches'] == 0 for n in VARIANTS)
approx_ok = all(results[n]['unexplained_mismatches'] == 0 for n in VARIANTS if results[n]['epsilon'] is not None)
raise SystemExit(int(not (exact_ok and bits_ok and approx_ok and len(rows) >= 10000)))
