#!/usr/bin/env python3
"""마리오 중간 심판 검사. venv_board 파이썬으로 돌린다(gym_super_mario_bros 가 없으면 건너뜀).
  1 작은 세계 모델 회로(저장본 examples/mario/mario_wm_small.hwt) == 저장 가중치(examples/mario/wm_weights/small.npz) 파이썬 기준: 점수 차이 작고 고른 점프 길이 어긋남 0
  2 무작위 가중치 모델로 회로를 새로 만들어 대조(저장본에 의존하지 않는 대조) + 심은 결함 3개를 대조가 잡는지
  3 정답표 만들기: 저장/복구 뒤 에뮬 상태가 그대로, 상태 하나가 10줄(깊이 1 다섯 + 깊이 2 다섯), 후보 점프 길이마다 결과가 갈림
  4 심판 판단: 깊이 1·2 가 모델 점수 최대 후보를 고름(손으로 만든 모델), 죽음 위험이 큰 후보는 피함
  5 실제 판 몇 개: 반사 회로-기준 어긋남 0, 심판이 몇 번 불렸고 점프 길이가 갈림(전건 같은 선택 아님)
사용: tools/mario_judge_mid_check.py [--light]
"""
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
sys.path.insert(0, str(ROOT / "tools"))
try:
    import numpy as np
    import gym_super_mario_bros  # noqa: F401
except Exception as e:  # noqa: BLE001
    print(f"마리오 중간 심판 검사 건너뜀: gym_super_mario_bros 없음 ({e.__class__.__name__})")
    sys.exit(0)
import mario_full_env as F  # noqa: E402
import mario_team as T  # noqa: E402
import mario_wm as W  # noqa: E402
import mario_wm_circuit as C  # noqa: E402

light = "--light" in sys.argv
fails = []


def check(name, ok, detail=""):
    print(("통과 " if ok else "실패 ") + name + (f" ({detail})" if detail else ""))
    if not ok:
        fails.append(name)


def rand_wm(seed, hid=16):
    r = np.random.RandomState(seed)
    d = len(C.NAMES) + W.IN_EXTRA
    Ws = [r.randn(d, hid).astype(np.float32) * 0.4, r.randn(hid, 2).astype(np.float32) * 0.3]
    bs = [r.randn(hid).astype(np.float32) * 0.2, r.randn(2).astype(np.float32) * 0.2]
    mu = r.rand(len(C.NAMES)).astype(np.float32) * 0.3
    sd = (r.rand(len(C.NAMES)) * 0.5 + 0.3).astype(np.float32)
    return W.WM("compact", Ws, bs, mu, sd)


def parity(wm, hwt, obs_list):
    c = T.Circuits(reflex=hwt)
    c.reset()
    bad = ties = 0
    maxd = 0.0
    for obs in obs_list:
        o = c.reflex({nm: float(obs[i]) for i, nm in enumerate(C.NAMES)})
        ref = C.ref_scores(wm, obs)
        maxd = max(maxd, max(abs(o[f"점수{i}"] - ref[i]) for i in range(W.NH)))
        if o["고름"] != W.HOLDS[int(np.argmax(ref))]:
            srt = np.sort(ref)
            if srt[-1] - srt[-2] < 0.05:
                ties += 1
            else:
                bad += 1
    c.close()
    return bad, ties, maxd


rs = np.random.RandomState(1)
N = 150 if light else 600
obs_list = [(rs.rand(12) * np.array([1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1]) - np.array([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])).astype(np.float32) for _ in range(N)]

# ---- 1 저장본
wp = ROOT / "examples/mario/wm_weights/small.npz"
hp = ROOT / "examples/mario/mario_wm_small.hwt"
if wp.exists() and hp.exists():
    wm = W.WM.load(str(wp))
    bad, ties, md = parity(wm, hp, obs_list)
    check("저장본 회로 == 저장 가중치 기준(작은 세계 모델, 후보 5개 점수)", bad == 0 and md < 0.05, f"상태 {N}, 어긋남 {bad}, 동점 {ties}, 점수 최대 차이 {md:.5f}")
else:
    check("저장본 회로·가중치가 있음", False, "examples/mario/wm_weights/small.npz 또는 mario_wm_small.hwt 없음")

# ---- 2 무작위 가중치로 새로 만든 회로 + 심은 결함
out = ROOT / "out" / "mario"
out.mkdir(parents=True, exist_ok=True)
wmr = rand_wm(5)
p0 = C.make(wmr, out / "wm_rand.hwt")
bad, ties, md = parity(wmr, p0, obs_list)
check("새로 만든 회로 == 기준 (무작위 가중치 모델)", bad == 0 and md < 0.05, f"상태 {N}, 어긋남 {bad}, 동점 {ties}, 점수 최대 차이 {md:.5f}")
src = p0.read_text()
plants = [("죽음 비용 1000 -> 100", "-1000*pd0", "-100*pd0"), ("굳은 시그모이드 기울기 0.2 -> 0.05", "0.2*z1", "0.05*z1"),
          ("점프 길이 표 바꿈", "표(i4, 0, 6, 9, 12, 15)", "표(i4, 0, 6, 9, 15, 12)")]
