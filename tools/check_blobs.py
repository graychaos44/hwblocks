#!/usr/bin/env python3
"""덩어리·추적 부품(py/hwblocks_blobs.py), GateBank(py/hwblocks_signal.py), runkit 판 번호·시드 묶음, algo_feedback convert 경고·겹침 검사. numpy 필요.
기준 = VOIDFALL circuit1 의 손코딩(참고 구현 의 Perception.blobs / Circuit.update_tracks): 아래 hand_* 가 그 줄을 그대로 옮긴 것이다.
  1 덩어리  2 추적  3 GateBank  4 runkit --ep-start / --seed-group  5 algo_feedback convert"""
import json, math, os, subprocess, sys, tempfile

sys.dont_write_bytecode = True
os.environ.setdefault('OMP_NUM_THREADS', '1')
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..')
sys.path.insert(0, os.path.join(ROOT, 'py'))
import numpy as np
import hwblocks_blobs as B
import hwblocks_signal as SIG
import hwblocks_runkit as RK

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


def raises(fn, exc=ValueError):
    try:
        fn()
    except exc:
        return True
    return False


# ------------------------------------------------------------------ 손코딩 기준(circuit.py 그대로)
H, W, CELL = 270, 480, 6


class HBlob:
    def __init__(self, x, y, w, h, mass): self.x, self.y, self.w, self.h, self.mass = x, y, w, h, mass


