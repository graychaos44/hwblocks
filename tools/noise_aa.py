#!/usr/bin/env python3
"""흔들림 먼저 재기(A/A) 와 짝 비교. 같은 회로를 K 묶음 돌린 판 기록(jsonl, 한 줄 = 한 판)을 읽어
  aa   묶음 사이 흔들림(순수 이항 대비 비) · 같은 회로 묶음 쌍이 p<0.05 로 갈라지는 비율 · 흔들림 범위 · 가르려면 몇 판/몇 묶음 필요한지
  cmp  두 팔 비교: 같은 시드·번호로(--pair-key, 같은 키 판이 여럿이면 --pair-agg mean, 키가 없으면 --pair-by-order) 짝지으면 부호검정+윌콕슨(값)·부호검정(깃발), 짝이 없으면 피셔 정확검정·순열검정
을 낸다. 통계는 py/hwblocks_stats.py (scipy 없음). 판 기록은 어떤 게임이든 jsonl 이면 되고 지표는 옵션으로 고른다.

지표(옵션, 여러 번):
  --flag 이름=키 연산 값     판마다 참/거짓(예: --flag 통과=cam_max>1304). 연산: >= > <= < == !=. 키는 a.b 로 안쪽 칸도 읽음
  --value 이름=키            판마다 숫자(예: --value 진행=progress)
묶음: aa 는 --bundle 이름=파일[,파일...] (여러 번, 둘 이상). 파일이 폴더면 폴더/eps.jsonl.
보려는 차이(선택): --delta 이름=차이 (flag 는 비율 차 0.1 = 10%p, value 는 값 차). 여러 번.
출력은 사람용 글, --json 이면 JSON 한 덩어리. 기본 꺼짐 도구라 다른 도구에 영향 없음.
예: python3 tools/noise_aa.py aa --bundle A=gp1_1,gp1_2 --bundle B=gp2_1,gp2_2 --flag 통과=cam_max>1304 --value 진행=progress --delta 통과=0.1 --delta 진행=50
    python3 tools/noise_aa.py cmp --a gl1_1,gl1_2 --b gp1_1,gp1_2 --pair-key seed,episode --flag 통과=cam_max>1304 --value 진행=progress
"""
import argparse, json, math, os, re, sys, itertools

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'py'))
import hwblocks_stats as S  # noqa: E402

OPS = {'>=': lambda a, b: a >= b, '<=': lambda a, b: a <= b, '==': lambda a, b: a == b, '!=': lambda a, b: a != b, '>': lambda a, b: a > b, '<': lambda a, b: a < b}
FLAG_RE = re.compile(r'^\s*([^=<>!\s]+(?:\.[^=<>!\s]+)*)\s*(>=|<=|==|!=|>|<)\s*(-?[0-9.eE+-]+)\s*$')


class Die(Exception):
    pass


def getk(rec, key):
    cur = rec
    for part in key.split('.'):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def load_jsonl(spec):
    recs = []
    for f in [s for s in spec.split(',') if s]:
        if os.path.isdir(f):
            f = os.path.join(f, 'eps.jsonl')
        if not os.path.exists(f):
            raise Die('판 기록 파일이 없습니다: ' + f)
        for i, line in enumerate(open(f, encoding='utf8')):
            line = line.strip()
            if not line:
                continue
            try:
                recs.append(json.loads(line))
            except ValueError as e:
                raise Die('%s %d 째 줄이 JSON 이 아닙니다: %s' % (f, i + 1, e))
    return recs


