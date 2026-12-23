"""Connect Four Environment with Minimax / Heuristic Macro Opponent.

종목: duel/duel_v2 (1:1 대전) / pattern_predict (수읽기 및 패턴 형성)
오픈소스: Kaggle ConnectX / AlphaZero Open Source Benchmark Rule
규격: obs_dim <= 512, n_act <= 64, |obs| <= 2.0, info["won"] 필수
난이도 제어: CONNECT4_LEVEL (0: Random, 1: Soft Macro (30% mistake), 2: 1-Ply Immediate Block/Win, 3: Heuristic Minimax)
"""
import os
import numpy as np

ROWS = 6
COLS = 7


class ConnectFourEnv:
    obs_dim = 46
    n_act = 7

    def __init__(self, seed=None, horizon=42):
        self.rng = np.random.RandomState(seed)
        self.T = horizon
        self.level = int(os.environ.get("CONNECT4_LEVEL", "1"))
        self.board = np.zeros((ROWS, COLS), dtype=np.int8)
        self.t = 0
        self.reset()

    def reset(self):
        self.t = 0
        self.board = np.zeros((ROWS, COLS), dtype=np.int8)
        return self._get_obs()

    def _get_obs(self):
        b_flat = np.zeros(42, dtype=np.float32)
        idx = 0
        for r in range(ROWS):
            for c in range(COLS):
                v = self.board[r, c]
                if v == 1:
                    b_flat[idx] = 1.0
                elif v == 2:
                    b_flat[idx] = -1.0
                else:
                    b_flat[idx] = 0.0
                idx += 1

        val_acts = len(self._get_valid_cols()) / 7.0
        time_frac = float(self.t) / float(self.T)
        level_frac = float(self.level) / 3.0
        turn_frac = 1.0

        extra = np.array([val_acts, time_frac, level_frac, turn_frac], dtype=np.float32)
        obs = np.concatenate([b_flat, extra])
        return obs

    def _get_valid_cols(self):
        return [c for c in range(COLS) if self.board[0, c] == 0]

    def _drop_piece(self, col, piece):
        for r in reversed(range(ROWS)):
            if self.board[r, col] == 0:
                self.board[r, col] = piece
                return r
        return -1

    def _check_win(self, piece):
        b = self.board
        for r in range(ROWS):
            for c in range(COLS - 3):
                if b[r, c] == piece and b[r, c+1] == piece and b[r, c+2] == piece and b[r, c+3] == piece:
                    return True
        for r in range(ROWS - 3):
            for c in range(COLS):
                if b[r, c] == piece and b[r+1, c] == piece and b[r+2, c] == piece and b[r+3, c] == piece:
                    return True
        for r in range(ROWS - 3):
            for c in range(COLS - 3):
                if b[r, c] == piece and b[r+1, c+1] == piece and b[r+2, c+2] == piece and b[r+3, c+3] == piece:
                    return True
        for r in range(3, ROWS):
            for c in range(COLS - 3):
                if b[r, c] == piece and b[r-1, c+1] == piece and b[r-2, c+2] == piece and b[r-3, c+3] == piece:
                    return True
        return False

    def step(self, action):
        self.t += 1
        action = int(action)
        valid_cols = self._get_valid_cols()
        
        reward = -0.01
        done = False
        won = False

        if not valid_cols:
            done = True
            won = False
            return self._get_obs(), 0.0, done, {"won": won}

        if action in valid_cols:
            self._drop_piece(action, 1)
        else:
            self._drop_piece(valid_cols[0], 1)
            reward -= 0.1

        if self._check_win(1):
            done = True
            won = True
            reward += 5.0
        elif len(self._get_valid_cols()) == 0 or self.t >= self.T:
            done = True
            won = False
        else:
            opp_col = self._macro_opponent_move()
            if opp_col is not None:
                self._drop_piece(opp_col, 2)
                if self._check_win(2):
                    done = True
                    won = False
                    reward -= 5.0
                elif len(self._get_valid_cols()) == 0:
                    done = True
                    won = False

        info = {}
        if done:
            info["won"] = won

        return self._get_obs(), float(reward), done, info

    def _macro_opponent_move(self):
        valid = self._get_valid_cols()
        if not valid:
            return None

        if self.level == 0:
            return valid[self.rng.randint(len(valid))]

        # Level 1: Macro with 35% random blunders (tuned for 10~30% random baseline)
        if self.level == 1 and self.rng.rand() < 0.35:
            return valid[self.rng.randint(len(valid))]

        # Level 1 (65% of time), Level 2 & 3: Tactical block / win
        # 1. Win in 1
        for c in valid:
            r = self._drop_piece(c, 2)
            if self._check_win(2):
                self.board[r, c] = 0
                return c
            self.board[r, c] = 0

        # 2. Block in 1
        for c in valid:
            r = self._drop_piece(c, 1)
            if self._check_win(1):
                self.board[r, c] = 0
                return c
            self.board[r, c] = 0

        if self.level <= 2:
            return valid[self.rng.randint(len(valid))]

        # Level 3: Positional Heuristic
        best_col = valid[0]
        best_score = -9999.0
        for c in valid:
            score = (3.0 - abs(c - 3)) * 1.5
            r = self._drop_piece(c, 2)
            sub_valid = self._get_valid_cols()
            if any(self._check_sim_win(sc, 1) for sc in sub_valid):
                score -= 10.0
            self.board[r, c] = 0
            score += self.rng.uniform(-0.5, 0.5)
            if score > best_score:
                best_score = score
                best_col = c

        return best_col

    def _check_sim_win(self, col, piece):
        r = self._drop_piece(col, piece)
        w = self._check_win(piece)
        self.board[r, col] = 0
        return w
