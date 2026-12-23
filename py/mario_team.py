"""마리오 세 축 팀: 추론(작전안) -> 심판(검토·반려·쪼개기) -> 반사(매 틱 행동).

회로: examples/mario/mario_reflex.hwt (반사), mario_judge.hwt (심판). 노드 서버 tools/mario_node.js 로 매 틱 돌린다.
파이썬 기준 구현(reflex_ref, judge_ref)은 회로와 따로 쓴 것이고, 매 틱 같은 값이어야 한다.
추론은 손계산 작전안 생성기(파이썬)이고, 기억은 파이썬 고리 버퍼다(신경망툴 기억묶음으로 옮기지 않았다).
"""
import json
import random
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
import mario_full_env as F  # noqa: E402

REFLEX_HWT = ROOT / "examples/mario/mario_reflex.hwt"
JUDGE_HWT = ROOT / "examples/mario/mario_judge.hwt"

# ---- 상수 ----
K_JUDGE = 6          # 심판이 몇 틱마다 검토하나
D_REASON = 8         # 추론이 작전안을 올리는 데 걸리는 틱 (느리게)
SEG = 96             # 작전안이 낡았다고 보는 이동 거리 (px)
HORIZON = 240        # 작전안이 덮는 앞 거리 (px, 화면에서 보이는 끝까지)
LAT_PX = 96          # 추론 지연(D_REASON 틱 x 틱당 약 12px). 작전안은 이만큼 앞의 위험부터 다룬다(그 안쪽은 반사 몫).
SOLID = (F.CAT_GROUND, F.CAT_BRICK, F.CAT_Q_COIN, F.CAT_Q_POWER, F.CAT_PIPE, F.CAT_PLATFORM, F.CAT_OTHER)
LEAD = {"wall": 56, "pit": 32, "enemy": 52}
HOLD_WALL = {0: 6, 1: 7, 2: 9, 3: 11, 4: 13}   # 벽 높이(줄) -> A 를 누를 틱
HOLD_PIT = 10                                  # 폭 1칸 구덩이의 A 틱 (칸이 넓으면 칸마다 +2)
COVER_LO, COVER_HI = 72, 4     # 위험 앞 72..4 px 안에 점프 지점이 있으면 덮인 것

BRANCHES = ["random", "const_r", "const_rA", "const_rB", "const_rAB", "oldrule",
            "reflex_only", "order_strict", "order_free", "judge", "judge_mem", "oracle_search"]


# ---------------------------------------------------------------- 노드 서버
class Circuits:
    def __init__(self, reflex=None, judge=None):
        self.p = subprocess.Popen(["node", str(ROOT / "tools/mario_node.js"), str(reflex or REFLEX_HWT), str(judge or JUDGE_HWT)],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1, cwd=str(ROOT))
        self.head = json.loads(self.p.stdout.readline())

    def _cmd(self, m):
        self.p.stdin.write(json.dumps(m) + "\n")
        self.p.stdin.flush()
        r = json.loads(self.p.stdout.readline())
        if "err" in r:
            raise RuntimeError(r["err"])
        return r

    def reset(self):
        self._cmd({"c": 0, "reset": 1})
        self._cmd({"c": 1, "reset": 1})

    def reflex(self, d):
        return self._cmd({"c": 0, "in": d})["o"]

    def judge(self, d):
        return self._cmd({"c": 1, "in": d})["o"]

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


# ---------------------------------------------------------------- 파이썬 기준 구현 (회로와 따로 썼다)
def reflex_ref(i, mem):
    """mem = [J, P]. 회로 mario_reflex.hwt 와 같은 값을 내야 한다."""
    J, P = mem
    near_wall = 1 if i["wall_px"] <= 28 else 0
    near_pit = 1 if i["pit_px"] <= 24 else 0
    near_en = 1 if (i["en_dx"] <= 44 and -24 <= i["en_dy"] <= 24) else 0
    danger = 1 if (near_wall or near_pit or near_en) else 0
    live_ok = 1 if (i["strict"] == 0 and i["grounded"] == 1 and danger) else 0
    o_ok = 1 if (i["o_active"] == 1 and i["grounded"] == 1 and i["o_jx"] <= 0 and i["o_jx"] > -24) else 0
    free = 1 if (P == 0 and J < 1) else 0
    start_o = free & o_ok
    start_l = free & live_ok
    start = 1 if (start_o or start_l) else 0
    live_hold = 14 if near_wall else (12 if near_pit else 9)
    hold0 = i["o_hold"] if start_o else live_hold
    press = 1 if (start or J > 0) else 0
    nJ = hold0 - 1 if start else (J - 1 if J > 0 else 0)
    act = (4 if i["o_run"] else 2) if press else (3 if i["o_run"] else 1)
    if i["stuck"] >= 10:
        rep = 2
    elif i["o_active"] == 1 and i["o_end"] <= 0:
        rep = 1
    else:
        rep = 0
    return {"행동": act, "눌림": press, "재량": 1 if (start_l and not start_o) else 0, "보고": rep}, [nJ, press]


