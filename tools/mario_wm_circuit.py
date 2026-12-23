#!/usr/bin/env python3
"""작은 세계 모델(small, 깊이 1) -> 신경망툴 회로 examples/mario/mario_wm_small.hwt 만들기 + 파이썬 기준과 대조.
입력 = 압축 특징 12칸(정규화는 가중치에 접어 넣음). 출력 = 고른 점프 길이(0 반사에 맡김/6/9/12/15), 후보 5개 점수.
사용: tools/mario_wm_circuit.py [--make] [--check N]
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
import numpy as np  # noqa: E402
import mario_wm as W  # noqa: E402

OUT = ROOT / "out" / "mario_mid"
HWT = ROOT / "examples/mario/mario_wm_small.hwt"
NAMES = ["wall_px", "pit_px", "en_dx", "en_dy", "vx", "vy", "power", "feet_row", "y", "wall_h", "pit_w", "stuck"]


def f(v):
    return repr(float(np.float32(v)))


def fold(wm):
    """정규화를 첫 층에 접고, 후보마다 편향을 만든다. 반환 (Wobs[12,H], bc[5,H], v[H,2], bo[2])."""
    W0, b0 = wm.Ws[0].astype(np.float64), wm.bs[0].astype(np.float64)
    nobs = len(NAMES)
    Wo = W0[:nobs] / wm.sd[:, None]
    b = b0 - (wm.mu / wm.sd) @ W0[:nobs]
    bc = np.stack([b + W0[nobs + c] + W0[nobs + W.NH] for c in range(W.NH)])   # h1 원핫 + h2 없음
    return Wo, bc, wm.Ws[1].astype(np.float64), wm.bs[1].astype(np.float64)


def make(wm, path=None):
    Wo, bc, V, bo = fold(wm)
    H = Wo.shape[1]
    L = ["# 마리오 작은 세계 모델 회로(small, 깊이 1): 후보 점프 길이 5개(0 반사에 맡김, 6, 9, 12, 15)의 점수를 매겨 가장 높은 것을 고른다.",
         "# 점수 = 24틱 뒤 x 변화 예측 - 1000 x 죽음 위험(굳은 시그모이드 clip(0.5 + z/5, 0, 1)). 입력은 압축 특징 12칸(py/mario_wm.py compact_feats).",
         "# 자동 생성: tools/mario_wm_circuit.py --make (가중치는 out/mario_mid/wm_small.npz).",
         '제목 "마리오 작은 세계 모델 심판 (small, 깊이 1)"']
    rng = {"wall_px": (0, 1), "pit_px": (0, 1), "en_dx": (0, 1), "en_dy": (-1, 1), "vx": (-3, 3), "vy": (-3, 3), "power": (0, 1),
           "feet_row": (0, 1), "y": (0, 1), "wall_h": (0, 1), "pit_w": (0, 1), "stuck": (0, 1)}
    for n in NAMES:
        L.append(f"정하기 {n} = 입력({n}, 최소={rng[n][0]}, 최대={rng[n][1]})")
    for j in range(H):
        terms = ", ".join(f"{f(Wo[i, j])}*{NAMES[i]}" for i in range(len(NAMES)))
        L.append(f"정하기 p{j} = 가중합({terms})")
    for c in range(W.NH):
        for j in range(H):
            L.append(f"정하기 h{c}_{j} = 최대(가중합(p{j}, 편향={f(bc[c, j])}), 0)")
        sdx = ", ".join(f"{f(300 * V[j, 0])}*h{c}_{j}" for j in range(H))
        zz = ", ".join(f"{f(V[j, 1])}*h{c}_{j}" for j in range(H))
        L.append(f"정하기 sdx{c} = 가중합({sdx}, 편향={f(300 * bo[0])})")
        L.append(f"정하기 z{c} = 가중합({zz}, 편향={f(bo[1])})")
        L.append(f"정하기 pd{c} = 자르기(가중합(0.2*z{c}, 편향=0.5), 아래=0, 위=1)")
        L.append(f"정하기 s{c} = 가중합(sdx{c}, -1000*pd{c})")
    L.append("정하기 i0 = 0")
    L.append("정하기 b0 = s0")
    for c in range(1, W.NH):
        L.append(f"정하기 i{c} = 고르기(크다(s{c}, b{c - 1}), {c}, i{c - 1})")
        L.append(f"정하기 b{c} = 최대(b{c - 1}, s{c})")
    L.append(f"출력 고름 = 표(i{W.NH - 1}, {', '.join(str(h) for h in W.HOLDS)})")
    for c in range(W.NH):
        L.append(f"출력 점수{c} = s{c}")
    path = Path(path) if path else HWT
    path.write_text("\n".join(L) + "\n")
    return path


def ref_scores(wm, obs):
    dx, z = wm.predict(obs, np.arange(W.NH), -np.ones(W.NH, int))
    return dx - W.DEAD_COST * W.hard_p(z)


def check(n):
    import mario_team as T
    wm = W.WM.load(str(OUT / "wm_small.npz"))
    c = T.Circuits(reflex=HWT)
    files = sorted(OUT.glob("data_*.npz"))
    D = W.load_data([str(p) for p in files])
    X = D["compact"][::10]
    sel = np.random.RandomState(3).choice(len(X), min(n, len(X)), replace=False)
    c.reset()
    bad = ties = 0
    maxd = 0.0
    for k in sel:
        obs = X[k]
        o = c.reflex({nm: float(obs[i]) for i, nm in enumerate(NAMES)})
        ref = ref_scores(wm, obs)
        mx = max(abs(o[f"점수{i}"] - ref[i]) for i in range(W.NH))
        maxd = max(maxd, mx)
        want = W.HOLDS[int(np.argmax(ref))]
        if o["고름"] != want:
            srt = np.sort(ref)
            if srt[-1] - srt[-2] < 0.05:
                ties += 1
            else:
                bad += 1
    c.close()
    return len(sel), bad, ties, maxd


if __name__ == "__main__":
    if "--make" in sys.argv:
        print("만듦", make(W.WM.load(str(OUT / "wm_small.npz"))))
    if "--check" in sys.argv:
        n = int(sys.argv[sys.argv.index("--check") + 1])
        print("대조 상태 %d 어긋남 %d 동점(차이<0.05) %d 점수 최대 차이 %.5f" % check(n))
