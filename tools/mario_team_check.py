#!/usr/bin/env python3
"""마리오 팀 검사. venv_board 파이썬(gym_super_mario_bros, nes_py)으로 돌린다. 없으면 건너뜀.
  1 관측 대조: py/mario_full_env.compat_obs 가 원본 rl_server/mario_tile_env.get_obs (227칸) 와 매 틱 같은지, 옛 규칙 사본이 원본 규칙과 같은지
  2 타일 창이 원본 RAM 버퍼와 같은 칸을 가리키는지, 평평한 벡터 길이 512 이하
  3 회로와 파이썬 기준 구현: 무작위 입력 틱 대조(반사·심판 각각, 기억 칸 포함) 어긋남 0
  4 심은 결함 4개를 대조가 잡는지
  5 실제 판 몇 개: 팀 갈래 5개를 돌려 틱마다 회로-기준 어긋남 0
사용: tools/mario_team_check.py [--light]
"""
import os
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
try:
    import numpy as np
    import gym_super_mario_bros  # noqa: F401
except Exception as e:  # noqa: BLE001
    print(f"마리오 검사 건너뜀: gym_super_mario_bros 없음 ({e.__class__.__name__})")
    sys.exit(0)
import mario_full_env as F  # noqa: E402
import mario_team as T  # noqa: E402

light = "--light" in sys.argv
# 바깥 원본(rl_server 의 mario_tile_env, 옛 규칙 사본 폴더)은 환경변수 또는 ~/.config/hwblocks/<rl_server|mario_mem> 첫 줄로 알려 줄 때만 대조한다.
# 경로는 저장소에 적지 않는다. 원본이 없으면 그 대조 두 건만 "건너뜀" 으로 통과 처리한다(원본이 있는데 어긋나면 실패).
def _outer(env, cfg):
    v = os.environ.get(env)
    if not v:
        try:
            v = (Path.home() / ".config/hwblocks" / cfg).read_text(encoding="utf-8").splitlines()[0].strip()
        except (OSError, IndexError):
            v = ""
    return v if v and Path(v).exists() else "/nonexistent"
RL = _outer("HW_RL_SERVER", "rl_server")
MEM = _outer("HW_MARIO_MEM", "mario_mem")
fails = []


def check(name, ok, detail=""):
    print(("통과 " if ok else "실패 ") + name + (f" ({detail})" if detail else ""))
    if not ok:
        fails.append(name)


# ---- 1, 2 관측 대조
env = F.MarioFull("1-1")
orig = None
if (Path(RL) / "mario_tile_env.py").exists():
    sys.path.insert(0, RL)
    from mario_tile_env import MarioTileEnv
    orig = MarioTileEnv()
    orig.reset()
env.reset()
rng = random.Random(5)
n_ticks = 150 if light else 600
bad_obs = bad_win = bad_rule = 0
mrule = None
if (Path(MEM) / "py/hwblocks_mario.py").exists():
    sys.path.insert(0, str(Path(MEM) / "py"))
    import hwblocks_mario as HM
    mrule = HM.mario_rule