def judge_ref(i, mem):
    """mem = [R]. 회로 mario_judge.hwt 와 같은 값을 내야 한다."""
    R = mem[0]
    bad = 1 if (i["u_pit"] + i["u_wall"] + i["u_enemy"] + i["stale"] + i["no_plan"]) > 0 else 0
    allow = 1 if R < 3 else 0
    reject = bad & allow
    if i["no_plan"]:
        reason = 5
    elif i["u_pit"] > 0:
        reason = 1
    elif i["u_wall"] > 0:
        reason = 2
    elif i["u_enemy"] > 0:
        reason = 3
    elif i["stale"]:
        reason = 4
    else:
        reason = 0
    return {"판정": reject, "이유": reason if reject else 0, "강행": 1 if (bad and not allow) else 0}, [R + 1 if reject else 0]


# ---------------------------------------------------------------- 관측 -> 회로 입력(정수)
def _clip(v, lo, hi):
    return int(min(hi, max(lo, v)))


def column_flags(st, fr):
    """창의 열마다 (벽 여부, 바닥 없음 여부, 벽 높이). 열 인덱스 = 창 열."""
    T = st["tiles"]
    big = st["mario"]["power"] > 0
    body = [fr - 1, fr - 2] if big else [fr - 1]
    body = [r for r in body if 0 <= r < F.ROWS]
    n = T.shape[1]
    wall, pit, hgt = [False] * n, [False] * n, [0] * n
    for j in range(n):
        col = T[:, j]
        known = col[0] != F.CAT_UNKNOWN
        if not known:
            continue
        wall[j] = any(int(col[r]) in SOLID for r in body)
        if 0 <= fr <= 12:
            pit[j] = not any(int(col[r]) in SOLID for r in range(max(fr, 0), F.ROWS))
        h = 0
        r = fr - 1
        while r >= 0 and int(col[r]) in SOLID:
            h += 1
            r -= 1
        hgt[j] = h
    return wall, pit, hgt


def hazards(st, fr, reach=15):
    """눈앞 위험 목록. hx = 마리오에서 앞으로 몇 px."""
    m = st["mario"]
    xoff = m["x"] % 16
    wall, pit, hgt = column_flags(st, fr)
    out = []
    for d in range(1, reach + 1):
        j = F.TB + d
        if j >= len(wall):
            break
        hx = d * 16 - xoff
        if wall[j] and not wall[j - 1]:
            out.append({"type": "wall", "hx": hx, "h": hgt[j]})
        if pit[j] and not pit[j - 1]:
            w = 1
            while j + w < len(pit) and pit[j + w]:
                w += 1
            out.append({"type": "pit", "hx": hx, "w": w})
    for e in st["enemies"]:
        if e["state"] < 0x20 and 8 <= e["dx"] <= 160 and abs(e["dy"]) <= 24:
            out.append({"type": "enemy", "hx": e["dx"], "h": 0})
    out.sort(key=lambda h: h["hx"])
    return out


def reflex_inputs(st, fr, order, strict, stuck):
    """order = None 또는 dict(jx 절대 px, hold, run, end 절대 px)."""
    m = st["mario"]
    x = m["x"]
    xoff = x % 16
    wall, pit, _ = column_flags(st, fr)
    wall_px = pit_px = 127
    for d in range(1, 8):
        j = F.TB + d
        if wall[j]:
            wall_px = _clip(d * 16 - xoff, 0, 127)
            break
    for d in range(0, 8):
        j = F.TB + d
        if pit[j]:
            pit_px = _clip(d * 16 - xoff, 0, 127)
            break
    en_dx, en_dy = 127, 0
    for e in st["enemies"]:
        if e["state"] < 0x20 and -4 <= e["dx"] < en_dx:
            en_dx, en_dy = _clip(e["dx"], 0, 127), _clip(e["dy"], -48, 48)
    d = {"wall_px": wall_px, "pit_px": pit_px, "en_dx": en_dx, "en_dy": en_dy,
         "grounded": 1 if m["on_ground"] else 0, "stuck": _clip(stuck, 0, 30),
         "strict": 1 if strict else 0}
    if order is None:
        d.update({"o_active": 0, "o_jx": 255, "o_hold": 0, "o_run": 1, "o_end": 255})
    else:
        d.update({"o_active": 1, "o_jx": _clip(order["jx"] - x, -64, 255) if order["jx"] is not None else 255,
                  "o_hold": _clip(order["hold"], 0, 20), "o_run": order["run"],
                  "o_end": _clip(order["end"] - x, -64, 255)})
    return d


