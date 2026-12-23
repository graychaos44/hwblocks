#!/usr/bin/env python3
"""Long, realistic input streams for the reuse passes (docs/RUST_CORE_REUSE.md).
Connect four: games with the rules of the original env (read only: connect_four_env.py ConnectFourEnv methods _get_valid_cols,
_drop_piece, _check_win, same board encoding as tools/connect4_check.py: piece 1 -> 1, piece 2 -> -1), players = random legal play and a
simple greedy player (win in one, else block in one, else random; 10 percent random), four pairings in turn. One tick = the board after
every move; a game starts from the empty board.
Duel: the original DuelEnv (duel_env.py) with the rule policy duel_oracle mixed with random actions, one tick = one observation.
Streams are written as {"inputs": [...]} to out/rust_reuse/<name>.json; train and eval use different seeds."""
import json, os, sys
from pathlib import Path
os.environ['OMP_NUM_THREADS'] = '1'
sys.dont_write_bytecode = True
ROOT_RULES = Path(__file__).resolve().parents[1] / 'reference/rules'
sys.path[:0] = [str(ROOT_RULES)]
import importlib.util
import numpy as np
spec = importlib.util.spec_from_file_location('connect_four_env', str(ROOT_RULES / 'connect_four_env.py'))
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
ConnectFourEnv = mod.ConnectFourEnv
from duel_env import DuelEnv
from duel_oracle import duel_oracle

OUT = Path(__file__).resolve().parents[1] / 'out' / 'rust_reuse'
OUT.mkdir(parents=True, exist_ok=True)


def flat(board):
    return [-1 if int(v) == 2 else int(v) for v in board.reshape(-1)]


def greedy(env, piece, rng):
    valid = env._get_valid_cols()
    if rng.random() < 0.10:
        return valid[rng.integers(len(valid))]
    other = 1 if piece == 2 else 2
    for p in (piece, other):               # win in one, then block in one
        for c in valid:
            r = env._drop_piece(c, p)
            hit = env._check_win(p)
            env.board[r, c] = 0
            if hit:
                return c
    return valid[rng.integers(len(valid))]


def c4_stream(seed, boards):
    rng = np.random.default_rng(seed)
    env = ConnectFourEnv(seed=seed)
    rows, game = [], 0
    pairings = [('random', 'random'), ('greedy', 'random'), ('random', 'greedy'), ('greedy', 'greedy')]
    while len(rows) < boards:
        env.board = np.zeros((6, 7), dtype=np.int8)
        kinds = pairings[game % 4]; game += 1
        rows.append(flat(env.board))
        piece = 1
        while True:
            valid = env._get_valid_cols()
            if not valid:
                break
            kind = kinds[piece - 1]
            col = greedy(env, piece, rng) if kind == 'greedy' else valid[rng.integers(len(valid))]
            env._drop_piece(col, piece)
            rows.append(flat(env.board))
            if env._check_win(piece):
                break
            piece = 3 - piece
    return rows[:boards]


def duel_stream(seed, ticks):
    rng = np.random.default_rng(seed)
    rows, ep = [], 0
    while len(rows) < ticks:
        env = DuelEnv(seed=seed * 1000 + ep)
        obs, done = env.reset(), False
        mode = ep % 3
        while not done and len(rows) < ticks:
            rows.append([float(np.float32(x)) for x in obs])
            a = duel_oracle(obs) if mode == 0 or (mode == 2 and rng.random() > .3) else int(rng.integers(5))
            obs, _, done, _ = env.step(int(a))
        ep += 1
    return rows


def write(name, rows):
    (OUT / (name + '.json')).write_text(json.dumps({'inputs': rows}))
    print(name, len(rows))


write('c4_train', c4_stream(101, 5000))
write('c4_eval', c4_stream(202, 5000))
write('c4_train_500', c4_stream(101, 5000)[:500])
rng = np.random.default_rng(505)
write('c4_random', [[int(x) for x in rng.integers(-1, 2, 42)] for _ in range(2000)])   # random cells, mostly impossible boards: unseen patterns
write('duel_train', duel_stream(303, 5000))
write('duel_eval', duel_stream(404, 5000))
