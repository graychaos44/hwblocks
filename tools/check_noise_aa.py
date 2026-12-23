#!/usr/bin/env python3
"""흔들림 먼저 재기(A/A)·짝 비교 통계 검사. 바뀐 부분(py/hwblocks_stats.py, tools/noise_aa.py)만 본다.
  1 통계: 피셔·부호검정·윌콕슨을 모든 경우를 세는 독립 구현(분수 계산)과 대조, 교과서 값(R 예제) 대조
  2 필요한 판 수 공식: 알려진 값(power.prop.test) 대조
  3 도구: 흔들림 없는 합성 판 기록 -> 비 1 근처·가짜 경보 5% 근처, 묶음 몫을 심은 기록 -> 비 크고 가짜 경보 많음, 키 없는 판은 0 이 아니라 제외
  4 cmp: 짝 비교가 짝 무시보다 날카롭고, 같은 기록끼리는 p=1
실행: python3 tools/check_noise_aa.py   (scipy·numpy 필요 없음, 몇 초)"""
import itertools, json, math, os, random, subprocess, sys, tempfile
from fractions import Fraction

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'py'))
import hwblocks_stats as S

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


# ---------------------------------------------------------------- 1 통계(독립 구현 대조)
def fisher_ref(a, n1, b, n2):
    K = a + b; N = n1 + n2
    pr = lambda k: Fraction(math.comb(n1, k) * math.comb(n2, K - k), math.comb(N, K))
    p0 = pr(a)
    return float(sum(pr(k) for k in range(max(0, K - n2), min(n1, K) + 1) if pr(k) <= p0))


rnd = random.Random(11)
worst = 0.0
for _ in range(300):
    n1, n2 = rnd.randint(1, 40), rnd.randint(1, 40)
    a, b = rnd.randint(0, n1), rnd.randint(0, n2)
    worst = max(worst, abs(S.fisher_exact(a, n1, b, n2) - fisher_ref(a, n1, b, n2)))
ok('1 피셔 정확검정 = 모든 경우를 세는 분수 계산 (300건 최대 차 %.1e)' % worst, worst < 1e-9, worst)
ok('1 피셔: [[3,1],[1,3]] 0.4857, [[8,2],[1,5]] 0.03497 (교과서 값)', abs(S.fisher_exact(3, 4, 1, 4) - 0.4857142857) < 1e-9 and abs(S.fisher_exact(8, 10, 1, 6) - 0.034965035) < 1e-6)


def sign_ref(plus, n):
    p0 = Fraction(math.comb(n, plus), 2 ** n)
    return float(sum(Fraction(math.comb(n, k), 2 ** n) for k in range(n + 1) if Fraction(math.comb(n, k), 2 ** n) <= p0))


worst = 0.0
for n in range(1, 40):
    for k in range(n + 1):
        d = [1] * k + [-1] * (n - k) + [0, 0]
        r = S.sign_test(d)
        worst = max(worst, abs(r['p'] - sign_ref(k, n)))
        assert r['zero'] == 2 and r['n'] == n
ok('1 부호검정 = 정확 이항 분수 계산 (n 1..39 모든 경우, 0 차이는 뺌, 최대 차 %.1e)' % worst, worst < 1e-9, worst)
ok('1 부호검정: 10쌍 중 9쌍 + -> p=0.021484', abs(S.sign_test([1] * 9 + [-1])['p'] - 0.021484375) < 1e-12)


def wilcoxon_ref(d):
    d = [v for v in d if v != 0]
    n = len(d)
    a = [abs(v) for v in d]
    order = sorted(range(n), key=lambda i: a[i]); rk = [0.0] * n; i = 0
    while i < n:
        j = i
        while j + 1 < n and a[order[j + 1]] == a[order[i]]: j += 1
        for k in range(i, j + 1): rk[order[k]] = (i + j) / 2 + 1
        i = j + 1
    tot = sum(rk); obs = sum(r for r, v in zip(rk, d) if v > 0); dev0 = abs(2 * obs - tot)
    hit = 0
    for signs in itertools.product((0, 1), repeat=n):
        w = sum(r for r, s in zip(rk, signs) if s)
        if abs(2 * w - tot) >= dev0 - 1e-9: hit += 1
    return hit / 2 ** n


