#!/usr/bin/env python3
"""보정층(py/hwblocks_residual.py) 검사. 바뀐 부분만 본다. numpy 가 있는 파이썬(HW_PYTHON)으로 돈다.
  1 마지막 층 0 시작: 보정 출력이 정확히 0 이고 최종 선택이 회로와 같다(무작위 2000틱)  2 버튼 종류마다 얹는 점수가 따로 먹는다
  3 탐험(표본 뽑기)과 최종 선택 분리: 점수·온도  4 기울기 = 수치 미분  5 배움: 회로가 틀리는 상황을 배워 고침
  6 이탈 상한 투영(상한 안으로, 0 이면 회로와 같음)  7 Adam 첫 걸음 튐을 워밍업이 줄임  8 저장·이어 학습(끊어 이어도 한 번에 한 것과 비트 같음, 구성 다르면 오류, 임시 파일 안 남음)
  9 여러 프로세스 모양: 낡은 사본이 갱신해도 파일의 걸음 수 위에 이어짐"""
import os, sys, tempfile
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'py'))
import hwblocks_residual as RL

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


HEADS = [RL.Head('dir', 5, 4.5), RL.Head('jump', 2, 3.5), RL.Head('bomb', 2, 3.5)]
rng = np.random.default_rng(3)
N_IN = 12
# 1 0 시작
L = RL.ResidualLayer(N_IN, HEADS)
X = rng.normal(size=(2000, N_IN)).astype(np.float32); B = np.stack([rng.integers(0, h.n, 2000) for h in HEADS], 1)
same = all(L.act(X[i], B[i])[0] == tuple(B[i]) and not L.scores(X[i]).any() for i in range(2000))
ok('1 마지막 층 0 시작: 보정 출력 전부 정확히 0.0, 최종 선택 = 회로 선택 (2000틱, 이탈 %.3f)' % L.deviation(X, B), same and L.deviation(X, B) == 0.0)
for bad in (dict(base_final=0), dict(base_final=-1)):
    try:
        RL.Head('h', 2, **bad); raised = False
    except ValueError:
        raised = True
    assert raised
ok('1 얹는 점수가 0 이하면 오류(동점으로 회로 보장이 깨지므로)', True)
# 2 버튼 종류마다 점수
L2 = RL.ResidualLayer(N_IN, [RL.Head('a', 3, 1.0), RL.Head('b', 3, 6.0)])
L2.W['b2'][:] = 0; L2.W['b2'][0] = 3.0; L2.W['b2'][3] = 3.0     # 두 헤드 모두 칸 0 에 +3
x0 = np.zeros(N_IN, np.float32)
a, _ = L2.act(x0, (1, 1))
ok('2 헤드마다 회로 칸 점수가 따로: 점수 1 인 헤드는 보정 +3 에 뒤집히고(1->0), 점수 6 인 헤드는 회로를 지킴(1 유지) %s' % (a,), a == (0, 1))
# 3 탐험과 최종 분리
def explore_dev(h_exp, temp, n=4000):
    l = RL.ResidualLayer(N_IN, [RL.Head('a', 4, 4.0, h_exp)], temp_explore=temp, rng_seed=1)
    d = 0
    for _ in range(n):
        d += l.act(x0, (2,), explore=True)[0][0] != 2
    return d / n, l.deviation(np.zeros((10, N_IN)), np.full((10, 1), 2))
