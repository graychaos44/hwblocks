#!/usr/bin/env python3
"""Stage 2b: `hwrun --circuit X --export out.hwc` must write the same bytes as Python (py/hwblocks_load.py --export, which uses
scopelib/handwired_core.py 회로내보내기). Then the Rust-written .hwc is run by the stage-1 `hwrun <hwc> <circuit>` and its bits are
compared with the JS result (node.json). Everything is written under out/rust_s2b/ (out/*.hwc is not touched).

Circuits: examples + out/*.circuit.json, library parts, edge fixtures, N connections circuits (evenly spaced by size, compile only),
and some fuzz circuits. Circuits that Python itself does not export (its check fails, JS/Python disagree) are listed, not counted."""
import glob, json, os, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hw_env

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
W = 'out/rust_s2b'
RC = 'out/rust_compile'
BIN = 'rust/hwcore/target/release/hwrun'
PY = hw_env.python()
ENV = dict(os.environ, OMP_NUM_THREADS='1')
PIN = hw_env.pin()


def run(cmd, **kw):
    return subprocess.run(cmd, env=ENV, capture_output=True, text=True, **kw)


def one(item):
    group, name, circuit, node_json = item
    res = {'group': group, 'name': name}
    pyf, rsf = '%s/py/%s.hwc' % (W, name), '%s/rs/%s.hwc' % (W, name)
    for f in (pyf, rsf):
        if os.path.exists(f): os.remove(f)
    t = time.time()
    p = run(PIN + [PY, 'py/hwblocks_load.py', circuit, node_json, '--check-network', '--export', pyf])
    res['py_s'] = round(time.time() - t, 1)
    r = run(PIN + [BIN, '--circuit', circuit, '--export', rsf] + (['--noinputs'] if group == 'connections' else []))
    py_ok = p.returncode == 0 and os.path.exists(pyf)
    if not py_ok:
        res['detail'] = (p.stdout + p.stderr).strip().replace('\n', ' ')[:160]
    if r.returncode != 0 or not os.path.exists(rsf):
        res['result'] = 'FAIL'; res['detail'] = 'rust export failed: ' + r.stderr.strip()[:200]; return res
    b = open(rsf, 'rb').read()
    a = open(pyf, 'rb').read() if py_ok else b
    res['bytes'] = len(a)
    if a != b:
        i = next((k for k in range(min(len(a), len(b))) if a[k] != b[k]), min(len(a), len(b)))
        res['result'] = 'FAIL'; res['detail'] = 'bytes differ: python %d bytes, rust %d bytes, first difference at %d' % (len(a), len(b), i)
        return res
    # stage 1: run the Rust-written .hwc and compare bits with the JS answer
    node = json.load(open(node_json))
    ex = circuit
    s1 = run(PIN + [BIN, rsf, ex])
    if s1.returncode != 0:
        res['result'] = 'FAIL'; res['detail'] = 'stage-1 hwrun failed: ' + s1.stderr.strip()[:200]; return res
    got = json.loads(s1.stdout)['ticks']; want = node['ticks']
    mism = abs(len(got) - len(want))
    for x, y in zip(got, want):
        for key in ('cells', 'nextCells', 'outputs'):
            for n, v in y['bits'][key].items():
                if x['bits'][key].get(n) != v: mism += 1
    res['ticks'] = len(want); res['s1_mismatch'] = mism
    res['result'] = ('PASS' if py_ok else 'PYTHON-NO-EXPORT') if mism == 0 else 'FAIL'
    if mism: res['detail'] = 'stage-1 run differs from JS in %d values' % mism
    return res


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('--connections', type=int, default=60)
    ap.add_argument('--fuzz', type=int, default=300)
    ap.add_argument('--jobs', type=int, default=4)
    args = ap.parse_args()
    for d in ('py', 'rs', 'in', 'node'):
        os.makedirs('%s/%s' % (W, d), exist_ok=True)
    items = []

    def add(group, name, circuit):
        js = '%s/js/%s.js.json' % (RC, name)
        if not os.path.exists(js): return
        d = json.load(open(js))
        if not d['ok']: return            # JS rejects: nothing to export
        nj = '%s/node/%s.node.json' % (W, name)
        json.dump(d['result'], open(nj, 'w'))
        items.append((group, name, circuit, nj))

    for p in sorted(glob.glob('examples/*.json')): add('example', 'ex_' + os.path.basename(p)[:-5], p)
    for p in sorted(glob.glob('out/*.circuit.json')): add('out', 'out_' + os.path.basename(p)[:-13], p)
    for p in sorted(glob.glob(RC + '/library/*.circuit.json')): add('library', os.path.basename(p)[:-13], p)
    for p in sorted(glob.glob(RC + '/edge/*.circuit.json')): add('edge', 'edge_' + os.path.basename(p)[:-13], p)
    for p in sorted(glob.glob(RC + '/nan/*.circuit.json')): add('nan', 'nan_' + os.path.basename(p)[:-13], p)
    for p in sorted(glob.glob(RC + '/fuzz1/*.circuit.json'))[:args.fuzz]: add('fuzz', 'fuzz1_' + os.path.basename(p)[:-13], p)
    # connections: evenly spaced by size; these have no `inputs`, so Python gets a copy with inputs: []
    conns = sorted(glob.glob('connections/**/*.circuit.json', recursive=True), key=lambda p: (os.path.getsize(p), p))
    if args.connections and conns:
        step = max(1, len(conns) // args.connections)
        pick = conns[::step][:args.connections]
        for p in pick:
            name = 'conn_' + p[len('connections/'):-13].replace('/', '__')
            c = json.load(open(p)); c['inputs'] = []
            q = '%s/in/%s.circuit.json' % (W, name)
            json.dump(c, open(q, 'w'))
            nj = '%s/node/%s.node.json' % (W, name)
            # JS answer for the copy: compile only (no ticks)
            r = run(PIN + ['node', '-e', "const {run}=require('./tools/run_node.js');const c=JSON.parse(require('fs').readFileSync(process.argv[1]));require('fs').writeFileSync(process.argv[2],JSON.stringify(run(c)))", q, nj])
            if r.returncode == 0: items.append(('connections', name, q, nj))
    print('%d circuits' % len(items), flush=True)
    with ThreadPoolExecutor(args.jobs) as ex:
        results = list(ex.map(one, items))
    json.dump(results, open(W + '/results.json', 'w'), indent=1)
    summ = {}
    for r in results:
        s = summ.setdefault(r['group'], {'circuits': 0, 'identical bytes + stage-1 bits': 0, 'python did not export (Rust .hwc ran in stage 1, bits equal)': 0, 'FAIL': 0, 'bytes': 0})
        s['circuits'] += 1
        if r['result'] == 'PASS': s['identical bytes + stage-1 bits'] += 1; s['bytes'] += r.get('bytes', 0)
        elif r['result'] == 'PYTHON-NO-EXPORT': s['python did not export (Rust .hwc ran in stage 1, bits equal)'] += 1
        else: s['FAIL'] += 1
    print('\n| circuit | group | .hwc bytes | ticks | stage-1 bit mismatches | result |')
    print('|---|---|---:|---:|---:|---|')
    for r in results:
        if r['group'] in ('fuzz', 'edge', 'connections', 'library') and r['result'] == 'PASS' and os.environ.get('RUST_CHECK_ALL_ROWS') != '1': continue
        print('| %s | %s | %s | %s | %s | %s |' % (r['name'], r['group'], r.get('bytes', '-'), r.get('ticks', '-'), r.get('s1_mismatch', '-'), r['result']))
        if r.get('detail'): print('    ' + r['detail'])
    print('\n| group | circuits | identical bytes + stage-1 bits | python did not export (Rust .hwc ran in stage 1, bits equal) | FAIL | total bytes compared |')
    print('|---|---:|---:|---:|---:|---:|')
    tot = [0, 0, 0, 0, 0]
    for g, s in summ.items():
        print('| %s | %d | %d | %d | %d | %d |' % (g, s['circuits'], s['identical bytes + stage-1 bits'], s['python did not export (Rust .hwc ran in stage 1, bits equal)'], s['FAIL'], s['bytes']))
        for i, k in enumerate(['circuits', 'identical bytes + stage-1 bits', 'python did not export (Rust .hwc ran in stage 1, bits equal)', 'FAIL', 'bytes']): tot[i] += s[k]
    print('| total | %d | %d | %d | %d | %d |' % tuple(tot))
    sys.exit(1 if tot[3] else 0)


main()
