#!/usr/bin/env python3
"""Compare hwrun output with out/<name>.node.json bits. Usage: rust_compare.py <hwrun.json> <node.json>
Prints '<ticks> <mismatches>' ; exit 0 if comparable (mismatch count may be >0), 2 if not comparable."""
import json, sys

def main():
    a = json.load(open(sys.argv[1]))
    b = json.load(open(sys.argv[2]))
    ta, tb = a["ticks"], b["ticks"]
    mism = abs(len(ta) - len(tb))
    detail = []
    for i in range(min(len(ta), len(tb))):
        for key in ("cells", "nextCells", "outputs"):
            ra, rb = ta[i]["bits"][key], tb[i]["bits"][key]
            if set(ra) != set(rb):
                mism += 1
                detail.append(f"tick {i} {key}: name sets differ")
                continue
            for name in rb:
                if ra[name] != rb[name]:
                    mism += 1
                    if len(detail) < 5:
                        detail.append(f"tick {i} {key}[{name}]: rust {ra[name]} node {rb[name]}")
    print(len(tb), mism)
    for d in detail:
        print("  " + d, file=sys.stderr)

main()
