#!/usr/bin/env python3
"""크기별 미로·사천성 실측 — 원시 기록만 connections/size/results.jsonl 에 남긴다.

씀: py/hwblocks_paths.py 의 크기 매개변수 생성기·규칙 코드·파일 래퍼, tools/size_boards.py(판),
    tools/size_bfs.py(비교용 독립 BFS), tools/size_js_check.js(JS 비트 대조).
읽음: run = 전량 재기(케이스당 15분 상한, RAM 18GB 보호), check = 기존 library 출력 비트 보존 + 작은 판 대조.
"""
from __future__ import annotations

import json
import os
import struct
import subprocess
import sys
import time
from datetime import datetime

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "py"))

import hwblocks_paths as P  # noqa: E402
import hwblocks_load as L   # noqa: E402
import size_boards          # noqa: E402
import size_bfs             # noqa: E402

OUT = os.path.join(ROOT, "connections", "size")
RESULTS = os.path.join(OUT, "results.jsonl")
BOARDDIR = os.path.join(OUT, "boards")
JS = os.path.join(ROOT, "tools", "size_js_check.js")
TIME_LIMIT = 15 * 60          # 케이스(크기)당 상한 — 넘으면 "시간 넘음" 으로 기록하고 다음으로
RAM_LIMIT_MB = 18_000         # 이 프로세스가 이보다 많이 쓰면 케이스 중단 (전체 20GB 보호)
EXPANDED_LIMIT = 200 * 2 ** 20  # 펼친 꼴 회로 파일이 이 이상 어림이면 만들지 않음
BOARD_KEEP = 100              # JS 비트 대조용 앞 판 수
ITER_JS_BOARDS = 40           # 반복 꼴 JS 대조 판 수(시간save)
MAZE_SIZES = (8, 12, 16, 24, 32, 48, 64)
ITER_SIZES = (8, 12, 16, 24, 32, 48, 64)
SIE_SIZES = ((4, 5, 5), (6, 8, 10), (8, 12, 20), (8, 17, 36))


def self_rss_mb() -> int:
    try:
        with open("/proc/self/status", encoding="ascii") as fh:
            for line in fh:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) // 1024
    except OSError:
        pass
    return -1


def record(doc: dict) -> None:
    doc["시각"] = datetime.now().strftime("%m-%d %H:%M:%S")
    doc["RAM_MB"] = self_rss_mb()
    os.makedirs(OUT, exist_ok=True)
    with open(RESULTS, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(doc, ensure_ascii=False) + "\n")
        fh.flush()


class Over(Exception):
    pass


def guard(t0: float, stage: str) -> None:
    if time.time() - t0 > TIME_LIMIT:
        raise Over("시간 넘음(" + stage + ")")
    if self_rss_mb() > RAM_LIMIT_MB:
        raise Over("메모리 18GB 초과(" + stage + ")")


def bits_of(row) -> list[str]:
    """출력 값 목록을 JS 와 같은 8자리 16진수 f32 비트로."""
    return [struct.pack(">f", float(v)).hex() for v in row]


def boards_for(kind: str, key: str, count: int, seed: int, n: int | None = None, dims=None):
    """무작위 판(있음/없음 반반)을 만들어 파일에 담고 판·답·정보를 돌려준다."""
    os.makedirs(BOARDDIR, exist_ok=True)
    path = os.path.join(BOARDDIR, f"{kind}_{key}_v2.json")
    if os.path.exists(path):
        data = json.load(open(path, encoding="utf-8"))
        src = "캐시"
    else:
        if kind == "maze":
            xs, ys, info = size_boards.maze_boards(int(n if n is not None else key), count, seed)
        else:
            xs, ys, info = size_boards.sie_boards(*(dims or [int(x) for x in key.split("x")]), count=count, seed=seed)
        data = dict(rows=xs.tolist(), answers=ys.tolist(), info=info)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, allow_nan=False)
        os.replace(tmp, path)
        src = "생성"
    info = dict(data["info"])
    info.update(출처=src, 판수=len(data["rows"]), seed=seed)
    rows = np.array(data["rows"], np.float32)
    answers = np.array(data["answers"], np.float32)
    return path, rows, answers, info