hi, f1 = explore_dev(1.0, 1.0); lo, f2 = explore_dev(8.0, 1.0); hot, _ = explore_dev(8.0, 4.0)
ok('3 탐험 이탈은 탐험 점수·온도로 따로 조절, 최종 이탈은 0 으로 그대로 (탐험 점수 1: %.2f, 8: %.3f, 8 에 온도 4: %.2f)' % (hi, lo, hot), hi > 0.5 and lo < 0.02 and hot > lo * 5 and f1 == 0.0 and f2 == 0.0)
# 4 기울기
Lg = RL.ResidualLayer(6, [RL.Head('a', 3, 2.0, 1.5), RL.Head('b', 2, 2.0)], hidden=5, temp_explore=1.7, penalty=0.01, seed=5)
for k in ('W2', 'b2'): Lg.W[k] = (np.random.default_rng(1).normal(size=Lg.W[k].shape) * 0.4).astype(np.float32)
Xg = np.random.default_rng(2).normal(size=(9, 6)); Bg = np.stack([np.random.default_rng(3).integers(0, 3, 9), np.random.default_rng(4).integers(0, 2, 9)], 1)
Ag = np.stack([np.random.default_rng(5).integers(0, 3, 9), np.random.default_rng(6).integers(0, 2, 9)], 1); Gg = np.random.default_rng(7).normal(size=9)
advf = np.random.default_rng(8).normal(size=9)
_, gr = Lg.loss_and_grad(Xg, Bg, Ag, Gg, adv=advf)
worst = 0.0
for k in Lg.W:
    flat = Lg.W[k].reshape(-1)
    for j in np.random.default_rng(9).choice(flat.size, min(6, flat.size), replace=False):
        old = flat[j]
        flat[j] = old + 1e-3; lp, _ = Lg.loss_and_grad(Xg, Bg, Ag, Gg, adv=advf)
        flat[j] = old - 1e-3; lm, _ = Lg.loss_and_grad(Xg, Bg, Ag, Gg, adv=advf)
        flat[j] = old
        num = (lp - lm) / 2e-3; ana = gr[k].reshape(-1)[j]
        worst = max(worst, abs(num - ana) / (abs(num) + abs(ana) + 1e-3))
ok('4 해석 기울기 = 수치 미분 (가중치 24곳 최대 상대 차 %.1e; float32 가중치 반올림 몫)' % worst, worst < 2e-2, worst)
# 5 배움 (상황 4 가지, 회로는 상황 2·3 에서 틀린 칸을 고름)
def run_learning(dev_cap=None, episodes=120, warmup=5, seed=0):
    lay = RL.ResidualLayer(8, [RL.Head('a', 3, 1.2)], hidden=16, lr=0.05, gamma=0.0, dev_cap=dev_cap, warmup=warmup, rng_seed=seed, nstep=3)   # 장난감은 틱이 서로 독립이라 gamma=0
    rr = np.random.default_rng(seed); right = [0, 1, 2, 1]; circuit = [0, 1, 0, 0]   # 상황 2·3 에서 회로가 틀림
    rets, devs = [], []
    for ep in range(episodes):
        s = rr.integers(0, 4, 64); Xe = np.zeros((64, 8), np.float32); Xe[np.arange(64), s] = 1.0
        Be = np.array([[circuit[v]] for v in s]); Ae = np.zeros((64, 1), int)
        for i in range(64): Ae[i, 0] = lay.act(Xe[i], Be[i], explore=True)[0][0]
        Re = np.array([1.0 if Ae[i, 0] == right[s[i]] else 0.0 for i in range(64)])
        rep = lay.update(Xe, Be, Ae, Re); rets.append(Re.mean()); devs.append(rep.get('dev', 0))
    return lay, rets, devs, right, circuit
