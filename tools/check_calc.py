#!/usr/bin/env python3
"""게임 수치 계산기 검사: 기본 공식과 최소 틱 계획(독립 다익스트라 대조)."""
import sys
from heapq import heappop, heappush
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
import hwblocks_calc as C

bad = 0


def ok(name, cond, extra=""):
    global bad
    print(("통과" if cond else "실패"), name, extra)
    bad += not cond


def raises(fn, exc=Exception):
    try:
        fn()
        return False
    except exc:
        return True


ok("remaining_hits: 100/10=10, 101/10=11, 0/10=0", C.remaining_hits(100, 10) == 10 and C.remaining_hits(101, 10) == 11 and C.remaining_hits(0, 10) == 0)
ok("remaining_hits: 30/30=1, 31/30=2", C.remaining_hits(30, 30) == 1 and C.remaining_hits(31, 30) == 2)
ok("ammo_needed: 5타 x 1탄=5, 0타=0", C.ammo_needed(5, 1) == 5 and C.ammo_needed(0, 1) == 0)
ok("ammo_shortfall: 탄 4에 5타 필요 -> 1모자람 1재장전", C.ammo_shortfall(4, 5, 1, 10) == (1, 1))
ok("ammo_shortfall: 탄 0에 12타 필요 -> 2재장전", C.ammo_shortfall(0, 12, 1, 10) == (12, 2))
ok("items_to_eat: hp 4, 피해 12, 회복 5 -> 2개", C.items_to_eat(4, 12, 5, 12) == 2)
ok("items_to_eat: 피해가 hp와 같아도 1개(체력 0은 패배)", C.items_to_eat(12, 12, 5, 12) == 1 and C.items_to_eat(11, 12, 5, 11) == 1)
ok("items_to_eat: 피해가 hp보다 작으면 0", C.items_to_eat(10, 12, 5, 6) == 0 and C.items_to_eat(5, 12, 5, 4) == 0)
ok("attacks_before: tick 0, 8틱, 3간격 -> 2회(3,6)", C.attacks_before(0, 8, 3) == 2)
ok("attacks_before: tick 1, 8틱, 3간격 -> 3회(3,6,9)", C.attacks_before(1, 8, 3) == 3)
ok("0 이하 공격력 오류", raises(lambda: C.remaining_hits(10, 0), ValueError) and raises(lambda: C.items_to_eat(1, 2, 0, 3), ValueError))
ok("빈 적 목록은 (0, [])", C.attack_plan([], 10) == (0, []))


def replay(enemies, seq, ammo=10, shot_damage=10, heavy_damage=30, shot_ammo=1, heavy_ammo=3, shot_ticks=1, heavy_ticks=2, mag=10):
    if not enemies:
        return 0 if not seq else None
    i, hp, ticks = 0, enemies[0], 0
    left = ammo
    for a in seq:
        if a == "SHOOT":
            assert left >= shot_ammo
            left -= shot_ammo; hp -= shot_damage; ticks += shot_ticks
        elif a == "HEAVY":
            assert left >= heavy_ammo
            left -= heavy_ammo; hp -= heavy_damage; ticks += heavy_ticks
        elif a == "RELOAD":
            assert left < mag
            left = mag; ticks += 2
        else:
            raise AssertionError(a)
        if hp <= 0:
            i += 1
            if i >= len(enemies):
                return ticks
            hp = enemies[i]
    return None


def min_ticks(enemies, ammo=10, shot_damage=10, heavy_damage=30, shot_ammo=1, heavy_ammo=3, shot_ticks=1, heavy_ticks=2, mag=10):
    """행동에 걸리는 틱 수를 비용으로 두고 다익스트라로 최단 시간을 구한다."""
    enemies = tuple(enemies)
    n = len(enemies)
    if not n:
        return 0
    start = (0, enemies[0], ammo)
    dist = {start: 0}
    q = [(0, start)]
    while q:
        d, st = heappop(q)
        if d != dist[st]:
            continue
        i, hp, left = st
        if i >= n:
            return d
        nxt = []
        if left >= shot_ammo:
            nh = hp - shot_damage
            ni = i + 1 if nh <= 0 else i
            nh2 = (enemies[i + 1] if i + 1 < n else 0) if nh <= 0 else nh
            nxt.append(((ni, nh2, left - shot_ammo), shot_ticks))
        if left >= heavy_ammo:
            nh = hp - heavy_damage
            ni = i + 1 if nh <= 0 else i
            nh2 = (enemies[i + 1] if i + 1 < n else 0) if nh <= 0 else nh
            nxt.append(((ni, nh2, left - heavy_ammo), heavy_ticks))
        if left < mag:
            nxt.append(((i, hp, mag), 2))
        for ns, w in nxt:
            candidate = d + w
            if ns not in dist or candidate < dist[ns]:
                dist[ns] = candidate
                heappush(q, (candidate, ns))
    raise ValueError("불가능")