def evaluate_final(c: dict, rows: np.ndarray, t0: float) -> np.ndarray:
    """py/hwblocks_paths.evaluate 와 같은 기준평가·배치 256이되 스텝 이력을 쌓지 않는다(OOM 방지)."""
    made = L.build(c)
    F = len(c["outputs"])
    parts = []
    for i in range(0, len(rows), 256):
        v = L.H.기준평가(made["회로"], np.ascontiguousarray(rows[i:i + 256], np.float32).T.copy())
        parts.append(np.stack([v[w] for w in made["출력"].values()], -1))
        guard(t0, "평가 중")
        del v
    return np.concatenate(parts)


def js_stats(js: dict, rec: dict, expect, jsbits_key: str = "비트") -> None:
    rec["JS_통계"] = js.get("통계", {})
    rec["JS_초"] = js.get("초")
    rec["JS_컴파일_초"] = js.get("compile_초")
    if js.get("오류"):
        rec["JS_오류"] = js["오류"]
        return
    bits = js.get(jsbits_key, [])
    rec["JS_비트불일치"] = sum(1 for i, row in enumerate(bits) if row != bits_of(expect[i]))
    rec["JS_비트판수"] = len(bits)


def write_js_boards(bpath: str, rows) -> None:
    with open(bpath, "w", encoding="utf-8") as fh:
        json.dump({"rows": rows}, fh, ensure_ascii=False)


def compare_bits(js_out: dict, expect) -> int:
    bits = js_out.get("비트", [])
    return sum(1 for i, row in enumerate(bits) if row != bits_of(expect[i]))


# ---------------------------------------------------------------- 펼친 꼴
def case_maze_expanded(n: int) -> None:
    case = f"maze_expanded_{n}x{n}"
    rec: dict = {"종류": "케이스", "id": case, "꼴": "펼친 꼴", "N": n}
    record({"종류": "시작", "id": case, "꼴": "펼친 꼴", "N": n})
    t0 = time.time()
    est = P.expanded_estimate(n)
    rec["어림"] = dict(부품_어림=est["parts"], 연결_어림=est["links"],
                       파일_어림_보정_MB=round(est["json_어림_보정"] / 2 ** 20, 2),
                       근거="24x24 실측/어림 1.78배 접기")
    try:
        if est["json_어림_보정"] > EXPANDED_LIMIT:
            rec.update(결과="못 만듦",
                       이유=f"어림 파일 {est['json_어림_보정'] / 2 ** 20:.0f}MB > 200MB",
                       총_초=round(time.time() - t0, 1))
            record(rec)
            return
        c = P.maze_circuit_n_file(n)
        rec["빌드_초"] = round(time.time() - t0, 2)
        rec["JSON_MB"] = round(os.path.getsize(c["파일"]) / 2 ** 20, 2)
        rec["부품"] = len(c["parts"])
        rec["비교회로"] = sum(1 for p in c["parts"] if p["op"] == "compare")
        rec["칸"] = len(c["cells"])
        rec["기억칸"] = sum(1 for x in c["cells"] if x["policy"] != 1)
        rec["입력"] = sum(1 for x in c["cells"] if x["policy"] == 1)
        rec["파동겹_어림"] = est["waves"]
        bpath, rows, expect, meta = boards_for("maze", str(n), 2000, seed=n, n=n)
        rec["보드"] = meta
        t = time.time()
        got = evaluate_final(c, rows, t0)
        rec["평가_초"] = round(time.time() - t, 1)
        diff = np.abs(got - expect).max(1)
        rec["일치율"] = round(100 * float((diff < 1e-4).mean()), 3)
        bad = int((diff >= 1e-4).sum())
        rec["불일치판수"] = bad
        if bad:
            i = int(np.argmax(diff >= 1e-4))
            rec["틀린판 예"] = {"인덱스": i, "보드": rows[i].tolist(),
                               "규칙": expect[i].tolist(), "회로": got[i].tolist()}
        del got
        t = time.time()
        dt, agree = size_bfs.bench_maze(n, rows, expect, len(rows))
        rec["BFS_초"] = round(dt, 1)
        rec["BFS_판정일치"] = agree
        js = js_stats_wrap(c["파일"], bpath, "single", min(BOARD_KEEP, len(rows)))
        js_stats(js, rec, expect)
        rec["총_초"] = round(time.time() - t0, 1)
        rec["결과"] = "완료"
    except Over as exc:
        rec.update(결과=str(exc), 총_초=round(time.time() - t0, 1))
    except Exception as exc:  # noqa: BLE001 — 실패도 원시 기록
        rec.update(결과="오류", 이유=f"{type(exc).__name__}: {exc}"[:200],
                   총_초=round(time.time() - t0, 1))
    record(rec)


