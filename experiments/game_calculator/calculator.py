"""게임의 현재 관측을 필요한 횟수와 행동 가능 신호로 변환한다. 한 틱에 한 번 호출한다."""
import json
import sys


def _count(name, value, positive=False):
    if type(value) is not int or value < int(positive):
        raise ValueError(f"{name}에는 {int(positive)} 이상의 정수가 필요합니다.")
    return value


def needed(remaining, per_unit):
    """남은 양을 전부 채우는 데 필요한 최소 단위 수."""
    _count("remaining", remaining)
    _count("per_unit", per_unit, positive=True)
    return (remaining + per_unit - 1) // per_unit


def hits_left(hp, damage):
    """피해가 없고 대상이 살아 있으면 -1을 반환한다."""
    _count("hp", hp)
    _count("damage", damage)
    if hp == 0:
        return 0
    return needed(hp, damage) if damage else -1


def items_left(current, target, gain=1):
    _count("current", current)
    _count("target", target)
    return needed(max(0, target - current), gain)


def cooldown_left(now, ready_at):
    return max(0, _count("ready_at", ready_at) - _count("now", now))


def calculate(*, hp=0, damage=1, loaded=0, reserve=0, capacity=1,
              current=0, target=0, gain=1, now=0, ready_at=0):
    """한 발 한 타격, 잔탄을 유지하는 재장전을 가정한다. 관측 자체를 바꾸지 않는다."""
    _count("loaded", loaded)
    _count("reserve", reserve)
    _count("capacity", capacity, positive=True)
    if loaded > capacity:
        raise ValueError("장전된 탄수가 탄창 용량보다 큽니다.")
    hits = hits_left(hp, damage)
    pickups = items_left(current, target, gain)
    wait = cooldown_left(now, ready_at)
    shortage = max(0, hits - loaded - reserve)
    # 이번 탄창으로 부족하면 지금 보충한다. 이후는 탄창을 소진한 뒤 채운다.
    top_up = min(capacity - loaded, reserve) if hits > loaded else 0
    usable = min(max(hits, 0), loaded + reserve)
    reloads = int(top_up > 0) + needed(max(0, usable - capacity), capacity)
    return dict(hits=hits, can_finish=int(hits >= 0 and not shortage),
                missing_ammo=shortage, needs_reload=int(hits > loaded),
                reload_now=int(top_up > 0), load_amount=top_up, reloads=reloads,
                items=pickups, cooldown=wait, ready=int(wait == 0),
                fire_now=int(hits > 0 and loaded > 0 and not wait and not top_up))


if __name__ == "__main__":
    for line in sys.stdin:
        try:
            row = json.loads(line)
            if not isinstance(row, dict):
                raise ValueError("입력은 한 줄에 한 객체입니다.")
            result = calculate(**row)
        except (ValueError, TypeError) as exc:
            result = {"error": str(exc)}
        print(json.dumps(result, ensure_ascii=False), flush=True)