lay, rets, devs, right, circuit = run_learning()
Xs = np.eye(4, 8, dtype=np.float32); final = [lay.act(Xs[s], [circuit[s]])[0][0] for s in range(4)]
ok('5 배움: 첫 3판 평균 보상 %.2f -> 마지막 20판 %.2f, 최종 선택이 정답 %s (회로는 0,1,0,0)' % (np.mean(rets[:3]), np.mean(rets[-20:]), final), np.mean(rets[-20:]) > np.mean(rets[:3]) + 0.3 and final == right, (np.mean(rets[:3]), np.mean(rets[-20:]), final))
# 6 이탈 상한
lay6, rets6, devs6, _, _ = run_learning(dev_cap=0.3)
ok('6 이탈 상한 0.3: 매 갱신 뒤 이탈이 상한 이하(최대 %.3f)이고 곱하기 투영이 일어남(%d번)' % (max(devs6), lay6.scale_n), max(devs6) <= 0.3 + 1e-9 and lay6.scale_n >= 1)
big = RL.ResidualLayer(N_IN, HEADS, dev_cap=0.0)
big.W['W2'][:] = np.random.default_rng(1).normal(size=big.W['W2'].shape) * 3; big.W['b2'][:] = 2.0
rep = big.update(np.repeat(X[:40], 1, 0), B[:40], B[:40], np.ones(40))
ok('6 상한 0 이면 투영 뒤 최종 선택이 회로와 같다(이탈 %.3f, 곱한 크기 %.2e)' % (rep['dev'], rep['scale']), rep['dev'] == 0.0 and rep['scale'] < 1.0)
# 7 Adam 첫 걸음
def first_move(warmup):
    l = RL.ResidualLayer(8, [RL.Head('a', 3, 1.2)], hidden=16, lr=0.1, warmup=warmup)
    w0 = {k: v.copy() for k, v in l.W.items()}
    rr = np.random.default_rng(0); Xe = rr.normal(size=(64, 8)).astype(np.float32); Be = rr.integers(0, 3, (64, 1)); Ae = rr.integers(0, 3, (64, 1)); Re = rr.normal(size=64)
    l.update(Xe, Be, Ae, Re)
    return float(np.sqrt(sum(((l.W[k] - w0[k]) ** 2).sum() for k in w0)))
m0, m5 = first_move(0), first_move(5)
ok('7 Adam 첫 걸음: 워밍업 없으면 학습률만큼 튀고(움직임 %.3f), 워밍업 5 면 줄어든다(%.3f)' % (m0, m5), m5 < 0.5 * m0, (m0, m5))
# 8 저장·이어 학습
tmp = tempfile.mkdtemp(prefix='resid-')
def data(i):
    rr = np.random.default_rng(100 + i); Xe = rr.normal(size=(40, N_IN)).astype(np.float32); Be = np.stack([rr.integers(0, h.n, 40) for h in HEADS], 1)
    Ae = np.stack([rr.integers(0, h.n, 40) for h in HEADS], 1); return Xe, Be, Ae, rr.normal(size=40)
pa = os.path.join(tmp, 'a.npz'); pb = os.path.join(tmp, 'b.npz')
la = RL.ResidualLayer.load_or_init(pa, N_IN, HEADS, dev_cap=0.5, dev_band=(0.02, 0.2))
for i in range(10): la.update(*data(i))
lb = RL.ResidualLayer.load_or_init(pb, N_IN, HEADS, dev_cap=0.5, dev_band=(0.02, 0.2))
for i in range(5): lb.update(*data(i))
del lb
lb2 = RL.ResidualLayer.load_or_init(pb, N_IN, HEADS, dev_cap=0.5, dev_band=(0.02, 0.2))
for i in range(5, 10): lb2.update(*data(i))
eq = all(np.array_equal(la.W[k], lb2.W[k]) and np.array_equal(la.M[k], lb2.M[k]) for k in la.W) and la.adam_t == lb2.adam_t == 30 and la.lr == lb2.lr
ok('8 5판 학습 -> 저장 -> 다시 열어 5판 = 한 번에 10판과 가중치·Adam 기억·걸음 수·학습률이 비트까지 같다', eq)
try:
    RL.ResidualLayer.load_or_init(pa, N_IN, [RL.Head('dir', 5), RL.Head('jump', 3)]); mism = False
except ValueError:
    mism = True
ok('8 헤드 구성이 다르면 오류, 임시 파일(.tmp)이 안 남음', mism and not [f for f in os.listdir(tmp) if '.tmp' in f], os.listdir(tmp))
# 9 낡은 사본
s1 = RL.ResidualLayer.load_or_init(os.path.join(tmp, 'c.npz'), N_IN, HEADS); s2 = RL.ResidualLayer.load_or_init(os.path.join(tmp, 'c.npz'), N_IN, HEADS)
s1.update(*data(0)); r2 = s2.update(*data(1))
ok('9 낡은 사본(다른 프로세스)이 갱신해도 파일의 걸음 수 위에 이어진다 (갱신 %d번, Adam %d걸음)' % (r2['n_updates'], r2['adam_t']), r2['n_updates'] == 2 and r2['adam_t'] == 6)
print('보정층 검사 통과 %d건' % n_ok)
