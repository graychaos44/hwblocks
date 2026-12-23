"""Compare a compiled circuit with the exact reference on boundary and random game observations."""
import json
from pathlib import Path
import random
import struct
import subprocess
import sys
from calculator import calculate
from generate import INPUTS, LIMIT, CLOCK

ROOT = Path(__file__).resolve().parents[2]


def cases():
    defaults = {name: v[2] for name, v in INPUTS.items()}
    for row in Path(__file__).with_name("examples.jsonl").read_text().splitlines():
        yield {**defaults, **json.loads(row)}
    for hp in range(LIMIT + 1):
        d = [1, 2, 3, 7, 127, 255, 2048, LIMIT][hp % 8]
        yield dict(defaults, hp=hp, damage=d, loaded=hp % 3, capacity=3, reserve=hp, target=hp, gain=d)
    for d in [1, 2, 3, 7, 16, 31, 99, 1023, 2048, LIMIT]:
        for q in (0, 1, 2, 3, LIMIT // d):
            for extra in (-1, 0, 1):
                value = d * q + extra
                if 0 <= value <= LIMIT:
                    yield dict(defaults, hp=value, damage=d, target=value, gain=d,
                               capacity=d, reserve=LIMIT, ready_at=CLOCK, now=CLOCK-1)
    rng = random.Random(1222)
    for _ in range(8000):
        v = {name: rng.randint(lo, hi) for name, (lo, hi, _) in INPUTS.items()}
        v["loaded"] = rng.randrange(v["capacity"] + 1)
        if rng.randrange(2):
            v["damage"] = rng.randrange(0, 10)
            v["capacity"] = rng.randrange(1, 33)
            v["loaded"] = rng.randrange(v["capacity"] + 1)
            v["reserve"] = rng.randrange(64)
        yield v
    yield dict(defaults, capacity=1, loaded=2, hp=1)
    yield defaults


def main():
    circuit = Path(sys.argv[1]).resolve()
    exe = ROOT / "rust/hwcore/target/release/hwrun"
    with subprocess.Popen([exe, "--stream", circuit], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as p:
        def send(x):
            p.stdin.write(json.dumps(x) + "\n")
            p.stdin.flush()
            return json.loads(p.stdout.readline())
        ready = json.loads(p.stdout.readline())
        assert ready["ready"] and list(INPUTS) == ready["inputs"]
        total = 0
        for i, row in enumerate(cases()):
            if i % 127 == 0:
                assert send("reset")["reset"] is True
            out = send(row)
            assert out.get("tick") == i % 127 + 1, (row, out)
            values = {name: struct.unpack(">f", bytes.fromhex(h[2:]))[0]
                      for name, h in out["bits"]["outputs"].items()}
            if row["loaded"] > row["capacity"]:
                expected = dict.fromkeys(["valid", *calculate()], 0)
            else:
                expected = dict(valid=1, **calculate(**row))
            if expected != values:
                raise AssertionError((i, row, expected, values))
            total += 1
        p.stdin.close()
        assert p.wait(timeout=5) == 0
    print(f"hwrun comparison OK, {total} ticks, 12 outputs, 0 differences")


if __name__ == "__main__":
    main()
