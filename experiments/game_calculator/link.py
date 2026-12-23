"""Connect fixed calculator outputs to explicit input slots of a generated hwblocks circuit."""
import argparse
import copy
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

CALC_SHA = "00783368263ed56870af6e2e9a5d7d34f1e8d4a292d442a7608fb096a9656f9d"
PREFIX = "calc_"


def read_calculator(path):
    raw = Path(path).read_bytes()
    if hashlib.sha256(raw).hexdigest() != CALC_SHA:
        raise ValueError("확인한 계산기 회로와 파일이 다릅니다.")
    return json.loads(raw)


def attach(base, calc, bindings):
    """Return a new flattened circuit. Inputs left unbound keep their order."""
    if base.get("version") != 1 or any(base.get(k) for k in ("adapters", "groups", "wires", "kinds")):
        raise ValueError("먼저 일반 1판 회로로 변환하세요.")
    if not bindings:
        raise ValueError("계산 결과를 받을 판단망 입력이 필요합니다.")
    if base.get("onehot"):
        raise ValueError("원핫 입력 묶음이 있는 회로는 연결 규격을 먼저 확인하세요.")
    cells = {c["name"]: c for c in base["cells"]}
    parts = {p["id"]: p for p in base["parts"]}
    outs = {o["name"]: o["value"] for o in calc["outputs"]}
    if len(cells) != len(base["cells"]) or len(parts) != len(base["parts"]):
        raise ValueError("중복된 칸 또는 부품")
    if any(name.startswith(PREFIX) for name in [*cells, *parts, *(o["name"] for o in base["outputs"])]):
        raise ValueError("계산기 이름이 이미 사용 중입니다.")
    translated = {}
    for name, key in bindings.items():
        slot = cells.get(name)
        if slot is None or slot.get("policy") != 1 or parts[slot["id"]]["op"] != "source":
            raise ValueError(f"판단망의 입력 칸이 아닙니다. {name}")
        if key not in outs:
            raise ValueError(f"계산기 출력 이름 오류. {key}")
        port = calc["ports"][outs[key]]
        if (slot.get("min", float("-inf")) > port["min"] or slot.get("max", float("inf")) < port["max"]
                or slot.get("grid") not in (None, 1)):
            raise ValueError(f"입력 범위나 격자가 맞지 않습니다. {name} <- {key}")
        translated[slot["id"]] = PREFIX + outs[key]

    linked = copy.deepcopy(base)
    # Editor metadata describes the source graph. It is no longer true after linking.
    for key in ("ports", "blockPorts"):
        linked.pop(key, None)
    linked["inputs"] = []
    linked["cells"] = [c for c in linked["cells"] if c["name"] not in bindings]
    for cell in calc["cells"]:
        if cell["policy"] != 1:
            raise ValueError("계산기에는 기억 칸이 없어야 합니다.")
        linked["cells"].append({**cell, "id": PREFIX + cell["id"], "name": PREFIX + cell["name"]})
    nodes = []
    for node in copy.deepcopy(calc["parts"]):
        node.pop("blockId", None)
        for k in ("id", "condition", "yes", "no", "a", "b"):
            if k in node:
                node[k] = PREFIX + node[k]
        if "terms" in node:
            node["terms"] = [[PREFIX + wire, weight] for wire, weight in node["terms"]]
        nodes.append(node)
    for node in linked["parts"]:
        node.pop("blockId", None)
        # Keep the old node id so every downstream edge, including memory updates,
        # now reads a unit-weight copy of the calculated value in this same tick.
        if node["id"] in translated:
            node = {"id": node["id"], "op": "affine", "bias": 0, "terms": [[translated[node["id"]], 1]]}
        nodes.append(node)
    linked["parts"] = nodes
    linked["outputs"].extend({"name": PREFIX + name, "value": PREFIX + ref} for name, ref in outs.items())
    return linked


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("calculator", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--bind", action="append", required=True, metavar="INPUT=OUTPUT")
    parser.add_argument("--export", type=Path, help="새 .hwc 파일 이름")
    parser.add_argument("--hwrun", type=Path, help="기존 러스트 실행기 경로")
    args = parser.parse_args()
    binding = {}
    for pair in args.bind:
        name, sep, key = pair.partition("=")
        if not sep or not name or not key or name in binding:
            parser.error("중복되거나 잘못된 입력 연결입니다.")
        binding[name] = key
    model = json.loads(args.model.read_bytes())
    graph = attach(model, read_calculator(args.calculator), binding)
    text = json.dumps(graph, ensure_ascii=False, indent=1, allow_nan=False) + "\n"
    if args.output.exists() or (args.export and (args.export.exists() or args.export.resolve() == args.output.resolve())):
        parser.error("새 파일 이름을 지정하세요. 기존 결과를 덮어쓰지 않습니다.")
    if args.export:
        if args.export.suffix != ".hwc":
            parser.error("가중치 파일 확장자는 .hwc입니다.")
        runner = args.hwrun.resolve() if args.hwrun else shutil.which("hwrun")
        if not runner:
            parser.error("--hwrun으로 실행기 경로를 지정하세요.")
        with tempfile.TemporaryDirectory() as temp:
            src, binary = Path(temp) / "linked.json", Path(temp) / "linked.hwc"
            src.write_text(text, encoding="utf-8")
            proc = subprocess.run([runner, "--circuit", src, "--noinputs", "--export", binary],
                                  check=True, stdout=subprocess.PIPE, timeout=120)
            stats = json.loads(proc.stdout)["statistics"]
            weights = binary.read_bytes()
            if not weights or not stats["weights"]:
                raise ValueError("가중치 생성 실패")
        print(f'{stats["layers"]}층, 가중치 {stats["weights"]}개, {len(weights)}바이트')
    with args.output.open("x", encoding="utf-8") as f:
        f.write(text)
    if args.export:
        with args.export.open("xb") as f:
            f.write(weights)
    print(json.dumps({"bindings": binding, "inputs": [c["name"] for c in graph["cells"] if c["policy"] == 1],
                      "outputs": [o["name"] for o in graph["outputs"]]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
