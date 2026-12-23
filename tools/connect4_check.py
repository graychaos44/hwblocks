#!/usr/bin/env python3
"""사목 한 수 이기기 / 한 수 막기 망을 원본 규칙과 대조한다.

정답 = 원본 connect_four_env.py 의 ConnectFourEnv 를 import 해서, 그 클래스의 메서드
(_get_valid_cols, _drop_piece, _check_win)만 써 "Win in 1" 과 "Block in 1" 부분을 그대로 돈 값.
원본 파일은 읽기만 하고 고치지 않는다. 무작위 부분(level 1 의 실수, 나머지 무작위 수)은 망에 넣지 않으므로 -1 이 정답이다.

상태 구성: 실제 판(무작위 두기 + 원본 level 1 상대, 1000판 이하) + 무작위로 채운 합법 판(상대 차례) + 예제 40틱.
JS 실행기(web/hwcore.js)와 파이썬 기준평가(py/hwblocks_load.py -> handwired_core) 둘 다 정답과 대조하고,
두 실행기의 출력 비트도 서로 대조한다.
"""
import os
import sys
import json
import time
import subprocess
import importlib.util
from concurrent.futures import ProcessPoolExecutor
import multiprocessing
from pathlib import Path

os.environ['OMP_NUM_THREADS'] = '1'
sys.dont_write_bytecode = True  # 규칙 사본 폴더에 캐시 파일을 남기지 않는다.
ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'reference/rules/connect_four_env.py'  # 원본 <내부 저장소>/oss_games 사본(대조 tools/core_copy_check.py)
sys.path[:0] = [str(ROOT / 'reference/rules'), str(ROOT / 'py')]

import numpy as np
import hwblocks_load as L

spec = importlib.util.spec_from_file_location('connect_four_env', SRC)
orig = importlib.util.module_from_spec(spec)
spec.loader.exec_module(orig)
ConnectFourEnv = orig.ConnectFourEnv

EXAMPLE = ROOT / 'examples' / 'connect4.json'
OUT = ROOT / 'out'
OUT.mkdir(exist_ok=True)
N_REAL_GAMES = 1000
N_RANDOM = 20000
SEED = 20261027


def oracle(env, board):
    """원본 _macro_opponent_move 의 1번(이기기)과 2번(막기) 부분을 원본 메서드로 돈다. (이기는 열, 막는 열), 없으면 -1."""
    env.board = board.copy()
    valid = env._get_valid_cols()
    win = -1
    for c in valid:
        r = env._drop_piece(c, 2)
        hit = env._check_win(2)
        env.board[r, c] = 0
        if hit:
            win = c
            break
    block = -1
    for c in valid:
        r = env._drop_piece(c, 1)
        hit = env._check_win(1)
        env.board[r, c] = 0
        if hit:
            block = c
            break
    return win, block


def expected_of(win, block):
    return win if win >= 0 else block


def has_win(env, board, piece):
    env.board = board.copy()
    return env._check_win(piece)


def flat(board):
    """원본 관측 b_flat 과 같은 순서(r 0..5, c 0..6)의 1 / -1 / 0 목록. 원본 판은 상대 돌을 2 로 두므로 관측에서 -1 로 바꾼다."""
    return [-1 if int(v) == 2 else int(v) for v in board.reshape(-1)]


def real_states(env):
    states, games, agent_wins = [], 0, 0
    for g in range(N_REAL_GAMES):
        game = ConnectFourEnv(seed=SEED + g)
        game.level = 1
        rng = np.random.RandomState(SEED + 1000 + g)
        game.reset()
        original_macro = game._macro_opponent_move

        def recorder(game=game, original_macro=original_macro):
            states.append(game.board.copy())
            return original_macro()

        game._macro_opponent_move = recorder
        done = False
        while not done:
            valid = game._get_valid_cols()
            _, _, done, info = game.step(int(valid[rng.randint(len(valid))]))
        games += 1
        agent_wins += int(info.get('won', False))
    return states, games, agent_wins


def random_legal(env, rng):
    """두 편이 번갈아 무작위로 둔 판. 중간에 네 줄이 생기면 버리고 다시 뽑는다. 상대(2) 차례인 홀수 수 번째 판만 쓴다."""
    while True:
        board = np.zeros((6, 7), dtype=np.int8)
        plies = 2 * int(rng.randint(21)) + 1
        ok = True
        for i in range(plies):
            piece = 1 if i % 2 == 0 else 2
            valid = [c for c in range(7) if board[0, c] == 0]
            if not valid:
                ok = False
                break
            c = valid[int(rng.randint(len(valid)))]
            r = max(rr for rr in range(6) if board[rr, c] == 0)
            board[r, c] = piece
            if has_win(env, board, piece):
                ok = False
                break
        if ok:
            return board


