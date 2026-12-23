#!/usr/bin/env python3
"""Stage 3 phone check: runs the Android build of hwrun on an adb device and compares with the JS answers.
  A. `hwrun --circuit <circuit.json>` for the 9 examples, out/connect4_blocks.circuit.json and the 16 library circuits,
     vs web/hwcore.js (tools/rust_compile_js.js): network, statistics, every tick bit; or the same rejection message/blockId.
  B. `hwrun <file.hwc> <source.json>` for every out/*.hwc that has an out/*.node.json, vs that JS answer (tools/rust_compare.py).
Only /data/local/tmp/hwcore/ on the phone is touched. Each phone command runs alone under `timeout 60`.
usage: rust_phone_check.py <android-hwrun-binary> [serial]       exit 0 = identical, 1 = difference, 3 = no device (skipped)"""
import glob, json, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hw_env

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
W = 'out/rust_s3/phone'
PH = '/data/local/tmp/hwcore'
ENV = dict(os.environ, OMP_NUM_THREADS='1')
PIN = hw_env.pin()
FUZZ = 200


def run(cmd, **kw):
    return subprocess.run(cmd, env=ENV, capture_output=True, text=True, **kw)


def device(serial):
    if run(['which', 'adb']).returncode:
        return None, 'adb not installed'
    r = run(['adb', 'devices'])
    devs = [l.split()[0] for l in r.stdout.splitlines()[1:] if l.strip().endswith('\tdevice') or l.split()[-1:] == ['device']]
    if serial:
        return (serial, '') if serial in devs else (None, 'device %s not connected' % serial)
    return (devs[0], '') if devs else (None, 'no device in `adb devices`')


def norm_inf(v):
    if isinstance(v, float) and v in (float('inf'), float('-inf')):
        return {'__num__': 'Infinity' if v > 0 else '-Infinity'}
    if isinstance(v, list): return [norm_inf(x) for x in v]
    if isinstance(v, dict): return {k: norm_inf(x) for k, x in v.items()}
    return v


NAN_SIGN = [0]  # count of bit patterns that differ only in the sign of a NaN (IEEE leaves that sign to the hardware)


def same_bits(x, y):
    if x == y: return True
    p, q = int(x, 16), int(y, 16)
    if (p & 0x7fffffff) > 0x7f800000 and (p & 0x7fffffff) == (q & 0x7fffffff):  # NaN, same payload, other sign
        NAN_SIGN[0] += 1
        return True
    return False