def js_stats_wrap(cfile: str, bfile: str, mode: str, count: int, maxticks: int = 0) -> dict:
    args = ["node", JS, cfile, bfile, mode, str(count)] + ([str(maxticks)] if mode == "step" else [])
    try:
        proc = subprocess.run(args, capture_output=True, text=True, timeout=1200)
    except subprocess.TimeoutExpired:
        return {"오류": "JS 1200초 초과"}
    try:
        return json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return {"오류": (proc.stdout or proc.stderr)[:300]}


# ---------------------------------------------------------------- 반복 꼴
def _iter_stats(rec: dict, outs, ticks, expect, rows) -> None:
    rec["틱_평균"] = round(float(ticks[ticks > 0].mean()), 2) if (ticks > 0).any() else None
    rec["틱_최대"] = int(ticks.max())
    rec["미수렴"] = int((ticks == 0).sum())
    diff = np.abs(outs[:, :expect.shape[1]] - expect).max(1)   # done 열은 규칙 출력에 없음
    rec["일치율"] = round(100 * float((diff < 1e-4).mean()), 3)
    bad = int((diff >= 1e-4).sum())
    rec["불일치판수"] = bad
    if bad:
        i = int(np.argmax(diff >= 1e-4))
        rec["틀린판 예"] = {"인덱스": i, "보드": rows[i].tolist(),
                           "규칙": expect[i].tolist(), "회로": outs[i].tolist(), "틱": int(ticks[i])}


