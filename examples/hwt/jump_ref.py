"""점프 부품 파이썬 기준판 (처음부터 계산, 표 없음). 물리 상수 근거는 WALL1596.md 2절.
입력: 비전 칸 vt_en_dx, vt_en_dy, vt_eb_dx, vt_eb_dy (센티널 999 = 없음). dx>0 = 오른쪽, dy = 화면 아래쪽이 +, 땅 병사가 0 근처.
점프조건(dx,dy,WH,HH): 지금 눌러서 이 표적을 넘는가. 점프(상태 포함): 잠금 중이 아니고 조건이 참일 때 1.
"""
import math
# ---- 실측(trace 의 표준 점프 148건, 한 걸음 = 2프레임): 점프 시작 후 k걸음째 높이(px). k=26 에 착지 ----
Y = [0, 10, 18, 26, 32, 38, 43, 47, 50, 53, 55, 56, 56, 55, 54, 52, 50, 47, 43, 39, 34, 29, 23, 17, 10, 3, 0]
AIR_V = 4          # 점프 중 오른쪽 이동 px/걸음 (오른쪽 누름, 26걸음 104px: 자유로운 점프 12건 101~104)
LOCK = 26          # 점프 누른 뒤 다시 누를 수 있기까지 걸음 수(공중 시간)
# ---- 가정(재서 못 한 것, 값 바꾸기 쉽게 상수로) ----
CH0 = 12           # dy=0 인 물체의 중심 높이(땅 위 px). 땅 병사 dy 중앙값 0 에 맞춘 가정
PH = 32            # 내 몸 높이 가정
MARGIN = 4         # 발이 물체 윗면보다 이만큼 위여야 넘은 것으로 침
DPEAK = 46         # dx 가 이 이하일 때만 누름(정점 11.5걸음 x 4px = 46: 정점 맞춤)
SRC = {"en": dict(WH=14, HH=12), "eb": dict(WH=10, HH=6)}   # 적 / 적총알: 가로 반폭, 세로 반높이 가정
def jump_cond(dx, dy, WH, HH):
    if dx is None or dx >= 900 or dy >= 900: return 0
    hc = CH0 - dy                              # 물체 중심 높이
    if not (-HH < hc < PH + HH): return 0      # 내 몸과 높이가 안 겹치면 점프할 이유 없음
    dxi = math.floor(dx)
    if dxi <= 0 or dxi > DPEAK: return 0
    top = hc + HH + MARGIN
    for k in range(0, 41):                     # 점프 궤적을 걸음마다 굴려 부딪히는지 본다
        x = AIR_V * k; y = Y[k] if k < len(Y) else 0
        if abs(x - dxi) < WH and y < top: return 0
    return 1
def jump_step(inp, lock):
    """inp: dict(vt_en_dx, vt_en_dy, vt_eb_dx, vt_eb_dy); lock: 점프중 칸(틱 시작 값). 돌려줌: (점프, 점프조건, 다음 lock)"""
    c = jump_cond(inp["vt_en_dx"], inp["vt_en_dy"], **SRC["en"]) or jump_cond(inp["vt_eb_dx"], inp["vt_eb_dy"], **SRC["eb"])
    j = 1 if (c and lock == 0) else 0
    nxt = lock - 1 if lock > 0 else (LOCK if c else 0)
    return j, c, nxt

# ---- hw.js crosscheck 용 한 줄 감싸기: node tools/hw.js crosscheck examples/hwt/jump_table.hwt examples/hwt/jump_ref.py:circuit_ref --n 10000 --edge 999,14,15,46,47
def circuit_ref(inp, state):
    lock = state.get("lock", 0)
    j, c, nxt = jump_step(inp, lock)
    state["lock"] = nxt
    return {"점프": j, "점프조건": c, "점프잠금": lock}