def parse_metrics(flags, values):
    ms = []
    for s in flags:
        name, _, expr = s.partition('=')
        m = FLAG_RE.match(expr)
        if not name or not m:
            raise Die("--flag 는 이름=키 연산 값 꼴입니다 (예: 통과=cam_max>1304). 받은 것: " + s)
        key, op, val = m.group(1), m.group(2), float(m.group(3))
        ms.append({'name': name.strip(), 'kind': 'flag', 'key': key, 'op': op, 'val': val})
    for s in values:
        name, _, key = s.partition('=')
        if not name or not key:
            raise Die("--value 는 이름=키 꼴입니다 (예: 진행=progress). 받은 것: " + s)
        ms.append({'name': name.strip(), 'kind': 'value', 'key': key.strip()})
    if not ms:
        raise Die('지표가 없습니다. --flag 이름=키>값 또는 --value 이름=키 를 하나 이상 주세요')
    if len({m['name'] for m in ms}) != len(ms):
        raise Die('지표 이름이 겹칩니다')
    return ms


def column(recs, m):
    """판마다 지표 값. 키가 없는 판은 빼고 몇 판을 뺐는지 같이 돌려준다(못 잰 것을 0 으로 세지 않음)."""
    out, miss = [], 0
    for r in recs:
        v = getk(r, m['key'])
        if isinstance(v, bool):
            v = float(v)
        if not isinstance(v, (int, float)):
            miss += 1; out.append(None); continue
        out.append((1.0 if OPS[m['op']](float(v), m['val']) else 0.0) if m['kind'] == 'flag' else float(v))
    return out, miss


def compact(col):
    return [v for v in col if v is not None]


def pair_key(rec, keys):
    vs = tuple(getk(rec, k) for k in keys)
    return None if any(v is None for v in vs) else vs


# ------------------------------------------------------------------ aa
def cmd_aa(a):
    if len(a.bundle) < 2:
        raise Die('aa 에는 --bundle 이 둘 이상 필요합니다(같은 회로를 여러 번 돌린 묶음)')
    ms = parse_metrics(a.flag, a.value)
    deltas = {}
    for s in a.delta:
        k, _, v = s.partition('=')
        try:
            deltas[k.strip()] = float(v)
        except ValueError:
            raise Die('--delta 는 이름=숫자 꼴입니다: ' + s)
    for k in deltas:
        if k not in {m['name'] for m in ms}:
            raise Die("--delta 의 지표 '%s' 가 --flag/--value 에 없습니다" % k)
    bundles = []
    for b in a.bundle:
        name, _, spec = b.partition('=')
        if not spec:
            raise Die('--bundle 은 이름=파일[,파일] 꼴입니다: ' + b)
        recs = load_jsonl(spec)
        if len(recs) < 2:
            raise Die("묶음 '%s' 의 판이 %d 개뿐입니다" % (name, len(recs)))
        bundles.append({'name': name.strip(), 'recs': recs})
    res = {'command': 'aa', 'bundles': [{'name': b['name'], 'n': len(b['recs'])} for b in bundles], 'metrics': {}}
    nbar = S.mean([len(b['recs']) for b in bundles])
    for m in ms:
        cols = []
        per = []
        for b in bundles:
            col, miss = column(b['recs'], m)
            c = compact(col)
            cols.append(c)
            per.append({'bundle': b['name'], 'n': len(c), 'missing': miss, 'mean': S.mean(c) if c else None,
                        **({'count': int(sum(c))} if m['kind'] == 'flag' else {'sd': S.sd(c) if len(c) > 1 else None})})
        allv = [v for c in cols for v in c]
        if not allv:
            raise Die("지표 '%s' 를 읽은 판이 하나도 없습니다 (키 '%s' 확인)" % (m['name'], m['key']))
        means = [S.mean(c) for c in cols if c]
        sig = S.sd(allv)
        bb = S.between_bundle(means, nbar, 'rate' if m['kind'] == 'flag' else 'mean', sigma=sig)
        # 같은 회로 묶음 쌍
        pairs = []
        for (i, ci), (j, cj) in itertools.combinations(list(enumerate(cols)), 2):
            if not ci or not cj:
                continue
            if m['kind'] == 'flag':
                p = S.fisher_exact(int(sum(ci)), len(ci), int(sum(cj)), len(cj))
            else:
                p = S.permutation_test(ci, cj, n=a.perm, seed=7)
            pairs.append({'a': bundles[i]['name'], 'b': bundles[j]['name'], 'diff': S.mean(ci) - S.mean(cj), 'p': p})
        false_alarm = sum(x['p'] < 0.05 for x in pairs) / len(pairs) if pairs else None
        maxdiff = max((abs(x['diff']) for x in pairs), default=None)
        entry = {'kind': m['kind'], 'key': m['key'], 'per_bundle': per, 'between': bb, 'pairs': pairs,
                 'false_alarm_rate': false_alarm, 'max_pair_diff': maxdiff, 'all_mean': S.mean(allv), 'sigma_per_game': sig}
        if bb['sd'] is not None:
            entry['pair_diff_95'] = 1.96 * math.sqrt(2) * bb['sd']   # 같은 회로 두 묶음의 차이가 대략 이 안(묶음 몫 포함, 묶음 수가 적으면 거친 값)
        if m['name'] in deltas and bb['tau2'] is not None:
            d = deltas[m['name']]
            if m['kind'] == 'flag':
                pb = S.mean(allv)
                n_ind = S.n_per_arm_proportion(max(0.0, pb - d / 2), min(1.0, pb + d / 2))
                v1 = pb * (1 - pb)
            else:
                n_ind = S.n_per_arm_mean(d, sig)
                v1 = sig ** 2
            kb = S.bundles_needed(d, v1, nbar, bb['tau2'])
            entry['need'] = {'delta': d, 'games_per_arm_if_independent': n_ind, 'bundles_per_arm_with_bundle_effect': kb,
                             'games_per_arm_with_bundle_effect': math.ceil(kb) * round(nbar) if kb else None,
                             'bundle_effect_dominates': bool(bb['tau2'] > 0 and v1 / nbar < bb['tau2'])}
        res['metrics'][m['name']] = entry
    return res