problems = [([40, 20, 30, 10, 50, 20, 10, 40, 30, 20], 10), ([10], 3), ([20, 20], 2), ([30, 10, 20], 4), ([50], 6), ([40, 40, 10], 1)]
# 행동 수가 적어도 더 오래 걸릴 수 있다. 일반 사격 네 번이면 4틱이다.
ok("행동별 소요 시간 반영", min_ticks([20, 20], 4) == 4)
problems.append(([20, 20], 4))
for enemies, ammo in problems:
    ticks, seq = C.attack_plan(enemies, ammo)
    ref = min_ticks(enemies, ammo)
    replay_ticks = replay(enemies, seq, ammo)
    ok(f"계획 {enemies} 탄 {ammo}: 틱 {ticks} == 최단 시간 {ref}, 재생 {replay_ticks}", ticks == ref and replay_ticks == ticks and C.plan_durations(seq) == ticks)


def check_small_plans():
    checked = 0
    for count in (1, 2, 3):
        for enemies in product((10, 20, 30, 40, 50), repeat=count):
            for ammo in range(11):
                ticks, seq = C.attack_plan(enemies, ammo)
                ref = min_ticks(enemies, ammo)
                actual = replay(enemies, seq, ammo)
                if not (ticks == ref == actual == C.plan_durations(seq)):
                    ok("작은 전투", False, f"{enemies=} {ammo=} {ticks=} {ref=} {actual=} {seq=}")
                    return
                checked += 1
    ok(f"작은 전투 {checked}건에서 계획과 최단 시간, 재생 결과 일치", checked == 1705)


def check_one_enemy():
    """한 적과 기본 탄창을 가정해 공격 횟수 조합을 모두 세어 최소 시간을 구한다."""
    # 체력 80 이하는 한 탄창에 끝낼 수 있다. 같은 피해라면 장전은 한 번으로 충분하다.
    checked = 0
    for hp in (1, 9, 10, 11, 19, 20, 21, 29, 30, 31, 60, 79, 80):
        for ammo in range(11):
            expected = min(
                shots + 2 * heavy + (2 if shots + 3 * heavy > ammo else 0)
                for heavy in range(4) for shots in range(11 - 3 * heavy)
                if 10 * shots + 30 * heavy >= hp
            )
            ticks, seq = C.attack_plan([hp], ammo)
            if not (ticks == expected == min_ticks([hp], ammo) == replay([hp], seq, ammo)):
                ok("한 적의 공격 횟수 조합", False, f"{hp=} {ammo=} {ticks=} {expected=} {seq=}")
                return
            checked += 1
    ok(f"한 적의 공격 횟수 조합과 독립 대조 {checked}건", checked == 143)


ok("빈 목록은 0틱", min_ticks([]) == replay([], []) == 0 and replay([], ["SHOOT"]) is None)
ok("탄창보다 큰 공격만 있으면 계획 불가",
   raises(lambda: C.attack_plan([10], 0, mag_size=1, shot_ammo=2), ValueError)
   and raises(lambda: min_ticks([10], 0, mag=1, shot_ammo=2), ValueError))
ok("한 발 모자랄 때 재장전 비용 포함", C.attack_plan([10], 0) == (3, ["RELOAD", "SHOOT"]))
check_one_enemy()
check_small_plans()
print("실패 0건" if not bad else f"실패 {bad}건")
sys.exit(1 if bad else 0)
