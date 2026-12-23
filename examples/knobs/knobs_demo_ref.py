"""knobs_demo.hwt 의 파이썬 기준판. knobs 인자로 회로와 같은 손잡이 값을 받는다(상수를 두 곳에 적지 않는다)."""
import math


def ref(inp, knobs):
    d = int(inp["d"])
    return {"켬": 1 if d >= knobs["THRESH"] else 0, "힘": d * knobs["GAIN"], "높이": math.floor(d / knobs["STEP"])}
