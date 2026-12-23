#!/usr/bin/env python3
"""범용 심판(tools/judge_hill.py) 검사. 바뀐 부분만 본다. 표준 라이브러리 + node(hw.js knobs).
  1 보정: 문턱·판 수가 공식과 같고 묶음 몫이 크면 feasible=false  2 효과 0 인 점수로 600라운드: 잘못 받는 비율이 목표(alpha) 근처
  3 진짜 효과가 있으면 챔피언이 좋은 쪽으로 간다(범위 안, 정수)  4 시간 상한 규칙: 부분 자료는 안 받고, 이어 채우거나 버림  5 번갈아 두기·예약
  6 명령줄 끝까지(hw.js knobs -> 보정 -> 실행 -> 상태 -> apply)  7 오류: 범위 없는 손잡이·끝없는 실행"""
import json, math, os, random, subprocess, sys, tempfile

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..')
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(ROOT, 'py'))
import judge_hill as JH
import hwblocks_stats as S

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


def gauss_bundles(nb, n, sigma, tau, seed):
    r = random.Random(seed)
    out = []
    for _ in range(nb):
        shift = r.gauss(0, tau)      # 묶음마다 한 번 붙는 몫
        out.append([shift + r.gauss(0, sigma) for _ in range(n)])
    return out


# 1 보정
bs = gauss_bundles(30, 60, 2.0, 0.0, 1)
c = JH.calibrate(bs, delta=1.5, alpha=0.1)
zA, zB = JH.zq(0.9), JH.zq(0.8)
want_K = next(k for k in range(2, 41) if 1.5 >= (zA + zB) * math.sqrt(2 * (c['sigma'] ** 2 / k + c['tau2'])))
ok('1 보정: 묶음 몫이 없으면 sigma %.2f(참 2.0), tau^2 %.3f(참 0), K=%d(공식 %d), margin=%.3f=z x 표준오차' % (c['sigma'], c['tau2'], c['K'], want_K, c['margin']),
   abs(c['sigma'] - 2.0) < 0.15 and c['tau2'] < 0.2 and c['K'] == want_K and abs(c['margin'] - zA * math.sqrt(2 * (c['sigma'] ** 2 / c['K'] + c['tau2']))) < 1e-9 and c['feasible'])
bt = gauss_bundles(12, 40, 2.0, 1.5, 2)
c2 = JH.calibrate(bt, delta=1.0, alpha=0.1)
ok('1 묶음 몫이 큰 자료(tau 1.5)에서 효과 1.0 은 판 수로 못 가름: feasible=false 와 안내, 문턱은 더 큼 (tau^2 %.2f, 문턱 %.2f 대 %.2f)' % (c2['tau2'], c2['margin'], c['margin']), not c2['feasible'] and c2['notes'] and c2['margin'] > c['margin'] and 1.0 < c2['tau2'] < 4.0)
c3 = JH.calibrate(bs[:1], delta=1.0)
ok('1 묶음이 하나면 tau 를 못 쟀다고 알림', any('묶음이 하나' in n for n in c3['notes']))

# 2 효과 0
kn = JH.Knobs([{'name': 'A', 'default': 500, 'min': 0, 'max': 1000}, {'name': 'B', 'default': 500, 'min': 0, 'max': 1000}])
tmp = tempfile.mkdtemp(prefix='hill-')
def simulate(effect_fn, rounds, K, margin, seed, sigma=1.0, path=None, alpha_test=None):
    J = JH.HillJudge(path or os.path.join(tmp, 's%d.json' % seed), kn, K, margin, seed=seed, alpha_test=alpha_test); J.reset_inflight()
    r = random.Random(seed); decs = []
    while len(decs) < rounds:
        m = J.begin(1)
        d = J.end(m, [effect_fn(m['knobs']) + r.gauss(0, sigma)])
        if d: decs.append(d)
    return J, decs
