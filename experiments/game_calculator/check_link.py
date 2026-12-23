"""Compare compiled weights directly with a separate calculator and the frozen policy."""
import argparse
import copy
import json
from pathlib import Path
import struct
import subprocess
import tempfile

from calculator import calculate
from generate import INPUTS
from link import attach, read_calculator
from verify_stream import cases

DEFAULT_HW = Path(__file__).resolve().parent / "../../rust/hwcore/target/release/hwrun"


def check_guards(base, calc):
    pristine = copy.deepcopy(base)
    original = copy.deepcopy(calc)
    join = attach(base, calc, {"x1": "reload_now", "x2": "fire_now"})
    if base != pristine or calc != original:
        raise AssertionError("source changed")
    checks = [(base, {}), (base, {"bad": "hits"}), (base, {"x1": "bad"}),
              (base, {"x1": "hits"}), (base, {"x1": "cooldown"}), (join, {"x0": "ready"})]
    for model, links in checks:
        try:
            attach(model, calc, links)
        except ValueError:
            continue
        raise AssertionError(links)
    print("invalid connections rejected", len(checks))


def run(runner, net, inputs, folder):
    ticks = folder / "ticks.json"
    ticks.write_text(json.dumps({"inputs": inputs}))
    proc = subprocess.run([runner, net, ticks], cwd=folder, check=True, capture_output=True, timeout=60)
    out = json.loads(proc.stdout)["ticks"]
    if len(out) != len(inputs):
        raise AssertionError("missing rows")
    return [v["bits"]["outputs"] for v in out]


def value(bits):
    return struct.unpack(">f", bytes.fromhex(bits[2:]))[0]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("artifacts", type=Path)
    parser.add_argument("--hwrun", type=Path, default=DEFAULT_HW)
    args = parser.parse_args()
    artifacts = args.artifacts.resolve()
    runner = args.hwrun.resolve()
    base = json.loads((artifacts / "policy.json").read_bytes())
    calc = read_calculator(artifacts / "calculator.json")
    check_guards(base, calc)
    # The weight loader gets only .hwc and raw tick values, never the source graph.
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        full = []
        mini = []
        refs = []
        for i, state in enumerate(cases()):
            aim = (i // 2) % 2
            if state["loaded"] > state["capacity"]:
                ref = dict.fromkeys(["valid", *calculate()], 0)
            else:
                ref = dict(valid=1, **calculate(**state))
            full.append([aim] + [state[k] for k in INPUTS])
            mini.append([aim, ref["reload_now"], ref["fire_now"]])
            refs.append(ref)
        original = run(runner, artifacts / "policy.hwc", mini, folder)
        merged = run(runner, artifacts / "linked.hwc", full, folder)
        outcomes = [0, 0, 0]
        seen = set()
        for i, (x, old, new, ref) in enumerate(zip(mini, original, merged, refs)):
            # Includes confidence, all logits and the margin, not only the action.
            scores = {k: v for k, v in new.items() if not k.startswith("calc_")}
            outputs = {k[5:]: value(v) for k, v in new.items() if k.startswith("calc_")}
            expected = 2 if x[1] else int(x[0] and x[2])
            if old != scores or outputs != ref or value(new["종류"]) != expected:
                raise AssertionError((i, x, old, scores, outputs, ref))
            seen.add(tuple(x))
            outcomes[expected] += 1
        if not all(outcomes):
            raise AssertionError("unexercised action")
        print("compiled comparison OK", len(merged), "ticks", len(refs[0]), "features", len(original[0]),
              "policy outputs, differences 0, wait/fire/reload", outcomes, "input patterns", len(seen))


if __name__ == "__main__":
    main()