def self_check_against_original(env, boards, outputs):
    """oracle 이 고른 열이 원본 _macro_opponent_move(level 2: 무작위 부분 없음)과 같은지 본다."""
    checked = 0
    for board, value in zip(boards, outputs):
        if value < 0:
            continue
        env.level = 2
        env.board = board.copy()
        got = env._macro_opponent_move()
        assert got == value, f'원본 메서드 {got} != 정답 {value}'
        checked += 1
    return checked


def js_outputs(states, circuit=EXAMPLE):
    """JS 실행기(web/hwcore.js)로 같은 판을 한 틱씩 돌려 출력 값과 비트를 받는다."""
    script = r"""
const H = require(process.argv[1] + '/web/hwcore.js');
const data = require(process.argv[2]);
const states = require(process.argv[3]);
const runner = H.createRunner(H.compile(data));
const values = [], bits = [];
for (const s of states) { const r = runner.step(s); values.push(r.outputs['열']); bits.push(H.hex(r.outputs['열'])); }
process.stdout.write(JSON.stringify({values, bits}));
"""
    states_file = OUT / 'connect4.states.json'
    states_file.write_text(json.dumps(states))
    done = subprocess.run(['node', '-e', script, str(ROOT), str(circuit), str(states_file)],
                          cwd=str(ROOT), capture_output=True, text=True, env={**os.environ, 'OMP_NUM_THREADS': '1'})
    if done.returncode != 0:
        raise RuntimeError('JS 실행 실패: ' + done.stderr[-2000:])
    return json.loads(done.stdout)


_WORKER_CIRCUITS = {}
def python_chunk(job):
    filename, rows = job
    if filename not in _WORKER_CIRCUITS:
        data = json.loads(Path(filename).read_text())
        _WORKER_CIRCUITS[filename] = L.build(data)
    made = _WORKER_CIRCUITS[filename]
    wire = made['출력']['열']
    # 기준평가 자체가 (원천 수, 배치) 입력을 지원한다. 항 순서와 f32 반올림은 그대로다.
    state = np.asarray(rows,dtype=np.float32).T.copy()
    for row in rows:
        made['검사기'](np.asarray(row,dtype=np.float32))
    evaluated = L.H.기준평가(made['회로'],state)
    values = [float(v) for v in evaluated[wire]]
    return values,[L.hex32(v) for v in values]