def render_aa(r):
    L = ['A/A 흔들림: 묶음 %d개 (%s)' % (len(r['bundles']), ', '.join('%s %d판' % (b['name'], b['n']) for b in r['bundles']))]
    for name, e in r['metrics'].items():
        unit = '비율' if e['kind'] == 'flag' else '평균'
        L.append('\n[%s] (%s, 키 %s) 전체 %s %.4f, 판 하나 표준편차 %.3f' % (name, unit, e['key'], unit, e['all_mean'], e['sigma_per_game']))
        for p in e['per_bundle']:
            L.append('  묶음 %-14s %4d판 %s %.4f%s' % (p['bundle'], p['n'], unit, p['mean'], ('' if not p['missing'] else '  (키 없는 판 %d 제외)' % p['missing'])))
        b = e['between']
        if b['sd'] is None:
            L.append('  묶음이 하나뿐이라 흔들림을 못 잼'); continue
        L.append('  묶음 사이: 최소 %.4f 최대 %.4f 표준편차 %.4f | 판이 서로 독립일 때 기대 %.4f -> 비 %.2f%s' % (b['min'], b['max'], b['sd'], b['expected_sd'], b['ratio'], ('  (1 보다 크면 묶음 몫이 따로 있음)' if b['ratio'] and b['ratio'] > 1.3 else '')))
        L.append('  같은 회로 두 묶음 차이의 95%% 범위 약 +-%.4f, 실제 쌍 최대 %.4f' % (e['pair_diff_95'], e['max_pair_diff'] if e['max_pair_diff'] is not None else float('nan')))
        if e['false_alarm_rate'] is not None:
            L.append('  같은 회로인데 p<0.05 가 나온 쌍: %d/%d (%.0f%%) -> 5%% 보다 많이 크면 p<0.05 를 진짜 차이로 읽으면 안 됨' % (sum(x['p'] < 0.05 for x in e['pairs']), len(e['pairs']), 100 * e['false_alarm_rate']))
        for x in e['pairs']:
            L.append('    %s 대 %s: 차 %+.4f p=%.3f' % (x['a'], x['b'], x['diff'], x['p']))
        if 'need' in e:
            n = e['need']
            L.append('  차이 %g 를 가르려면: 판이 독립이면 팔당 %s판 | 묶음 몫이 있으면 팔당 약 %.1f묶음(약 %s판)%s' % (n['delta'], n['games_per_arm_if_independent'], n['bundles_per_arm_with_bundle_effect'] or float('nan'), n['games_per_arm_with_bundle_effect'], '  <- 판 수를 늘려도 안 줄고 묶음 수를 늘려야 줄어듦' if n['bundle_effect_dominates'] else ''))
    return '\n'.join(L)