K0, M0 = 8, 1.2816 * math.sqrt(2.0 / 8)         # sigma 1, tau 0, alpha 0.1
J0, decs = simulate(lambda k: 0.0, 600, K0, M0, 5)
rate = sum(d['ok'] for d in decs) / len(decs)
ok('2 효과 0 인 점수로 600라운드: 잘못 받는 비율 %.3f (목표 alpha 0.10, 허용 0.14 이하)' % rate, rate <= 0.14, rate)
J0b, decs_b = simulate(lambda k: 0.0, 600, K0, 0.0, 6)
rate_b = sum(d['ok'] for d in decs_b) / len(decs_b)
ok('2 문턱 0(근거 없는 문턱)이면 잘못 받는 비율 %.2f 로 절반 가까이 (보정의 이유)' % rate_b, rate_b > 0.35, rate_b)
# 3 진짜 효과
eff = lambda k: -abs(k['A'] - 520) * 0.4 - abs(k['B'] - 500) * 0.0
J3, decs3 = simulate(eff, 300, 8, 1.0, 7, sigma=1.0)
ch = J3._load()['champ']
ok('3 진짜 효과(A 가 520 에 가까울수록 좋음)면 챔피언이 그쪽으로: A 500 -> %s, 범위 0..1000 안, 정수 유지' % ch['A'], ch['A'] > 500 and all(isinstance(v, int) and 0 <= v <= 1000 for v in ch.values()), ch)
# 4 시간 상한
pth = os.path.join(tmp, 'tl.json'); K = 4
J = JH.HillJudge(pth, kn, K, 1.0, seed=3); J.reset_inflight()
metas = []
while True:
    m = J.begin(1)
    if m['arm'] == 'champ': J.end(m, [0.0])
    else: J.end(m, [100.0])
    st = J._load()
    if len(st['cand']['done']['champ']) >= K and len(st['cand']['done']['cand']) < K - 1 and False: break
    if len(st['cand']['done']['champ']) + len(st['cand']['done']['cand']) >= 5: break
rep = J.finalize()
st = json.load(open(pth))
ok('4 시간 상한 규칙: 후보 평균이 훨씬 높아도 판이 덜 찼으면(%d/%d) 받지 않고 미결로 보고, 챔피언 그대로, tried 에 안 들어감' % (rep['pending']['n_champ'], rep['pending']['n_cand']),
   rep['pending'] and rep['pending']['action'].startswith('미결') and st['champ'] == kn.defaults() and st['tried'] == [] and st['cand'] is not None and st['round'] == 0)
J2 = JH.HillJudge(pth, kn, K, 1.0, seed=99); J2.reset_inflight()
same_knob = st['cand']['knob']
dec = None
while dec is None:
    m = J2.begin(1); dec = J2.end(m, [0.0 if m['arm'] == 'champ' else 100.0])
ok('4 다음 실행이 같은 후보(%s)를 이어 채워 판정(%s)' % (same_knob, '받음' if dec['ok'] else '되돌림'), dec['knob'] == same_knob and dec['ok'] is True and J2._load()['champ'][same_knob] == dec['to'])
pth2 = os.path.join(tmp, 'tl2.json'); J = JH.HillJudge(pth2, kn, K, 1.0, seed=3); J.reset_inflight()
for _ in range(3): m = J.begin(1); J.end(m, [0.0 if m['arm'] == 'champ' else 100.0])
rep = J.finalize(drop_pending=True); st = json.load(open(pth2))
ok('4 --drop-pending 이면 버리고 tried 에 "버림(시간 상한)" 으로 남김', st['cand'] is None and st['tried'][-1]['status'] == '버림(시간 상한)' and st['tried'][-1]['ok'] is None and st['champ'] == kn.defaults())
# 5 번갈아 두기
J = JH.HillJudge(os.path.join(tmp, 'alt.json'), kn, 4, 1.0, seed=1); J.reset_inflight()
arms = [J.begin(1)['arm'] for _ in range(8)]
ok('5 번갈아 두기: 8번 예약이 챔피언 4·후보 4 (%s), 다 차면 wait' % ''.join(('챔' if a == 'champ' else '후') for a in arms if a), arms[:8].count('champ') == 4 and J.begin(1).get('wait'), arms)
J = JH.HillJudge(os.path.join(tmp, 'alt2.json'), kn, 4, 1.0, seed=1); J.reset_inflight()
m = J.begin(3); m2 = J.begin(3)
ok('5 블록 예약(n=3): 한 쪽에 K 를 넘게 안 잡는다 (%s %d, %s %d)' % (m['arm'], m['n'], m2['arm'], m2['n']), m['n'] == 3 and m2['arm'] != m['arm'])
# 6 명령줄
ex = os.path.join(ROOT, 'examples/knobs/knobs_demo.hwt'); toy = os.path.join(ROOT, 'examples/judge/toy_score.py')
spec = os.path.join(tmp, 'spec.json'); json.dump({'THRESH': {'step': 2}, 'GAIN': {'step': 1}, 'STEP': {'step': 1}}, open(spec, 'w'))
aa = []
for i in range(4):
    p = os.path.join(tmp, 'aa%d.jsonl' % i)
    r = subprocess.run([sys.executable, toy, '--knob', 'THRESH=10,GAIN=2,STEP=3', '--episodes', '30', '--seed', str(100 + i)], capture_output=True, text=True)
    open(p, 'w').write(''.join(json.dumps({'score': s}) + '\n' for s in json.loads(r.stdout)['scores'])); aa.append(p)
