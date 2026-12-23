"""Embed only the local network and the existing hwblocks interpreter."""
import json
from pathlib import Path
import sys

here = Path(__file__).resolve().parent
engine = (here.parents[1]/"web/hwcore.js").read_text(encoding="utf-8")
folder = Path(sys.argv[1])
graph = json.dumps(json.loads((folder/"assisted.json").read_bytes()), ensure_ascii=False, separators=(",", ":"))
if "</script" in engine.lower() + graph.lower():
    raise ValueError("잘못된 스크립트 경계")
html = (here/"demo.html.in").read_text(encoding="utf-8")
html = html.replace("/*ENGINE*/", engine).replace("/*GRAPH*/", graph)
with (folder/"demo.html").open("x", encoding="utf-8") as f:
    f.write(html)
