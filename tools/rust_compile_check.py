#!/usr/bin/env python3
"""Driver of tools/rust_compile_check.sh: compares the Rust compiler+runner (hwrun --circuit) with web/hwcore.js
(tools/run_node.js) on many circuits. Everything is written below out/rust_compile/ (git-ignored with out/).

Per circuit: both succeed -> network, statistics and every tick bit must be equal; both fail -> same message and same
blockId; one fails -> FAIL. Exit status 1 on any difference or any circuit that could not be compared."""
import json, os, random, subprocess, sys, glob, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hw_env

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
W = 'out/rust_compile'
BIN = os.environ.get('HWRUN_BIN', 'rust/hwcore/target/release/hwrun')
PIN = hw_env.pin()
ENV = dict(os.environ, OMP_NUM_THREADS='1', CARGO_BUILD_JOBS='4')


def sh(cmd, **kw):
    return subprocess.run(cmd, env=ENV, capture_output=True, text=True, **kw)


def build_groups(args):
    groups = []  # (group, name, path, flag)
    for p in sorted(glob.glob('examples/*.json')):
        groups.append(('example', 'ex_' + os.path.basename(p)[:-5], p, ''))
    for p in sorted(glob.glob('out/*.circuit.json')):
        groups.append(('out', 'out_' + os.path.basename(p)[:-13], p, ''))
    r = sh(PIN + ['node', 'tools/rust_compile_prep.js', W + '/library']); print(r.stdout.strip(), r.stderr.strip())
    if r.returncode: sys.exit('library prep failed')
    for p in sorted(glob.glob(W + '/library/*.circuit.json')):
        groups.append(('library', os.path.basename(p)[:-13], p, ''))
    # fixtures of tools/edge_test.js (needs the previous hwcore as baseline, same as tools/check_all.sh)
    os.makedirs(W + '/edge', exist_ok=True)
    before = sh(['git', 'show', 'HEAD:web/hwcore.js']).stdout
    open(W + '/hwcore_before.cjs', 'w').write(before)
    env = dict(ENV, HW_EDGE_OUT=W + '/edge')
    r = subprocess.run(PIN + ['node', 'tools/edge_test.js', W + '/hwcore_before.cjs'], env=env, capture_output=True, text=True)
    print('edge_test.js rc=%d %s' % (r.returncode, r.stdout.strip()[:200]), r.stderr.strip()[:300])
    if r.returncode: sys.exit('edge_test failed')
    for p in sorted(glob.glob(W + '/edge/*.circuit.json')):
        groups.append(('edge', 'edge_' + os.path.basename(p)[:-13], p, ''))
    r = sh(PIN + ['node', 'tools/rust_compile_cases.js', W + '/cases']); print(r.stdout.strip(), r.stderr.strip())
    if r.returncode: sys.exit('cases failed')
    for p in sorted(glob.glob(W + '/cases/*.circuit.json')):
        groups.append(('reject', 'case_' + os.path.basename(p)[:-13], p, ''))
    for p in sorted(glob.glob('tools/fixtures/rust_*.circuit.json')):
        groups.append(('fixture', 'fx_' + os.path.basename(p)[5:-13], p, ''))
    r = sh(PIN + ['node', 'tools/rust_compile_nan.js', W + '/nan']); print(r.stdout.strip(), r.stderr.strip())
    if r.returncode: sys.exit('nan generation failed')
    for p in sorted(glob.glob(W + '/nan/*.circuit.json')):
        groups.append(('nan', os.path.basename(p)[:-13], p, ''))
    # long run: every example with its inputs shuffled (fixed seed) to >= 1200 ticks
    os.makedirs(W + '/long', exist_ok=True)
    rnd = random.Random(20261030)
    for p in sorted(glob.glob('examples/*.json')) + sorted(glob.glob('out/*.circuit.json')):
        c = json.load(open(p))
        if 'parts' not in c: continue
        base = c['inputs']
        seq = []
        while len(seq) < 1200:
            blk = list(base); rnd.shuffle(blk); seq += blk
        c['inputs'] = seq
        name = ('out_' if p.startswith('out/') else 'ex_') + os.path.basename(p).replace('.circuit.json', '').replace('.json', '')
        q = '%s/long/%s.circuit.json' % (W, name)
        json.dump(c, open(q, 'w'))
        groups.append(('long', 'long_' + name, q, ''))
    for d in args.dirs:  # extra corpora: fuzz or connections
        flag = 'noinputs' if args.noinputs else ''
        gname = os.path.basename(d.rstrip('/'))
        for p in sorted(glob.glob(d + '/*.circuit.json')):
            groups.append((gname, gname + '_' + os.path.basename(p)[:-5].replace('.circuit', ''), p, flag))
    return groups