mem_a, mem_b = [0], [0]
tick_n = 0
for t in range(n_ticks):
    a = rng.choice([1, 2, 4, 3, 2, 4, 1, 6])
    env.step(a)
    if orig is not None:
        orig.step(a)
    if env.done:
        env.reset()
        if orig is not None:
            orig.reset()
        continue
    tick_n += 1
    co = env.compat_obs()
    if orig is not None and co != orig.get_obs():
        bad_obs += 1
    # 타일 창의 마리오 열이 원본 버퍼 같은 칸과 같은 번호인가
    st = env.state()
    x = st["mario"]["x"]
    ram = env.ram
    for r_ in range(F.ROWS):
        for j in range(F.TB, F.NCOL, 5):
            wc = x // 16 - F.TB + j
            if st["tiles"][r_, j] != F.CAT_UNKNOWN:
                raw = int(ram[0x500 + (wc // 16 % 2) * 208 + r_ * 16 + wc % 16])
                if st["tiles"][r_, j] != F.tile_cat(raw):
                    bad_win += 1
    if env.flat(st).shape[0] != F.MarioFull.flat_dim() or F.MarioFull.flat_dim() > 512:
        bad_win += 1
    if mrule is not None:
        a1, mem_a = T.old_rule(co, mem_a)
        a2, mem_b = mrule(co, mem_b)
        if a1 != a2 or mem_a != list(mem_b):
            bad_rule += 1
check("관측 대조: 227칸 == 원본 mario_tile_env", orig is None or bad_obs == 0, f"어긋남 {bad_obs}/{tick_n}" if orig is not None else "원본 없음, 건너뜀")
check("타일 창 == RAM 버퍼, 평평한 벡터 길이 <= 512", bad_win == 0, f"어긋남 {bad_win}, 길이 {F.MarioFull.flat_dim()}")
check("옛 규칙 사본 == 원본 hwblocks_mario.mario_rule", mrule is None or bad_rule == 0, f"어긋남 {bad_rule}" if mrule else "원본 없음, 건너뜀")
env.close()
if orig:
    orig.close()


# ---- 3 회로 대 기준 구현 무작위 틱
def rand_reflex(r):
    return {"wall_px": r.choice([0, 10, 24, 28, 29, 60, 127]), "pit_px": r.choice([0, 12, 24, 25, 100, 127]),
            "en_dx": r.choice([0, 20, 44, 45, 127]), "en_dy": r.choice([-48, -25, -24, 0, 24, 25, 48]),
            "grounded": r.randint(0, 1), "stuck": r.choice([0, 5, 9, 10, 30]), "o_active": r.randint(0, 1),
            "o_jx": r.choice([-64, -25, -24, -1, 0, 1, 50, 255]), "o_hold": r.randint(0, 20), "o_run": r.randint(0, 1),
            "o_end": r.choice([-64, -1, 0, 1, 255]), "strict": r.randint(0, 1)}


def rand_judge(r):
    return {"u_pit": r.choice([0, 0, 1, 3]), "u_wall": r.choice([0, 0, 1, 2]), "u_enemy": r.choice([0, 0, 2]),
            "stale": r.choice([0, 0, 1]), "no_plan": r.choice([0, 0, 0, 1])}


def fuzz(c, n, seed):
    r = random.Random(seed)
    bad = 0
    c.reset()
    rm, jm = [0, 0], [0]
    for i in range(n):
        if i % 200 == 0:
            c.reset()
            rm, jm = [0, 0], [0]
        d = rand_reflex(r)
        o = c.reflex(d)
        ref, rm = T.reflex_ref(d, rm)
        bad += int(o != ref)
        d = rand_judge(r)
        o = c.judge(d)
        ref, jm = T.judge_ref(d, jm)
        bad += int(o != ref)
    return bad


NF = 1500 if light else 6000
c = T.Circuits()
check("회로 == 파이썬 기준 (반사·심판, 기억 칸 포함, 무작위 입력 틱)", fuzz(c, NF, 7) == 0, f"틱 {NF} x 2")
c.close()

# ---- 4 심은 결함
out = ROOT / "out" / "mario"
out.mkdir(parents=True, exist_ok=True)
rt = T.REFLEX_HWT.read_text()
jt = T.JUDGE_HWT.read_text()
plants = [("반사 near_wall 28 -> 8", "reflex", "크거나같다(28, wall_px)", "크거나같다(8, wall_px)"),
          ("반사 재량 켜짐 조건 뒤집기", "reflex", "정하기 live_ok = 그리고(아니다(strict)", "정하기 live_ok = 그리고((strict)"),
          ("심판 연속 반려 한도 3 -> 5", "judge", "정하기 allow = 크다(3, R)", "정하기 allow = 크다(5, R)"),
          ("심판 이유 순서(구덩이<->벽)", "judge", "고르기(크다(u_pit, 0), 1, 고르기(크다(u_wall, 0), 2,", "고르기(크다(u_pit, 0), 2, 고르기(크다(u_wall, 0), 1,")]
for name, which, old, new in plants:
    src = rt if which == "reflex" else jt
    if old not in src:
        check("심은 결함 " + name, False, "바꿀 글이 없음")
        continue
    if "(strict)" in new:
        new = new.replace("그리고((strict)", "그리고(strict")
    p = out / f"planted_{which}.hwt"
    p.write_text(src.replace(old, new))
    cc = T.Circuits(reflex=p if which == "reflex" else None, judge=p if which == "judge" else None)
    bad = fuzz(cc, 1500, 11)
    cc.close()
    check("심은 결함 잡힘: " + name, bad > 0, f"어긋남 {bad}")

# ---- 5 실제 판
env = F.MarioFull("1-1", max_steps=400 if light else 900)
c = T.Circuits()
tot_mis = 0
cl = {}
for b in ["reflex_only", "order_strict", "order_free", "judge", "judge_mem"]:
    mem = T.Memory() if b == "judge_mem" else None
    for ep in range(2 if light else 6):
        rec = T.play(env, b, random.Random(100 + ep), c, mem)
        tot_mis += rec["mismatch"]
        cl[b] = cl.get(b, 0) + rec["ticks"]
check("실제 판 5갈래: 틱마다 회로-기준 어긋남 0", tot_mis == 0, f"틱 {sum(cl.values())}, 어긋남 {tot_mis}")
# 판정 변화: 반려가 실제로 나오고 이유가 갈리는지(관문 자체 버그 유형 1,2)
rec = [T.play(env, "judge", random.Random(200 + e), c, None) for e in range(3 if light else 8)]
rej = sum(r["rejects"] for r in rec)
calls = sum(r["judge_calls"] for r in rec)
check("심판이 전건 승인도 전건 반려도 아님", 0 < rej < calls, f"반려 {rej}/{calls}")
c.close()
# 앞날 탐색(저장/복구) 뒤에도 reset 이 진짜 시작 지점으로 돌아가는가 (nes_py _backup 을 덮으면 reset 이 엉뚱한 곳으로 간다)
env.max_steps = 40
T.play_oracle(env, random.Random(1))
st0 = env.reset(random.Random(1))
check("탐색(저장/복구) 뒤 reset 이 시작 지점(x<=60)", st0["mario"]["x"] <= 60 and env.time_left() >= 390, f"x {st0['mario']['x']}")
env.close()
print("마리오 팀 검사 " + ("통과" if not fails else "실패: " + ", ".join(fails)))
sys.exit(1 if fails else 0)
