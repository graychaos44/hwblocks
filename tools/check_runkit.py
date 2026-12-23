#!/usr/bin/env python3
"""표준 실행 옵션(py/hwblocks_runkit.py) 검사. 바뀐 부분만 본다. 표준 라이브러리만 쓴다.
  1 판 수 고정: 정확히 N 판, 시간 상한은 안전망, 느린 팔·빠른 팔이 같은 판 수  2 끄면 비용 0·파일 없음  3 혼동표  4 물체 목록  5 버튼 이탈
  6 예제 실행기 명령줄: 옵션을 켜면 파일이 생기고 끄면 안 생기며, 같은 씨앗은 같은 결과
  7 마리오 자료 모으기(--episodes)는 board 파이썬이 있을 때만(없으면 건너뜀)"""
import hashlib, json, os, subprocess, sys, tempfile

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..')
sys.path.insert(0, os.path.join(ROOT, 'py'))
import hwblocks_runkit as RK

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


class Clock:
    def __init__(self): self.t = 0.0
    def __call__(self): return self.t


# 1 판 수 고정
def simulate(mode, sec_per_ep, cap=3000.0, episodes=60):
    clk = Clock(); b = RK.RunBudget(episodes=episodes if mode == 'ep' else None, seconds=cap if mode == 'time' else (1e9 if mode == 'ep' else None), clock=clk)
    n = [0]

    def one(ep, rec):
        clk.t += sec_per_ep; n[0] += 1; return {}
    res, rep = RK.run_episodes(b, RK.Recorders(), one)
    return len(res), rep


counts = {s: simulate('time', s)[0] for s in (45.0, 49.0, 52.0)}
ok('1 시간 고정이면 팔마다 판 수가 다르다(문제 재현): %s' % counts, len(set(counts.values())) == 3, counts)
counts = {s: simulate('ep', s)[0] for s in (45.0, 49.0, 52.0)}
reps = [simulate('ep', s)[1] for s in (45.0, 49.0, 52.0)]
ok('1 --episodes 60 이면 느린 팔도 빠른 팔도 정확히 60판: %s' % counts, set(counts.values()) == {60} and all(r['complete'] and r['stopped_by'] == 'episodes' for r in reps), reps)
clk = Clock()
b = RK.RunBudget(episodes=60, seconds=1000.0, clock=clk)
res, rep = RK.run_episodes(b, RK.Recorders(), lambda ep, rec: (setattr(clk, 't', clk.t + 100.0), {})[1])
ok('1 판 수 + 시간 상한: 상한에 먼저 닿으면 멈추고 stopped_by=time, complete=False 로 알림 (%d판)' % rep['episodes_done'], rep['stopped_by'] == 'time' and rep['complete'] is False and rep['episodes_done'] == 10, rep)
for bad in (dict(episodes=0), dict(episodes=2.5), dict(seconds=0), dict(seconds=-1), dict()):
    try:
        RK.RunBudget(**bad); raised = False
    except ValueError:
        raised = True
    assert raised, bad
ok('1 잘못된 예산(0판·소수 판·0초·둘 다 없음=끝없는 실행)은 오류', True)
import argparse
ap = argparse.ArgumentParser(); RK.add_run_args(ap)
a = ap.parse_args([]); b0 = RK.budget_from_args(a, default_seconds=30)
a1 = ap.parse_args(['--episodes', '7']); b1 = RK.budget_from_args(a1, default_seconds=30)
ok('1 옵션 해석: 아무것도 안 주면 기본 시간(예전 동작), --episodes 만 주면 시간 상한 없음', (b0.episodes, b0.seconds) == (None, 30) and (b1.episodes, b1.seconds) == (7, None))

# 2 끈 기록
off = RK.Recorders.from_args(a)
tmp = tempfile.mkdtemp(prefix='runkit-')
cwd = os.getcwd(); os.chdir(tmp)
off.signal('x', 1, 0); off.object_tick(0, [{'a': 1}]); off.button_tick(['A'], ['B']); off.begin_episode(1); off.end_episode(1)
w = off.close()
os.chdir(cwd)
ok('2 기록을 안 켜면 전부 None 이고 호출해도 파일이 안 생긴다', (off.confusion, off.objects, off.buttons) == (None, None, None) and not off.enabled and w == {} and os.listdir(tmp) == [])

# 3 혼동표
c = RK.ConfusionLog()
for seen, truth, k in ((1, 1, 40), (1, 0, 10), (0, 1, 5), (0, 0, 145)):
    for _ in range(k): c.add('lock', seen, truth)