def case_maze_iter(n: int) -> None:
    case = f"maze_iter_{n}x{n}"
    rec: dict = {"종류": "케이스", "id": case, "꼴": "반복 꼴", "N": n}
    record({"종류": "시작", "id": case, "꼴": "반복 꼴", "N": n})
    t0 = time.time()
    cap = 2 * n * n + 4
    try:
        c = P.maze_iter_circuit_file(n)
        rec["빌드_초"] = round(time.time() - t0, 2)
        rec["JSON_MB"] = round(os.path.getsize(c["파일"]) / 2 ** 20, 2)
        rec["부품"] = len(c["parts"])
        rec["칸"] = len(c["cells"])
        rec["기억칸"] = sum(1 for x in c["cells"] if x["policy"] == 3)
        rec["입력"] = sum(1 for x in c["cells"] if x["policy"] == 1)
        rec["출력"] = [o["name"] for o in c["outputs"]]
        rec["틱상한"] = cap
        bpath, rows, expect, meta = boards_for("maze", f"{n}i", 2000, seed=1000 + n, n=n)
        rec["보드"] = meta
        t = time.time()
        # 틱당 비용은 회로 크기가 지배하고 판 수 영향은 작다. N<=48은 2000판 한 배치, 그 이상은 1000판 두 배치
        # (배치 사이 안전검사로 15분 상한을 지키고, 넘어져도 앞 1000판은 남긴다).
        step = len(rows) if n <= 48 else 1000
        outs_l, ticks_l = [], []
        for s in range(0, len(rows), step):
            guard(t0, "평가")
            o, tk = P.iter_eval(c, rows[s:s + step], max_ticks=cap)
            outs_l.append(o)
            ticks_l.append(tk)
        outs, ticks = np.concatenate(outs_l), np.concatenate(ticks_l)
        rec["평가_초"] = round(time.time() - t, 1)
        _iter_stats(rec, outs, ticks, expect, rows)
        t = time.time()
        dt, agree = size_bfs.bench_maze(n, rows, expect, len(rows))
        rec["BFS_초"] = round(dt, 1)
        rec["BFS_판정일치"] = agree
        conv = [i for i in range(len(rows)) if ticks[i] > 0][:ITER_JS_BOARDS]
        if conv:
            allrows = json.load(open(bpath, encoding="utf-8"))["rows"]
            jpath = os.path.join(BOARDDIR, f"jssub_maze_iter_{n}x{n}.json")
            write_js_boards(jpath, [allrows[i] for i in conv])
            js = js_stats_wrap(c["파일"], jpath, "step", len(conv), int(max(ticks[conv])) + 2)
            js_stats(js, rec, outs[conv])
            rec["JS_틱불일치"] = sum(1 for i, tk in enumerate(js.get("틱", [])) if tk != int(ticks[conv[i]]))
        rec["총_초"] = round(time.time() - t0, 1)
        rec["결과"] = "완료"
    except Over as exc:
        rec.update(결과=str(exc), 총_초=round(time.time() - t0, 1))
        try:
            done = sum(len(a) for a in ticks_l)
            if done:
                rec["평가_완료_판수"] = done
                _iter_stats(rec, np.concatenate(outs_l), np.concatenate(ticks_l),
                            expect[:done], rows[:done])
        except NameError:
            pass
    except Exception as exc:  # noqa: BLE001
        rec.update(결과="오류", 이유=f"{type(exc).__name__}: {exc}"[:200],
                   총_초=round(time.time() - t0, 1))
    record(rec)


# ---------------------------------------------------------------- 사천성
def case_sie(h: int, w: int, kinds: int) -> None:
    case = f"sie_{h}x{w}x{kinds}"
    rec: dict = {"종류": "케이스", "id": case, "꼴": "사천성 펼친 꼴", "H": h, "W": w, "K": kinds}
    record({"종류": "시작", "id": case, "꼴": "사천성 펼친 꼴", "H": h, "W": w, "K": kinds})
    t0 = time.time()
    try:
        c = P.sichuan_circuit_n_file(h, w, kinds)
        rec["빌드_초"] = round(time.time() - t0, 2)
        rec["JSON_MB"] = round(os.path.getsize(c["파일"]) / 2 ** 20, 2)
        rec["부품"] = len(c["parts"])
        rec["비교회로"] = sum(1 for p in c["parts"] if p["op"] == "compare")
        rec["칸"] = len(c["cells"])
        rec["기억칸"] = 0
        rec["입력"] = sum(1 for x in c["cells"] if x["policy"] == 1)
        rec["경로마스크"] = int(P.routes_n(h, w)[0].shape[0])
        if (h, w, kinds) == (4, 5, 5):
            same = open(c["파일"], encoding="utf-8").read() == \
                open(os.path.join(ROOT, "library/pathfinding/sichuan.json"), encoding="utf-8").read()
            rec["원본과동일"] = bool(same)
        bpath, rows, expect, meta = boards_for("sie", f"{h}x{w}x{kinds}", 2000, seed=h * 100 + w, dims=(h, w, kinds))
        rec["보드"] = meta
        t = time.time()
        got = evaluate_final(c, rows, t0)
        rec["평가_초"] = round(time.time() - t, 1)
        diff = np.abs(got - expect).max(1)
        rec["일치율"] = round(100 * float((diff < 1e-4).mean()), 3)
        bad = int((diff >= 1e-4).sum())
        rec["불일치판수"] = bad
        if bad:
            i = int(np.argmax(diff >= 1e-4))
            rec["틀린판 예"] = {"인덱스": i, "보드": rows[i].tolist(),
                               "규칙": expect[i].tolist(), "회로": got[i].tolist()}
        del got
        t = time.time()
        dt, agree = size_bfs.bench_sie(h, w, rows, expect, len(rows))
        rec["BFS_초"] = round(dt, 1)
        rec["BFS_판정일치"] = agree
        js = js_stats_wrap(c["파일"], bpath, "single", min(BOARD_KEEP, len(rows)))
        js_stats(js, rec, expect)
        rec["총_초"] = round(time.time() - t0, 1)
        rec["결과"] = "완료"
    except Over as exc:
        rec.update(결과=str(exc), 총_초=round(time.time() - t0, 1))
    except Exception as exc:  # noqa: BLE001
        rec.update(결과="오류", 이유=f"{type(exc).__name__}: {exc}"[:200],
                   총_초=round(time.time() - t0, 1))
    record(rec)