def bits_mismatch(a, b):
    n = abs(len(a) - len(b)); first = None
    for i in range(min(len(a), len(b))):
        for key in ('cells', 'nextCells', 'outputs'):
            ra, rb = a[i]['bits'][key], b[i]['bits'][key]
            if set(ra) != set(rb):
                n += 1; first = first or 'tick %d %s: names differ' % (i, key); continue
            for name in rb:
                if not same_bits(ra[name], rb[name]):
                    n += 1; first = first or 'tick %d %s[%s]: phone %s js %s' % (i, key, name, ra[name], rb[name])
    return n, first


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    binary = sys.argv[1]
    serial, why = device(sys.argv[2] if len(sys.argv) > 2 else None)
    if not serial:
        print('SKIPPED phone check: ' + why)
        sys.exit(3)
    adb = ['adb', '-s', serial]
    os.makedirs(W, exist_ok=True)
    info = run(adb + ['shell', 'getprop ro.product.model; uname -m'])
    print('phone %s: %s' % (serial, ' / '.join(info.stdout.split())))
    # circuits: name -> path
    circuits = {}
    for p in sorted(glob.glob('examples/*.json')): circuits['ex_' + os.path.basename(p)[:-5]] = p
    for p in sorted(glob.glob('out/*.circuit.json')): circuits['out_' + os.path.basename(p)[:-13]] = p
    r = run(PIN + ['node', 'tools/rust_compile_prep.js', W + '/library']); print(r.stdout.strip(), r.stderr.strip())
    if r.returncode: sys.exit('library prep failed')
    for p in sorted(glob.glob(W + '/library/*.circuit.json')): circuits[os.path.basename(p)[:-13]] = p
    # edge fixtures of tools/edge_test.js and a small random corpus (the examples alone do not reach rare paths)
    os.makedirs(W + '/edge', exist_ok=True)
    r = subprocess.run(PIN + ['node', 'tools/edge_test.js', os.path.abspath('web/hwcore.js')], env=dict(ENV, HW_EDGE_OUT=W + '/edge'), capture_output=True, text=True)
    if r.returncode: sys.exit('edge_test failed ' + r.stderr[:300])
    for p in sorted(glob.glob(W + '/edge/*.circuit.json')): circuits['edge_' + os.path.basename(p)[:-13]] = p
    r = run(PIN + ['node', 'tools/rust_compile_fuzz.js', W + '/fuzz', '1', str(FUZZ)]); print(r.stdout.strip(), r.stderr.strip())
    if r.returncode: sys.exit('fuzz generation failed')
    for p in sorted(glob.glob(W + '/fuzz/*.circuit.json')): circuits['fuzz_' + os.path.basename(p)[:-13]] = p
    with open(W + '/list.tsv', 'w') as f:
        for n, p in circuits.items(): f.write('%s\t%s\t\n' % (n, p))
    r = run(PIN + ['node', 'tools/rust_compile_js.js', W + '/js', W + '/list.tsv']); print(r.stdout.strip(), r.stderr.strip()[:300])
    if r.returncode: sys.exit('js run failed')
    # .hwc files: out/<name>.hwc with out/<name>.node.json; source = out/<name>.circuit.json or examples/<name>.json
    hwcs = {}
    for h in sorted(glob.glob('out/*.hwc')):
        n = os.path.basename(h)[:-4]
        if not os.path.exists('out/%s.node.json' % n): continue
        src = 'out/%s.circuit.json' % n if os.path.exists('out/%s.circuit.json' % n) else 'examples/%s.json' % n
        if not os.path.exists(src): sys.exit('no input source for ' + n)
        hwcs[n] = (h, src)
    # ---- push (our folder only) and write the phone script
    sc = ['set -u', 'cd %s' % PH, 'rm -rf res; mkdir -p res']
    for n, p in circuits.items():
        sc.append('timeout 60 ./hwrun --circuit in/%s.json > res/%s.c.out 2> res/%s.c.err; echo $? > res/%s.c.rc' % (n, n, n, n))
    for n, (h, src) in hwcs.items():
        sc.append('timeout 60 ./hwrun hwc/%s.hwc in/hwc_%s.json > res/%s.h.out 2> res/%s.h.err; echo $? > res/%s.h.rc' % (n, n, n, n, n))
    open(W + '/run.sh', 'w').write('\n'.join(sc) + '\n')
    for cmd in (adb + ['shell', 'mkdir -p %s/in %s/hwc' % (PH, PH)],
                adb + ['push', binary, PH + '/hwrun'],
                adb + ['push', W + '/run.sh', PH + '/run.sh']):
        r = run(cmd)
        if r.returncode: sys.exit('adb failed: %s %s' % (cmd, r.stdout + r.stderr))
    run(adb + ['shell', 'chmod +x %s/hwrun' % PH])
    for n, p in circuits.items():
        r = run(adb + ['push', p, '%s/in/%s.json' % (PH, n)])
        if r.returncode: sys.exit('push failed ' + p + r.stderr)
    for n, (h, src) in hwcs.items():
        for cmd in (adb + ['push', h, '%s/hwc/%s.hwc' % (PH, n)], adb + ['push', src, '%s/in/hwc_%s.json' % (PH, n)]):
            r = run(cmd)
            if r.returncode: sys.exit('push failed ' + str(cmd) + r.stderr)
    print('running %d circuit runs and %d .hwc runs on the phone, one after the other ...' % (len(circuits), len(hwcs)), flush=True)
    r = run(adb + ['shell', 'sh %s/run.sh' % PH], timeout=1800)
    if r.returncode: sys.exit('phone script failed: %s %s' % (r.stdout, r.stderr))
    run(['rm', '-rf', W + '/res'])
    r = run(adb + ['pull', PH + '/res', W + '/res'])
    if r.returncode: sys.exit('pull failed ' + r.stderr)
    # ---- A: circuits vs JS
    bad = 0; rows = []
    for n, p in circuits.items():
        js = json.load(open('%s/js/%s.js.json' % (W, n)))
        rc = int(open('%s/res/%s.c.rc' % (W, n)).read().strip() or -1)
        out = open('%s/res/%s.c.out' % (W, n)).read(); err = open('%s/res/%s.c.err' % (W, n)).read()
        ops = ticks = nb = '-'; res = ''; detail = ''
        if js['ok'] and rc == 0:
            try: rs = json.loads(out)
            except Exception as e: rs = None; detail = 'phone output is not json: %s' % e
            if rs is not None:
                jr = js['result']; ops = len(jr['network']['ops']); ticks = len(jr['ticks'])
                nb, first = bits_mismatch(rs['ticks'], jr['ticks'])
                sn, ss = rs['network'] == jr['network'], rs['statistics'] == jr['statistics']
                res = 'PASS' if sn and ss and nb == 0 else 'FAIL'
                detail = '' if res == 'PASS' else ('network differs' if not sn else 'statistics differ' if not ss else first)
            else: res = 'FAIL'
        elif (not js['ok']) and rc != 0:
            lines = err.rstrip('\n').split('\n'); rblock = None
            for l in lines[1:]:
                if l.startswith('blockId: '): rblock = norm_inf(json.loads(l[9:]))
            jblock = js['blockId'] if js['hasBlockId'] else None
            if rc == 1 and lines[0] == js['message'] and rblock == jblock: res = 'PASS(reject)'
            else: res = 'FAIL'; detail = 'rc=%d phone %r %r | js %r %r' % (rc, lines[0], rblock, js['message'], jblock)
        else:
            res = 'FAIL'; detail = 'rc=%d err=%s | js ok=%s' % (rc, err[:150], js['ok'])
        if not res.startswith('PASS'): bad += 1
        rows.append((n, ops, ticks, nb, res, detail))
    print('\nA. hwrun --circuit on the phone vs web/hwcore.js')
    print('| circuit | ops | ticks | bit mismatches | result |\n|---|---:|---:|---:|---|')
    for n, ops, ticks, nb, res, d in rows:
        if n.startswith(('edge_', 'fuzz_')) and res.startswith('PASS'): continue
        print('| %s | %s | %s | %s | %s |' % (n, ops, ticks, nb, res))
        if d: print('    ' + d)
    cnt = {}
    for n, ops, ticks, nb, res, d in rows:
        g = n.split('_')[0] if n.startswith(('edge_', 'fuzz_')) else 'main'
        c = cnt.setdefault(g, [0, 0, 0, 0]); c[0] += 1; c[1 if res == 'PASS' else 2 if res == 'PASS(reject)' else 3] += 1
    print('\n| group | circuits | identical (ran) | identical rejection | FAIL |\n|---|---:|---:|---:|---:|')
    for g, c in cnt.items(): print('| %s | %s |' % (g, ' | '.join(map(str, c))))
    # ---- B: .hwc vs node.json
    print('\nB. hwrun <file.hwc> <source> on the phone vs out/<name>.node.json')
    print('| name | ticks | mismatches | result |\n|---|---:|---:|---|')
    for n in hwcs:
        rc = int(open('%s/res/%s.h.rc' % (W, n)).read().strip() or -1)
        if rc != 0:
            print('| %s | - | - | RUN FAILED rc=%d %s |' % (n, rc, open('%s/res/%s.h.err' % (W, n)).read()[:100])); bad += 1; continue
        r = run(['python3', 'tools/rust_compare.py', '%s/res/%s.h.out' % (W, n), 'out/%s.node.json' % n])
        if r.returncode: print('| %s | - | - | COMPARE FAILED |' % n); bad += 1; continue
        t, m = r.stdout.split()
        ok = m == '0'; bad += 0 if ok else 1
        print('| %s | %s | %s | %s |' % (n, t, m, 'PASS' if ok else 'FAIL'))
        if not ok: print('    ' + r.stderr.strip())
    print('\nNaN values that differ from the PC answer only in the sign bit (phone 0x7fc00000, x86 JS 0xffc00000): %d' % NAN_SIGN[0])
    print('\nphone check: %s' % ('FAIL (%d differences)' % bad if bad else 'all identical'))
    sys.exit(1 if bad else 0)


main()