# ------------------------------------------------------------------ cmp
def cmd_cmp(a):
    ms = parse_metrics(a.flag, a.value)
    A = load_jsonl(a.a); B = load_jsonl(a.b)
    keys = [k for k in (a.pair_key or '').split(',') if k]
    res = {'command': 'cmp', 'n_a': len(A), 'n_b': len(B), 'pair_key': keys or None, 'metrics': {}}
    pairs = None
    if keys:
        def group(recs, side):
            d = {}
            for r in recs:
                k = pair_key(r, keys)
                if k is None:
                    raise Die('짝 키 %s 가 없는 판이 %s 에 있습니다' % (keys, side))
                d.setdefault(k, []).append(r)
            dup = [k for k, v in d.items() if len(v) > 1]
            if dup and a.pair_agg != 'mean':
                raise Die('짝 키 %s 가 %s 에서 겹칩니다(%s). 같은 시드 판이 여럿이면 --pair-agg mean 으로 키마다 평균을 내서 짝지으세요' % (keys, side, dup[0]))
            return d
        da, db = group(A, 'A'), group(B, 'B')
        common = sorted(set(da) & set(db), key=lambda t: tuple(str(x) for x in t))
        if not common:
            raise Die('두 팔에 같은 짝 키가 하나도 없습니다')
        pairs = [(da[k], db[k]) for k in common]      # 짝마다 (A 판 목록, B 판 목록). --pair-agg mean 이 아니면 각각 한 판
        res['n_pairs'] = len(pairs); res['pair_agg'] = a.pair_agg
        res['unpaired_keys'] = {'only_a': len(set(da) - set(db)), 'only_b': len(set(db) - set(da))}
    elif a.pair_by_order:
        if len(A) != len(B):
            raise Die('--pair-by-order 는 두 팔의 판 수가 같아야 합니다(A %d, B %d)' % (len(A), len(B)))
        pairs = [([x], [y]) for x, y in zip(A, B)]
        res['n_pairs'] = len(pairs); res['pair_agg'] = 'order'
    for m in ms:
        e = {'kind': m['kind'], 'key': m['key']}
        if pairs is not None:
            xs, ys = [], []
            for ras, rbs in pairs:
                va = [v for v in column(ras, m)[0] if v is not None]; vb = [v for v in column(rbs, m)[0] if v is not None]
                if va and vb:
                    xs.append(S.mean(va)); ys.append(S.mean(vb))
            diffs = [y - x for x, y in zip(xs, ys)]
            e.update({'n_pairs': len(diffs), 'mean_a': S.mean(xs), 'mean_b': S.mean(ys), 'mean_diff_b_minus_a': S.mean(diffs),
                      'diff_ci95_bootstrap': list(S.bootstrap_ci_mean(diffs)), 'sign': S.sign_test(diffs)})
            if m['kind'] == 'value':
                e['wilcoxon'] = S.wilcoxon_signed_rank(diffs)
            elif a.pair_agg != 'mean':
                e['fisher_unpaired'] = S.fisher_exact(int(sum(xs)), len(xs), int(sum(ys)), len(ys))
        else:
            ca, ma = column(A, m); cb, mb = column(B, m); ca = compact(ca); cb = compact(cb)
            if not ca or not cb:
                raise Die("지표 '%s' 를 읽은 판이 한 팔에 없습니다" % m['name'])
            e.update({'n_a': len(ca), 'n_b': len(cb), 'mean_a': S.mean(ca), 'mean_b': S.mean(cb), 'mean_diff_b_minus_a': S.mean(cb) - S.mean(ca)})
            if m['kind'] == 'flag':
                e['fisher'] = S.fisher_exact(int(sum(ca)), len(ca), int(sum(cb)), len(cb))
            else:
                e['permutation'] = S.permutation_test(ca, cb, n=a.perm, seed=7)
        res['metrics'][m['name']] = e
    res['caveat'] = 'p 값은 판이 서로 독립이라는 가정 위의 값입니다. 같은 회로를 돌린 묶음끼리도 p<0.05 가 나오는지는 aa 로 먼저 재세요.'
    return res


