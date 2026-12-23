#!/usr/bin/env python3
"""Reuse passes (docs/RUST_CORE_REUSE.md): correctness and speed on the long realistic streams.
For each (circuit, stream) the JS answer (web/hwcore.js, tick bits of cells / nextCells / outputs) is compared with hwrun --circuit
for every variant of the opt-in passes (plain, cse, incr, ...), then `hwrun --bench-run` times the variants (cpu 8, 3 runs, median).
Streams: out/rust_reuse/{c4,duel}_{train,eval}.json (tools/rust_reuse_streams.py). Pattern tables are trained on *_train and
evaluated on *_eval (different seeds). Output: markdown tables; out/rust_reuse/results.json. Exit 1 on any difference."""
import json, os, subprocess, sys, statistics, argparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hw_env

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
R = 'out/rust_reuse'
BIN = os.environ.get('HWRUN_BIN', 'rust/hwcore/target/release/hwrun')
ENV = dict(os.environ, OMP_NUM_THREADS='1')
PIN = hw_env.pin()
ALL_VARIANTS = ['plain', 'cse', 'incr', 'cse,incr', 'table', 'cse,table', 'cse,incr,table']

CASES = [  # name, circuit, train stream, eval stream
    ('connect4_blocks', 'out/connect4_blocks.circuit.json', R + '/c4_train.json', R + '/c4_eval.json'),
    ('connect4_blocks[train=500 ticks]', 'out/connect4_blocks.circuit.json', R + '/c4_train_500.json', R + '/c4_eval.json'),
    ('connect4_blocks[random boards]', 'out/connect4_blocks.circuit.json', R + '/c4_train.json', R + '/c4_random.json'),
    ('connect4', 'examples/connect4.json', R + '/c4_train.json', R + '/c4_eval.json'),
    ('duel', 'examples/duel.json', R + '/duel_train.json', R + '/duel_eval.json'),
    ('counter_full', 'examples/counter_full.json', None, None),
]


def run(cmd, **kw):
    return subprocess.run(cmd, env=ENV, capture_output=True, text=True, **kw)


def bits(ticks):
    return [[t['bits'][k] for k in ('cells', 'nextCells', 'outputs')] for t in ticks]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--variants', default=','.join(['plain', 'cse', 'incr', 'cse+incr']))
    ap.add_argument('--bench', type=int, default=20000)
    ap.add_argument('--no-bench', action='store_true')
    args = ap.parse_args()
    # variants are separated by ',' on the command line; '+' joins the passes of one variant (cse+incr)
    variants = [v.replace('+', ',') for v in args.variants.split(',') if v]
    os.makedirs(R + '/merged', exist_ok=True)
    rows = []; bad = 0
    for name, circuit, train, ev in CASES:
        c = json.load(open(circuit))
        if ev:
            c['inputs'] = json.load(open(ev))['inputs']
        merged = '%s/merged/%s.circuit.json' % (R, name.replace('[', '_').replace(']', '').replace(' ', '_').replace('=', ''))
        json.dump(c, open(merged, 'w'))
        js = run(PIN + ['node', '-e', "const {run}=require('./tools/run_node.js');const c=JSON.parse(require('fs').readFileSync(process.argv[1]));process.stdout.write(JSON.stringify(run(c).ticks.map(t=>t.bits)))", merged])
        if js.returncode:
            print('JS failed on', name, js.stderr[:200]); bad += 1; continue
        want = [[t['cells'], t['nextCells'], t['outputs']] for t in json.loads(js.stdout)]
        info = {}
        for v in variants:
            opt = [] if v == 'plain' else ['--opt', v]
            tr = ['--train', train] if (train and 'table' in v) else []
            r = run(PIN + [BIN, '--circuit', merged] + opt + tr)
            if r.returncode:
                rows.append({'case': name, 'variant': v, 'result': 'FAIL', 'detail': r.stderr[:200]}); bad += 1; continue
            got = bits(json.loads(r.stdout)['ticks'])
            mism = sum(1 for a, b in zip(got, want) for x, y in zip(a, b) for k in y if x.get(k) != y[k]) + abs(len(got) - len(want))
            row = {'case': name, 'variant': v, 'ticks': len(want), 'bit_mismatches': mism, 'result': 'PASS' if mism == 0 else 'FAIL'}
            if mism: bad += 1
            if not args.no_bench:
                runs = []
                for _ in range(3):
                    b = run(hw_env.pin_core(8) + [BIN, '--bench-run', str(args.bench if name != 'counter_full' else 200000), merged] + opt + tr)
                    if b.returncode:
                        row['bench_error'] = b.stderr[:200]; break
                    runs.append(json.loads(b.stdout))
                if runs:
                    row['ns_per_tick'] = statistics.median(x['ns_per_tick'] for x in runs)
                    row['ns_runs'] = [x['ns_per_tick'] for x in runs]
                    row['ops'] = runs[0]['ops']; row['weights'] = runs[0]['weights']
                    for k in ('cse', 'accel', 'table'):
                        if k in runs[0]: row[k] = runs[0][k]
            rows.append(row)
    json.dump(rows, open(R + '/results.json', 'w'), indent=1)
    print('| circuit | variant | ticks | bit mismatches vs JS | ops | weights | ns/tick (median of 3) | result |')
    print('|---|---|---:|---:|---:|---:|---:|---|')
    for r in rows:
        print('| %s | %s | %s | %s | %s | %s | %s | %s |' % (r['case'], r['variant'], r.get('ticks', '-'), r.get('bit_mismatches', '-'), r.get('ops', '-'), r.get('weights', '-'), r.get('ns_per_tick', '-'), r['result']))
        if r.get('detail'): print('    ' + r['detail'])
    sys.exit(1 if bad else 0)


main()
