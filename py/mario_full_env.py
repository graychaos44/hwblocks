"""슈퍼마리오 전부 보는 환경: 화면 없이 게임 메모리(RAM)에서 읽는다.

관측은 틱마다 dict(구조화) 와 평평한 벡터(flat) 둘로 나온다.
  mario  : x(세계 좌표), y, vx, vy, power(0 작은 1 큰 2 불꽃), pstate, float_state, time(남은 시간), world/stage
  tiles  : 마리오 열 기준 뒤 TB 칸 ~ 앞 TA-1 칸, 13줄. 값은 분류 번호(CAT_*). 불러오지 않은 칸은 -1.
  enemies: 5칸. 종류·위치·방향·속도·상태
  item   : 화면에 나온 버섯/꽃/별 (슬롯 5)
  blocks : 보이는 물음표 블록과 안에 든 것 (c0 = 코인, c1 = 성장 아이템, 타일 번호로 구분)
못 읽는 것(정직하게): 숨은 블록(맞히기 전엔 타일이 비어 있음)의 내용, 화면 밖 먼 앞쪽 맵(칸이 아직 안 불러와짐),
  물음표 블록 안 성장 아이템이 버섯인지 꽃인지(마리오 크기에 따라 게임이 정함: 작으면 버섯, 크면 꽃).

원본(rl_server/mario_tile_env.py, 227 칸)과 같은 값은 compat_obs() 로 낸다.
rl_server 를 import 하지 않는다.
"""
import numpy as np

SKIP = 4
A_STILL, A_RIGHT, A_RIGHT_A, A_RIGHT_B, A_RIGHT_AB, A_A, A_LEFT = range(7)
ACTION_NAMES = ["서기", "오른쪽", "오른쪽A", "오른쪽B", "오른쪽AB", "A", "왼쪽"]

TB, TA, ROWS = 4, 16, 13          # 뒤 4칸, 앞 16칸 (+ 마리오 열 포함 = 20열)
NCOL = TB + TA

# 타일 분류
CAT_UNKNOWN, CAT_EMPTY, CAT_GROUND, CAT_BRICK, CAT_Q_COIN, CAT_Q_POWER, CAT_PIPE, CAT_PLATFORM, CAT_COIN, CAT_OTHER = -1, 0, 1, 2, 3, 4, 5, 6, 7, 8
CAT_NAMES = {-1: "모름", 0: "빈칸", 1: "땅", 2: "벽돌", 3: "물음표(코인)", 4: "물음표(성장)", 5: "파이프", 6: "발판", 7: "코인", 8: "기타단단"}
_LOW = (0x10, 0x51, 0x88, 0xC0)   # SMB 충돌 규칙: 팔레트 묶음(번호>>6)별 이 번호 이상이면 단단함

ENEMY_NAMES = {0x00: "초록거북", 0x01: "빨간거북", 0x02: "딱정벌레", 0x03: "빨간거북", 0x04: "초록거북", 0x05: "망치형제",
               0x06: "굼바", 0x07: "블루퍼", 0x08: "총알", 0x09: "날개거북", 0x0A: "날개거북", 0x0B: "날개거북",
               0x0C: "물고기", 0x0D: "식인꽃", 0x11: "라키투", 0x12: "가시거북", 0x14: "불꽃"}
FLAT_ENEMY_SLOTS = 5


def tile_solid(t):
    if t == 0xC2 or t == 0xC3:      # 코인
        return False
    return t >= _LOW[t >> 6]


def tile_cat(t):
    if t == 0:
        return CAT_EMPTY
    if t == 0xC0:
        return CAT_Q_COIN
    if t == 0xC1:
        return CAT_Q_POWER
    if t in (0xC2, 0xC3):
        return CAT_COIN
    if 0x10 <= t <= 0x15:
        return CAT_PIPE
    if 0x16 <= t <= 0x18:
        return CAT_PLATFORM
    if t in (0x51, 0x52):
        return CAT_BRICK
    if t == 0x54:
        return CAT_GROUND
    return CAT_OTHER if tile_solid(t) else CAT_EMPTY


def cat_solid(c):
    return c in (CAT_GROUND, CAT_BRICK, CAT_Q_COIN, CAT_Q_POWER, CAT_PIPE, CAT_PLATFORM, CAT_OTHER)


