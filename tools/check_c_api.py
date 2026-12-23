#!/usr/bin/env python3
"""C 예제와 hwrun에 같은 틱을 넣고 번호와 모든 출력의 f32 비트를 대조한다."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "rust/hwcore"
RELEASE = Path(os.environ.get("CARGO_TARGET_DIR", CORE / "target")).resolve() / "release"
EXAMPLES = ("toggle", "counter", "table", "counter_full", "duel", "duel_env", "duel_approx", "connect4")


def build(exe):
    cargo = ["cargo", "build", "--offline", "-j", "2", "--release", "--manifest-path", CORE / "Cargo.toml"]
    subprocess.run([*cargo, "--bin", "hwrun"], check=True)
    subprocess.run([*cargo, "--features", "c-api", "--example", "hwcore_c"], check=True)
    lib = RELEASE / "examples"
    subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-pedantic",
                    "-I", ROOT / "include", CORE / "examples/embed.c",
                    "-L", lib, "-lhwcore_c", f"-Wl,-rpath,{lib}", "-o", exe], check=True)


def compare(exe, name):
    src = ROOT / "examples" / f"{name}.json"
    circuit = json.loads(src.read_bytes())
    hwc = exe.parent / f"{name}.hwc"
    hwrun = RELEASE / "hwrun"
    subprocess.run([hwrun, "--circuit", src, "--export", hwc], stdout=subprocess.DEVNULL, check=True)
    ticks = json.loads(subprocess.check_output([hwrun, hwc, src]))["ticks"]
    # 16진 실수로 넘겨 십진수 변환에서 다시 반올림되는 일을 피한다.
    data = "".join(" ".join(float(v).hex() for v in row) + "\n" for row in circuit["inputs"])
    rows = subprocess.check_output([exe, hwc], input=data, text=True).splitlines()
    if not ticks or len(ticks) != len(rows) or len(ticks) != len(circuit["inputs"]):
        raise RuntimeError(f"{name} 틱 수 오류, 입력 {len(circuit['inputs'])}, hwrun {len(ticks)}, C {len(rows)}")
    names = [o["name"] for o in circuit["outputs"]]
    for tick, row in zip(ticks, rows):
        expected = [str(tick["tick"]), *(tick["bits"]["outputs"][key] for key in names)]
        if row.split() != expected:
            raise RuntimeError(f"{name} 틱별 불일치, hwrun {' '.join(expected)}, C {row}")
    return len(ticks), len(ticks) * len(names)


def main():
    total_ticks = total_outputs = 0
    with tempfile.TemporaryDirectory(prefix="hwcore-c-") as work:
        exe = Path(work) / "embed_c"
        build(exe)
        for name in EXAMPLES:
            ticks, outputs = compare(exe, name)
            print(f"{name} {ticks}틱, 출력 {outputs}개 일치")
            total_ticks += ticks
            total_outputs += outputs
    print(f"C와 hwrun 대조 통과, 회로 {len(EXAMPLES)}개, {total_ticks}틱, 출력 {total_outputs}개")


if __name__ == "__main__":
    main()