def render_cmp(r):
    L = ['두 팔 비교: A %d판, B %d판%s' % (r['n_a'], r['n_b'], (', 같은 %s 로 짝지은 %d쌍' % ('+'.join(r['pair_key']), r['n_pairs'])) if r['pair_key'] else ' (짝 없음)')]
    for name, e in r['metrics'].items():
        base = '[%s] A %.4f -> B %.4f (차 %+.4f)' % (name, e['mean_a'], e['mean_b'], e['mean_diff_b_minus_a'])
        L.append(base)
        if 'sign' in e:
            s = e['sign']
            L.append('  부호검정: B 가 큰 쌍 %d, 작은 쌍 %d, 같은 쌍 %d(뺌) p=%.4f' % (s['plus'], s['minus'], s['zero'], s['p']))
            if 'wilcoxon' in e:
                w = e['wilcoxon']; L.append('  윌콕슨 부호순위(%s): n=%d p=%.4f' % ('정확' if w['method'] == 'exact' else '정규 근사', w['n'], w['p']))
            L.append('  짝 차이(B-A) 평균의 95%% 구간(부트스트랩): %.4f ~ %.4f' % tuple(e['diff_ci95_bootstrap']))
            if 'fisher_unpaired' in e:
                L.append('  (참고) 짝 무시 피셔 정확검정 p=%.4f' % e['fisher_unpaired'])
        if 'fisher' in e:
            L.append('  피셔 정확검정(양쪽) p=%.4f' % e['fisher'])
        if 'permutation' in e:
            L.append('  순열검정(양쪽) p=%.4f' % e['permutation'])
    L.append('\n' + r['caveat'])
    return '\n'.join(L)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest='cmd', required=True)
    for nm in ('aa', 'cmp'):
        p = sp.add_parser(nm)
        p.add_argument('--flag', action='append', default=[]); p.add_argument('--value', action='append', default=[])
        p.add_argument('--json', action='store_true'); p.add_argument('--perm', type=int, default=4000, help='순열검정 횟수(기본 4000)')
        if nm == 'aa':
            p.add_argument('--bundle', action='append', default=[]); p.add_argument('--delta', action='append', default=[])
        else:
            p.add_argument('--a', required=True); p.add_argument('--b', required=True); p.add_argument('--pair-key', default='')
            p.add_argument('--pair-agg', choices=['error', 'mean'], default='error', help='같은 짝 키 판이 여럿일 때: error(기본, 거절) 또는 mean(키마다 평균)')
            p.add_argument('--pair-by-order', action='store_true', help='짝 키가 없을 때 판 번호(줄 순서) 로 짝짓기. 두 팔의 판 수가 같아야 함')
    a = ap.parse_args(argv)
    try:
        r = cmd_aa(a) if a.cmd == 'aa' else cmd_cmp(a)
    except Die as e:
        print('오류: %s' % e, file=sys.stderr); return 2
    print(json.dumps(r, ensure_ascii=False) if a.json else (render_aa(r) if a.cmd == 'aa' else render_cmp(r)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