calib = os.path.join(tmp, 'calib.json')
r = subprocess.run([sys.executable, os.path.join(HERE, 'judge_hill.py'), 'calibrate'] + sum((['--bundle', 'b%d=%s' % (i, p)] for i, p in enumerate(aa)), []) + ['--score', 'score', '--delta', '1.0', '-o', calib], capture_output=True, text=True)
cj = json.loads(r.stdout)
ok('6 calibrate(명령줄): 장난감 점수 sigma≈1 에서 K=%d margin=%.2f 를 정함, feasible' % (cj['K'], cj['margin']), r.returncode == 0 and 0.8 < cj['sigma'] < 1.2 and cj['feasible'] and 2 <= cj['K'] <= 40)
st_path = os.path.join(tmp, 'cli_state.json'); cnt = os.path.join(tmp, 'count.txt')
cmd = '%s %s {knob_args} --episodes {n} --seed 7 --counter %s' % (sys.executable, toy, cnt)
run = lambda *extra: subprocess.run([sys.executable, os.path.join(HERE, 'judge_hill.py'), 'run', '--hwt', ex, '--spec', spec, '--score-cmd', cmd, '--calib', calib, '--state', st_path, '--seed', '1', *extra], capture_output=True, text=True)
r = run('--max-rounds', '4', '--log', os.path.join(tmp, 'log.jsonl'))
last = json.loads(r.stdout.strip().splitlines()[-1])
ok('6 run(명령줄): hw.js knobs 로 손잡이를 읽고 4라운드 돌고 챔피언을 --knob 인자로 낸다 (%s)' % last['knob_args'], r.returncode == 0 and last['rounds_done'] >= 4 and last['knob_args'].startswith('--knob ') and 'THRESH=' in last['knob_args'] and last['stopped_by'] == '라운드 상한', (r.stdout[-300:], r.stderr[-300:]))
logs = [json.loads(l) for l in open(os.path.join(tmp, 'log.jsonl'))]
ok('6 로그: 판마다 팔·손잡이 값·점수·이유가 남고 챔피언/후보가 번갈아 둠', logs and {l['arm'] for l in logs} == {'champ', 'cand'} and all('why' in l and l['knobs'] for l in logs))
r = subprocess.run([sys.executable, os.path.join(HERE, 'judge_hill.py'), 'apply', '--state', st_path], capture_output=True, text=True)
ok('6 apply: 챔피언을 hw.js 에 그대로 줄 수 있는 --knob 인자로 출력', r.stdout.startswith('--knob ') and 'GAIN=' in r.stdout)
r = run('--max-seconds', '0')
l2 = json.loads(r.stdout.strip().splitlines()[-1])
ok('6 시간 상한 0 이면 한 판도 안 돌고 끝남(stopped_by=시간 상한), 진행 중 후보가 있으면 미결로 보고', r.returncode == 0 and l2['stopped_by'] == '시간 상한')
# 7 오류
try:
    JH.Knobs([{'name': 'Z', 'default': 0.5, 'min': None, 'max': None}]); raised = False
except ValueError as e:
    raised = '이동 단위' in str(e)
r = subprocess.run([sys.executable, os.path.join(HERE, 'judge_hill.py'), 'run', '--hwt', ex, '--score-cmd', 'x', '--k', '3', '--margin', '1', '--state', os.path.join(tmp, 'e.json')], capture_output=True, text=True)
ok('7 범위 없는 손잡이는 이동 단위 요구, 끝없는 실행(상한 없음)은 거절', raised and r.returncode != 0 and '끝없는' in r.stderr, r.stderr)
print('범용 심판 검사 통과 %d건' % n_ok)