worst = 0.0
for _ in range(120):
    n = rnd.randint(1, 12)
    d = [rnd.choice([-3, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3]) * (1 if rnd.random() < 0.5 else 1) for _ in range(n)]   # 동점·0 이 많이 섞임
    worst = max(worst, abs(S.wilcoxon_signed_rank(d)['p'] - wilcoxon_ref(d)))
ok('1 윌콕슨 = 부호 2^n 가지를 다 세는 독립 구현 (동점·0 섞인 120건 최대 차 %.1e)' % worst, worst < 1e-9, worst)
x = [1.83, 0.50, 1.62, 2.48, 1.68, 1.88, 1.55, 3.06, 1.30]; y = [0.878, 0.647, 0.598, 2.05, 1.06, 1.29, 1.06, 3.14, 1.29]
w = S.wilcoxon_signed_rank([a - b for a, b in zip(x, y)])
ok('1 윌콕슨: 교과서 예제(R wilcox.test 우울증 자료) V=40, p=0.03906', w['w_plus'] == 40 and abs(w['p'] - 0.0390625) < 1e-9 and w['method'] == 'exact', w)
d30 = [rnd.gauss(0.4, 1.0) for _ in range(24)]
ex = S.wilcoxon_signed_rank(d30)['p']; nm = S.wilcoxon_signed_rank(d30, exact_max=5)['p']
ok('1 윌콕슨: 정규 근사가 정확값에 가깝다 (n=24: 정확 %.4f 근사 %.4f)' % (ex, nm), abs(ex - nm) < 0.02, (ex, nm))
ok('1 순열검정: 같은 분포 p 크고 크게 다르면 작다', S.permutation_test([1, 2, 3, 4, 5, 6], [1.5, 2.5, 3.5, 4.5, 5.5, 6.5], 2000) > 0.5 and S.permutation_test(list(range(20)), [v + 30 for v in range(20)], 2000) < 0.01)

# ---------------------------------------------------------------- 2 필요한 판 수
zb90 = 1.2815515655
ok('2 필요한 판 수: p 0.5 대 0.75, 검정력 90% -> 팔당 77 (R power.prop.test 76.65)', S.n_per_arm_proportion(0.5, 0.75, power_z=zb90) == 77)
ok('2 필요한 판 수(평균): 차 0.5 표준편차 1 검정력 80% -> 63 (공식 62.8 올림)', S.n_per_arm_mean(0.5, 1.0) == 63)   # 2*((1.96+0.8416)/0.5)^2 = 62.8 -> 올림 63
b = S.bundles_needed(0.1, 0.21, 66, 0.0)
ok('2 묶음 몫이 0 이면 필요 묶음 수 x 묶음당 판 수 = 독립일 때 판 수', abs(b * 66 - 2 * (S.Z_ALPHA + S.Z_POWER) ** 2 * 0.21 / 0.01) < 1e-6)

# ---------------------------------------------------------------- 3 도구(합성 판 기록)
tmp = tempfile.mkdtemp(prefix='noiseaa-')


def write_bundle(name, rows):
    d = os.path.join(tmp, name); os.makedirs(d)
    with open(os.path.join(d, 'eps.jsonl'), 'w') as f:
        for r in rows: f.write(json.dumps(r) + '\n')
    return d


def run(*args):
    r = subprocess.run([sys.executable, os.path.join(HERE, 'noise_aa.py'), *args], capture_output=True, text=True)
    return r.returncode, r.stdout, r.stderr


