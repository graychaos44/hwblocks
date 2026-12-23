# 원본 rl_server/pong_env.py 의 복사본(수정 없음). tools/ladder_pong_check.py 가 환경변수 HW_RL_SERVER 의 원본이 있으면 해시를 비교한다.
"""
scalar_l2_adapter 호환 단일 에이전트 핑퐁 환경.
상대 패들은 공 y좌표를 따라가는 스크립트 AI가 자동 처리.
"""
import numpy as np
from dataclasses import dataclass

SCALAR_LEN = 20
PONG_STATE_LEN = 6

ACTION_TO_MOVE = {0: -1, 1: 0, 2: 1, 3: 0}


@dataclass
class PongConfig:
    paddle_height: float = 0.20
    paddle_speed: float = 0.025
    ball_speed_init: float = 0.013
    ball_speed_max: float = 0.028
    ball_speed_accel: float = 1.03
    paddle_margin: float = 0.04
    max_steps: int = 3000
    hit_reward: float = 1.0
    score_reward: float = 5.0
    miss_penalty: float = -1.0
    opponent_speed: float = 0.02


class PongEnv:
    obs_dim = SCALAR_LEN
    n_act = 3

    def __init__(self, cfg: PongConfig = None, seed=None):
        self.cfg = cfg or PongConfig()
        self._rng = np.random.default_rng(seed)
        self._hit_count = 0
        self._total_steps = 0
        self.reset()

    def _opponent_action(self) -> int:
        diff = self.ball_y - self.paddle_r
        if diff > self.cfg.opponent_speed * 0.5:
            return 2
        elif diff < -self.cfg.opponent_speed * 0.5:
            return 0
        return 1

    def reset(self) -> np.ndarray:
        c = self.cfg
        self.ball_x = 0.5
        self.ball_y = float(self._rng.uniform(0.3, 0.7))
        angle = float(self._rng.uniform(-0.55, 0.55))
        direction = int(self._rng.choice([-1, 1]))
        s = c.ball_speed_init
        self.ball_vx = direction * s * np.cos(angle)
        self.ball_vy = s * np.sin(angle)
        self.paddle_l = 0.5
        self.paddle_r = 0.5
        self._speed = s
        self.step_n = 0
        self.score_l = 0
        self.score_r = 0
        self._hit_count = 0
        self._total_steps = 0
        return self._obs()

    @property
    def hit_rate(self) -> float:
        return self._hit_count / max(1, self._total_steps) * 100

    def step(self, action: int) -> tuple:
        c = self.cfg
        half = c.paddle_height / 2

        action_r = self._opponent_action()
        self._total_steps += 1

        self.paddle_l = float(np.clip(
            self.paddle_l + ACTION_TO_MOVE.get(action, 0) * c.paddle_speed,
            half, 1.0 - half
        ))
        self.paddle_r = float(np.clip(
            self.paddle_r + ACTION_TO_MOVE.get(action_r, 0) * c.paddle_speed,
            half, 1.0 - half
        ))

        self.ball_x += self.ball_vx
        self.ball_y += self.ball_vy

        reward = 0.0
        done = False
        info = {}

        if self.ball_y <= 0.0:
            self.ball_y = -self.ball_y
            self.ball_vy = abs(self.ball_vy)
        elif self.ball_y >= 1.0:
            self.ball_y = 2.0 - self.ball_y
            self.ball_vy = -abs(self.ball_vy)

        if self.ball_x <= c.paddle_margin and self.ball_vx < 0:
            if abs(self.ball_y - self.paddle_l) <= half:
                self._speed = min(self._speed * c.ball_speed_accel, c.ball_speed_max)
                offset = (self.ball_y - self.paddle_l) / half
                ang = offset * 0.65
                self.ball_vx = abs(self._speed * np.cos(ang))
                self.ball_vy = self._speed * np.sin(ang)
                self.ball_x = c.paddle_margin
                self._hit_count += 1
                reward += c.hit_reward

        right_px = 1.0 - c.paddle_margin
        if self.ball_x >= right_px and self.ball_vx > 0:
            if abs(self.ball_y - self.paddle_r) <= half:
                self._speed = min(self._speed * c.ball_speed_accel, c.ball_speed_max)
                offset = (self.ball_y - self.paddle_r) / half
                ang = offset * 0.65
                self.ball_vx = -abs(self._speed * np.cos(ang))
                self.ball_vy = self._speed * np.sin(ang)
                self.ball_x = right_px

        if self.ball_x < 0.0:
            reward += c.miss_penalty
            self.score_r += 1
            done = True
            info = {"won": False}
        elif self.ball_x > 1.0:
            reward += c.score_reward
            self.score_l += 1
            done = True
            info = {"won": True}

        self.step_n += 1
        if self.step_n >= c.max_steps:
            done = True
            info["timeout"] = True
            info["won"] = False

        info["hit_rate"] = self.hit_rate
        info["hit_count"] = self._hit_count

        return self._obs(), float(reward), done, info

    def _obs(self) -> np.ndarray:
        raw = [self.ball_x, self.ball_y, self.ball_vx, self.ball_vy, self.paddle_l, self.paddle_r]
        raw += [0.0] * (SCALAR_LEN - PONG_STATE_LEN)
        return np.array(raw, dtype=np.float32)

    def render_ascii(self, width: int = 40, height: int = 10) -> str:
        grid = [[" "] * width for _ in range(height)]
        c = self.cfg
        half_cells = max(1, int(c.paddle_height * height / 2))
        ly = int(self.paddle_l * height)
        ry = int(self.paddle_r * height)
        for dy in range(-half_cells, half_cells + 1):
            if 0 <= ly + dy < height:
                grid[ly + dy][1] = "|"
            if 0 <= ry + dy < height:
                grid[ry + dy][width - 2] = "|"
        bx = int(self.ball_x * (width - 1))
        by = int(self.ball_y * (height - 1))
        if 0 <= bx < width and 0 <= by < height:
            grid[by][bx] = "O"
        border = "+" + "-" * width + "+"
        rows = [border]
        for row in grid:
            rows.append("|" + "".join(row) + "|")
        rows.append(border)
        hr = f"{self.hit_rate:.1f}" if self._total_steps > 0 else "0"
        rows.append(f"  L:{self.score_l}  R:{self.score_r}  hit:{self._hit_count}  rate:{hr}%  step:{self.step_n}")
        return "\n".join(rows)