s = c.summary()['lock']
ok('3 혼동표: tp40 fp10 fn5 tn145, 헛잡음률 10/155, 놓침률 5/45', (s['tp'], s['fp'], s['fn'], s['tn']) == (40, 10, 5, 145) and abs(s['false_alarm_rate'] - round(10 / 155, 4)) < 1e-9 and abs(s['miss_rate'] - round(5 / 45, 4)) < 1e-9 and s['n'] == 200, s)
for _ in range(3): c.add('lives', 2, 3)
for _ in range(7): c.add('lives', 3, 3)
sl = c.summary()['lives']
ok('3 혼동표(여러 값): 행렬 {참값: {본 값: 횟수}} 와 정확 비율', sl['matrix'] == {'3': {'2': 3, '3': 7}} and sl['exact_rate'] == 0.7 and 'tp' not in sl, sl)

# 4 물체 목록
p = os.path.join(tmp, 'o.jsonl'); o = RK.ObjectLog(p, every=3, max_objects=2); o.ep = 4
for t in range(9): o.add(t, [{'k': i} for i in range(t % 4)])
o.close()
rows = [json.loads(l) for l in open(p)]
ok('4 물체 목록: 3 틱마다만 쓰고(t=0,3,6), 판 번호가 붙고, 많으면 max 로 자르고 센다', [r['t'] for r in rows] == [0, 3, 6] and all(r['ep'] == 4 for r in rows) and all(len(r['objects']) <= 2 for r in rows), rows)
o2 = RK.ObjectLog(os.path.join(tmp, 'never.jsonl')); o2.close()
ok('4 물체 목록: 한 번도 안 쓰면 파일을 안 만든다', not os.path.exists(os.path.join(tmp, 'never.jsonl')))

# 5 버튼 이탈
bl = RK.ButtonLog(names=['A', 'B', 'C'])
bl.begin_episode(1)
bl.add({'A': 1, 'B': 0}, ['A'])             # 같음
bl.add(['A', 'B'], ['A'], why='slow')        # B 빠짐
bl.add(0b001, 0b100, why='slow')             # A 빠지고 C 추가 (비트마스크)
bl.end_episode(1); bl.begin_episode(2); bl.add([], []); bl.end_episode(2)
sm = bl.summary()
ok('5 버튼 이탈: 4틱 중 2틱 이탈(0.5), A 빠짐 1·B 빠짐 1·C 추가 1, 이유 slow 2, 판별 비율', sm['ticks'] == 4 and sm['deviation_ticks'] == 2 and sm['deviation_rate'] == 0.5 and sm['per_button']['A']['dropped'] == 1 and sm['per_button']['B']['dropped'] == 1 and sm['per_button']['C']['added'] == 1 and sm['why'] == {'slow': 2} and [e['deviation_rate'] for e in sm['episodes']] == [0.6667, 0.0], sm)
try:
    RK.ButtonLog().add(1, 1); mask_err = False
except ValueError:
    mask_err = True
ok('5 이름 없이 비트마스크를 주면 오류', mask_err)

# 6 예제 실행기
demo = os.path.join(ROOT, 'examples/runkit/demo_runner.py')
run = lambda *args, cwd=tmp: subprocess.run([sys.executable, demo, *args], capture_output=True, text=True, cwd=cwd)
d1 = os.path.join(tmp, 'plain'); os.makedirs(d1)
r = run('--episodes', '20', '--seed', '3', cwd=d1); j = json.loads(r.stdout)
ok('6 예제 실행기 --episodes 20: 정확히 20판, 기록 옵션을 안 주면 파일 0개', r.returncode == 0 and j['episodes'] == 20 and j['written'] == {} and os.listdir(d1) == [], (r.stderr, j))
d2 = os.path.join(tmp, 'on'); os.makedirs(d2)
paths = {k: os.path.join(d2, k) for k in ('c.json', 'o.jsonl', 'b.json')}
r = run('--episodes', '20', '--seed', '3', '--log-confusion', paths['c.json'], '--log-objects', paths['o.jsonl'], '--log-buttons', paths['b.json'], '--log-objects-every', '5', cwd=d2); j2 = json.loads(r.stdout)
cj = json.load(open(paths['c.json'])); bj = json.load(open(paths['b.json']))
ok('6 기록 3종을 켜면 파일 3개: 같은 씨앗이면 판·틱 수가 같고(%d틱), 혼동표 n=틱 수, 버튼 이탈 틱 수=틱 수, 실행 결과(run)가 파일에 적힘' % j2['ticks'],
   j2['ticks'] == j['ticks'] and set(j2['written']) == {'confusion', 'buttons', 'objects'} and cj['summary']['tank']['n'] == j2['ticks'] and bj['summary']['ticks'] == j2['ticks'] and cj['run']['episodes_done'] == 20 and len(bj['summary']['episodes']) == 20, (j, j2))
