#!/usr/bin/env python3
"""게임 수치 계산기 전후 플레이 타임 비교 (합성 보급품 던전 게임).

계산기 없음: 체력 4 이하면 먹기, 탄 3개 이상이면 무조건 강타, 남으면 사격, 없으면 재장전.
계산기 있음: hwblocks_calc 의 attack_plan(최소 틱 공격 계획)·attacks_before·items_to_eat 사용.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
import hwblocks_calc as C

MAXHP = 12
POT0 = 4
ATTACK_EVERY = 3
DMG = 2
HEAL = 5
SHOT = dict(shot_damage=10, heavy_damage=30, shot_ammo=1, heavy_ammo=3, shot_ticks=1, heavy_ticks=2, mag_size=10)
SHOT_AMMO, HEAVY_AMMO, MAG = 1, 3, 10


def simulate(enemies, policy):
    enemies = list(enemies)
    idx, ehp = 0, enemies[0]
    hp, pot, ammo, tick = MAXHP, POT0, MAG, 0
    eaten = 0
    while idx < len(enemies) and hp > 0:
        a = policy(hp=hp, pot=pot, ammo=ammo, idx=idx, ehp=ehp, tick=tick, enemies=enemies)
        if a == "EAT":
            dur = 1
            if pot > 0 and hp < MAXHP:
                pot -= 1; hp = min(MAXHP, hp + HEAL); eaten += 1
        elif a == "RELOAD":
            dur = 2
            if ammo < MAG:
                ammo = MAG
        elif a == "SHOOT":
            dur = 1
            if ammo >= SHOT_AMMO:
                ammo -= SHOT_AMMO; ehp -= SHOT["shot_damage"]
        elif a == "HEAVY":
            dur = 2
            if ammo >= HEAVY_AMMO:
                ammo -= HEAVY_AMMO; ehp -= SHOT["heavy_damage"]
        else:
            dur = 1
        for _ in range(dur):
            tick += 1
            if tick % ATTACK_EVERY == 0:
                hp -= DMG
        if ehp <= 0 and idx < len(enemies):
            idx += 1
            if idx < len(enemies):
                ehp = enemies[idx]
    return {"win": idx >= len(enemies) and hp > 0, "ticks": tick, "hp": hp, "pot_left": pot,
            "eaten": eaten, "enemies_left": max(0, len(enemies) - idx)}


def naive(hp, pot, ammo, idx, ehp, tick, enemies):
    if hp <= 4 and pot > 0:
        return "EAT"
    if ammo >= HEAVY_AMMO:
        return "HEAVY"
    if ammo >= SHOT_AMMO:
        return "SHOOT"
    return "RELOAD"


def calc_policy(hp, pot, ammo, idx, ehp, tick, enemies):
    rest = [ehp] + list(enemies[idx + 1:])
    ticks, seq = C.attack_plan(rest, ammo, **SHOT)
    incoming = C.attacks_before(tick, ticks, ATTACK_EVERY) * DMG
    need = C.items_to_eat(hp, MAXHP, HEAL, incoming)
    if need > 0 and pot > 0 and hp <= MAXHP - HEAL + DMG:
        return "EAT"
    if not seq:
        return "RELOAD"
    return seq[0]


LAYOUTS = {
    "A 10일반": [40, 20, 30, 10, 50, 20, 10, 40, 30, 20],
    "B 작은무리": [10, 20, 10, 30, 10, 20, 50, 10, 20, 10],
    "C 균일": [30, 30, 30, 30, 30, 30],
    "D 큰보스": [80, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    "E 무거움": [50, 50, 50, 50, 50],
    "F 잔챙이": [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
}


def main():
    print(f"게임: hp={MAXHP}, 포션={POT0}, 공격={ATTACK_EVERY}틱마다 {DMG}, 회복={HEAL}, 탄={MAG}, 샷 10/1탄/1틱, 강타 30/3탄/2틱")
    tot_n = tot_c = wins_n = wins_c = eaten_n = eaten_c = 0
    for name, enemies in LAYOUTS.items():
        n = simulate(enemies, naive)
        c = simulate(enemies, calc_policy)
        tot_n += n["ticks"]; tot_c += c["ticks"]
        wins_n += n["win"]; wins_c += c["win"]
        eaten_n += n["eaten"]; eaten_c += c["eaten"]
        print(f"{name:10s} 없음 win={int(n['win'])} ticks={n['ticks']:3d} eaten={n['eaten']} | "
              f"있음 win={int(c['win'])} ticks={c['ticks']:3d} eaten={c['eaten']} | 절감 {n['ticks']-c['ticks']:+d}틱")
    print(f"합계: 없음 {tot_n}틱 승 {wins_n}/{len(LAYOUTS)} 먹은 아이템 {eaten_n} | "
          f"있음 {tot_c}틱 승 {wins_c}/{len(LAYOUTS)} 먹은 아이템 {eaten_c} | 절감 {tot_n-tot_c}틱 ({100*(tot_n-tot_c)/tot_n:.1f}%)")


if __name__ == "__main__":
    main()
