#!/usr/bin/env python3
"""마리오 중간 심판 도구 모음 (세계 모델 자료 모으기, 학습, 정확도, 판 돌리기, 표).
  collect  --seed N --seconds S            자료 모으기 (out/mario_mid/data_N.npz)
           [--episodes N]                  판 수로 끊기(기본 꺼짐): 정확히 N 판. --seconds 를 같이 주면 안전 상한, 안 주면 시간 상한 없음
  train                                    크기 3가지 학습 + 정확도 (out/mario_mid/wm_*.npz, acc.json)
  play --branch B --stage S --eps N --seed K   판 돌리기 (out/mario_mid/play_<B>_<S>_<K>.json)
  report                                   표 만들기
"""
import argparse
import json
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
OUT = ROOT / "out" / "mario_mid"
OUT.mkdir(parents=True, exist_ok=True)



def _wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / d
    return (max(0.0, c - h), min(1.0, c + h))


class CircJudge:
    """작은 세계 모델 회로(examples/mario/mario_wm_small.hwt)를 노드 서버로 돌려 점프 길이를 고른다. 파이썬 판(wm_small_d1)과 판마다 같은 결과여야 한다."""

    def __init__(self):
        import mario_team as T
        import mario_wm_circuit as C
        self.C, self.c = C, T.Circuits(reflex=ROOT / "examples/mario/mario_wm_small.hwt")

    def decide(self, st, fr, stuck, env):
        import mario_wm as W
        obs = W.compact_feats(st, fr, stuck)
        self.c.reset()
        return self.c.reflex({nm: float(obs[i]) for i, nm in enumerate(self.C.NAMES)})["고름"]

    def close(self):
        self.c.close()


def make_judge(branch):
    import mario_wm as W
    if branch.endswith("_circ"):
        sys.path.insert(0, str(ROOT / "tools"))
        return CircJudge()
    if branch in ("reflex_only", "oracle", "oracle_s3"):
        return None
    parts = branch.split("_")
    size, d = parts[1], parts[2]
    margin = float(parts[3][1:]) if len(parts) > 3 else 0.0
    return W.WMJudge(W.WM.load(str(OUT / f"wm_{size}.npz")), int(d[1:]), margin)


def play_one(env, branch, rng, circ, judge):
    """한 판. 시작 무작위 no-op 0~30틱, 끈끈한 행동 25%. 심판은 몇 틱마다(3틱, 새 적이 나오면 바로) 점프 길이를 골라 오더로 내림."""
    import mario_team as T
    import mario_wm as W
    st = W.reset_shaken(env, rng)
    circ.reset()
    rmem = [0, 0]
    fr = st["mario"]["feet_row"]
    last_x, stuck, t, last_dec, last_en, prev = st["mario"]["x"], 0, 0, -99, 0, None
    n_dec, us_dec, n_mis, n_press = 0, 0.0, 0, 0
    hist_x = []
    while not env.done:
        m = st["mario"]
        if m["on_ground"]:
            fr = m["feet_row"]
        stuck = stuck + 1 if m["x"] <= last_x else 0
        last_x = m["x"]
        hist_x.append(m["x"])
        n_en = sum(1 for e in st["enemies"] if e["state"] < 0x20)
        order = None
        if branch != "reflex_only" and m["on_ground"] and rmem == [0, 0] and W.near_danger(st, fr, stuck) \
                and (t - last_dec >= 3 or n_en > last_en):
            last_dec = t
            t0 = time.perf_counter()
            if branch == "oracle":
                h = W.oracle_decide(env, st, fr, stuck, rmem)
            elif branch == "oracle_s3":
                h = W.oracle_decide(env, st, fr, stuck, rmem, samples=3, rng=random.Random(rng.random()))
            else:
                h = judge.decide(st, fr, stuck, env)
            us_dec += (time.perf_counter() - t0) * 1e6
            n_dec += 1
            if h:
                order = {"jx": m["x"], "hold": h, "run": 1, "end": m["x"] + 40}
        last_en = n_en
        ri = T.reflex_inputs(st, fr, order, False, stuck)
        ro = circ.reflex(ri)
        rr, rmem = T.reflex_ref(ri, rmem)
        n_mis += int(ro != rr)
        n_press += ro["눌림"]
        prev = W.step_sticky(env, ro["행동"], prev, rng)
        st = env.state()
        t += 1
    stuck_end = len(hist_x) > 100 and hist_x[-1] - hist_x[-100] < 8
    cause = T.classify_end(env, st, stuck_end)
    return {"clear": bool(env.flag), "max_x": env.max_x, "ticks": t, "cause": cause, "end_x": st["mario"]["x"],
            "dec": n_dec, "us_dec": us_dec, "mismatch": n_mis}