def hand_blobs(m, min_cell=4):
    cnt = m[:H // CELL * CELL, :W // CELL * CELL].reshape(H // CELL, CELL, W // CELL, CELL).sum(axis=(1, 3))
    act = cnt >= min_cell
    cells = [tuple(c) for c in np.argwhere(act)]
    seen = set(); out = []
    cs = set(cells)
    for c in cells:
        if c in seen: continue
        st = [c]; seen.add(c); comp = []
        while st:
            a, b = st.pop(); comp.append((a, b))
            for da in (-1, 0, 1):
                for db in (-1, 0, 1):
                    n = (a + da, b + db)
                    if n in cs and n not in seen: seen.add(n); st.append(n)
        ws = np.array([cnt[a, b] for a, b in comp], float); ys = np.array([(a + .5) * CELL for a, b in comp]); xs = np.array([(b + .5) * CELL for a, b in comp])
        out.append(HBlob(float((xs * ws).sum() / ws.sum()), float((ys * ws).sum() / ws.sum()), float(xs.max() - xs.min() + CELL), float(ys.max() - ys.min() + CELL), float(ws.sum())))
    return out


class HTrack:
    def __init__(self, i, b, gate): self.id, self.x, self.y, self.vx, self.vy, self.age, self.miss, self.gate, self.on, self.blob = i, b.x, b.y, 0.0, 0.0, 1, 0, gate, 0, b


class HandTracker:
    def __init__(self, max_match=26.0, gate_factory=None):
        self.tracks, self.nid, self.max_match, self.gf = [], 0, max_match, gate_factory

    def update_tracks(self, blobs):
        newt = []
        pairs = []
        for ti, t in enumerate(self.tracks):
            for bi, b in enumerate(blobs):
                d = math.hypot(b.x - t.x - t.vx, b.y - t.y - t.vy)
                if d <= self.max_match: pairs.append((d, ti, bi))
        pairs.sort(); ut = set(); ub = set()
        for d, ti, bi in pairs:
            if ti in ut or bi in ub: continue
            ut.add(ti); ub.add(bi); t = self.tracks[ti]; b = blobs[bi]
            t.vx = 0.5 * t.vx + 0.5 * (b.x - t.x); t.vy = 0.5 * t.vy + 0.5 * (b.y - t.y)
            t.x, t.y, t.blob = b.x, b.y, b; t.age += 1; t.miss = 0
            t.on = t.gate.step(1) if t.gate is not None else 1
            newt.append(t)
        for ti, t in enumerate(self.tracks):
            if ti in ut: continue
            t.miss += 1
            if t.gate is not None: t.on = t.gate.step(0)
            if t.miss <= 2: newt.append(t)
        for bi, b in enumerate(blobs):
            if bi in ub: continue
            g = self.gf() if self.gf else None
            t = HTrack(self.nid, b, g); self.nid += 1
            t.on = t.gate.step(1) if t.gate is not None else 1
            newt.append(t)
        self.tracks = newt


# ------------------------------------------------------------------ 합성 장면: 움직이는 네모 + 깜빡이는 헛 물체 + 잡음
def scene(seed, ticks=120, n_obj=6):
    rng = np.random.RandomState(seed)
    objs = []
    for k in range(n_obj):
        objs.append(dict(x=rng.uniform(40, 440), y=rng.uniform(70, 250), vx=rng.uniform(-4, 4), vy=rng.uniform(-4, 4), w=int(rng.randint(5, 20)), h=int(rng.randint(5, 20)), blink=(k % 3 == 2), born=int(rng.randint(0, 30)), die=int(rng.randint(70, 140))))
    frames = []
    for t in range(ticks):
        m = np.zeros((H, W), bool)
        for o in objs:
            o['x'] += o['vx']; o['y'] += o['vy']
            if not 20 < o['x'] < 460: o['vx'] = -o['vx']
            if not 20 < o['y'] < 250: o['vy'] = -o['vy']
            if t < o['born'] or t > o['die']: continue
            if o['blink'] and rng.rand() < 0.4: continue         # 깜빡임: 40% 틱에 사라짐
            x0, y0 = int(o['x']), int(o['y'])
            m[y0:y0 + o['h'], x0:x0 + o['w']] = True
        m |= rng.rand(H, W) < 0.003                                  # 흩어진 잡음(칸 하나 최소 질량 4 미만이라 대부분 걸러짐)
        frames.append(m)
    return frames


def same_blobs(a, b):
    ka = sorted((round(p.x, 6), round(p.y, 6), round(p.w, 6), round(p.h, 6), p.mass) for p in a)
    kb = sorted((round(p.x, 6), round(p.y, 6), round(p.w, 6), round(p.h, 6), p.mass) for p in b)
    return ka == kb


# 1 덩어리
bl = B.Blobs(cell=6, min_mass=4)
n_frames = n_blobs = 0; bad = None
frames = {s: scene(s) for s in (1, 2, 3)}
for s, fr in frames.items():
    for t, m in enumerate(fr):
        a, b = bl.find(m), hand_blobs(m.astype(int))
        n_frames += 1; n_blobs += len(b)
        if not same_blobs(a, b) or [p.mass for p in a] != [p.mass for p in b]:
            bad = (s, t); break
    if bad: break
ok('1 덩어리: 손코딩과 같은 마스크에서 같은 덩어리(중심·크기·질량, 순서까지) %d 장면 틱 %d 덩어리' % (n_frames, n_blobs), bad is None and n_blobs > 300, bad)
m = np.zeros((H, W), bool); m[12:18, 6:12] = True; m[12:18, 12:18] = True        # 이웃한 칸 둘(칸 6 기준 열 1·2)
m2 = np.zeros((H, W), bool); m2[12:18, 6:12] = True; m2[12:18, 18:24] = True     # 한 칸 비우고 둘(열 1·3)
ok('1 합치기 거리: 칸 거리 1 은 8방향 이웃만(가까운 둘은 하나, 칸 한 줄 비운 둘은 둘), 2 면 한 줄 비운 둘도 합침',
   len(bl.find(m)) == 1 and len(bl.find(m2)) == 2 and len(B.Blobs(merge_dist=2).find(m2)) == 1)
b0 = bl.find(m)[0]
ok('1 상자·질량·칸 수: 켠 칸의 바깥 테두리와 켜진 픽셀 수 합', b0.box == (6.0, 12.0, 18.0, 18.0) and b0.mass == 72 and (b0.w, b0.h) == (12.0, 6.0) and b0.cells == 2 and (b0.x, b0.y) == (12.0, 15.0), (b0.box, b0.mass, b0.cells, b0.x, b0.y))
ex = np.zeros((H, W), bool); ex[:, :20] = True
mm = np.zeros((H, W), bool); mm[30:40, 5:15] = True; mm[30:40, 100:110] = True
ok('1 가리기(exclude): 가린 칸의 픽셀은 0 으로 본다(HUD·자기 몸)', len(bl.find(mm)) == 2 and len(bl.find(mm, exclude=ex)) == 1)
sm = np.zeros((H, W), bool); sm[50, 50] = sm[50, 51] = True; sm[80:90, 80:90] = True
ok('1 최소 질량: 칸 안 켜진 픽셀이 min_mass 미만이면 안 켠 칸, min_blob_mass 미만 덩어리는 버림', len(B.Blobs(min_mass=4).find(sm)) == 1 and len(B.Blobs(min_mass=2).find(sm)) == 2 and len(B.Blobs(min_mass=2, min_blob_mass=50).find(sm)) == 1)
ok('1 가장자리 나머지 픽셀은 버림(손코딩과 같음), 빈 마스크는 빈 목록, 칸보다 작은 마스크도 오류 없음', len(bl.find(np.zeros((H, W), bool))) == 0 and bl.find(np.ones((3, 3), bool)) == [] and len(B.Blobs(cell=4, min_mass=4).find(np.ones((9, 9), bool))) == 1)
ok('1 잘못된 값(칸 0·최소 질량 0·합치기 0·3차원 마스크·가리기 모양 다름)은 오류',
   all(raises(f) for f in (lambda: B.Blobs(cell=0), lambda: B.Blobs(min_mass=0), lambda: B.Blobs(merge_dist=0), lambda: bl.find(np.zeros((2, 3, 4))), lambda: bl.find(np.zeros((12, 12)), exclude=np.zeros((6, 6))))))

# 2 추적
nsame = 0; bad = None
for s, fr in frames.items():
    tr, ht = B.Tracker(), HandTracker()
    for t, m in enumerate(fr):
        a = tr.update(bl.find(m)); ht.update_tracks(hand_blobs(m.astype(int)))
        ka = [(p.id, round(p.x, 6), round(p.y, 6), round(p.vx, 6), round(p.vy, 6), p.age, p.miss) for p in a]
        kb = [(p.id, round(p.x, 6), round(p.y, 6), round(p.vx, 6), round(p.vy, 6), p.age, p.miss) for p in ht.tracks]
        nsame += len(ka)
        if ka != kb:
            bad = (s, t, ka[:3], kb[:3]); break
    if bad: break
ok('2 추적(가까운 중심): 손코딩 추적기와 틱마다 번호·위치·속도·나이·놓침 수가 순서까지 같다 (트랙 %d 줄, 깜빡임·태어남·사라짐 포함)' % nsame, bad is None and nsame > 500, bad)
ids = {p.id for p in B.Tracker().tracks}
tr = B.Tracker(); a1 = tr.update([B.Blob(100, 100, 12, 12, 30)]); a2 = tr.update([B.Blob(106, 100, 12, 12, 30)]); a3 = tr.update([B.Blob(112, 100, 12, 12, 30)])
ok('2 속도 추정: 틱마다 +6 이동이면 속도가 6 으로 수렴(절반씩 섞기), 번호 유지', a1[0].id == a2[0].id == a3[0].id == 0 and abs(a3[0].vx - 4.5) < 1e-9 and a3[0].vy == 0)
tr = B.Tracker(drop_after=3); tr.update([B.Blob(50, 50, 10, 10, 20)])
r1 = [p.miss for p in tr.update([])]; r2 = [p.miss for p in tr.update([])]; r3 = tr.update([B.Blob(50, 50, 10, 10, 20)])
tr2 = B.Tracker(drop_after=3); tr2.update([B.Blob(50, 50, 10, 10, 20)]); tr2.update([]); tr2.update([]); tr2.update([])
tr3 = B.Tracker(drop_after=3); tr3.update([B.Blob(50, 50, 10, 10, 20)]); tr3.update([]); tr3.update([]); tr3.update([]); r4 = tr3.update([B.Blob(50, 50, 10, 10, 20)])
ok('2 놓침: 두 번 쉬어도 살아 있고(miss 1, 2) 돌아오면 같은 번호·miss 0, 세 번째에서 삭제, 삭제 뒤 다시 보이면 새 번호', r1 == [1] and r2 == [2] and r3[0].id == 0 and r3[0].miss == 0 and tr2.tracks == [] and r4[0].id == 1)
tr = B.Tracker(max_dist=10); tr.update([B.Blob(50, 50, 10, 10, 20)]); far = tr.update([B.Blob(80, 50, 10, 10, 20)])
ok('2 최대 이동 거리 밖이면 새 번호(기존 트랙은 놓침 1)', sorted((p.id, p.miss) for p in far) == [(0, 1), (1, 0)])
tr = B.Tracker(); tr.update([B.Blob(50, 50, 10, 10, 20), B.Blob(70, 50, 10, 10, 20)])
sw = tr.update([B.Blob(52, 50, 10, 10, 20), B.Blob(72, 50, 10, 10, 20)])
ok('2 두 물체가 나란히 움직일 때 번호가 안 섞임(가까운 순 탐욕, 한 덩어리는 한 트랙에만)', sorted((p.id, round(p.x)) for p in sw) == [(0, 52), (1, 72)])
# IoU 모드
ti = B.Tracker(match='iou', min_iou=0.2)
bx = lambda x, y: B.Blob(x, y, 20, 20, 100, box=(x - 10, y - 10, x + 10, y + 10))
ti.update([bx(100, 100)]); a = ti.update([bx(105, 100)]); far = ti.update([bx(160, 100)])
ok('2 IoU 모드: 겹치면 같은 번호, 안 겹치면(IoU 0) 새 번호 — 거리 한도와 무관', a[0].id == 0 and sorted((p.id, p.miss) for p in far) == [(0, 1), (1, 0)])
tc, tq = B.Tracker(match='center'), B.Tracker(match='iou', min_iou=0.05)
nm = 0; bad = None
for t, m in enumerate(frames[1]):
    bs = bl.find(m); ra, rb = tc.update(bs), tq.update(bs)
    nm += len(ra)
    if not ra or not rb: continue
ok('2 IoU 모드도 같은 장면 전체를 오류 없이 돈다(트랙 %d 줄)' % nm, nm > 300)
tn = B.Tracker(predict=False); tn.update([B.Blob(0, 0, 4, 4, 5)]); tn.update([B.Blob(10, 0, 4, 4, 5)]); tn.update([B.Blob(20, 0, 4, 4, 5)])
ok('2 reset: 번호와 트랙을 비운다', tn.next_id == 1 and (tn.reset() or True) and tn.next_id == 0 and tn.tracks == [])
ok('2 잘못된 값(매칭 이름·삭제 0·smooth 범위·거리 0)은 오류', all(raises(f) for f in (lambda: B.Tracker(match='x'), lambda: B.Tracker(drop_after=0), lambda: B.Tracker(smooth=1.5), lambda: B.Tracker(max_dist=0))))

# 3 GateBank
for kw in (dict(n_on=2, m_off=2), dict(n_on=3, m_off=1)):
    nsame = 0; bad = None
    for s, fr in frames.items():
        tr = B.Tracker(); bank = SIG.GateBank(drop_after=3, **kw)
        ht = HandTracker(gate_factory=lambda: SIG.SignalGate(**kw))
        for t, m in enumerate(fr):
            tracks = tr.update(bl.find(m)); ht.update_tracks(hand_blobs(m.astype(int)))
            on = bank.step([p.id for p in tracks if p.miss == 0])
            hon = {p.id: p.on for p in ht.tracks}
            nsame += len(hon)
            if on != hon or len(bank) != len(ht.tracks):
                bad = (s, t, on, hon); break
        if bad: break
    ok('3 GateBank + Tracker: 번호마다 SignalGate 를 손으로 들던 것과 틱마다 켜짐이 같다, 트랙이 사라질 때 문도 같이 사라진다 (%s, 트랙 %d 줄)' % (kw, nsame), bad is None and nsame > 500, bad)
g = SIG.GateBank(drop_after=2, n_on=1, m_off=1)
r0 = g.step(['a', 'b']); r1 = g.step(['a']); r2 = g.step(['a']); r3 = g.step([])
ok('3 안 보인 번호는 센 신호 0 을 먹고 drop_after 번째에서 지워진다(b: 1틱 쉬고 2틱째 삭제), 있는 번호는 그대로', r0 == {'a': 1, 'b': 1} and r1 == {'a': 1, 'b': 0} and r2 == {'a': 1} and 'b' not in g and 'a' in g and r3 == {'a': 0} and g.dropped == 1)
g = SIG.GateBank(drop_after=3, n_on=2)
a = g.step({'x': 1}); b = g.step({'x': 0}); c = g.step({'x': 1}); d = g.step({'x': 1})
ref = SIG.SignalGate(n_on=2); rr = [ref.step(v) for v in (1, 0, 1, 1)]
ok('3 사전으로 센 신호 값을 줄 수 있고(0 = 보이지만 조건 불만족) 단독 SignalGate 와 같은 결과 %s' % rr, [a['x'], b['x'], c['x'], d['x']] == rr and g.on('x') == rr[-1] and g.on('none') == 0)
g = SIG.GateBank(drop_after=5, n_on=1, m_off=3, hold=True)
w1 = g.step({'a': 1}, weak={'a': 1}); w2 = g.step({'a': 0}, weak={'a': 1}); w3 = g.step({'a': 0}, weak={'a': 0})
ok('3 hold + 약한 신호 사전도 SignalGate 와 같은 뜻', (w1['a'], w2['a'], w3['a']) == (1, 1, 1))
g = SIG.GateBank(drop_after=3); g.step(['p']); g.drop('p'); g.step(['q']); g.reset()
ok('3 drop·reset·ids', len(g) == 0 and g.ids() == [] and g.dropped == 0)
ok('3 잘못된 값(삭제 0, 문 칸 범위 밖, 모르는 칸)은 만들 때 바로 오류', raises(lambda: SIG.GateBank(drop_after=0)) and raises(lambda: SIG.GateBank(n_on=0)) and raises(lambda: SIG.GateBank(bogus=1), TypeError))
g = SIG.SignalGate(n_on=2, m_off=1)
ok('3 기존 SignalGate 는 그대로(표시 칸·단계 결과)', [g.step(s) for s in (1, 1, 0, 1)] == [0, 1, 0, 0])

# 4 runkit
class Clock:
    def __init__(self): self.t = 0.0
    def __call__(self): return self.t


seen_eps = []
res, rep = RK.run_episodes(RK.RunBudget(episodes=3, clock=Clock()), RK.Recorders(), lambda ep, rec: (seen_eps.append(ep), {})[1], ep_start=21)
ok('4 --ep-start: 3 판이면 21,22,23 번(판 수는 그대로 3)', seen_eps == [21, 22, 23] and rep['episodes_done'] == 3 and rep['complete'])
seen_eps = []
RK.run_episodes(RK.RunBudget(episodes=2, clock=Clock()), RK.Recorders(), lambda ep, rec: (seen_eps.append(ep), {})[1])
ok('4 기본값이면 예전처럼 1 번부터', seen_eps == [1, 2])
ok('4 ep_start 잘못된 값(음수·소수)은 오류', raises(lambda: RK.run_episodes(RK.RunBudget(episodes=1), RK.Recorders(), lambda e, r: {}, ep_start=-1)) and raises(lambda: RK.run_episodes(RK.RunBudget(episodes=1), RK.Recorders(), lambda e, r: {}, ep_start=1.5)))
import argparse
ap = argparse.ArgumentParser(); RK.add_run_args(ap)
ok('4 옵션 해석: --ep-start 기본 1, --seed-group 기본 꺼짐', RK.ep_start_from_args(ap.parse_args([])) == 1 and RK.ep_start_from_args(ap.parse_args(['--ep-start', '40'])) == 40 and not RK.StartShake.from_args(ap.parse_args([])).enabled and RK.StartShake.from_args(ap.parse_args(['--seed-group', '2'])).seed_group == 2)
sh = RK.StartShake(seed_group=3)
ok('4 --seed-group G: 시드 = G*100000 + 판 번호(연습 0 / 시험 1 이 겹치지 않음)', sh.enabled and sh.env_seed(7) == 300007 and RK.StartShake(seed_group=0).env_seed(7) == 7 and RK.group_seed(1, 99999) == 199999 and RK.group_seed(0, 99999) != RK.group_seed(1, 0))
ok('4 시드 묶음 오류: 판 번호 100000 이상(다음 묶음과 겹침)·음수 묶음·풀과 같이 쓰기', raises(lambda: RK.group_seed(0, 100000)) and raises(lambda: RK.StartShake(seed_group=-1)) and raises(lambda: RK.StartShake(seed_group=1, seed_pool='1-5')))
ok('4 --seed-group 을 안 주면 시드 풀 동작은 그대로(env_seed 풀·기본값)', RK.StartShake(seed_pool='3,7,9', seed_seq=True).env_seed(2) == 7 and RK.StartShake().env_seed(5, default=42) == 42)
tmp = tempfile.mkdtemp(prefix='blobs-')
demo = os.path.join(ROOT, 'examples', 'runkit', 'demo_runner.py')
dj = lambda *args: json.loads(subprocess.run([sys.executable, demo, *args], capture_output=True, text=True, cwd=tmp).stdout)
d0 = dj('--episodes', '3', '--seed', '2')
d1 = dj('--episodes', '3', '--seed', '2', '--ep-start', '11', '--seed-group', '4')
ok('4 예제 실행기: 기본은 판 1..3 / --ep-start 11 --seed-group 4 면 판 11..13, 시드 400011..400013', d0['eps'] == [1, 2, 3] and d1['eps'] == [11, 12, 13] and d1['seeds'] == [400011, 400012, 400013], (d0, d1))
o_def, o_new = os.path.join(tmp, 'd.jsonl'), os.path.join(tmp, 'n.jsonl')
dj('--episodes', '2', '--log-objects', o_def); dj('--episodes', '2', '--log-objects', o_new, '--ep-start', '5', '--seed-group', '1')
ld = [json.loads(l) for l in open(o_def)]; ln = [json.loads(l) for l in open(o_new)]
ok('4 물체 기록: ep 에 판 번호 시작값이 반영되고 시드가 같이 남는다 (%d 줄)' % len(ln), {r['ep'] for r in ln} == {5, 6} and {r['seed'] for r in ln} == {100005, 100006} and {r['ep'] for r in ld} == {1, 2})
# 직접 ObjectLog: 시드를 안 알리면 줄 모양이 예전과 같다
o_old = os.path.join(tmp, 'old.jsonl'); r = RK.Recorders(objects_path=o_old); r.begin_episode(1); r.object_tick(0, [{'a': 1}]); r.close()
ok('4 시드를 안 알리면 물체 기록 줄은 예전과 바이트까지 같다', open(o_old).read() == '{"ep": 1, "t": 0, "objects": [{"a": 1}]}\n')

# 5 algo_feedback convert
tool = os.path.join(HERE, 'algo_feedback.py')


_n = [0]


def conv(objf, shape, extra=()):
    _n[0] += 1
    out = os.path.join(tmp, 'out%d.jsonl' % _n[0])
    p = subprocess.run([sys.executable, tool, 'convert', '--objects', objf, '--shape', shape, '--out', out, *extra], capture_output=True, text=True)
    return p, out


def write(path, rows):
    with open(path, 'w') as f:
        for r in rows: f.write(json.dumps(r) + '\n')


def mk(ep, ticks, seed=None, with_id=True):
    rows = []
    for t in range(ticks):
        objs = [{'label': 1, 'x': t, 'y': 0, 'w': 4, 'h': 4, **({'id': 'a'} if with_id else {})}, {'label': 1, 'x': 50, 'y': t, 'w': 4, 'h': 4}]   # 둘째 상자는 번호 없음(탄환)
        row = {'ep': ep, 't': t, 'objects': objs}
        if seed is not None: row['seed'] = seed
        rows.append(row)
    return rows


f1 = os.path.join(tmp, 'noid.jsonl'); write(f1, mk(1, 5) + mk(2, 5))
p, out = conv(f1, 'track_life')
j = json.loads(p.stdout)
ok('5 번호 없는 상자 수 경고 한 줄(표준 오류) + 결과에도 수 (20개 중 10개)', p.returncode == 0 and p.stderr.count('경고') == 1 and '10개 / 전체 20개' in p.stderr and j['no_id_boxes'] == 10 and j['boxes'] == 20, (p.stderr, p.stdout))
f2 = os.path.join(tmp, 'allid.jsonl'); write(f2, [{'ep': 1, 't': t, 'objects': [{'label': 1, 'id': 'a', 'x': t, 'y': 0, 'w': 4, 'h': 4}]} for t in range(4)])
p, out = conv(f2, 'track_life')
ok('5 모두 번호가 있으면 경고 없음', p.returncode == 0 and '경고' not in p.stderr and json.loads(p.stdout)['no_id_boxes'] == 0)
f3 = os.path.join(tmp, 'nullid.jsonl'); write(f3, [{'ep': 1, 't': t, 'objects': [{'label': 1, 'id': None, 'x': t, 'y': 0, 'w': 4, 'h': 4}]} for t in range(3)])
p, out = conv(f3, 'track_life')
ok('5 번호 칸이 있어도 값이 전부 None 이면 오류(정답 번호가 없는 것)', p.returncode != 0 and '아이디 칸' in p.stderr + p.stdout)
f4 = os.path.join(tmp, 'collide.jsonl'); write(f4, mk(1, 4, seed=100001) + mk(1, 4, seed=200001))
p, out = conv(f4, 'persist')
ok('5 같은 판 번호가 다른 시드로 겹치면 오류로 멈춤(출력 파일을 안 만듦)', p.returncode != 0 and '다른 시드' in p.stderr + p.stdout and '--ep-start' in p.stderr + p.stdout and not os.path.exists(out))
f5 = os.path.join(tmp, 'collide2.jsonl'); write(f5, mk(1, 4) + mk(1, 4))
p, out = conv(f5, 'persist')
ok('5 시드가 안 적혀 있어도 같은 판의 틱이 되풀이되면(이어 붙인 기록) 오류', p.returncode != 0 and '되돌아가거나 되풀이' in p.stderr + p.stdout)
f6 = os.path.join(tmp, 'okseed.jsonl'); write(f6, mk(1, 4, seed=100001) + mk(2, 4, seed=100002))
p, out = conv(f6, 'persist')
rows = [json.loads(l) for l in open(out)] if p.returncode == 0 else []
ok('5 판 번호가 다르면(--ep-start 로 나눈 기록) 정상 변환, 시드가 문제 줄에 같이 남는다', p.returncode == 0 and [r['seed'] for r in rows] == [100001, 100002] and [r['ep'] for r in rows] == [1, 2], p.stderr)
f7 = os.path.join(tmp, 'noseed.jsonl'); write(f7, mk(1, 4) + mk(2, 4))
p, out = conv(f7, 'persist')
rows = [json.loads(l) for l in open(out)]
ok('5 시드가 없는 예전 기록은 그대로 변환되고 문제 줄에 seed 칸이 안 생긴다', p.returncode == 0 and all('seed' not in r for r in rows))
print('덩어리·추적·GateBank·판 번호 검사 통과 %d건' % n_ok)
