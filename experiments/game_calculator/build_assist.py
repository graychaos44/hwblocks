"""Build an advisory circuit and join it to declared policy inputs without manual per-tick wiring."""
import argparse
from functools import reduce
import hashlib
import json
from pathlib import Path
import subprocess

from assist import CLOCK, LIMIT, ROLES, FLAGS, SIGNALS
from generate import quotient
from link import attach

ROOT = Path(__file__).resolve().parents[2]
DEMO_SHA = "fb604d98840b8286fa86e4eae2a0f1aef48444c767230f806a4a21fbbfd8cf48"


def hwt():
    code = ['제목 "관측 기반 반자동 보조"']
    for k in ROLES:
        hi = CLOCK if k in ("now", "ready_at", "last_used", "period", "remaining") else LIMIT
        code.append(f"정하기 {k} = 입력({k}, 최소=-1, 최대={hi}, 처음=-1, 정수=참)")
    for k in ("visible", "busy", "hold", "enabled"):
        start = int(k in ("visible", "enabled"))
        code.append(f"정하기 {k} = 입력({k}, 최소=0, 최대=1, 처음={start}, 정수=참)")

    def put(name, expression):
        code.append(f"정하기 {name} = {expression}")
        return name

    def both(*args):
        return reduce(lambda a, b: f"그리고({a}, {b})", args)

    def either(*args):
        return reduce(lambda a, b: f"또는({a}, {b})", args)

    def known(*names):
        return both(*(f"크거나같다({name}, 0)" for name in names))

    # Three public clock representations. Conflicting reports mark time as unknown.
    put("직접", known("remaining"))
    put("절대", known("now", "ready_at"))
    put("사용", known("now", "last_used", "period"))
    put("절대값", "최대(0, 빼기(ready_at, now))")
    put("상대값", "최대(0, 빼기(period, 빼기(now, last_used)))")
    put("기준", "고르기(직접, remaining, 고르기(절대, 절대값, 상대값))")
    put("시간확인", both("enabled", either("직접", "절대", "사용"),
                     "또는(아니다(절대), 같다(기준, 절대값))",
                     "또는(아니다(사용), 그리고(크거나같다(now, last_used), 같다(기준, 상대값)))"))
    put("남은틱", "고르기(시간확인, 기준, -1)")
    put("준비", "같다(남은틱, 0)")
    # Calculators have independent prerequisites.
    put("표적확인", both("enabled", "visible", known("enemy_hp"), "또는(같다(enemy_hp, 0), 크다(damage, 0))"))
    put("남은체력", "고르기(표적확인, enemy_hp, 0)")
    put("피해", "최대(1, damage)")
    quotient(code, "횟수", "남은체력", "피해")
    put("타격", "고르기(표적확인, 횟수, -1)")
    put("탄창확인", both("표적확인", known("loaded"), "크다(capacity, 0)", "크거나같다(capacity, loaded)"))
    put("탄약확인", both("탄창확인", known("reserve")))
    put("모자람", "최대(0, 가중합(타격, -1*loaded, -1*reserve))")
    put("부족", "고르기(탄약확인, 모자람, -1)")
    put("장전가능량", "고르기(크다(타격, loaded), 최소(reserve, 빼기(capacity, loaded)), 0)")
    put("보충량", "고르기(탄약확인, 장전가능량, -1)")
    put("장전제안", both("크다(보충량, 0)", "아니다(busy)", "아니다(hold)"))
    put("사격가능", both("탄창확인", "크다(타격, 0)", "크다(loaded, 0)", "준비", "아니다(busy)"))
    put("목표확인", both("enabled", known("current", "target"), "크다(gain, 0)"))
    put("남은양", "고르기(목표확인, 최대(0, 빼기(target, current)), 0)")
    put("증가", "최대(gain, 1)")
    quotient(code, "줍기", "남은양", "증가")
    put("필요량", "고르기(목표확인, 줍기, -1)")
    values = ("타격", "부족", "보충량", "필요량", "남은틱", "사격가능", "장전제안",
              "크다(부족, 0)", "크다(필요량, 0)", "준비")
    assert len(values) == len(SIGNALS)
    for key, value in zip(SIGNALS, values):
        code.append(f"출력 {key} = {value}")
    return "\n".join(code) + "\n"


def bindings(policy, digest):
    # For the exact previously trained demo only, x0 is aim, x1 reload and x2 fire.
    if digest == DEMO_SHA:
        return {"x1": "suggest_reload", "x2": "can_fire"}
    names = [c["name"] for c in policy["cells"] if c["policy"] == 1 and c["name"].startswith("assist_")]
    if not names or any(n[7:] not in SIGNALS for n in names):
        raise ValueError("명시된 assist_ 입력 이름이 필요합니다. 이름 없는 숫자 칸의 뜻은 추측하지 않습니다.")
    return {n: n[7:] for n in names}


def compile_assist(folder, runner, policy_file=None):
    raw = policy_file.read_bytes() if policy_file else None
    if raw:
        policy = json.loads(raw)
        wires = bindings(policy, hashlib.sha256(raw).hexdigest())
    elif policy_file:
        raise ValueError("빈 판단망")
    folder.mkdir(parents=True, exist_ok=False)
    src = folder / "assist.hwt"
    src.write_text(hwt(), encoding="utf-8")
    path = folder / "assist.json"
    subprocess.run(["node", ROOT / "tools/hw.js", "convert", src, "-o", path, "--to", "circuit"], check=True, timeout=60)
    assist = json.loads(path.read_bytes())
    graphs = {"assist": assist}
    if raw:
        # Static bounds include unreachable paths. All known counts are nonnegative
        # and bounded by the observed quantity, with -1 reserved for missing data.
        bounds = {key: (-1, LIMIT) for key in ("hits", "items", "missing_ammo", "load_amount")}
        bounds["cooldown"] = (-1, CLOCK)
        ports = dict(assist["ports"])
        for pin in assist["outputs"]:
            if pin["name"] in bounds:
                lo, hi = bounds[pin["name"]]
                ports[pin["value"]] = {"kind": "int", "min": lo, "max": hi, "grid": 1}
        graphs["assisted"] = attach(policy, {**assist, "ports": ports}, wires)
        (folder / "assisted.json").write_text(json.dumps(graphs["assisted"], ensure_ascii=False, indent=1))
    for name, g in graphs.items():
        output = folder / (name + ".hwc")
        result = subprocess.run([runner, "--circuit", folder / (name + ".json"), "--noinputs", "--export", output],
                                check=True, capture_output=True, timeout=120)
        stats = json.loads(result.stdout)["statistics"]
        info = dict(inputs=[c["name"] for c in g["cells"] if c["policy"] == 1],
                    outputs=[o["name"] for o in g["outputs"]], layers=stats["layers"], weights=stats["weights"],
                    sha256=hashlib.sha256(output.read_bytes()).hexdigest())
        if name == "assisted":
            info["bindings"] = wires
        (folder / (name + ".info.json")).write_text(json.dumps(info, ensure_ascii=False, indent=2))
        print(name, stats["layers"], stats["weights"], output.stat().st_size)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--policy", type=Path)
    parser.add_argument("--hwrun", type=Path, default=ROOT / "rust/hwcore/target/release/hwrun")
    opts = parser.parse_args()
    compile_assist(opts.output.resolve(), opts.hwrun.resolve(), opts.policy)