def cmd_play(a):
    import mario_full_env as F
    import mario_team as T
    env = F.MarioFull(a.stage, max_steps=900)
    circ = T.Circuits()
    judge = make_judge(a.branch)
    recs = []
    for ep in range(a.eps):
        rng = random.Random(a.seed * 1000 + ep)
        recs.append(play_one(env, a.branch, rng, circ, judge))
    circ.close()
    if hasattr(judge, "close"):
        judge.close()
    env.close()
    (OUT / f"play_{a.branch}_{a.stage}_{a.seed}.json").write_text(json.dumps(recs, ensure_ascii=False))
    print(a.branch, a.stage, a.seed, "판", len(recs), "깃발", sum(r["clear"] for r in recs),
          "평균x", sum(r["max_x"] for r in recs) / len(recs))


BRANCHES = ["reflex_only", "wm_small_d1", "wm_small_d2", "wm_mid_d1", "wm_mid_d2", "wm_large_d1", "wm_large_d2", "oracle", "oracle_s3", "wm_small_d1_circ"] + \
    [f"wm_{z}_d{d}_m{m}" for m in (60, 200) for z in ("small", "mid", "large") for d in (1, 2)]
LABEL = {"reflex_only": "반사만(기준선, 아래 끝)", "oracle": "천장: 에뮬 저장/복구 앞보기(위 끝, 한 번 굴림)",
         "oracle_s3": "천장2: 앞보기에 끈끈한 행동을 섞어 3번 굴려 평균"}


def _load_runs(branch, stage):
    recs, seeds = [], {}
    for f in sorted(OUT.glob(f"play_{branch}_{stage}_*.json")):
        r = json.loads(f.read_text())
        recs += r
        seeds[f.stem.split("_")[-1]] = r
    return recs, seeds


def _stat(recs):
    import math
    n = len(recs)
    xs = [r["max_x"] for r in recs]
    mean = sum(xs) / n
    sd = (sum((x - mean) ** 2 for x in xs) / max(1, n - 1)) ** 0.5
    ci = 1.96 * sd / math.sqrt(n)
    k = sum(r["clear"] for r in recs)
    lo, hi = _wilson(k, n)
    dec = sum(r["dec"] for r in recs)
    us = sum(r["us_dec"] for r in recs) / dec if dec else 0.0
    causes = {}
    for r in recs:
        if not r["clear"]:
            key = f"{r['cause']}@{(r['end_x'] // 160) * 160}"
            causes[key] = causes.get(key, 0) + 1
    top = sorted(causes.items(), key=lambda kv: -kv[1])[:3]
    return {"n": n, "k": k, "lo": lo, "hi": hi, "mean": mean, "ci": ci, "us": us, "dec": dec,
            "top": ", ".join(f"{a} {b}" for a, b in top), "mis": sum(r["mismatch"] for r in recs)}


def cmd_report(a):
    lines = []
    for stage, title in (("1-1", "남겨 둔 1-1 (판정에 씀)"), ("8-1", "남겨 둔 8-1 (판정에 씀)"), ("2-1", "배운 2-1 (참고, 판정에 안 씀)")):
        base = None
        rows = []
        for b in BRANCHES:
            recs, _ = _load_runs(b, stage)
            if not recs:
                continue
            st = _stat(recs)
            if b == "reflex_only":
                base = st
            rows.append((b, st))
        if not rows:
            continue
        lines.append(f"### {title}\n")
        lines.append("| 갈래 | 판 | 판단 1회(마이크로초) | 깃발 도달률(95% 구간) | 평균 최대 x (95%) | 반사만과 x 차이 | 죽음 원인 상위(원인@x칸) | 회로 어긋남 |")
        lines.append("|---|---:|---:|---|---:|---|---|---:|")
        for b, st in rows:
            if base and b != "reflex_only":
                d = st["mean"] - base["mean"]
                sep = "뚜렷(CI 안 겹침)" if abs(d) > st["ci"] + base["ci"] else "겹침"
                dd = f"{d:+.0f} ({sep})"
            else:
                dd = "-"
            us = f"{st['us']:.0f}" if st["dec"] else "-"
            lines.append(f"| {LABEL.get(b, b)} | {st['n']} | {us} | {100 * st['k'] / st['n']:.1f}% ({100 * st['lo']:.1f}~{100 * st['hi']:.1f}) | "
                         f"{st['mean']:.0f} ± {st['ci']:.0f} | {dd} | {st['top']} | {st['mis']} |")
        orc = dict(rows).get("oracle")
        if orc and orc["us"]:
            lines.append("")
            lines.append("판단 시간 / 천장 판단 시간: " + ", ".join(f"{b} {st['us'] / orc['us']:.4f}" for b, st in rows if st["dec"] and b != "oracle"))
        lines.append("")
    txt = "\n".join(lines)
    (OUT / "report.md").write_text(txt)
    print(txt)


CV_FOLDS = [["3-1", "6-1"], ["2-1", "5-1"], ["4-1", "7-1"]]
CV_GRID = [{"rank_w": 0.0, "noise": 0.0}, {"rank_w": 1.0, "noise": 0.0}, {"rank_w": 3.0, "noise": 0.05}]
BASE_CFG = {"epochs": 25, "wd": 1e-3, "drop": 0.1}