def norm_inf(v):
    if isinstance(v, float) and v in (float('inf'), float('-inf')):
        return {'__num__': 'Infinity' if v > 0 else '-Infinity'}
    if isinstance(v, list): return [norm_inf(x) for x in v]
    if isinstance(v, dict): return {k: norm_inf(x) for k, x in v.items()}
    return v


OPT = ''
EXTRA = []
OPT_SIZES = {}


def run_rust(path, flag):
    cmd = PIN + [BIN, '--circuit', path] + (['--noinputs'] if flag else []) + (['--opt', OPT] if OPT else []) + EXTRA
    t = time.time()
    try:
        r = subprocess.run(cmd, env=ENV, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        r = subprocess.CompletedProcess(cmd, 124, '', 'timeout after 300 s')
    return r, time.time() - t


def bits_mismatch(a, b):
    n = abs(len(a) - len(b)); first = None
    for i in range(min(len(a), len(b))):
        for key in ('cells', 'nextCells', 'outputs'):
            ra, rb = a[i]['bits'][key], b[i]['bits'][key]
            if set(ra) != set(rb):
                n += 1; first = first or 'tick %d %s: names differ' % (i, key); continue
            for name in rb:
                if ra[name] != rb[name]:
                    n += 1; first = first or 'tick %d %s[%s]: rust %s js %s' % (i, key, name, ra[name], rb[name])
    return n, first


def first_net_diff(a, b):
    for i, (x, y) in enumerate(zip(a['ops'], b['ops'])):
        if x != y:
            return 'op %d: rust %s js %s' % (i, json.dumps(x)[:160], json.dumps(y)[:160])
    if len(a['ops']) != len(b['ops']):
        return 'op count rust %d js %d' % (len(a['ops']), len(b['ops']))
    for k in ('next', 'outputs'):
        if a[k] != b[k]:
            return k + ' differ'
    return 'unknown'


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('--dirs', nargs='*', default=[], help='extra directories of circuit json files')
    ap.add_argument('--noinputs', action='store_true', help='circuits of --dirs have no inputs (compile only)')
    ap.add_argument('--fuzz', nargs=2, type=int, metavar=('SEEDS', 'COUNT'), help='also run SEEDS random corpora of COUNT circuits each (tools/rust_compile_fuzz.js)')
    ap.add_argument('--opt', default='', help='run hwrun with these opt-in passes (cse,incr,table); the output must stay identical')
    ap.add_argument('--extra', default='', help='extra hwrun arguments, e.g. "--train-first 5"')
    ap.add_argument('--only', default='', help='comma separated groups to run (default all)')
    args = ap.parse_args()
    global OPT, EXTRA
    OPT = args.opt
    EXTRA = args.extra.split()
    os.makedirs(W, exist_ok=True)
    if args.fuzz:
        for seed in range(1, args.fuzz[0] + 1):
            d = '%s/fuzz%d' % (W, seed)
            r = sh(PIN + ['node', 'tools/rust_compile_fuzz.js', d, str(seed), str(args.fuzz[1])]); print(r.stdout.strip(), r.stderr.strip())
            if r.returncode: sys.exit('fuzz generation failed')
            args.dirs.append(d)
    groups = build_groups(args)
    if args.only:
        keep = set(args.only.split(','))
        groups = [g for g in groups if g[0] in keep]
    lst = W + '/list.tsv'
    with open(lst, 'w') as f:
        for g, n, p, flag in groups:
            f.write('%s\t%s\t%s\n' % (n, p, flag))
    t = time.time()
    r = sh(PIN + ['node', 'tools/rust_compile_js.js', W + '/js', lst]); print(r.stdout.strip(), r.stderr.strip()[:500], '(%.1fs)' % (time.time() - t))
    if r.returncode: sys.exit('js run failed')
    rows = []; bad = 0
    summary = {}
    for g, n, p, flag in groups:
        js = json.load(open('%s/js/%s.js.json' % (W, n)))
        rr, secs = run_rust(p, flag)
        res = {'group': g, 'name': n, 'ops': '-', 'ticks': '-', 'net': '-', 'stat': '-', 'bits': '-', 'result': ''}
        detail = ''
        if js['ok'] and rr.returncode == 0:
            try:
                rs = json.loads(rr.stdout)
            except Exception as e:
                rs = None; detail = 'rust output is not json: %s' % e
            if rs is not None:
                jr = js['result']
                if rs.get('opt', {}).get('cse'):
                    z = OPT_SIZES.setdefault(g, [0, 0, 0, 0, 0, 0, 0]); c = rs['opt']['cse']
                    for i, k in enumerate(('ops_before', 'ops_after', 'weights_before', 'weights_after', 'blocked_by_checks')): z[i] += c[k]
                    z[5] += 1
                res['ops'] = len(jr['network']['ops']); res['ticks'] = len(jr['ticks'])
                same_net = rs['network'] == jr['network']; same_stat = rs['statistics'] == jr['statistics']
                nb, first = bits_mismatch(rs['ticks'], jr['ticks'])
                res['net'] = 'same' if same_net else 'DIFF'; res['stat'] = 'same' if same_stat else 'DIFF'; res['bits'] = nb
                if not same_net: detail = first_net_diff(rs['network'], jr['network'])
                elif not same_stat: detail = 'rust %s js %s' % (json.dumps(rs['statistics'])[:200], json.dumps(jr['statistics'])[:200])
                elif nb: detail = first
                res['result'] = 'PASS' if same_net and same_stat and nb == 0 else 'FAIL'
            else:
                res['result'] = 'FAIL'
        elif (not js['ok']) and rr.returncode != 0:
            lines = rr.stderr.rstrip('\n').split('\n')
            rmsg = lines[0]; rblock = None
            for l in lines[1:]:
                if l.startswith('blockId: '):
                    rblock = norm_inf(json.loads(l[9:]))
            jblock = js['blockId'] if js['hasBlockId'] else None
            res['net'] = res['stat'] = 'rejected'; res['msg'] = rmsg; res['blockId'] = rblock
            if rr.returncode != 1:
                res['result'] = 'FAIL'; detail = 'rust exit code %d (panic?) %s' % (rr.returncode, rr.stderr[:200])
            elif rmsg == js['message'] and rblock == jblock:
                res['result'] = 'PASS(reject)'
            else:
                res['result'] = 'FAIL'
                detail = 'message/blockId differ: rust %r %r | js %r %r' % (rmsg, rblock, js['message'], jblock)
        else:
            res['result'] = 'FAIL'
            if js['ok']:
                detail = 'JS accepts, Rust rejects: %s' % rr.stderr.strip()[:200]
            else:
                detail = 'JS rejects (%s), Rust accepts' % js['message']
        res['detail'] = detail
        if not res['result'].startswith('PASS'): bad += 1
        rows.append(res)
        s = summary.setdefault(g, [0, 0, 0, 0])
        s[0] += 1
        if res['result'] == 'PASS': s[1] += 1
        elif res['result'] == 'PASS(reject)': s[2] += 1
        else: s[3] += 1
    json.dump(rows, open(W + '/results.json', 'w'), ensure_ascii=False, indent=1)
    verbose = os.environ.get('RUST_CHECK_ALL_ROWS') == '1'
    print('\n| group | circuit | ops | ticks | network | statistics | bit mismatches | result |')
    print('|---|---|---:|---:|---|---|---:|---|')
    for r in rows:
        if (r['group'] in ('reject', 'edge') or r['group'].startswith('fuzz')) and not verbose and r['result'].startswith('PASS'):
            continue
        print('| %s | %s | %s | %s | %s | %s | %s | %s |' % (r['group'], r['name'], r['ops'], r['ticks'], r['net'], r['stat'], r['bits'], r['result']))
        if r['detail']: print('    ' + r['detail'])
    print('\n| group | circuits | identical (ran) | identical rejection | FAIL |')
    print('|---|---:|---:|---:|---:|')
    for g, s in summary.items():
        print('| %s | %d | %d | %d | %d |' % (g, s[0], s[1], s[2], s[3]))
    if OPT_SIZES:
        print('\n| group | circuits run | ops before | ops after | weights before | weights after | merges blocked by differing checks |')
        print('|---|---:|---:|---:|---:|---:|---:|')
        for g, z in OPT_SIZES.items():
            print('| %s | %d | %d | %d | %d | %d | %d |' % (g, z[5], z[0], z[1], z[2], z[3], z[4]))
    tot = [sum(s[i] for s in summary.values()) for i in range(4)]
    print('| total | %d | %d | %d | %d |' % tuple(tot))
    sys.exit(1 if bad else 0)

main()