# ---------------------------------------------------------------- 확인 모드
def check() -> int:
    """기존 library 출력이 그대로 재생성되는지 + 작은 판 비트 대조."""
    bad = 0
    print("[확인 1] library/pathfinding/maze.json — 8x8 펼친 꼴 재생성 바이트 비교")
    c = P.maze_circuit()
    cur = open(os.path.join(ROOT, "library/pathfinding/maze.json"), encoding="utf-8").read()
    same = json.dumps(c, ensure_ascii=False, separators=(",", ":")) + "\n" == cur
    print("  maze.json 재생성 바이트 동일:", same)
    bad += not same
    print("[확인 2] library/pathfinding/sichuan.json — (4,5,5) 재생성 바이트 비교")
    s = P.sichuan_circuit()
    cur2 = open(os.path.join(ROOT, "library/pathfinding/sichuan.json"), encoding="utf-8").read()
    same2 = json.dumps(s, ensure_ascii=False, separators=(",", ":")) + "\n" == cur2
    print("  sichuan.json 재생성 바이트 동일:", same2)
    bad += not same2
    print("[확인 3] maze.test.json — 8x8 부품으로 36보드 원천평가 재현")
    t = json.load(open(os.path.join(ROOT, "library/pathfinding/maze.test.json"), encoding="utf-8"))
    rows = np.array([p["input"] for p in t["pairs"]], np.float32)
    exp = np.array([p["expected"] for p in t["pairs"]], np.float32)
    out = evaluate_final(c, rows, time.time())
    err = float(np.abs(out - exp).max())
    print("  최대 오차:", err)
    bad += err >= 1e-6
    print("[확인 4] 12x12 펼친 꼴 — 규칙 코드와 무작위 40판 전체 출력 대조")
    d12 = P.maze_circuit_n_file(12)
    _, r12, e12, _ = boards_for("maze", "9012c", 40, seed=9000 + 12, n=12)
    got12 = evaluate_final(d12, r12, time.time())
    m12 = int((np.abs(got12 - e12).max(1) >= 1e-4).sum())
    print(f"  12x12 비트 불일치 판: {m12} / {len(r12)}")
    bad += m12
    print("[확인 5] (6,8,10) 사천성 — 규칙 코드와 무작위 40판 전체 출력 대조")
    d68 = P.sichuan_circuit_n_file(6, 8, 10)
    _, r68, e68, _ = boards_for("sie", "9681c", 40, seed=9000 + 68, dims=(6, 8, 10))
    got2 = evaluate_final(d68, r68, time.time())
    m2 = int((np.abs(got2 - e68).max(1) >= 1e-4).sum())
    print(f"  (6,8,10) 비트 불일치 판: {m2} / {len(r68)}")
    bad += m2
    print("[확인 6] 8x8 반복 꼴 — 1000판 수렴 + 규칙 코드 대조")
    it = P.maze_iter_circuit_file(8)
    _, r8, e8, _ = boards_for("maze", "9108c", 1000, seed=91008, n=8)
    outs3, ticks3 = P.iter_eval(it, r8)
    m3 = int((np.abs(outs3[:, :5] - e8).max(1) >= 1e-4).sum())
    print(f"  반복 꼴 8x8 불일치 판: {m3} / 1000, 틱 평균 {ticks3[ticks3 > 0].mean():.1f}, "
          f"최대 {int(ticks3.max())}, 미수렴 {int((ticks3 == 0).sum())}")
    bad += m3
    print("[확인 7] JS-Python 비트 대조(앞 40판): 8x8 펼친·반복, 12x12 펼친, 사천성 (4,5,5)·(6,8,10)")
    d8 = P.maze_circuit_file()
    s45 = P.sichuan_circuit_file()
    _, r45, e45, _ = boards_for("sie", "9455c", 40, seed=9000 + 455, dims=(4, 5, 5))
    for name, cfile, bkey, mode, expect, maxticks in (
            ("maze_expanded_8x8", d8["파일"], "maze_9108c", "single", e8, 0),
            ("maze_iter_8x8", it["파일"], "maze_9108c", "step", outs3, int(ticks3[:ITER_JS_BOARDS].max()) + 2),
            ("maze_expanded_12x12", d12["파일"], "maze_9012c", "single", e12, 0),
            ("sie_4x5x5", s45["파일"], "sie_9455c", "single", e45, 0),
            ("sie_6x8x10", d68["파일"], "sie_9681c", "single", e68, 0)):
        bpath = os.path.join(BOARDDIR, f"{bkey}_v2.json")
        # 반복 꼴은 수렴 틱 안에 앞 40판만, 단일은 파일 전체에서 앞 40판
        if mode == "step":
            conv = [i for i in range(len(r8)) if ticks3[i] > 0][:ITER_JS_BOARDS]
            sub = os.path.join(BOARDDIR, f"checksub_{name}.json")
            write_js_boards(sub, [json.load(open(bpath, encoding="utf-8"))["rows"][i] for i in conv])
            bpath = sub
            expect_cmp = outs3[conv]
        else:
            sub = os.path.join(BOARDDIR, f"checksub_{name}.json")
            write_js_boards(sub, json.load(open(bpath, encoding="utf-8"))["rows"][:ITER_JS_BOARDS])
            bpath = sub
            expect_cmp = expect[:ITER_JS_BOARDS]
        js = js_stats_wrap(cfile, bpath, mode, ITER_JS_BOARDS, maxticks)
        if js.get("오류"):
            print(f"  {name}: 오류 {str(js['오류'])[:80]}")
            bad += 1
            mism = -1
        else:
            mism = compare_bits(js, expect_cmp)
            print(f"  {name}: 비트 불일치 {mism} / {ITER_JS_BOARDS}"
                  + ("" if mode != "step" else f", 틱 불일치 {sum(1 for i, tk in enumerate(js.get('틱', [])) if tk != int(ticks3[[j for j in range(len(r8)) if ticks3[j] > 0][:ITER_JS_BOARDS][i]]))}"))
            bad += (mism != 0)
        record({"종류": "검사_JS대조", "id": name, "비트동일": mism == 0, "판수": ITER_JS_BOARDS,
                "JS_통계": js.get("통계", {})})
    print("크기별 검사:", "불일치 없음" if bad == 0 else f"문제 {bad}건")
    return 0 if bad == 0 else 1


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "run"
    if mode == "check":
        return check()
    os.makedirs(OUT, exist_ok=True)
    record({"종류": "설정", "판_수": 2000, "케이스상한_초": TIME_LIMIT, "RAM_한계_MB": RAM_LIMIT_MB,
            "펼친꼴_한계_MB": EXPANDED_LIMIT // 2 ** 20, "JS_대조판_수": BOARD_KEEP,
            "기록주체": "size_run v3 (15:5x 재작성)"})
    for n in MAZE_SIZES:
        case_maze_expanded(n)
    for n in ITER_SIZES:
        case_maze_iter(n)
    for h, w, k in SIE_SIZES:
        case_sie(h, w, k)
    record({"종류": "전체완료"})
    print("재기 완료 — 원시 기록:", RESULTS)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, KeyError, OSError, TypeError) as exc:
        print(f"재기 실패: {exc}", file=sys.stderr)
        sys.exit(2)
