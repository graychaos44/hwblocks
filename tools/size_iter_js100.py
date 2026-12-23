#!/usr/bin/env python3
"""보완 재기(10-28 이어달리기) — 반복 꼴 JS 비트 대조 앞 100판 + 48·64 BFS 2000판.

이유: 지시서 3번은 "JS 와 파이썬 비트 대조: 크기마다 앞 100판" 이지만
기존 반복 꼴 기록(size_run ITER_JS_BOARDS=40)은 앞 40판이고, 48x48·64x64는
평가에서 시간 넘음으로 JS 대조 기록이 아예 없다. 두 크기의 "BFS 실행 초" 도
평가 중단으로 빈 칸이었다. 회로는 메인 재기가 만든 파일을 그대로 쓰고(다시 만들지 않음),
판도 같은 보드 파일(maze_{n}i_v2.json)의 앞 100판을 쓴다.
connections/size/results.jsonl 에 새 줄로만 덧붙이고 기존 줄은 건드리지 않는다.
15분 상한·RAM 상한은 size_run 과 같은 것을 쓴다.
"""
from __future__ import annotations

import json
import os
import subprocess
import time

import numpy as np

import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import size_run  # noqa: E402  (record/guard/Over/js_stats_wrap/BOARDDIR 재사용)
import size_bfs  # noqa: E402
import hwblocks_paths as P  # noqa: E402

CIRC = os.path.join(size_run.ROOT, "connections", "size", "circuits", "maze_iter")
BOARDS = os.path.join(size_run.ROOT, "connections", "size", "boards")
KEEP = 100                      # 지시서가 요구한 앞 판 수


def supplement(n: int) -> None:
    case = f"maze_iter_{n}x{n}"
    size_run.record({"종류": "시작", "id": case, "꼴": "반복 꼴 보완", "N": n})
    rec: dict = {"종류": "케이스", "id": case, "꼴": "반복 꼴", "N": n,
                 "항목": "JS 비트 대조 앞 100판 (보완)",
                 "이유": "지시서는 크기마다 앞 100판인데 기존 반복 꼴 기록은 40판(시간 절감)이었고 "
                         "48·64는 평가 시간 넘음으로 JS 대조 기록이 없어 새 줄로 보완"}
    t0 = time.time()
    try:
        cfile = os.path.join(CIRC, f"maze_iter_{n}x{n}.json")
        c = json.load(open(cfile, encoding="utf-8"))   # 메인 재기가 만든 파일을 그대로 쓴다
        data = json.load(open(os.path.join(BOARDS, f"maze_{n}i_v2.json"), encoding="utf-8"))
        rows = np.array(data["rows"][:KEEP], np.float32)
        expect = np.array(data["answers"][:KEEP], np.float32)
        rec["판 출처"] = f"maze_{n}i_v2.json 앞 {KEEP}판(메인과 같은 판)"
        t = time.time()
        outs, ticks = P.iter_eval(c, rows, max_ticks=2 * n * n + 4)
        rec["평가_초"] = round(time.time() - t, 1)
        rec["미수렴"] = int((ticks == 0).sum())
        rec["틱_평균"] = round(float(ticks[ticks > 0].mean()), 2) if (ticks > 0).any() else None
        rec["틱_최대"] = int(ticks.max())
        size_run.guard(t0, "보완 평가")
        jpath = os.path.join(BOARDS, f"jssup_maze_iter_{n}x{n}.json")
        with open(jpath, "w", encoding="utf-8") as fh:
            json.dump({"rows": data["rows"][:KEEP]}, fh, ensure_ascii=False)
        # 15분 상한을 JS 단계에서도 지킨다: 남은 시간만큼만 JS에 준다.
        left = int(size_run.TIME_LIMIT - (time.time() - t0) - 5)
        if left < 60:
            raise size_run.Over("시간 넘음(JS 대조 전)")
        args = ["node", size_run.JS, cfile, jpath, "step", str(KEEP), str(int(ticks.max()) + 2)]
        try:
            proc = subprocess.run(args, capture_output=True, text=True, timeout=left)
        except subprocess.TimeoutExpired:
            rec.update(결과="시간 넘음(JS 대조)", JS_한도_초=left,
                       총_초=round(time.time() - t0, 1))
            size_run.record(rec)
            return
        try:
            js = json.loads(proc.stdout.strip().splitlines()[-1])
        except (ValueError, IndexError):
            js = {"오류": (proc.stdout or proc.stderr)[:300]}
        size_run.js_stats(js, rec, outs)
        if rec.get("JS_오류"):
            rec.update(결과="오류(JS 실행)", 총_초=round(time.time() - t0, 1))
            size_run.record(rec)
            return
        rec["JS_틱불일치"] = sum(1 for i, tk in enumerate(js.get("틱", [])) if tk != int(ticks[i]))
        rec["총_초"] = round(time.time() - t0, 1)
        rec["결과"] = "완료"
    except size_run.Over as exc:
        rec.update(결과=str(exc), 총_초=round(time.time() - t0, 1))
    except Exception as exc:  # noqa: BLE001 — 실패도 원시 기록
        rec.update(결과="오류", 이유=f"{type(exc).__name__}: {exc}"[:200],
                   총_초=round(time.time() - t0, 1))
    size_run.record(rec)


def supplement_bfs(n: int) -> None:
    """48·64 반복 꼴은 메인 재기가 평가에서 시간 넘음이라 BFS 항목이 빈 칸이었다. 그 항목만 채운다."""
    rec: dict = {"종류": "케이스", "id": f"maze_iter_{n}x{n}", "꼴": "반복 꼴", "N": n,
                 "항목": "BFS 2000판 (보완)",
                 "이유": "메인 재기가 평가에서 시간 넘음으로 BFS 항목이 비어 있어 새 줄로 보완"}
    t0 = time.time()
    try:
        data = json.load(open(os.path.join(BOARDS, f"maze_{n}i_v2.json"), encoding="utf-8"))
        rows = np.array(data["rows"], np.float32)
        expect = np.array(data["answers"], np.float32)
        dt, agree = size_bfs.bench_maze(n, rows, expect, len(rows))
        rec["BFS_초"] = round(dt, 1)
        rec["BFS_판정일치"] = agree
        rec["총_초"] = round(time.time() - t0, 1)
        rec["결과"] = "완료"
    except Exception as exc:  # noqa: BLE001
        rec.update(결과="오류", 이유=f"{type(exc).__name__}: {exc}"[:200],
                   총_초=round(time.time() - t0, 1))
    size_run.record(rec)


def main() -> int:
    size_run.record({"종류": "보완설정", "JS_대조판_수": KEEP,
                     "주의": "지시서는 반복 꼴도 앞 100판 대조. 메인 기록은 40판이었고 48·64는 평가 시간 넘음으로 JS·BFS 빈 칸이라 이 두 항목만 새 줄로 보완. 표·결론 없음.",
                     "케이스상한_초": size_run.TIME_LIMIT, "RAM_한계_MB": size_run.RAM_LIMIT_MB})
    for n in size_run.ITER_SIZES:
        supplement(n)
    for n in (48, 64):
        supplement_bfs(n)
    size_run.record({"종류": "보완완료"})
    print("보완 재기 완료 — 원시 기록:", size_run.RESULTS)
    return 0


if __name__ == "__main__":
    sys.exit(main())
