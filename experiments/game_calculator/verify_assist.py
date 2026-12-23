"""Use a compiled .hwc and the original demo policy to check both calculator and policy."""
import argparse
import itertools
import json
from pathlib import Path
import random
import struct
import subprocess
import tempfile

from assist import model_input, observe, reference
from verify_stream import cases


def samples():
    source = Path(__file__).with_name("assist_examples.jsonl")
    for line in source.read_text().splitlines():
        obs = json.loads(line)
        if isinstance(obs, dict):
            yield obs
    for hp, loaded, reserve, wait, hold, busy, visible in itertools.product(
            [0, 1, 100, 101], [0, 3, 4, 6], [0, 1, 12], [0, 8], [0, 1], [0, 1], [0, 1]):
        yield dict(enemy_hp=hp, loaded=loaded, capacity=6, reserve=reserve, damage=25, aimed=True,
                   reloading=busy, hold_reload=hold, target_visible=visible, cooldown_remaining=wait)
    rand = random.Random(812)
    for i, old in enumerate(cases()):
        x = dict(old)
        x["enemy_hp"] = x.pop("hp")
        x["aimed"] = i % 2
        if i % 7 == 0:
            x["hold_reload"] = True
        if i % 11 == 0:
            x.pop(rand.choice(list(x)))
        if i % 13 == 0:
            x["target_visible"] = False
        if i % 17 == 0:
            x["reloading"] = True
        if i % 5 == 0:
            x["cooldown_remaining"] = 6
        if i % 3 == 0:
            now = x.get("now", 300)
            x["last_used_tick"] = max(0, now - 3)
            x["cooldown_ticks"] = 8
            x.pop("ready_at", None)
        if i % 23 == 0:
            x["assist"] = False
        yield x


def verify(folder, policy, runner):
    def run(model, data, tmp):
        file = tmp / "ticks.json"
        file.write_text(json.dumps({"inputs":data}))
        p = subprocess.run([runner, model, file], cwd=tmp, check=True, capture_output=True, timeout=90)
        outputs = [r["bits"]["outputs"] for r in json.loads(p.stdout)["ticks"]]
        assert len(outputs) == len(data)
        return outputs

    def decode(bits):
        return struct.unpack(">f", bytes.fromhex(bits[2:]))[0]

    obs, inputs, refs, policy_inputs = [], [], [], []
    for x in samples():
        row = observe(x, enabled=x.get("assist", True))
        expected = reference(row)
        inputs.append(model_input(x, enabled=x.get("assist", True)))
        policy_inputs.append([row.pop("aim"), expected["suggest_reload"], expected["can_fire"]])
        refs.append(expected)
        obs.append(row)
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp)
        features = run(folder/"assist.hwc", obs, p)
        full = run(folder/"assisted.hwc", inputs, p)
        old = run(policy, policy_inputs, p)
    for i, (a, f, b, r) in enumerate(zip(features, full, old, refs)):
        if {k:decode(v) for k,v in a.items()} != r:
            raise ValueError((i,obs[i],r,{k:decode(v) for k,v in a.items()}))
        if {k[5:]:v for k,v in f.items() if k.startswith("calc_")} != a:
            raise ValueError(("보조 신호 불일치",i))
        if {k:v for k,v in f.items() if not k.startswith("calc_")} != b:
            raise ValueError(("판단망 불일치",i))
    print(f"관측 {len(obs)}틱, 보조 신호 {len(refs[0])}개, 판단망 출력 {len(old[0])}개, 불일치 0")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", type=Path)
    ap.add_argument("policy", type=Path)
    ap.add_argument("--hwrun", type=Path, required=True)
    args = ap.parse_args()
    verify(args.folder.resolve(), args.policy.resolve(), args.hwrun.resolve())
