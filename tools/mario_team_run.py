#!/usr/bin/env python3
"""마리오 팀 실험 실행기. 갈래 x 시드 마다 한 작업(판 N 연속, 기억 켬 갈래는 판 사이에 기억이 이어진다).
  venv_board 파이썬으로:
  python tools/mario_team_run.py --stage 1-1 --episodes 100 --seeds 1 2 3 --procs 4 [--branches a b ...]
  python tools/mario_team_run.py --report --stage 1-1          # 기록 -> 표(마크다운)
기록: out/mario/<stage>/<갈래>_s<시드>.jsonl (한 줄 = 한 판). 같은 시드·판 번호는 갈래가 달라도 시작 무작위 수가 같다.
"""
import argparse
import json
import math
import os
import random
import sys
import time
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
import mario_team as T  # noqa: E402
import mario_full_env as F  # noqa: E402

OUT = ROOT / "out" / "mario"


def run_job(job):
    stage, branch, seed, n, cap = job
    path = OUT / stage / f"{branch}_s{seed}.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    env = F.MarioFull(stage)
    team = branch in ("reflex_only", "order_strict", "order_free", "judge", "judge_mem")
    circ = T.Circuits() if team else None
    mem = T.Memory() if branch == "judge_mem" else None
    t0 = time.time()
    with open(path, "w") as f:
        for ep in range(n):
            if time.time() - t0 > cap:
                break
            rng = random.Random(f"mario|{seed}|{stage}|{ep}")
            rec = T.play(env, branch, rng, circ, mem)
            rec.update({"stage": stage, "branch": branch, "seed": seed, "ep": ep})
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            f.flush()
    env.close()
    if circ:
        circ.close()
    return (stage, branch, seed, time.time() - t0)


def wilson(k, n, z=1.96):
    if n == 0:
        return (0, 0)
    p = k / n
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return ((c - h) / d, (c + h) / d)


def ci_x(rs):
    xs = [r["max_x"] for r in rs]
    n = len(xs)
    if n < 2:
        return 0.0
    m = sum(xs) / n
    sd = math.sqrt(sum((v - m) ** 2 for v in xs) / (n - 1))
    return 1.96 * sd / math.sqrt(n)


def load(stage):
    rows = {}
    for p in sorted((OUT / stage).glob("*.jsonl")):
        for line in p.read_text().splitlines():
            r = json.loads(line)
            rows.setdefault(r["branch"], []).append(r)
    return rows