r2 = run('--episodes', '20', '--seed', '3', '--log-confusion', os.path.join(d2, 'c2.json'), cwd=d2)
ok('6 같은 씨앗은 같은 혼동표(기록을 켜도 끄도 실행 결과가 안 바뀜)', json.load(open(os.path.join(d2, 'c2.json')))['summary'] == cj['summary'] and json.loads(r2.stdout)['ticks'] == j['ticks'])
r = run('--seconds', '0', cwd=d1)
ok('6 잘못된 예산은 오류 종료', r.returncode != 0)

# 10 판 시작 흔들기
off = RK.StartShake()
w = ('A',)
es = off.episode(5)
ok('10 안 켜면 아무것도 안 바꾼다: 시드는 default, 무동작 0, 보낼 버튼 = 원하는 버튼 그대로', not off.enabled and off.env_seed(3, default=99) == 99 and es.noop_ticks == 0 and all(es.filter(w) is w for _ in range(50)))
sh = RK.StartShake(noop_max=6, shake_seed=4)
cnt = {}
for sd in range(3000):
    k = sh.episode(sd).noop_ticks; cnt[k] = cnt.get(k, 0) + 1
ok('10 시작 무동작: 0..6 이 고르게 (각 %s)' % [cnt[k] for k in sorted(cnt)], sorted(cnt) == list(range(7)) and all(300 < v < 560 for v in cnt.values()), cnt)
st = RK.StartShake(sticky_p=0.25, shake_seed=1)
e = st.episode(1); prev, flips, held = None, 0, 0
for t in range(40000):
    want = 'A' if t % 2 else 'B'
    sent = e.filter(want)
    if prev is not None and want != prev:
        flips += 1; held += (sent == prev)
    prev = sent
ok('10 끈적 버튼: 원하는 버튼이 직전과 다를 때 직전 버튼을 유지한 비율 %.3f (p=0.25)' % (held / flips), abs(held / flips - 0.25) < 0.02, held / flips)
e0 = RK.StartShake(sticky_p=0.0).episode(1)
ok('10 sticky-p 0 이면 보낼 버튼 = 원하는 버튼', all(e0.filter(x) == x for x in 'ABABBA' * 50))
def trace(shake, sd, n=60):
    e = shake.episode(sd); return (e.noop_ticks, [e.filter(('A', 'B', 'C')[(i * 7 + sd) % 3], noop='-') for i in range(n)])
s1 = RK.StartShake(noop_max=5, sticky_p=0.3, shake_seed=8)
ref = trace(s1, 77)
for sd in range(200, 260): trace(s1, sd)           # 앞선 판이 많이 있어도
import time as _t; _t.sleep(0.05)                    # 시계가 흘러도
s1b = RK.StartShake(noop_max=5, sticky_p=0.3, shake_seed=8)
ok('10 박자 맞춤 약속: 같은 환경 시드 + 같은 shake-seed 면 앞선 판·시계·새 객체와 상관없이 무동작 틱 수와 보낸 버튼 열이 똑같다', trace(s1, 77) == ref and trace(s1b, 77) == ref)
ok('10 shake-seed 나 환경 시드가 다르면 달라진다', trace(RK.StartShake(noop_max=5, sticky_p=0.3, shake_seed=9), 77) != ref and trace(s1, 78) != ref)
e = RK.StartShake(noop_max=5, sticky_p=0.9, shake_seed=3).episode(11)
sent = [e.filter(i % 4, noop='-') for i in range(30)]
nz = e.noop_ticks
ok('10 무동작 구간은 noop 만 보내고(%d틱), 끝난 첫 틱은 원하는 버튼(되풀이할 직전 버튼이 없음)' % nz, all(x == '-' for x in sent[:nz]) and (nz >= 30 or sent[nz] == nz % 4), (nz, sent[:12]))
pool = RK.StartShake(seed_pool='4000-4009', shake_seed=5)
lap1 = [pool.env_seed(i) for i in range(1, 11)]; lap2 = [pool.env_seed(i) for i in range(11, 21)]
ok('10 시드 풀: 한 바퀴에 10개가 한 번씩, 다음 바퀴는 다른 순서, 같은 shake-seed 면 항상 같음, 다르면 다름', sorted(lap1) == list(range(4000, 4010)) == sorted(lap2) and lap1 != lap2 and lap1 == [RK.StartShake(seed_pool='4000-4009', shake_seed=5).env_seed(i) for i in range(1, 11)] and lap1 != [RK.StartShake(seed_pool='4000-4009', shake_seed=6).env_seed(i) for i in range(1, 11)], (lap1, lap2))
ok('10 --seed-seq 는 풀 순서대로 돌고 끝나면 처음부터', [RK.StartShake(seed_pool='3,7,9', seed_seq=True).env_seed(i) for i in range(1, 8)] == [3, 7, 9, 3, 7, 9, 3] and RK.parse_seed_pool('10-12,20') == [10, 11, 12, 20])
for bad in (dict(noop_max=-1), dict(sticky_p=1.0), dict(sticky_p=-0.1), dict(seed_pool='5-3'), dict(seed_pool='')):
    try:
        RK.StartShake(**bad); raised = False
    except ValueError:
        raised = True
    assert raised, bad