def synth(seed, p, n=60, shift=0.0, mu=1500.0, miss=0):
    r = random.Random(seed); out = []
    pp = min(0.99, max(0.01, p + shift))
    for i in range(n):
        d = {'seed': 1 + i % 2, 'episode': 1 + i // 2, 'cam_max': 1400 if r.random() < pp else 1000, 'progress': r.gauss(mu + 300 * shift, 200), 'T': {'sig_tp': r.randint(0, 9)}}
        if i < miss: del d['cam_max']
        out.append(d)
    return out


K = 12
plain = [write_bundle('p%d' % k, synth(100 + k, 0.4)) for k in range(K)]
args = ['aa'] + sum((['--bundle', 'P%d=%s' % (k, d)] for k, d in enumerate(plain)), []) + ['--flag', '통과=cam_max>1304', '--value', '진행=progress', '--delta', '통과=0.1', '--json']
rc, out, err = run(*args)
j = json.loads(out)
fl, vl = j['metrics']['통과'], j['metrics']['진행']
ok('3 흔들림 없는 합성 기록 12묶음: 이항 대비 비 약 1 (통과 %.2f, 진행 %.2f), 가짜 경보 %.0f%% (66쌍, 기대 5%% 근처)' % (fl['between']['ratio'], vl['between']['ratio'], 100 * fl['false_alarm_rate']),
   rc == 0 and 0.6 < fl['between']['ratio'] < 1.6 and 0.6 < vl['between']['ratio'] < 1.6 and fl['false_alarm_rate'] < 0.2 and vl['false_alarm_rate'] < 0.2)
shifted = [write_bundle('s%d' % k, synth(200 + k, 0.4, shift=random.Random(k).choice([-0.2, -0.1, 0.0, 0.1, 0.2]))) for k in range(K)]
rc, out, err = run(*(['aa'] + sum((['--bundle', 'S%d=%s' % (k, d)] for k, d in enumerate(shifted)), []) + ['--flag', '통과=cam_max>1304', '--delta', '통과=0.1', '--json']))
j = json.loads(out); fl = j['metrics']['통과']
ok('3 묶음마다 성능이 다른 기록(묶음 몫 심음): 비 %.2f 크고 가짜 경보 %.0f%% 많고 필요량이 묶음 수로 나옴' % (fl['between']['ratio'], 100 * fl['false_alarm_rate']),
   fl['between']['ratio'] > 1.8 and fl['false_alarm_rate'] > 0.3 and fl['need']['bundle_effect_dominates'] and fl['need']['bundles_per_arm_with_bundle_effect'] > 2)
miss = write_bundle('m', synth(300, 0.4, miss=10)); ok_b = write_bundle('o', synth(301, 0.4))
rc, out, err = run('aa', '--bundle', 'M=' + miss, '--bundle', 'O=' + ok_b, '--flag', '통과=cam_max>1304', '--json')
j = json.loads(out); pb = {p['bundle']: p for p in j['metrics']['통과']['per_bundle']}
ok('3 키 없는 판 10개는 0(실패) 으로 세지 않고 제외하고 알림 (판 %d, 제외 %d)' % (pb['M']['n'], pb['M']['missing']), pb['M']['n'] == 50 and pb['M']['missing'] == 10)
rc, out, err = run('aa', '--bundle', 'M=' + miss, '--bundle', 'O=' + ok_b, '--flag', '통과=없는키>1')
ok('3 없는 키는 오류(종료 코드 2)로 알림', rc == 2 and '하나도 없습니다' in err, (rc, err))
rc, out, err = run('aa', '--bundle', 'M=' + miss, '--flag', '통과=cam_max>1304')
ok('3 묶음 하나만 주면 쓰는 법 오류', rc == 2 and '둘 이상' in err)

# ---------------------------------------------------------------- 4 cmp
a_rows = synth(400, 0.4, n=40); b_rows = [dict(r, progress=r['progress'] + 40.0 + random.Random(i).gauss(0, 10), cam_max=r['cam_max']) for i, r in enumerate(a_rows)]
A = write_bundle('a', a_rows); B = write_bundle('b', b_rows)
rc, out, err = run('cmp', '--a', A, '--b', B, '--pair-key', 'seed,episode', '--value', '진행=progress', '--flag', '통과=cam_max>1304', '--json')
j = json.loads(out); e = j['metrics']['진행']
rc2, out2, _ = run('cmp', '--a', A, '--b', B, '--value', '진행=progress', '--json')
e2 = json.loads(out2)['metrics']['진행']
ok('4 cmp 짝 비교: 같은 시드에서 B 가 항상 +40 이면 부호검정·윌콕슨 p 아주 작고(%.1e) 짝 무시 순열검정(%.3f)보다 날카롭다' % (e['wilcoxon']['p'], e2['permutation']),
   j['n_pairs'] == 40 and e['sign']['plus'] == 40 and e['sign']['p'] < 1e-9 and e['wilcoxon']['p'] < 1e-6 and e2['permutation'] > 0.05)
rc, out, err = run('cmp', '--a', A, '--b', A, '--pair-key', 'seed,episode', '--value', '진행=progress', '--flag', '통과=cam_max>1304', '--json')
j = json.loads(out)
ok('4 cmp: 같은 기록끼리는 부호검정 p=1·윌콕슨 p=1 (차이 0 은 뺌)', j['metrics']['진행']['sign']['p'] == 1.0 and j['metrics']['진행']['wilcoxon']['p'] == 1.0 and j['metrics']['통과']['sign']['n'] == 0)
rc, out, err = run('cmp', '--a', A, '--b', B, '--pair-key', 'nokey', '--value', '진행=progress')
ok('4 cmp: 짝 키가 없으면 오류', rc == 2 and '짝 키' in err)
rc, out, err = run('cmp', '--a', A, '--b', B, '--flag', '통과=cam_max>1304', '--json')
j = json.loads(out)
ok('4 cmp: 짝이 없으면 피셔 정확검정(깃발)·순열검정(값)', 'fisher' in j['metrics']['통과'] and 'n_pairs' not in j)
# 9 짝 입력 형식: 같은 시드 판이 여럿(--pair-agg mean), 키 없이 순서로(--pair-by-order), 짝 차이 평균의 부트스트랩 구간
dup_a = [dict(seed=s, ep=e, v=10.0 + s + e * 0.5) for s in (1, 2, 3, 4, 5, 6) for e in (1, 2)]
dup_b = [dict(r, v=r['v'] + 2.0 + (0.1 if r['ep'] == 2 else -0.1)) for r in dup_a]
DA = write_bundle('da', dup_a); DB = write_bundle('db', dup_b)
rc, out, err = run('cmp', '--a', DA, '--b', DB, '--pair-key', 'seed', '--value', 'v=v')
ok('9 같은 시드 판이 여럿이면 기본은 거절하고 --pair-agg mean 안내', rc == 2 and '--pair-agg mean' in err, err)
rc, out, err = run('cmp', '--a', DA, '--b', DB, '--pair-key', 'seed', '--pair-agg', 'mean', '--value', 'v=v', '--json')
j = json.loads(out); e = j['metrics']['v']
ok('9 --pair-agg mean: 시드 6개를 평균으로 짝지어 6쌍, 차 +2.0, 부호검정 6/6(p=%.4f), 윌콕슨 정확, 구간 %s 이 2.0 을 품음' % (e['sign']['p'], [round(v, 2) for v in e['diff_ci95_bootstrap']]),
   j['n_pairs'] == 6 and abs(e['mean_diff_b_minus_a'] - 2.0) < 1e-9 and e['sign']['plus'] == 6 and abs(e['sign']['p'] - 2 / 64) < 1e-12 and e['wilcoxon']['method'] == 'exact' and abs(e['wilcoxon']['p'] - 2 / 64) < 1e-12 and e['diff_ci95_bootstrap'][0] <= 2.0 <= e['diff_ci95_bootstrap'][1], e)
rc, out, err = run('cmp', '--a', DA, '--b', DB, '--pair-by-order', '--value', 'v=v', '--flag', '큼=v>12', '--json')
j = json.loads(out)
ok('9 --pair-by-order: 키 없이 줄 순서로 12쌍, 값 차 +2.0', rc == 0 and j['n_pairs'] == 12 and abs(j['metrics']['v']['mean_diff_b_minus_a'] - 2.0) < 1e-9 and 'fisher_unpaired' in j['metrics']['큼'])
short = write_bundle('sh', dup_a[:5])
rc, out, err = run('cmp', '--a', DA, '--b', short, '--pair-by-order', '--value', 'v=v')
ok('9 --pair-by-order 는 판 수가 다르면 오류', rc == 2 and '판 수가 같아야' in err)
rc, out, err = run('cmp', '--a', DA, '--b', write_bundle('half', dup_b[:8]), '--pair-key', 'seed,ep', '--value', 'v=v', '--json')
j = json.loads(out)
ok('9 짝이 안 맞는 키는 세서 알림 (A 만 %d, B 만 %d)' % (j['unpaired_keys']['only_a'], j['unpaired_keys']['only_b']), j['unpaired_keys'] == {'only_a': 4, 'only_b': 0} and j['n_pairs'] == 8)
ci = S.bootstrap_ci_mean([1.0] * 30)
ok('9 부트스트랩 구간: 값이 다 같으면 폭 0, 퍼진 값은 평균을 품음', ci == (1.0, 1.0) and S.bootstrap_ci_mean([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])[0] < 4.5 < S.bootstrap_ci_mean([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])[1])
print('흔들림 A/A·짝 비교 검사 통과 %d건' % n_ok)