def main():
    start = time.time()
    env = ConnectFourEnv(seed=SEED)
    example = json.loads(EXAMPLE.read_text())
    real, games, agent_wins = real_states(env)
    rng = np.random.RandomState(SEED + 7)
    random_boards = [random_legal(env, rng) for _ in range(N_RANDOM)]
    # 예제 입력은 관측 표기(상대 돌 -1)로 적혀 있으므로 원본 판 표기(상대 돌 2)로 바꾼다.
    example_boards = [np.where(np.array(row) == -1, 2, np.array(row)).astype(np.int8).reshape(6, 7) for row in example['inputs']]
    boards = real + random_boards + example_boards
    if sys.argv[1:] == ['--states-only']:
        # 학습 연결 검사에 필요한 표만 만든다. 예제와 편집기 사본은 건드리지 않는다.
        (OUT / 'connect4.states.json').write_text(json.dumps([flat(b) for b in boards]))
        return 0
    sources = (['실제 판'] * len(real)) + (['무작위 합법 판'] * len(random_boards)) + (['예제 40틱'] * len(example_boards))
    truth = [oracle(env, b) for b in boards]
    expected = [expected_of(w, bl) for w, bl in truth]
    checked_by_original = self_check_against_original(env, boards, expected)

    def category(win, block):
        if win >= 0:
            return '이김 있음'
        if block >= 0:
            return '막음만 있음'
        return '둘 다 없음'

    cats = [category(w, bl) for w, bl in truth]

    js = js_outputs([flat(b) for b in boards])
    js_values = js['values']

    python_start = time.time()
    rows = [flat(b) for b in boards]
    with ProcessPoolExecutor(max_workers=4, mp_context=multiprocessing.get_context('spawn')) as pool:
        chunks = [rows[i:i+1024] for i in range(0,len(rows),1024)]
        old_results = list(pool.map(python_chunk, [(str(EXAMPLE), chunk) for chunk in chunks]))
        original_python_seconds = time.time() - python_start
        block_path = OUT / 'connect4_blocks.circuit.json'
        subprocess.run(['node','tools/make_connect4_blocks.js'],cwd=ROOT,check=True,capture_output=True)
        block_js = js_outputs(rows,block_path)
        block_start = time.time()
        new_results = list(pool.map(python_chunk, [(str(block_path),chunk) for chunk in chunks]))
        blocks_python_seconds = time.time() - block_start
    py_values = [v for values,bits in old_results for v in values]
    py_bits = [b for values,bits in old_results for b in bits]
    block_values = [v for values,bits in new_results for v in values]
    block_bits = [b for values,bits in new_results for b in bits]

    result = {'games': games, 'agent_wins_in_real_games': agent_wins,
              'states': {'total': len(boards), '실제 판': len(real), '무작위 합법 판': len(random_boards), '예제 40틱': len(example_boards)},
              'categories': {}, 'self_check_against_original_macro': checked_by_original,
              'js_mismatches_vs_original': 0, 'python_mismatches_vs_original': 0, 'js_python_bit_mismatches': 0}
    for name in ['이김 있음', '막음만 있음', '둘 다 없음']:
        idx = [k for k, c in enumerate(cats) if c == name]
        result['categories'][name] = {
            'states': len(idx),
            'real': sum(1 for k in idx if sources[k] == '실제 판'),
            'random': sum(1 for k in idx if sources[k] == '무작위 합법 판'),
            'example': sum(1 for k in idx if sources[k] == '예제 40틱'),
            'js_mismatch': sum(1 for k in idx if js_values[k] != expected[k]),
            'python_mismatch': sum(1 for k in idx if py_values[k] != expected[k]),
        }
    result['js_mismatches_vs_original'] = sum(1 for k in range(len(boards)) if js_values[k] != expected[k])
    result['python_mismatches_vs_original'] = sum(1 for k in range(len(boards)) if py_values[k] != expected[k])
    result['js_python_bit_mismatches'] = sum(1 for k in range(len(boards)) if js['bits'][k] != py_bits[k])
    result['both_win_and_block'] = sum(1 for w, bl in truth if w >= 0 and bl >= 0)
    stats = json.loads(subprocess.run(
        ['node', '-e', "const H=require(process.argv[1]+'/web/hwcore.js');const d=require(process.argv[2]);process.stdout.write(JSON.stringify(H.statistics(H.compile(d))))",
         str(ROOT), str(EXAMPLE)], cwd=str(ROOT), capture_output=True, text=True).stdout)
    result['circuit'] = {'json_parts': len(example['parts']), 'layers': stats['layers'], 'weights': stats['weights']}
    result['blocks'] = {
        'states':len(rows),
        'js_mismatches_vs_original':sum(a!=b for a,b in zip(block_js['values'],expected)),
        'python_mismatches_vs_original':sum(a!=b for a,b in zip(block_values,expected)),
        'js_python_bit_mismatches':sum(a!=b for a,b in zip(block_js['bits'],block_bits)),
        'old_new_bit_mismatches':sum(a!=b for a,b in zip(js['bits'],block_js['bits']))}
    result['timing'] = {'workers':4,'OMP_NUM_THREADS':1,'original_python_seconds':round(original_python_seconds,1),'blocks_python_seconds':round(blocks_python_seconds,1)}
    block_stats = json.loads(subprocess.run(
        ['node','-e',"const H=require('./web/hwcore.js');const d=require('./out/connect4_blocks.circuit.json');console.log(JSON.stringify(H.statistics(H.compile(d))))"],
        cwd=ROOT,capture_output=True,text=True,check=True).stdout)
    result['blocks']['circuit'] = {'json_parts':len(json.loads(block_path.read_text())['parts']),'layers':block_stats['layers'],'weights':block_stats['weights']}
    result['seconds'] = round(time.time() - start, 1)
    (OUT / 'connect4.summary.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(result, ensure_ascii=False, indent=2))
    bad = result['js_mismatches_vs_original'] + result['python_mismatches_vs_original'] + result['js_python_bit_mismatches']
    bad += sum(v for k,v in result['blocks'].items() if k.endswith('mismatches') or k.endswith('vs_original'))
    return 0 if bad == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
