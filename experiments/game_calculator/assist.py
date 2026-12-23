"""게임에서 공개한 현재 관측만 읽고 요청 신호를 제공한다. 행동 실행 권한은 없다."""
import argparse
import json
import sys

LIMIT = 4095
CLOCK = 16777215
ROLES = {
    "enemy_hp": ("enemy_hp", "target.hp", "enemy.hp", "적체력"),
    "damage": ("damage", "damage_per_hit", "weapon.damage", "타격당피해"),
    "loaded": ("loaded", "weapon.loaded", "장전량"),
    "reserve": ("reserve", "weapon.reserve", "예비탄"),
    "capacity": ("capacity", "weapon.capacity", "탄창용량"),
    "current": ("current", "objective.current", "보유량"),
    "target": ("target_amount", "objective.target", "목표량"),
    "gain": ("gain", "objective.gain", "개당획득량"),
    "now": ("now", "tick", "현재틱"),
    "ready_at": ("ready_at", "weapon.ready_at", "사용가능틱"),
    "last_used": ("last_used_tick", "weapon.last_used_tick", "마지막사용틱"),
    "period": ("cooldown_ticks", "weapon.cooldown_ticks", "쿨다운길이"),
    "remaining": ("cooldown_remaining", "weapon.cooldown_remaining", "남은쿨다운"),
}
FLAGS = {
    "visible": ("target_visible", "enemy.visible", "target.visible", "표적보임"),
    "busy": ("reloading", "weapon.reloading", "장전중"),
    "hold": ("hold_reload", "재장전보류"),
    "aim": ("aimed", "조준됨"),
}
SIGNALS = ("hits", "missing_ammo", "load_amount", "items", "cooldown",
           "can_fire", "suggest_reload", "seek_ammo", "collect", "ready")


def _get(obs, names, limit):
    found = []
    for name in names:
        x = obs
        for key in name.split("."):
            if not isinstance(x, dict) or key not in x:
                break
            x = x[key]
        else:
            if limit == 1 and type(x) is bool:
                x = int(x)
            if type(x) is not int or not 0 <= x <= limit:
                return -1
            found.append(x)
    return found[0] if found and len(set(found)) == 1 else -1


def _clock(row):
    direct, now, ready = row["remaining"], row["now"], row["ready_at"]
    last, duration = row["last_used"], row["period"]
    values = []
    if direct >= 0:
        values.append(direct)
    if now >= 0 and ready >= 0:
        values.append(max(ready - now, 0))
    if now >= 0 and last >= 0 and duration >= 0:
        if last > now:
            return -1
        values.append(max(0, duration - (now - last)))
    return values[0] if values and len(set(values)) == 1 else -1


def observe(obs, *, enabled=True, hold_reload=False):
    """Normalize a fresh public snapshot. A missing numeric observation is -1."""
    if not isinstance(obs, dict):
        raise ValueError("공개 관측 한 건이 필요합니다.")
    row = {k: _get(obs, names, CLOCK if k in ("now", "ready_at", "last_used", "period", "remaining") else LIMIT)
           for k, names in ROLES.items()}
    # The legacy flat calculator called the target quantity 'target'. It may also be an object.
    if "target" in obs and not isinstance(obs["target"], dict):
        row["target"] = _get(obs, (*ROLES["target"], "target"), LIMIT)
    flags = {}
    for k, names in FLAGS.items():
        value = _get(obs, names, 1)
        present = any(_has(obs, name) for name in names)
        if value < 0:
            value = int(k == "visible" and not present or k in ("busy", "hold") and present)
        flags[k] = value
    row["enabled"] = int(enabled is True and obs.get("assist", True) is True)
    row.update(flags)
    row["hold"] = int(bool(hold_reload or flags["hold"]))
    return row


def _has(obs, name):
    for key in name.split("."):
        if not isinstance(obs, dict) or key not in obs:
            return False
        obs = obs[key]
    return True


def reference(row):
    """Independent integer reference. Unknown counts stay -1, unavailable flags stay 0."""
    enabled = row["enabled"] == 1
    hp, damage = row["enemy_hp"], row["damage"]
    loaded, cap, reserve = row["loaded"], row["capacity"], row["reserve"]
    have, goal, gain = row["current"], row["target"], row["gain"]
    hits = missing = load = items = -1
    wait = _clock(row) if enabled else -1
    if enabled and row["visible"] and hp >= 0 and (hp == 0 or damage > 0):
        hits = 0 if hp == 0 else (hp + damage - 1) // damage
    if hits >= 0 and 0 <= loaded <= cap and cap > 0 and reserve >= 0:
        missing = max(0, hits - loaded - reserve)
        load = min(cap - loaded, reserve) if hits > loaded else 0
    if enabled and min(have, goal) >= 0 and gain > 0:
        items = (max(0, goal - have) + gain - 1) // gain
    fire = hits > 0 and 0 < loaded <= cap and wait == 0 and not row["busy"]
    reload_ok = load > 0 and not (row["busy"] or row["hold"])
    return dict(hits=hits, missing_ammo=missing, load_amount=load, items=items, cooldown=wait,
                can_fire=int(fire), suggest_reload=int(reload_ok), seek_ammo=int(missing > 0),
                collect=int(items > 0), ready=int(wait == 0))


class Advisor:
    """One instance per game or player. Only notification history survives a tick."""
    def __init__(self):
        self.reset()

    def reset(self):
        self.previous = set()

    def update(self, obs, *, enabled=True, hold_reload=False):
        snapshot = observe(obs, enabled=enabled, hold_reload=hold_reload)
        signals = reference(snapshot)
        active = {name for name in ("suggest_reload", "seek_ammo", "collect", "can_fire")
                  if signals[name]}
        if signals["cooldown"] > 0:
            active.add("cooldown")
        changes = {"entered": sorted(active - self.previous), "cleared": sorted(self.previous - active)}
        self.previous = active
        return {"signals": signals, **changes}


def model_input(obs, *, enabled=True, hold_reload=False):
    """Return raw observation channels for the bundled demo. No calculated answers are supplied."""
    row = observe(obs, enabled=enabled, hold_reload=hold_reload)
    aim = row.pop("aim")
    return {"x0": aim, **{"calc_" + key: value for key, value in row.items()}}

def events(observations, *, enabled=True):
    """Read one public snapshot per tick, independent of any action call."""
    advisor = Advisor()
    for x in observations:
        if x == "reset":
            advisor.reset()
            yield {"reset": True}
        elif isinstance(x, dict):
            yield advisor.update(x, enabled=enabled and x.get("assist", True))
        else:
            raise ValueError("공개 관측 한 건이 필요합니다.")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--inputs", action="store_true", help="판단망 예제에 줄 현재 관측을 한 줄씩 출력합니다.")
    options = ap.parse_args()
    advisor = Advisor()
    for line in sys.stdin:
        try:
            x = json.loads(line)
            if x == "reset":
                advisor.reset()
                result = "reset" if options.inputs else {"reset": True}
            elif isinstance(x, dict):
                result = model_input(x) if options.inputs else advisor.update(x)
            else:
                raise ValueError("공개 관측 한 건이 필요합니다.")
        except (ValueError, TypeError) as exc:
            advisor.reset()
            if options.inputs:
                raise SystemExit(str(exc)) from exc
            result = {"error": str(exc)}
        print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
