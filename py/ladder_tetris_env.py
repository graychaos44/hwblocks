"""테트리스 환경 조각. 원본 tetris_blocks_1204.py(내부 저장소 tools) 의 H, W 와 조각표(_RAW), 회전표(_rots), Game(reset, _draw, heights, candidates, play)을
그대로 옮긴 것이다(판 300조각, 8조각마다 쓰레기 줄, 한 곳에 하드드롭). tools/ladder_falling_blocks_check.py 가 같은 시드·같은 놓기 열에서 원본 조각과 결과가 같은지 대조한다.
"""
import random
import numpy as np

H, W = 20, 10
N_PIECE = 300
GARBAGE = 8

_RAW = [[[1, 1, 1, 1]], [[1, 1], [1, 1]], [[0, 1, 0], [1, 1, 1]], [[0, 1, 1], [1, 1, 0]],
        [[1, 1, 0], [0, 1, 1]], [[1, 0, 0], [1, 1, 1]], [[0, 0, 1], [1, 1, 1]]]


def _rots():
    out = []
    for s in _RAW:
        cur, seen, rs = np.array(s), set(), []
        for _ in range(4):
            r, c = np.where(cur)
            r = (cur.shape[0] - 1 - r)            # 아래가 0 이 되게 뒤집음
            cells = tuple(sorted(zip(r.tolist(), c.tolist())))
            if cells not in seen:
                seen.add(cells); rs.append(np.array(cells))
            cur = np.rot90(cur)
        out.append(rs)
    return out


ROTS = _rots()


class Game:
    """보드 board[y, x], y=0 이 바닥. 하드드롭만(위에서 떨어뜨림) 이라 열 꼭대기 높이로 착지가 정해진다."""

    def __init__(self, seed):
        self.rng = random.Random(seed)

    def reset(self):
        self.b = np.zeros((H + 4, W), bool); self.bag = []; self.lines = 0; self.n = 0; self.over = False
        self.pid = self._draw()
        return self

    def _draw(self):
        if not self.bag:
            self.bag = list(range(7)); self.rng.shuffle(self.bag)
        return self.bag.pop()

    def heights(self, b=None):
        b = self.b if b is None else b
        any_ = b.any(0)
        top = H + 4 - np.argmax(b[::-1], 0)
        return np.where(any_, top, 0)

    def candidates(self):
        """[(놓은 뒤 보드, 지운 줄, 회전, 열)]"""
        hs = self.heights(); out = []
        for ri, cells in enumerate(ROTS[self.pid]):
            wid = cells[:, 1].max() + 1
            for x in range(W - wid + 1):
                y = max(hs[x + c] - r for r, c in cells)       # 바닥 기준 착지 높이
                if y + cells[:, 0].max() >= H:
                    continue                                 # 천장 넘음
                nb = self.b.copy(); nb[cells[:, 0] + y, cells[:, 1] + x] = True
                full = nb[:H].all(1)
                ln = int(full.sum())
                if ln:
                    nb = np.vstack([nb[~np.concatenate([full, np.zeros(4, bool)])], np.zeros((ln, W), bool)])
                out.append((nb, ln, ri, x))
        return out

    def play(self, cand):
        nb, ln, _, _ = cand
        self.b = nb; self.lines += ln; self.n += 1
        if self.n % GARBAGE == 0:
            row = np.ones(W, bool); row[self.rng.randrange(W)] = False
            if self.b[H - 1].any():
                self.over = True
            self.b = np.vstack([row[None], self.b[:-1]])
        self.pid = self._draw()
        if self.n >= N_PIECE:
            self.over = True
        return ln