# ---------------------------------------------------------------- 추론: 작전안 생성기 + 기억
class Memory:
    """기억 칸: 실패한 지점, 반려 이유, 지나간 위험 요약. 고리 버퍼."""

    def __init__(self, cap=64):
        self.cap = cap
        self.fails = []      # (x, cause)
        self.rejects = []    # (x, reason)
        self.passed = []     # (x, type)

    @staticmethod
    def _push(lst, v, cap):
        lst.append(v)
        if len(lst) > cap:
            lst.pop(0)

    def add_fail(self, x, cause):
        self._push(self.fails, (x, cause), self.cap)

    def add_reject(self, x, reason):
        self._push(self.rejects, (x, reason), self.cap)

    def add_pass(self, x, typ):
        self._push(self.passed, (x, typ), self.cap)

    PATTERN = [(0, 0), (0, -3), (0, 3), (-12, -3), (12, 3), (-12, 3), (12, -3), (0, -6)]

    def offset(self, ax, typ):
        """이 자리 근처에서 몇 번 실패했나(k)에 따라 시도 순서표에서 (앞당김 px, A 틱 변화)를 고른다."""
        k = sum(1 for fx, c in self.fails if abs(fx - ax) <= 56)
        dl, dh = self.PATTERN[k % len(self.PATTERN)] if k else (0, 0)
        if typ == "enemy" and any(r == 3 and abs(rx - ax) <= 64 for rx, r in self.rejects):
            dl -= 8
        return dl, dh


def make_plan(st, fr, tick, mem=None, lat=0):
    """작전안 = 점프 지점 목록(절대 px). 추론은 지금 보이는 것만 본다(느리고 거친 손계산)."""
    x = st["mario"]["x"]
    jumps = []
    for hz in hazards(st, fr):
        if hz["hx"] < lat:
            continue
        ax = x + hz["hx"]
        lead = LEAD[hz["type"]]
        dh = 0
        if mem is not None:
            dl, dh = mem.offset(ax, hz["type"])
            lead -= dl
        if hz["type"] == "wall":
            hold = HOLD_WALL[min(hz["h"], 4)]
        elif hz["type"] == "pit":
            hold = min(20, HOLD_PIT + 2 * (hz["w"] - 1))
        else:
            hold = 9
        hold = min(20, max(3, hold + dh))
        jx = max(ax - lead, x)
        if jumps and jx - jumps[-1]["jx"] < 24:
            jumps[-1]["hold"] = max(jumps[-1]["hold"], hold)
            continue
        jumps.append({"jx": jx, "hold": hold, "type": hz["type"], "ax": ax})
    n_en = sum(1 for e in st["enemies"] if e["state"] < 0x20)
    return {"x0": x, "end": x + HORIZON, "t0": tick, "jumps": jumps, "n_en": n_en, "run": 1, "lat": lat}


def uncovered(plan, st, fr):
    """심판이 본 지금 상황에서 작전안이 덮지 못한 위험 수 (구덩이, 벽, 적)."""
    x = st["mario"]["x"]
    u = {"pit": 0, "wall": 0, "enemy": 0}
    for hz in hazards(st, fr, reach=8):
        ax = x + hz["hx"]
        if ax > plan["end"] or ax < plan["x0"] + plan.get("lat", 0):
            continue
        ok = any(ax - COVER_LO <= j["jx"] <= ax - COVER_HI for j in plan["jumps"])
        if not ok:
            u[hz["type"]] += 1
    return u