def _state_rows(mask):
    import numpy as np
    s = np.nonzero(mask)[0]
    return (s[:, None] * 10 + np.arange(10)[None, :]).reshape(-1)


def cmd_cv(a):
    """학습 스테이지 안에서 스테이지 통째로 빼고(교차) 손실 설정을 고른다. 남겨 둔 1-1, 8-1 은 쓰지 않는다."""
    import numpy as np
    import mario_wm as W
    D = W.load_data([str(f) for f in sorted(OUT.glob("data_*.npz"))])
    st = D["stage"][::10]
    pool = [s for s in sorted(set(st)) if s not in W.HELD_STAGES]
    res, cfg = {}, {}
    for size in (a.sizes.split(",") if a.sizes else W.SIZES):
        best = None
        for g in CV_GRID:
            regs = []
            for fold in CV_FOLDS:
                val = np.isin(st, fold)
                tr = np.isin(st, pool) & ~val
                wm = W.train_wm(D, size, _state_rows(tr), log=lambda *x: None, **BASE_CFG, **g)
                r = W.eval_wm(wm, D, _state_rows(val))["고르기"]
                regs.append((r["후회(px)"], r["후회_늘반사맡김(px)"], r["거의최선비율"]))
            m = [sum(x[i] for x in regs) / len(regs) for i in range(3)]
            res[f"{size} {g}"] = m
            print(size, g, "교차 평균 후회 %.0f (늘 반사에 맡기면 %.0f) 거의최선 %.2f" % tuple(m), flush=True)
            if best is None or m[0] < best[0]:
                best = (m[0], g)
        cfg[size] = {**BASE_CFG, **best[1]}
    for size in cfg:
        (OUT / f"cfg_{size}.json").write_text(json.dumps({"cfg": cfg[size], "cv": {k: v for k, v in res.items() if k.startswith(size + " ")}}, ensure_ascii=False, indent=1))
    print("고른 설정", cfg)


def cmd_train(a):
    import numpy as np
    import mario_wm as W
    files = sorted(OUT.glob("data_*.npz"))
    D = W.load_data([str(f) for f in files])
    n_state = len(D["h1"]) // 10
    st_stage = D["stage"][::10]
    st_ep = D["ep"][::10]
    held = np.isin(st_stage, W.HELD_STAGES)
    val = (~held) & (st_ep % 7 == 0)
    tr = (~held) & (~val)
    def rows(mask):
        s = np.nonzero(mask)[0]
        return (s[:, None] * 10 + np.arange(10)[None, :]).reshape(-1)
    acc = {"상태수": {"학습": int(tr.sum()), "배운판_안본판(검증)": int(val.sum()), "남겨둔 1-1": int((st_stage == "1-1").sum()),
                    "남겨둔 8-1": int((st_stage == "8-1").sum())}, "모델": {}}
    for size in W.SIZES:
        t0 = time.time()
        cfgf = OUT / f"cfg_{size}.json"
        kw = json.loads(cfgf.read_text())["cfg"] if cfgf.exists() else {"epochs": a.epochs}
        acc.setdefault("설정", {})[size] = kw
        wm = W.train_wm(D, size, rows(tr), seed=0, **kw)
        wm.save(str(OUT / f"wm_{size}.npz"))
        r = {"파라미터": wm.n_params(), "학습초": round(time.time() - t0)}
        r["학습 스테이지 안 본 판"] = W.eval_wm(wm, D, rows(val))
        r["학습 스테이지 학습 판(참고)"] = W.eval_wm(wm, D, rows(tr)[:20000])
        for hs in W.HELD_STAGES:
            r["남겨둔 " + hs] = W.eval_wm(wm, D, rows(st_stage == hs))
        acc["모델"][size] = r
        print(size, wm.n_params(), json.dumps(r["남겨둔 1-1"], ensure_ascii=False)[:300], flush=True)
    (OUT / "acc.json").write_text(json.dumps(acc, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--seconds", type=int, default=None)   # 기본 3000 (--episodes 를 주면 기본 상한 없음)
    ap.add_argument("--episodes", type=int, default=None)
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--sizes", default="")
    ap.add_argument("--branch", default="reflex_only")
    ap.add_argument("--stage", default="1-1")
    ap.add_argument("--eps", type=int, default=50)
    a, _ = ap.parse_known_args()
    import mario_wm as W
    if a.cmd == "collect":
        stages = (W.TRAIN_STAGES + W.EXTRA_STAGES) if a.seed > 10 else (W.TRAIN_STAGES + W.HELD_STAGES)
        random.Random(a.seed).shuffle(stages)
        sec = a.seconds if a.seconds is not None else (None if a.episodes else 3000)
        W.collect(stages, sec, a.seed, str(OUT / f"data_{a.seed}.npz"), episodes=a.episodes)
    elif a.cmd == "cv":
        cmd_cv(a)
    elif a.cmd == "train":
        cmd_train(a)
    elif a.cmd == "report":
        cmd_report(a)
    elif a.cmd == "play":
        cmd_play(a)