ok('10 잘못된 값(음수 무동작·sticky-p 1·거꾸로 시드 범위·빈 풀)은 오류', True)
a2 = ap.parse_args(['--start-noop', '4', '--sticky-p', '0.2', '--seed-pool', '1-5', '--shake-seed', '9'])
sa = RK.StartShake.from_args(a2)
ok('10 옵션 해석(--start-noop --sticky-p --seed-pool --shake-seed)과 안 주면 꺼짐', (sa.noop_max, sa.sticky_p, sa.pool, sa.shake_seed) == (4, 0.2, [1, 2, 3, 4, 5], 9) and not RK.StartShake.from_args(ap.parse_args([])).enabled)
dj = lambda *args: json.loads(subprocess.run([sys.executable, demo, *args], capture_output=True, text=True, cwd=tmp).stdout)
strip = lambda j: {k: v for k, v in j.items() if k != 'run'}
fl = ['--episodes', '8', '--seed', '3', '--start-noop', '6', '--sticky-p', '0.3', '--seed-pool', '10-30', '--shake-seed', '2']
r1, r2 = dj(*fl), dj(*fl, '--seconds', '1000')
ok('10 예제 실행기: 같은 옵션이면 같은 시드열·무동작·끈적 횟수(시간 상한을 줘도 같음), shake-seed 만 바꾸면 달라짐 (무동작 %s, 끈적 %d)' % (r1['noops'], r1['sticky_hits']),
   strip(r1) == strip(r2) and len(set(r1['seeds'])) == 8 and r1['sticky_hits'] > 0 and strip(dj(*fl[:-1], '3')) != strip(r1))
p0, p1 = dj('--episodes', '8', '--seed', '3'), dj('--episodes', '8', '--seed', '3', '--sticky-p', '0')
ok('10 옵션을 안 주면(또는 0 이면) 예제 실행기 결과가 그대로: 무동작 전부 0, 끈적 0', strip(p0) == strip(p1) and set(p0['noops']) == {0} and p0['sticky_hits'] == 0)
# 7 마리오 자료 모으기 --episodes (board 파이썬이 있을 때만)
bp = os.environ.get('HW_BOARD_PYTHON') or (open(os.path.expanduser('~/.config/hwblocks/board_python')).read().strip() if os.path.exists(os.path.expanduser('~/.config/hwblocks/board_python')) else '')
if bp and os.access(bp, os.X_OK) and os.environ.get('RUNKIT_MARIO', '1') == '1':
    env = dict(os.environ, OMP_NUM_THREADS='1')
    r = subprocess.run([bp, os.path.join(HERE, 'mario_judge_mid.py'), 'collect', '--seed', '1', '--episodes', '2'], capture_output=True, text=True, cwd=ROOT, env=env, timeout=170)
    ok('7 마리오 자료 모으기 --episodes 2: 시간 상한 없이 정확히 2판 (%s)' % r.stdout.strip().splitlines()[-1:], r.returncode == 0 and '판 2 ' in r.stdout, (r.stdout[-300:], r.stderr[-300:]))
else:
    print('건너뜀 7 마리오 자료 모으기(HW_BOARD_PYTHON 없음)')
print('표준 실행 옵션 검사 통과 %d건' % n_ok)
