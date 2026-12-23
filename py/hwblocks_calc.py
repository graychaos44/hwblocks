"""게임 수치 계산기 (임시 구현).

게임 오토가 진행에 필요한 숫자 계산을 한곳에 모은다.
  - 남은 처치 수: remaining_hits(hp, damage)
  - 먹어야 할 아이템 수: items_to_eat(hp, max_hp, heal, incoming_damage)
  - 필요한 탄 수 / 모자란 탄 수: ammo_needed(...), ammo_shortfall(...)
  - 남은 제한 시간 안의 공격 횟수: attacks_before(tick, extra_ticks, every)
  - 공격·재장전 최소 틱 계획: attack_plan(...)  (다이나믹 프로그래밍)
모든 함수는 순수 계산이고, 게임/화면 접근은 하지 않는다.
"""
from functools import lru_cache
import math

INF = 10 ** 12


def _positive(value, name):
    if value <= 0:
        raise ValueError(f"{name}는 0보다 커야 합니다 (받은 값 {value!r})")
    return value


def remaining_hits(hp, damage):
    """상대 체력 hp를 damage로 처치할 때 필요한 타격 수(올림). 이미 죽었으면 0."""
    _positive(damage, "damage")
    if hp <= 0:
        return 0
    return int(math.ceil(hp / damage - 1e-12))


def ammo_needed(hits, ammo_per_hit=1):
    """필요 타격 수를 탄으로 바꿀 때 필요한 탄 수(올림)."""
    return int(math.ceil(_positive(hits, "hits") * _positive(ammo_per_hit, "ammo_per_hit") - 1e-12)) if hits > 0 else 0


def ammo_shortfall(ammo, hits, ammo_per_hit=1, mag_size=1):
    """현재 탄으로 부족한 수와 추가로 필요한 재장전 횟수."""
    _positive(mag_size, "mag_size")
    need = ammo_needed(hits, ammo_per_hit)
    short = max(0, need - ammo)
    reloads = int(math.ceil(short / mag_size)) if short else 0
    return short, reloads


def items_to_eat(hp, max_hp, heal, incoming_damage, min_hp=1):
    """앞으로 incoming_damage를 입을 때 min_hp(기본 1) 이상 남기려고 먹어야 할 아이템 수(올림)."""
    _positive(heal, "heal")
    missing = max(0, incoming_damage - hp + min_hp)
    if missing <= 0:
        return 0
    return int(math.ceil(missing / heal - 1e-12))


def attacks_before(tick, extra_ticks, every):
    """tick 이후 extra_ticks 동안 every 간격 공격이 몇 번 들어오는지(딱 나뉘는 지점 포함)."""
    _positive(every, "every")
    if extra_ticks <= 0:
        return 0
    return (tick + extra_ticks) // every - tick // every


def attack_plan(enemies, ammo, shot_damage=10, heavy_damage=30, shot_ammo=1, heavy_ammo=3,
                shot_ticks=1, heavy_ticks=2, mag_size=10):
    """남은 적 체력 목록과 현재 탄으로 최소 틱에 모두 처치하는 행동 목록을 계산.
    행동: 'SHOOT', 'HEAVY', 'RELOAD'. 반환: (총 틱, 행동 목록).
    불가능하면 ValueError."""
    _positive(shot_damage, "shot_damage")
    _positive(heavy_damage, "heavy_damage")
    _positive(shot_ammo, "shot_ammo")
    _positive(heavy_ammo, "heavy_ammo")
    _positive(shot_ticks, "shot_ticks")
    _positive(heavy_ticks, "heavy_ticks")
    _positive(mag_size, "mag_size")
    enemy_tuple = tuple(int(h) for h in enemies if h > 0)
    if not enemy_tuple:
        return 0, []
    n = len(enemy_tuple)

    @lru_cache(None)
    def best(i, hp, left):
        if i >= n:
            return 0, ()
        choices = []
        if left >= shot_ammo:
            nh = hp - shot_damage
            if nh <= 0:
                t, seq = best(i + 1, enemy_tuple[i + 1] if i + 1 < n else 0, left - shot_ammo)
            else:
                t, seq = best(i, nh, left - shot_ammo)
            choices.append((shot_ticks + t, ("SHOOT",) + seq))
        if left >= heavy_ammo:
            nh = hp - heavy_damage
            if nh <= 0:
                t, seq = best(i + 1, enemy_tuple[i + 1] if i + 1 < n else 0, left - heavy_ammo)
            else:
                t, seq = best(i, nh, left - heavy_ammo)
            choices.append((heavy_ticks + t, ("HEAVY",) + seq))
        if left < mag_size:
            t, seq = best(i, hp, mag_size)
            choices.append((2 + t, ("RELOAD",) + seq))
        ok = [c for c in choices if c[0] < INF]
        if not ok:
            return INF, ()
        return min(ok, key=lambda c: c[0])

    ticks, seq = best(0, enemy_tuple[0], int(ammo))
    if ticks >= INF:
        raise ValueError("주어진 탄과 공격력으로는 처치 계획을 만들 수 없습니다")
    return ticks, list(seq)


def plan_durations(actions, shot_ticks=1, heavy_ticks=2, reload_ticks=2):
    table = {"SHOOT": shot_ticks, "HEAVY": heavy_ticks, "RELOAD": reload_ticks}
    return sum(table[a] for a in actions)


def main(argv=None):
    import argparse, json
    ap = argparse.ArgumentParser(description="게임 수치 계산기")
    ap.add_argument("--enemies", default="", help="쉼표로 적 체력 목록 (예: 40,20,30)")
    ap.add_argument("--ammo", type=int, default=10)
    ap.add_argument("--tick", type=int, default=0)
    ap.add_argument("--extra-ticks", type=int, default=0)
    ap.add_argument("--every", type=int, default=3)
    ap.add_argument("--hp", type=float, default=0)
    ap.add_argument("--max-hp", type=float, default=12)
    ap.add_argument("--heal", type=float, default=5)
    ap.add_argument("--incoming", type=float, default=0)
    a = ap.parse_args(argv)
    out = {}
    if a.enemies:
        enemies = [int(x) for x in a.enemies.split(",") if x.strip()]
        out["plan"] = attack_plan(enemies, a.ammo)
        out["hits_shot"] = sum(remaining_hits(h, 10) for h in enemies)
        out["hits_heavy"] = sum(remaining_hits(h, 30) for h in enemies)
    out["attacks_before"] = attacks_before(a.tick, a.extra_ticks, a.every)
    out["items_to_eat"] = items_to_eat(a.hp, a.max_hp, a.heal, a.incoming)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