def split_order(plan, x):
    """심판의 쪼개기: 작전안에서 지금부터 반사가 담을 한 조각(다음 점프 하나)을 오더로 낸다."""
    nxt = None
    for j in plan["jumps"]:
        if j["jx"] > x - 24:
            nxt = j
            break
    if nxt is None:
        return {"jx": None, "hold": 0, "run": plan["run"], "end": plan["end"]}
    return {"jx": nxt["jx"], "hold": nxt["hold"], "run": plan["run"], "end": nxt["jx"] + 40}


# ---------------------------------------------------------------- 옛 손계산 규칙 (기존 설계 py/hwblocks_mario.py 에서 옮김)
_f32 = np.float32


def _rec255(v):
    return int(np.floor(_f32(_f32(_f32(255) * _f32(v)) + _f32(0.5))))


def old_rule(obs, mem):
    """원본 hwblocks_mario.mario_rule 사본(대조: tools/mario_team_check.py). 앞 벽·구덩이·적이면 A 를 8틱."""
    tile = obs[:208]
    mx, my = _rec255(obs[223]), _rec255(obs[224])
    mcol = min(mx // 16, 15)
    support = min((my + 32) // 16 - 2, 12)
    wall = pit = enemy = 0
    for d in (1, 2):
        cc = min(mcol + d, 15)
        for rr in (support - 1, support - 2):
            if tile[max(rr, 0) * 16 + cc] != 0:
                wall = 1
        if tile[max(min(support, 12), 0) * 16 + cc] == 0:
            pit = 1
    for k in range(5):
        ex, ey, act = _rec255(obs[208 + 3 * k]), _rec255(obs[209 + 3 * k]), obs[210 + 3 * k]
        if act != 0 and 0 <= ex - mx <= 48 and -32 <= ey - my <= 32:
            enemy = 1
    left = int(mem[0])
    danger = 1 if (wall or pit or enemy) else 0
    action = F.A_RIGHT_A if (left > 0 or danger) else F.A_RIGHT
    return action, [min(max(left + (8 if danger else 0) - 1, 0), 15)]


# ---------------------------------------------------------------- 한 판
def classify_end(env, st, stuck_hist):
    if env.flag:
        return "깃발"
    r = env.ram
    if int(r[0xB5]) > 1 or int(r[0xCE]) >= 230:
        return "구덩이"
    if env.time_left() <= 1:
        return "시간초과"
    if env.steps >= env.max_steps:
        return "걸음상한(막힘)" if stuck_hist else "걸음상한"
    for e in st["enemies"]:
        if abs(e["dx"]) <= 40 and abs(e["dy"]) <= 40:
            return "적"
    return "기타"


def play(env, branch, ep_rng, circ, mem=None, record_ticks=False):
    """한 판. 반환 = 기록 dict. circ 는 팀 갈래에서만 쓴다."""
    if branch == "oracle_search":
        return play_oracle(env, ep_rng)
    st = env.reset(ep_rng)
    team = branch in ("reflex_only", "order_strict", "order_free", "judge", "judge_mem")
    use_plan = branch in ("order_strict", "order_free", "judge", "judge_mem")
    use_judge = branch in ("judge", "judge_mem")
    strict = branch == "order_strict"
    if team:
        circ.reset()
    rmem, jmem = [0, 0], [0]
    omem = [0]
    plan = None
    pending = None           # (ready_tick, plan)
    order = None
    fr = st["mario"]["feet_row"]
    stuck = 0
    last_x = st["mario"]["x"]
    n_judge = n_reject = n_force = 0
    reasons = {}
    n_over = n_jump_ticks = n_mis = 0
    n_plan = 0
    last_judge_t = -99
    last_en = 0
    last_jump_t = -99
    hist_x = []
    t = 0
    reject_pending_reason = 0
    snap = None
    while not env.done:
        m = st["mario"]
        x = m["x"]
        if m["on_ground"]:
            fr = m["feet_row"]
        stuck = stuck + 1 if x <= last_x else 0
        last_x = x
        hist_x.append(x)
        act = 0
        if branch == "random":
            act = ep_rng.randrange(7)
        elif branch.startswith("const_"):
            act = {"const_r": 1, "const_rA": 2, "const_rB": 3, "const_rAB": 4}[branch]
        elif branch == "oldrule":
            act, omem = old_rule(env.compat_obs(), omem)
        else:
            # ---- 추론 -> 심판 -> 오더
            if use_plan:
                n_en = sum(1 for e in st["enemies"] if e["state"] < 0x20)
                if pending is not None and t >= pending[0]:
                    cand, pending = pending[1], None
                    n_plan += 1
                    if use_judge:
                        u = uncovered(cand, st, fr)
                        ji = {"u_pit": min(u["pit"], 8), "u_wall": min(u["wall"], 8), "u_enemy": min(u["enemy"], 8),
                              "stale": 0, "no_plan": 0}
                        jo = circ.judge(ji)
                        jr, jmem = judge_ref(ji, jmem)
                        n_mis += int(jo != jr)
                        n_judge += 1
                        if jo["판정"] == 1:
                            n_reject += 1
                            reasons[jo["이유"]] = reasons.get(jo["이유"], 0) + 1
                            if mem is not None:
                                mem.add_reject(x, jo["이유"])
                            pending = (t + D_REASON, make_plan(st, fr, t, mem, LAT_PX))
                            cand = None
                        else:
                            n_force += jo["강행"]
                    if cand is not None:
                        plan = cand
                        order = split_order(plan, x)
                need_plan = False
                if plan is None and pending is None:
                    if t == 0:
                        plan = make_plan(st, fr, t, mem)       # 첫 작전안은 판 시작 전에 짠 것
                        n_plan += 1
                        order = split_order(plan, x)
                    else:
                        need_plan = True
                if use_judge:
                    surprise = n_en > last_en or stuck >= 10
                    if plan is not None and pending is None and (t - last_judge_t >= K_JUDGE or surprise):
                        last_judge_t = t
                        u = uncovered(plan, st, fr)
                        stale = 1 if (x - plan["x0"] >= SEG or x >= plan["end"] - 24 or stuck >= 10) else 0
                        ji = {"u_pit": min(u["pit"], 8), "u_wall": min(u["wall"], 8), "u_enemy": min(u["enemy"], 8),
                              "stale": stale, "no_plan": 0}
                        jo = circ.judge(ji)
                        jr, jmem = judge_ref(ji, jmem)
                        n_mis += int(jo != jr)
                        n_judge += 1
                        if jo["판정"] == 1:
                            n_reject += 1
                            reasons[jo["이유"]] = reasons.get(jo["이유"], 0) + 1
                            if mem is not None:
                                mem.add_reject(x, jo["이유"])
                            need_plan = True
                        else:
                            n_force += jo["강행"]
                            order = split_order(plan, x)
                else:
                    if plan is not None and (x - plan["x0"] >= SEG or x >= plan["end"] - 24 or stuck >= 10):
                        need_plan = pending is None
                last_en = n_en
                if need_plan and pending is None:
                    pending = (t + D_REASON, make_plan(st, fr, t, mem, LAT_PX))
            ri = reflex_inputs(st, fr, order if use_plan else None, strict, stuck)
            ro = circ.reflex(ri)
            rr, rmem = reflex_ref(ri, rmem)
            n_mis += int(ro != rr)
            act = ro["행동"]
            n_over += ro["재량"]
            if ro["눌림"]:
                n_jump_ticks += 1
            if ro["눌림"] and t - last_jump_t > 12:
                last_jump_t = t
            if ro["보고"] == 1 and use_plan and plan is not None:
                order = split_order(plan, x)
            snap = {"plan": plan, "ri": ri}
        env.step(act)
        st = env.state()
        t += 1
    # ---- 끝 처리
    stuck_end = len(hist_x) > 100 and hist_x[-1] - hist_x[-100] < 8
    cause = classify_end(env, st, stuck_end)
    rec = {"clear": bool(env.flag), "max_x": env.max_x, "ticks": t, "cause": cause, "end_x": st["mario"]["x"],
           "power": st["mario"]["power"], "judge_calls": n_judge, "rejects": n_reject, "forced": n_force,
           "reasons": reasons, "overrides": n_over, "press_ticks": n_jump_ticks, "mismatch": n_mis, "plans": n_plan}
    if team and cause not in ("깃발",):
        # 죽음 진단: 마지막 위험과 작전안·점프 상황
        hz = hazards(st, fr, reach=4)
        near = min(hz, key=lambda h: abs(h["hx"])) if hz else None
        p = snap["plan"] if snap else None
        covered = None
        if near is not None and p is not None:
            ax = st["mario"]["x"] + near["hx"]
            covered = any(ax - COVER_LO <= j["jx"] <= ax - COVER_HI for j in p["jumps"])
        rec["diag"] = {"hazard": near["type"] if near else None, "covered": covered,
                       "jumped_recent": (t - last_jump_t) <= 14, "has_plan": p is not None}
    if mem is not None and cause not in ("깃발",):
        mem.add_fail(st["mario"]["x"], cause)
    if mem is not None and cause == "깃발":
        mem.add_pass(env.max_x, "clear")
    return rec


# ---------------------------------------------------------------- 천장 시험: 앞날을 굴려 보는 탐색 추론 (진단용)
ORACLE_HOLDS = (0, 6, 9, 12, 15)   # 0 = 지금은 안 뜀(반사 규칙에 맡김)
ORACLE_ROLL = 24                   # 후보마다 앞으로 굴릴 틱


def _snap(env):
    # 주의: nes_py 의 _backup 은 슈퍼마리오 환경이 reset 용으로 쓰는 저장 칸이라 덮으면 안 된다. dump_state 를 쓴다.
    return (env.env.unwrapped.dump_state(), env.steps, env.max_x, env.done, env.flag)


def _restore(env, s):
    env.env.unwrapped.load_state(s[0])
    env.env.unwrapped.done = False     # nes_py 가 죽은 판의 끝 표시를 안 지운다
    _, env.steps, env.max_x, env.done, env.flag = s


def _live_input(env, st, fr, stuck):
    return reflex_inputs(st, fr, None, False, stuck)


def play_oracle(env, ep_rng):
    """반사 규칙(현장 눈앞)을 기본으로, 점프 직전에 점프 길이 5가지를 24틱씩 실제로 굴려 가장 멀리 안 죽고 가는 쪽을 고른다.
    추론이 앞날 탐색을 할 수 있다면 클리어가 되는가를 보는 천장 시험이다(작전안·심판·회로는 쓰지 않는다)."""
    st = env.reset(ep_rng)
    rmem = [0, 0]
    fr = st["mario"]["feet_row"]
    last_x = st["mario"]["x"]
    stuck = 0
    t = 0
    n_dec = 0
    jumps_forced = 0
    hist_x = []

    def run_default(n, first=None):
        """첫 틱에 first=(hold) 점프를 강제하고 이어서 기본 규칙으로 n틱. 반환 점수."""
        nonlocal rmem
        mem = list(rmem)
        s_ = env.state()
        f_ = fr
        stk = stuck
        lx = s_["mario"]["x"]
        for k in range(n):
            m_ = s_["mario"]
            if m_["on_ground"]:
                f_ = m_["feet_row"]
            stk = stk + 1 if m_["x"] <= lx else 0
            lx = m_["x"]
            ri = reflex_inputs(s_, f_, None, False, stk)
            if k == 0 and first:
                mem = [first - 1, 1]
                act = 4
            else:
                ro, mem = reflex_ref(ri, mem)
                act = ro["행동"]
            env.step(act)
            if env.done:
                break
            s_ = env.state()
        dead = env.done and not env.flag
        sc = env.max_x + (5000 if env.flag else 0) - (1000 if dead else 0)
        return sc

    while not env.done:
        m = st["mario"]
        if m["on_ground"]:
            fr = m["feet_row"]
        stuck = stuck + 1 if m["x"] <= last_x else 0
        last_x = m["x"]
        hist_x.append(m["x"])
        ri = reflex_inputs(st, fr, None, False, stuck)
        near = min(ri["wall_px"], ri["pit_px"], ri["en_dx"]) <= 96
        if near and m["on_ground"] and rmem[0] == 0 and rmem[1] == 0:
            n_dec += 1
            snap = _snap(env)
            best, best_h = None, 0
            for h in ORACLE_HOLDS:
                sc = run_default(ORACLE_ROLL, first=h if h else None)
                _restore(env, snap)
                if best is None or sc > best:
                    best, best_h = sc, h
            if best_h:
                jumps_forced += 1
                rmem = [best_h - 1, 1]
                act = 4
            else:
                ro, rmem = reflex_ref(ri, rmem)
                act = ro["행동"]
        else:
            ro, rmem = reflex_ref(ri, rmem)
            act = ro["행동"]
        env.step(act)
        st = env.state()
        t += 1
    stuck_end = len(hist_x) > 100 and hist_x[-1] - hist_x[-100] < 8
    cause = classify_end(env, st, stuck_end)
    return {"clear": bool(env.flag), "max_x": env.max_x, "ticks": t, "cause": cause, "end_x": st["mario"]["x"],
            "power": st["mario"]["power"], "judge_calls": 0, "rejects": 0, "forced": 0, "reasons": {}, "overrides": 0,
            "press_ticks": jumps_forced, "mismatch": 0, "plans": n_dec}