for name, old, new in plants:
    if old not in src:
        check("심은 결함 " + name, False, "바꿀 글이 없음")
        continue
    pp = out / "wm_planted.hwt"
    pp.write_text(src.replace(old, new))
    bad, ties, md = parity(wmr, pp, obs_list)
    check("심은 결함 잡힘: " + name, bad > 0 or md > 0.05, f"어긋남 {bad}, 점수 차이 {md:.3f}")

# ---- 3 정답표 만들기
env = F.MarioFull("2-1", max_steps=1500)
rng = random.Random(3)
st = W.reset_shaken(env, rng)
for _ in range(40):
    env.step(F.A_RIGHT)
    if env.done:
        break
st = env.state()
fr = st["mario"]["feet_row"]
x_before = (env.mario_x(), env.steps, int(env.ram[0xCE]))
cf, fl, rows = W.label_state(env, st, fr, 0, [0, 0], random.Random(7))
x_after = (env.mario_x(), env.steps, int(env.ram[0xCE]))
check("정답표 만들기가 에뮬 상태를 그대로 돌려 놓음", x_before == x_after, f"{x_before} -> {x_after}")
check("상태 하나 = 10줄(깊이 1 다섯 + 깊이 2 다섯), 특징 길이", len(rows) == 10 and sum(1 for r in rows if r[1] < 0) == 5 and fl.shape[0] == W.FLAT_DIM and cf.shape[0] == W.COMPACT_DIM,
      f"줄 {len(rows)}, 특징 {fl.shape[0]}/{cf.shape[0]}")
dxs = [r[2] for r in rows if r[1] < 0]
check("후보 점프 길이마다 결과가 갈림(관문 버그: 전부 같은 값 아님)", len(set(round(d) for d in dxs)) > 1 or any(r[3] for r in rows), f"x 변화 {[round(d) for d in dxs]}")
env.close()

# ---- 4 심판 판단 (손으로 만든 모델: 점수 = 후보 번호가 클수록 높게, 죽음 위험 후보 하나는 피함)
class Dummy:
    kind = "compact"

    def __init__(self, dead_idx):
        self.dead_idx = dead_idx

    def predict(self, obs, h1, h2):
        h1 = np.asarray(h1)
        dx = h1.astype(np.float32) * 10.0
        z = np.where(h1 == self.dead_idx, 20.0, -20.0).astype(np.float32)
        return dx, z


fake_env = None
st_fake = {"mario": {"x": 100, "on_ground": True, "vx": 0, "vy": 0, "power": 0, "feet_row": 10, "y": 100}, "tiles": np.zeros((F.ROWS, F.NCOL), np.int8), "enemies": []}
for depth in (1, 2):
    j = W.WMJudge(Dummy(W.NH - 1), depth)
    h = j.decide(st_fake, 10, 0, None)
    check(f"심판 깊이 {depth}: 점수 최고 후보가 죽음 위험이면 피해 다음 후보를 고름", h == W.HOLDS[W.NH - 2], f"고름 {h}")
    j = W.WMJudge(Dummy(0), depth)
    check(f"심판 깊이 {depth}: 위험 없으면 점수 최고 후보", j.decide(st_fake, 10, 0, None) == W.HOLDS[-1])

# ---- 5 실제 판
sys.path.insert(0, str(ROOT / "tools"))
import mario_judge_mid as M  # noqa: E402
env = F.MarioFull("1-1", max_steps=200 if light else 500)
circ = T.Circuits()
J1 = W.WMJudge(rand_wm(9, 32), 1)
J2 = W.WMJudge(rand_wm(9, 32), 2)
tot_mis = tot_dec = 0
picks = set()
class Spy:
    def __init__(self, j):
        self.j = j

    def decide(self, *a):
        h = self.j.decide(*a)
        picks.add(h)
        return h
for k, (b, jj) in enumerate([("wm_small_d1", Spy(J1)), ("wm_small_d2", Spy(J2))]):
    for ep in range(2 if light else 5):
        rec = M.play_one(env, b, random.Random(50 + ep), circ, jj)
        tot_mis += rec["mismatch"]
        tot_dec += rec["dec"]
rec = M.play_one(env, "reflex_only", random.Random(50), circ, None)
tot_mis += rec["mismatch"]
check("실제 판: 반사 회로-기준 어긋남 0", tot_mis == 0, f"어긋남 {tot_mis}")
check("심판이 불렸고 점프 길이 선택이 한 가지가 아님", tot_dec > 0 and len(picks) > 1, f"판단 {tot_dec}회, 고른 값 {sorted(picks)}")
circ.close()
env.close()
print("마리오 중간 심판 검사 " + ("통과" if not fails else "실패: " + ", ".join(fails)))
sys.exit(1 if fails else 0)