def report(stage):
    rows = load(stage)
    names = {"random": "무작위", "const_r": "상수 오른쪽", "const_rA": "상수 오른쪽+A", "const_rB": "상수 오른쪽+B",
             "const_rAB": "상수 오른쪽+A+B", "oldrule": "옛 규칙(기존 설계)", "reflex_only": "반사만(현장 눈앞 규칙)",
             "order_strict": "반사+오더 엄격", "order_free": "반사+오더+현장 재량", "judge": "+심판 검토·반려(기억 끔)",
             "judge_mem": "+추론 기억 켬", "oracle_search": "천장 시험: 앞날 탐색 추론(점프 길이 5가지를 24틱 굴림)"}
    L = [f"### {stage} 갈래 표", "", "| 갈래 | 판수 | 깃발 | 깃발 95%구간 | 평균 최대 x (95%) | 시드별 깃발 | 반려율 | 현장이 오더를 바꾼 점프 틱 비율 | 회로 어긋남 |", "|---|---:|---:|---|---:|---|---:|---:|---:|"]
    for b in T.BRANCHES:
        rs = rows.get(b)
        if not rs:
            continue
        n = len(rs)
        k = sum(r["clear"] for r in rs)
        lo, hi = wilson(k, n)
        seeds = sorted({r["seed"] for r in rs})
        ps = " / ".join(f"{sum(r['clear'] for r in rs if r['seed'] == s)}/{sum(1 for r in rs if r['seed'] == s)}" for s in seeds)
        jc = sum(r["judge_calls"] for r in rs)
        rj = sum(r["rejects"] for r in rs)
        pt = sum(r["press_ticks"] for r in rs)
        ov = sum(r["overrides"] for r in rs)
        mis = sum(r["mismatch"] for r in rs)
        L.append(f"| {names[b]} | {n} | {100 * k / n:.1f}% | {100 * lo:.1f}~{100 * hi:.1f} | {sum(r['max_x'] for r in rs) / n:.0f} ± {ci_x(rs):.0f} | {ps} | "
                 + (f"{100 * rj / jc:.0f}% ({rj}/{jc})" if jc else "-") + " | "
                 + (f"{100 * ov / pt:.1f}%" if pt and b in ("reflex_only", "order_free", "judge", "judge_mem") else "-") + f" | {mis} |")
    L += ["", "### 끝난 이유 분포 (판 수)", "", "| 갈래 | " + " | ".join(["깃발", "구덩이", "적", "시간초과", "걸음상한(막힘)", "걸음상한", "기타"]) + " |", "|---|" + "---:|" * 7]
    for b in T.BRANCHES:
        rs = rows.get(b)
        if not rs:
            continue
        c = {}
        for r in rs:
            c[r["cause"]] = c.get(r["cause"], 0) + 1
        L.append(f"| {names[b]} | " + " | ".join(str(c.get(k, 0)) for k in ["깃발", "구덩이", "적", "시간초과", "걸음상한(막힘)", "걸음상한", "기타"]) + " |")
    L += ["", "### 심판 반려 이유 (판 합)", "", "| 갈래 | 구덩이 | 벽 | 적 | 낡음 | 작전안 없음 | 강행 승인 |", "|---|---:|---:|---:|---:|---:|---:|"]
    for b in ("judge", "judge_mem"):
        rs = rows.get(b)
        if not rs:
            continue
        c = {}
        for r in rs:
            for k_, v_ in r["reasons"].items():
                c[k_] = c.get(k_, 0) + v_
        L.append(f"| {names[b]} | " + " | ".join(str(c.get(str(k_), 0)) for k_ in (1, 2, 3, 4, 5)) + f" | {sum(r['forced'] for r in rs)} |")
    # 막힌 x 분포 (팀 갈래, 못 끝낸 판)
    L += ["", "### 못 깃발에 닿은 판이 멈춘 x 구간 (팀 갈래 합, 160px 칸)", ""]
    hist = {}
    for b in ("reflex_only", "order_strict", "order_free", "judge", "judge_mem"):
        for r in rows.get(b, []):
            if not r["clear"]:
                key = r["end_x"] // 160 * 160
                h = hist.setdefault(key, {"n": 0, "pit": 0, "enemy": 0, "other": 0})
                h["n"] += 1
                h["pit" if r["cause"] == "구덩이" else ("enemy" if r["cause"] == "적" else "other")] += 1
    L += ["| x 구간 | 판 | 구덩이 | 적 | 그 밖 |", "|---|---:|---:|---:|---:|"]
    for k in sorted(hist):
        h = hist[k]
        L.append(f"| {k}~{k + 159} | {h['n']} | {h['pit']} | {h['enemy']} | {h['other']} |")
    # 진단: 마지막 위험이 작전안에 덮였나, 점프를 했나
    L += ["", "### 죽음 진단 (팀 갈래, 작전안이 있는 갈래만): 마지막 위험 x 작전안 덮임 x 최근 점프", "",
          "| 마지막 위험 | 작전안이 덮음 | 최근 점프함 | 판 | 읽는 법 |", "|---|---|---|---:|---|"]
    dg = {}
    for b in ("order_strict", "order_free", "judge", "judge_mem"):
        for r in rows.get(b, []):
            d = r.get("diag")
            if d:
                key = (d["hazard"] or "없음", str(d["covered"]), str(d["jumped_recent"]))
                dg[key] = dg.get(key, 0) + 1
    for key in sorted(dg, key=lambda k: -dg[k]):
        hz, cov, jmp = key
        if hz == "없음":
            why = "보이는 위험이 없음 -> 관측 부족(날아오는 적·시간차 등)"
        elif cov == "False":
            why = "추론이 그 위험을 작전안에 안 넣음 (느림·낡음) / 심판이 못 걸러냄"
        elif cov == "True" and jmp == "True":
            why = "계획대로 뛰었는데 죽음 -> 반사 실행 정밀도 또는 점프 수치(추론 손계산)"
        elif cov == "True":
            why = "작전안엔 있는데 안 뜀 -> 반사(오더 이행)·쪼개기"
        else:
            why = "-"
        L.append(f"| {hz} | {cov} | {jmp} | {dg[key]} | {why} |")
    # 기억 켬/끔 학습 곡선
    for b in ("judge", "judge_mem"):
        rs = rows.get(b, [])
        if rs:
            half = max(1, max(r["ep"] for r in rs) // 2)
            a = [r for r in rs if r["ep"] < half]
            z = [r for r in rs if r["ep"] >= half]
            L.append("")
            L.append(f"- {names[b]}: 앞 절반 깃발 {sum(r['clear'] for r in a)}/{len(a)}, 뒤 절반 깃발 {sum(r['clear'] for r in z)}/{len(z)} (평균 최대 x {sum(r['max_x'] for r in a) / max(1, len(a)):.0f} -> {sum(r['max_x'] for r in z) / max(1, len(z)):.0f})")
    return "\n".join(L)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", default="1-1")
    ap.add_argument("--episodes", type=int, default=100)
    ap.add_argument("--seeds", type=int, nargs="+", default=[1, 2, 3])
    ap.add_argument("--branches", nargs="+", default=T.BRANCHES)
    ap.add_argument("--procs", type=int, default=4)
    ap.add_argument("--cap", type=float, default=3000, help="작업 하나의 시간 상한(초)")
    ap.add_argument("--report", action="store_true")
    a = ap.parse_args()
    if a.report:
        print(report(a.stage))
        sys.exit(0)
    jobs = [(a.stage, b, s, a.episodes, a.cap) for b in a.branches for s in a.seeds]
    jobs.sort(key=lambda j: 0 if j[1].startswith("judge") or j[1].startswith("order") else 1)
    t0 = time.time()
    with Pool(a.procs) as p:
        for r in p.imap_unordered(run_job, jobs):
            print(f"끝 {r[0]} {r[1]} s{r[2]} {r[3]:.0f}초 (전체 {time.time() - t0:.0f}초)", flush=True)