def _s8(v):
    v = int(v)
    return v - 256 if v >= 128 else v


class MarioFull:
    def __init__(self, stage="1-1", max_steps=1500):
        import gym_super_mario_bros
        from nes_py.wrappers import JoypadSpace
        from gym_super_mario_bros.actions import SIMPLE_MOVEMENT
        self.stage = stage
        e = gym_super_mario_bros.make(f"SuperMarioBros-{stage}-v0", render_mode="rgb_array")
        self.env = JoypadSpace(e, SIMPLE_MOVEMENT)
        self.n_actions = self.env.action_space.n
        self.max_steps = max_steps
        self.steps = 0
        self.max_x = 0
        self.last_info = {}
        self.done = False
        self.flag = False
        self.dead_x = None

    @property
    def ram(self):
        return self.env.unwrapped.ram

    # ---------------------------------------------------------------- 진행
    def reset(self, rng=None):
        """시작 직후 0~12 틱 무작위 행동(서기/오른쪽/오른쪽B)으로 판마다 다르게 만든다."""
        self.env.reset()
        self.steps = 0
        self.max_x = 0
        self.done = False
        self.flag = False
        self.last_info = {}
        self.dead_x = None
        if rng is not None:
            for _ in range(rng.randint(0, 12)):
                self.step(rng.choice([A_STILL, A_RIGHT, A_RIGHT_B]))
                if self.done:
                    self.env.reset()
                    self.done = False
            self.steps = 0
            self.max_x = 0
        return self.state()

    def step(self, action):
        info = {}
        done = False
        for _ in range(SKIP):
            r = self.env.step(int(action))
            if len(r) == 5:
                _, _, term, trunc, info = r
                done = term or trunc
            else:
                _, _, done, info = r
            if done:
                break
        self.steps += 1
        self.last_info = info
        x = self.mario_x()
        self.max_x = max(self.max_x, x)
        if info.get("flag_get"):
            self.flag = True
        self.dead_x = x
        self.done = bool(done) or self.steps >= self.max_steps
        return self.done

    def close(self):
        self.env.close()

    # ---------------------------------------------------------------- 읽기
    def mario_x(self):
        r = self.ram
        return int(r[0x6D]) * 256 + int(r[0x86])

    def power(self):
        return int(self.ram[0x756])

    def feet_row(self):
        """마리오 발 바로 밑 타일 줄(0..12). 서 있을 때 땅 줄과 같다."""
        h = 16 if self.power() == 0 else 32
        return (int(self.ram[0xCE]) + h) // 16 - 1

    def loaded_cols(self):
        """버퍼에 실제 맵이 들어 있는 세계 열 범위 [왼쪽, 오른쪽]. 화면이 걸친 쪽 쪽(page)과 그 다음 쪽까지 불러와 있다."""
        r = self.ram
        scroll = int(r[0x6D]) * 256 + int(r[0x86]) - int(r[0x3AD])
        sp = scroll // 256
        return sp * 16, (sp + 2) * 16 - 1

    def tile_id(self, wcol, row):
        if row < 0 or row >= ROWS or wcol < 0:
            return 0
        return int(self.ram[0x500 + (wcol // 16 % 2) * 208 + row * 16 + wcol % 16])

    def tiles_window(self):
        """(ROWS, NCOL) 분류 번호 배열. 열 0 = 마리오 열 - TB."""
        x = self.mario_x()
        c0 = x // 16 - TB
        lo, lim = self.loaded_cols()
        ram = self.ram
        out = np.empty((ROWS, NCOL), dtype=np.int8)
        for j in range(NCOL):
            wc = c0 + j
            if wc < 0:
                out[:, j] = CAT_GROUND
            elif wc > lim or wc < lo:
                out[:, j] = CAT_UNKNOWN
            else:
                base = 0x500 + (wc // 16 % 2) * 208 + wc % 16
                for r_ in range(ROWS):
                    out[r_, j] = tile_cat(int(ram[base + r_ * 16]))
        return out

    def enemies(self):
        r = self.ram
        mx, my = self.mario_x(), int(r[0xCE])
        out = []
        for i in range(FLAT_ENEMY_SLOTS):
            if int(r[0x0F + i]) == 0:
                continue
            t = int(r[0x16 + i])
            x = int(r[0x6E + i]) * 256 + int(r[0x87 + i])
            y = int(r[0xCF + i])
            out.append({"slot": i, "type": t, "name": ENEMY_NAMES.get(t, "기타%02x" % t), "x": x, "y": y,
                        "dx": x - mx, "dy": y - my, "dir": int(r[0x46 + i]), "vx": _s8(r[0x58 + i]),
                        "state": int(r[0x1E + i])})
        return out

    def item(self):
        r = self.ram
        if int(r[0x14]) == 0:
            return None
        x = int(r[0x73]) * 256 + int(r[0x8C])
        return {"kind": ["버섯", "꽃", "별", "1up"][int(r[0x39]) & 3], "x": x, "y": int(r[0xD4]), "dx": x - self.mario_x()}

    def blocks(self, tiles=None):
        """보이는 물음표 블록 목록 [(dx_px, row, 내용)]. 내용 = 코인 / 성장아이템."""
        t = self.tiles_window() if tiles is None else tiles
        x = self.mario_x()
        out = []
        for r_ in range(ROWS):
            for j in range(NCOL):
                c = int(t[r_, j])
                if c in (CAT_Q_COIN, CAT_Q_POWER):
                    out.append(((x // 16 - TB + j) * 16 - x, r_, "코인" if c == CAT_Q_COIN else "성장"))
        return out

    def time_left(self):
        r = self.ram
        return int(r[0x7F8]) * 100 + int(r[0x7F9]) * 10 + int(r[0x7FA])

    def state(self):
        r = self.ram
        tiles = self.tiles_window()
        m = {"x": self.mario_x(), "y": int(r[0xCE]), "vx": _s8(r[0x57]), "vy": _s8(r[0x9F]),
             "power": self.power(), "pstate": int(r[0x0E]), "float": int(r[0x1D]),
             "screen_y": int(r[0xB5]), "facing": int(r[0x33]), "feet_row": self.feet_row(),
             "on_ground": int(r[0x1D]) == 0}
        return {"mario": m, "tiles": tiles, "enemies": self.enemies(), "item": self.item(),
                "blocks": self.blocks(tiles), "time": self.time_left(), "progress": self.max_x,
                "stage": self.stage}

    def flat(self, st=None):
        """평평한 벡터와 칸 이름. 길이 고정(여유 포함 512 이하)."""
        st = st or self.state()
        m = st["mario"]
        v = [m["x"] / 3200.0, m["y"] / 255.0, m["vx"] / 40.0, m["vy"] / 10.0, m["power"] / 2.0,
             1.0 if m["on_ground"] else 0.0, m["feet_row"] / 12.0, st["time"] / 400.0]
        v += (st["tiles"].reshape(-1).astype(np.float32) / 8.0).tolist()
        es = st["enemies"]
        for i in range(FLAT_ENEMY_SLOTS):
            if i < len(es):
                e = es[i]
                v += [1.0, e["dx"] / 256.0, e["dy"] / 255.0, e["vx"] / 8.0, float(e["type"] == 6), float(e["type"] != 6)]
            else:
                v += [0.0] * 6
        it = st["item"]
        v += [1.0, it["dx"] / 256.0, it["y"] / 255.0] if it else [0.0, 0.0, 0.0]
        return np.asarray(v, dtype=np.float32)

    @staticmethod
    def flat_dim():
        return 8 + ROWS * NCOL + FLAT_ENEMY_SLOTS * 6 + 3

    def compat_obs(self):
        """원본 mario_tile_env.get_obs() 와 같은 227 칸. 같은 RAM 주소를 같은 식으로 읽는다."""
        ram = self.ram
        feat = [float(v) for v in (np.array(ram[0x500:0x500 + 208], dtype=np.float32) != 0).astype(np.float32)]
        for i in range(5):
            active = 1.0 if ram[0x0F + i] != 0 else 0.0
            feat += [ram[0x87 + i] / 255.0 * active, ram[0xCF + i] / 255.0 * active, active]
        feat += [ram[0x86] / 255.0, ram[0xCE] / 255.0, (ram[0x57] - 128) / 128.0, (ram[0x9F] - 128) / 128.0]
        return feat
