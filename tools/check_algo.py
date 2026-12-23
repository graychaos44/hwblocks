#!/usr/bin/env python3
"""알고리즘툴 다리(py/hwblocks_algo.py + 부품 algo 옵션 + tools/algo_feedback.py) 검사. 바뀐 부분만 본다. numpy 가 있는 파이썬(HW_PYTHON)으로 돈다.
알고리즘툴이 없어도 돌도록 임시 폴더에 가짜 알고리즘툴(내보내기 목록 + 가짜 카드 모듈)을 만들어 AF_ROOT 로 가리킨다.
  1 읽기: find(모양·태그·검색어)·get·best·info, 시간 상한 경고 세기, NaN 검사, 없는 키·모양 틀린 키·알고리즘툴 없음 = 분명한 오류
  2 기본 꺼짐 불변: 옵션 안 준 부품 출력이 기준 구현과 한 비트도 안 다름(숫자 읽기·신호 거르기·보정층·심판 상태 파일)
  3 옵션 켬: 카드가 부품에 실제로 쓰임(같은 규칙의 카드면 같은 결과, 다른 규칙이면 다른 결과), 없는 키는 만들 때 오류
  4 되돌려 보내기: 물체 기록 -> 문제 jsonl -> 같은 모양 카드 줄 세우기(기준선 포함), 라벨 칸이 없으면 오류
  5 진짜 알고리즘툴(있을 때만): registry 로 읽기(수십 장), 알고리즘툴 폴더에 파일이 안 생김
"""
import json, os, subprocess, sys, tempfile, textwrap, time
import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..')
sys.path.insert(0, os.path.join(ROOT, 'py')); sys.path.insert(0, HERE)

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


def raises(exc, fn, *needles):
    try:
        fn()
    except exc as e:
        return all(n in str(e) for n in needles)
    return False


# 코어 고정 명령 없이도 회로 실행·통계·상주 실행기가 동작해야 한다.
from unittest.mock import patch
import algo2hwt
with patch.dict(os.environ, {'HW_PIN_CMD': 'none'}):
    toggle = os.path.join(ROOT, 'examples/hwt/toggle.hwt')
    stats = algo2hwt.stats_of(toggle)
    ok('코어 고정 없이 회로 통계 읽기', stats == algo2hwt.netstats(toggle) and stats['inputCells'] == 1)
    ticks = algo2hwt.run_hwt(toggle, [[1], [0]])['ticks']
    server = algo2hwt.HwServe(toggle)
    try:
        ok('코어 고정 없이 배치와 상주 실행 대조', [server.step([1]), server.step([0])] == [t['outputs'] for t in ticks])
    finally:
        server.close()

# ------------------------------------------------------------------ 가짜 알고리즘툴
FAKE = tempfile.mkdtemp(prefix='fakeaf-')
os.makedirs(os.path.join(FAKE, 'algo_fusion', 'library'))
open(os.path.join(FAKE, 'fake_af_cards.py'), 'w').write(textwrap.dedent('''
    import time
    import numpy as np

    def digit_l1(patch, templates):
        d = [int(np.abs(templates[k].astype(int) - patch.astype(int)).sum()) for k in range(10)]
        return int(np.argmin(d))

    def digit_unknown(patch, templates):
        return -1

    def digit_first(patch, templates):          # 일부러 틀린 카드: 항상 0
        return 0

    def _iou(a, b):
        ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
        i = ix * iy; u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i
        return i / u if u > 0 else 0.0

    def persist_run3(det_seq):                  # 마지막 틱 상자가 앞 두 틱에도 겹쳐 있어야 진짜(3틱 연속)
        out = []
        for b in det_seq[-1]:
            ok = len(det_seq) >= 3 and all(any(_iou(b, p) >= 0.3 for p in det_seq[-k]) for k in (2, 3))
            out.append(ok)
        return np.array(out, dtype=bool)

    def persist_always(det_seq):
        return np.ones(len(det_seq[-1]), dtype=bool)

    def persist_slow(det_seq):
        time.sleep(0.06)
        return np.ones(len(det_seq[-1]), dtype=bool)

    def persist_nan(det_seq):
        return np.full(len(det_seq[-1]), np.nan)

    def persist_bad_shape(det_seq):
        return np.array([True, True, True, True, True, True, True, True, True, True])

    def life_near(prev_tracks, curr_boxes, state):      # 가장 가까운 중심 탐욕 이어 붙임(15px), 1틱 놓치면 지움
        curr = np.asarray(curr_boxes, float).reshape(-1, 4); nid = int(state.get('next_id', 0))
        used_c = set(); keep = []
        for t in prev_tracks:
            ct = ((t['box'][0] + t['box'][2]) / 2, (t['box'][1] + t['box'][3]) / 2); best = None; bd = 15.0
            for j, b in enumerate(curr):
                if j in used_c: continue
                d = np.hypot(ct[0] - (b[0] + b[2]) / 2, ct[1] - (b[1] + b[3]) / 2)
                if d <= bd: bd, best = d, j
            if best is not None:
                used_c.add(best); keep.append({'id': t['id'], 'box': curr[best].copy(), 'miss': 0})
        for j in range(len(curr)):
            if j not in used_c:
                keep.append({'id': nid, 'box': curr[j].copy(), 'miss': 0}); nid += 1
        state['next_id'] = nid
        return keep, []

    def motion_ok(boxes_seq, player_shift):             # 플레이어 이동 보정 뒤 직전 틱 가장 가까운 상자와 1px 넘게 움직였나
        last = np.asarray(boxes_seq[-1], float).reshape(-1, 4)
        if len(boxes_seq) < 2 or len(boxes_seq[-2]) == 0:
            return np.zeros(len(last), bool)
        prev = np.asarray(boxes_seq[-2], float).reshape(-1, 4); sh = np.asarray(player_shift, float).reshape(-1, 2)[-1]
        c1 = np.column_stack([(last[:, 0] + last[:, 2]) / 2, (last[:, 1] + last[:, 3]) / 2]); c0 = np.column_stack([(prev[:, 0] + prev[:, 2]) / 2, (prev[:, 1] + prev[:, 3]) / 2])
        r = c1[:, None, :] - c0[None, :, :] + sh[None, None, :]
        return np.linalg.norm(r, axis=2).min(axis=1) > 1.0

    def motion_nan(boxes_seq, player_shift):
        return np.full(len(boxes_seq[-1]), np.nan)

    def life_nan(prev_tracks, curr_boxes, state):
        return [{'id': 0, 'box': np.full(4, np.nan), 'miss': 0}], []

    def life_boom(prev_tracks, curr_boxes, state):
        raise ValueError('boom')

    def signal_nan(series):
        return np.array([1.0, float('nan')])

    def opt_random(fn_noisy, x0, lo, hi, budget, rng):   # 무작위 탐색 + 처음 값: 작을수록 좋은 fn_noisy 를 budget 번까지 부름
        best_x, best_y = np.asarray(x0, float), fn_noisy(np.asarray(x0, float))
        for _ in range(budget - 1):
            x = rng.uniform(lo, hi)
            y = fn_noisy(x)
            if y < best_y:
                best_x, best_y = x, y
        return best_x, float(best_y)

    def resid_lin(X, base_logits, target, max_flip):     # 목표 칸을 선형으로 맞춰 점수를 얹음
        A = np.hstack([X, np.ones((len(X), 1))])
        Y = np.eye(base_logits.shape[1])[target]
        W = np.linalg.lstsq(A, Y, rcond=None)[0]
        def corr(X2, b2):
            return b2 + 6.0 * (np.hstack([X2, np.ones((len(X2), 1))]) @ W)
        return corr
'''))
def _card(key, shape, func, score=None, tags=(), cat='game'):
    return {'key': key, 'name': key, 'category': cat, 'subcategory': 's', 'shape': shape, 'module': 'fake_af_cards', 'func': func, 'tags': list(tags), 'roles': [], 'source': 'x', 'license': 'MIT', 'score': score}


CARDS = [
    _card('dr_l1', 'digit_read', 'digit_l1', {'problem': 'hud', 'value': 0.99, 'n': 100}, ['hud', 'game']),
    _card('dr_unknown', 'digit_read', 'digit_unknown', {'problem': 'hud', 'value': 0.10, 'n': 100}, ['hud']),
    _card('dr_first', 'digit_read', 'digit_first'),
    _card('pe_run3', 'persist', 'persist_run3', {'problem': 'flicker', 'value': 0.9, 'n': 50}, ['flicker', 'game']),
    _card('pe_always', 'persist', 'persist_always', {'problem': 'flicker', 'value': 0.5, 'n': 50}, ['flicker']),
    _card('pe_slow', 'persist', 'persist_slow'),
    _card('pe_nan', 'persist', 'persist_nan'),
    _card('pe_badshape', 'persist', 'persist_bad_shape'),
    _card('tl_near', 'track_life', 'life_near', {'problem': 'ids', 'value': 0.9, 'n': 50}, ['ids']),
    _card('tl_nan', 'track_life', 'life_nan'),
    _card('mo_ok', 'motion_filter', 'motion_ok'),
    _card('mo_nan', 'motion_filter', 'motion_nan'),
    _card('tl_boom', 'track_life', 'life_boom'),
    _card('sig_nan', 'signal', 'signal_nan', cat='math'),
    _card('no_random', 'noisy_opt', 'opt_random', {'problem': 'tune', 'value': 0.5, 'n': 10}, ['SPSA']),
    _card('rf_lin', 'residual_fit', 'resid_lin', tags=['fit']),
]
json.dump({'version': 1, 'cards': CARDS}, open(os.path.join(FAKE, 'algo_fusion', 'library', 'export_hwblocks.json'), 'w'), ensure_ascii=False)
os.environ['AF_ROOT'] = FAKE
import hwblocks_algo as A

# ------------------------------------------------------------------ 1 읽기
lib = A.AlgoLib()
ok('1 내보내기 목록 읽기: 카드 %d 장, 출처가 목록 파일' % len(lib.keys()), len(lib.keys()) == len(CARDS) and lib.source.endswith('export_hwblocks.json'))
ok('1 find: 모양 persist %d 장, 태그 game(대소문자 무시), 검색어 spsa, 분류 math' % len(lib.find(shape='persist')),
   len(lib.find(shape='persist')) == 5 and len(lib.find(tag='GAME')) == 2 and [c['key'] for c in lib.find(query='spsa')] == ['no_random'] and lib.find(shape='persist', tag='flicker')[0]['key'] == 'pe_always'
   and len(lib.find(category='math')) == 1 and lib.find(shape='nothing') == [])
ok('1 best: 점수 가장 높은 카드(persist -> pe_run3 0.9, digit_read -> dr_l1)', lib.best('persist') == 'pe_run3' and lib.best('digit_read') == 'dr_l1')
ok('1 best: 점수 있는 카드가 없는 모양은 오류(조용히 고르지 않음)', raises(A.AlgoError, lambda: lib.best('residual_fit'), '점수'))
ok('1 get 으로 부르기 + info 에 부른 횟수',
   lib.get('pe_always')([np.zeros((1, 4))]).tolist() == [True] and lib.info('pe_always')['stats']['calls'] == 1 and lib.info('pe_always')['shape'] == 'persist')
ok('1 없는 키는 분명한 오류(키 이름과 전체 장수가 나옴)', raises(A.AlgoError, lambda: lib.get('persist_zzz'), 'persist_zzz', '%d 장' % len(CARDS)) and raises(A.AlgoError, lambda: lib.info('zz'), 'zz'))
ok('1 모양이 다른 키는 오류', raises(A.AlgoError, lambda: lib.get('pe_always', shape='digit_read'), 'persist', 'digit_read'))
import io, contextlib
buf = io.StringIO()
with contextlib.redirect_stderr(buf):
    sl = lib.get('pe_slow')
    for _ in range(3):
        sl([np.zeros((1, 4))])
ok('1 시간 상한 0.05초: 느린 카드는 3번 모두 세고 경고는 한 번만 (slow=%d)' % sl.slow, sl.slow == 3 and buf.getvalue().count('경고') == 1 and sl.stats()['max_s'] >= 0.06)
ok('1 NaN 검사: 결과에 NaN 이 있으면 오류(배열·묶음 안도)', raises(A.AlgoError, lambda: lib.get('pe_nan')([np.zeros((2, 4))]), 'NaN', 'pe_nan') and raises(A.AlgoError, lambda: lib.get('sig_nan')([1.0]), 'NaN'))
ok('1 export 가 없고 algo_fusion 도 없으면 "알고리즘툴 없음" 오류 한 줄', raises(A.AlgoError, lambda: A.AlgoLib(root=tempfile.mkdtemp(prefix='noaf-')), '알고리즘툴 없음'))
bad = tempfile.mkdtemp(prefix='badaf-'); os.makedirs(os.path.join(bad, 'algo_fusion', 'library'))
open(os.path.join(bad, 'algo_fusion', 'library', 'export_hwblocks.json'), 'w').write('{"version": 2}')
ok('1 내보내기 목록 형식이 다르면(version 2) 오류', raises(A.AlgoError, lambda: A.AlgoLib(root=bad), 'version 1'))
_l = A.AlgoLib(root=FAKE); _l._cards['pe_always']['func'] = 'nothing_here'
ok('1 함수 이름이 틀린 카드는 부를 때 오류(카드 키가 나옴)', raises(A.AlgoError, lambda: _l.get('pe_always'), 'pe_always', 'nothing_here'))

# ------------------------------------------------------------------ 2 기본 꺼짐 불변
import hwblocks_hud as HUD, hwblocks_signal as SG, hwblocks_residual as RL
FONT = {d: np.random.RandomState(d).rand(11, 10).round().astype(np.float32) for d in range(10)}
rd0 = HUD.HudReader((0, 11, 0, 24), templates=FONT)
g = FONT[3].copy(); g[0, 0] = 1 - g[0, 0]
ok('2 숫자 읽기: algo 없이 nearest/저장 꼴이 예전과 같음(저장 json 에 algo 칸 없음)', rd0.nearest(g)[0] == 3 and 'algo' not in rd0.to_json() and rd0.algo is None and rd0._algo_card is None)


def ref_series(strong, n_on, m_off, hold, weak=None):
    run = gap = on = 0; out = []
    for i, st in enumerate(strong):
        st = 1 if st else 0; w = st if weak is None else (1 if weak[i] else 0)
        run = min(run + 1, 16) if st else 0
        turn = run >= n_on; keep = w if hold else st
        gap = 0 if (turn or keep) else min(gap + 1, 16)
        on = 1 if (turn or (on and gap < m_off)) else 0
        out.append(on)
    return out


rr = np.random.RandomState(1); same = 0; cells = 0
for n_on in (1, 2, 3, 5):
    for m_off in (1, 2, 4):
        for hold in (False, True):
            s = (rr.rand(3000) < 0.4).tolist(); w = (rr.rand(3000) < 0.7).tolist()
            g0 = SG.SignalGate(n_on, m_off, hold)
            a1 = g0.series(s, w); g1 = SG.SignalGate(n_on, m_off, hold); a2 = [g1.step(x, y) for x, y in zip(s, w)]
            same += a1 == ref_series(s, n_on, m_off, hold, w) and a2 == a1; cells += 1
ok('2 신호 거르기: algo 없이 격자 %d 칸 x 3000틱이 기준 구현과 한 칸도 안 다름(series·step 모두)' % cells, same == cells and SG.SignalGate()._card is None)
L0 = RL.ResidualLayer(12, [RL.Head('d', 5, 4.5), RL.Head('j', 2, 3.5)])
X0 = np.random.RandomState(2).randn(500, 12).astype(np.float32)
B0 = np.stack([np.random.RandomState(3).randint(0, 5, 500), np.random.RandomState(4).randint(0, 2, 500)], 1)
A0 = np.stack([np.digitize(X0[:, 0], [-1.0, -0.3, 0.3, 1.0]), (X0[:, 1] > 0).astype(int)], 1)      # X 에서 배울 수 있는 목표 칸
ok('2 보정층: init_from 없이 마지막 층 0 시작·이탈 0·fit_init 은 오류', L0.deviation(X0, B0) == 0.0 and not L0.W['W2'].any() and L0._init_card is None and raises(ValueError, lambda: L0.fit_init(X0, B0, A0), 'init_from'))
sys.path.insert(0, HERE)
import judge_hill as JH
kn = JH.Knobs([{'name': 'A', 'default': 50, 'min': 0, 'max': 100}, {'name': 'B', 'default': 5, 'min': 0, 'max': 10}])
tmp = tempfile.mkdtemp(prefix='algochk-')
SCORER = os.path.join(tmp, 'scorer.py')
open(SCORER, 'w').write(textwrap.dedent("""
    import json, sys
    kv = dict(p.split('=') for p in sys.argv[sys.argv.index('--knob') + 1].split(','))
    n = int(sys.argv[sys.argv.index('--n') + 1])
    print(json.dumps({'scores': [-abs(float(kv['A']) - 70) * 0.1 - abs(float(kv['B']) - 8) * 0.3] * n}))
"""))
json.dump({'knobs': [{'name': 'A', 'default': 50, 'min': 0, 'max': 100}, {'name': 'B', 'default': 5, 'min': 0, 'max': 10}]}, open(os.path.join(tmp, 'k.json'), 'w'))
SCMD = '%s %s {knob_args} --n {n}' % (sys.executable, SCORER)


def hill_cmd(state, *extra):
    return subprocess.run([sys.executable, os.path.join(HERE, 'judge_hill.py'), 'run', '--knobs-json', os.path.join(tmp, 'k.json'), '--score-cmd', SCMD, '--k', '2', '--margin', '0.1', '--state', state,
                           '--max-rounds', '2', '--seed', '3', *extra], capture_output=True, text=True, env={**os.environ, 'AF_ROOT': FAKE})


r0 = hill_cmd(os.path.join(tmp, 'off.json')); r0b = hill_cmd(os.path.join(tmp, 'off2.json'))
t_off = json.load(open(os.path.join(tmp, 'off.json')))['tried']
ok('2 심판: --algo 없이 상태 파일에 algo 칸이 안 생기고 후보는 손잡이 하나씩, 같은 시드 두 번이 같음',
   r0.returncode == 0 and len(t_off) == 2 and all('algo' not in t and ',' not in t['knob'] for t in t_off) and t_off == json.load(open(os.path.join(tmp, 'off2.json')))['tried'] and '"algo"' not in r0.stdout, r0.stderr[-300:])

# ------------------------------------------------------------------ 3 옵션 켬
A._LIB = None
rd1 = HUD.HudReader((0, 11, 0, 24), templates=FONT, algo='dr_l1')
rdu = HUD.HudReader((0, 11, 0, 24), templates=FONT, algo='dr_unknown')
rdf = HUD.HudReader((0, 11, 0, 24), templates=FONT, algo='dr_first')
ok('3 숫자 읽기: 같은 규칙 카드는 기본과 같은 숫자·거리(0~9 전부), 모름(-1) 카드는 모름(99), 틀린 카드는 다른 결과',
   all(rd1.nearest(FONT[d]) == rd0.nearest(FONT[d]) for d in range(10)) and rd1.nearest(g) == rd0.nearest(g) and rdu.nearest(g)[1] == float('inf') and rdf.nearest(g)[0] == 0
   and rd1.to_json()['algo'] == 'dr_l1')
im = np.zeros((11, 24, 3), np.uint8)
ok('3 숫자 읽기: 카드를 켜도 read 가 빈 칸은 모름(99)', rd1.read(im) == 99 and HUD.UNK == 99)
ok('3 숫자 읽기: 없는 카드 키·모양이 다른 키는 만들 때 오류', raises(A.AlgoError, lambda: HUD.HudReader((0, 11, 0, 24), algo='nokey'), 'nokey') and raises(A.AlgoError, lambda: HUD.HudReader((0, 11, 0, 24), algo='pe_run3'), 'persist', 'digit_read'))
s = (rr.rand(3000) < 0.4).tolist()
ref3 = [1 if (i >= 2 and s[i] and s[i - 1] and s[i - 2]) else 0 for i in range(len(s))]
ga = SG.SignalGate(algo='pe_run3'); got = ga.series(s)
ga2 = SG.SignalGate(algo='pe_run3', algo_window=2)
ok('3 신호 거르기: pe_run3 카드(3틱 연속)가 3000틱에서 손으로 센 기준과 한 칸도 안 다름, 기본 규칙(N=2)과는 다름', got == ref3 and got != SG.SignalGate(2, 1).series(s) and [ga2.step(1) for _ in range(5)] == [0] * 5, (sum(got), sum(ref3)))
ok('3 신호 거르기: 모양 틀린 카드·없는 키·창 0 은 오류', raises(ValueError, lambda: SG.SignalGate(algo='pe_badshape').step(1), 'pe_badshape') and raises(A.AlgoError, lambda: SG.SignalGate(algo='zzz'), 'zzz') and raises(ValueError, lambda: SG.SignalGate(algo='pe_run3', algo_window=0), 'algo_window'))
L1 = RL.ResidualLayer(12, [RL.Head('d', 5, 4.5), RL.Head('j', 2, 3.5)], init_from='rf_lin', dev_cap=0.2)
rep = L1.fit_init(X0, B0, A0)
ok('3 보정층: init_from 카드로 마지막 층이 0 이 아니게 시작하고 이탈이 상한(0.2) 안 (카드가 뒤집은 비율 %s, 크기 x%.3f, 이탈 %.3f)' % ([round(v, 2) for v in rep['card_flip']], rep['scale'], rep['dev']),
   L1.W['W2'].any() and 0.0 < rep['dev'] <= 0.2 + 1e-9 and max(rep['card_flip']) > 0.05 and rep['card'] == 'rf_lin' and L1.deviation(X0, B0) == rep['dev'])
L2 = RL.ResidualLayer(12, [RL.Head('d', 5, 4.5), RL.Head('j', 2, 3.5)], init_from='rf_lin', dev_cap=0.2)
rep2 = L2.fit_init(X0, B0, B0)       # 원하는 칸 = 회로가 고른 칸이면 이탈 0 이어야 함
ok('3 보정층: 원하는 칸이 회로 칸과 같으면 이탈 %.3f 로 회로와 같음, 모양 틀린 입력·없는 키는 오류' % rep2['dev'],
   rep2['dev'] == 0.0 and raises(ValueError, lambda: L2.fit_init(X0, B0[:5], A0), '모양') and raises(A.AlgoError, lambda: RL.ResidualLayer(4, [RL.Head('d', 2)], init_from='zz'), 'zz'))
# 심판: 카드 찾기
rng_ok = JH.algo_search(lib.get('no_random'), kn, lambda k: -abs(k['A'] - 70) * 0.1 - abs(k['B'] - 8) * 0.3, 30, seed=1)
best, calls, rep3 = rng_ok
ok('3 심판 algo_search: noisy_opt 카드가 예산(30) 안에서 값을 찾음 - 기본값보다 좋고 범위 안·정수 (%s, 부른 횟수 %d)' % (best, calls),
   calls <= 30 and rep3['card'] == 'no_random' and -abs(best['A'] - 70) * 0.1 - abs(best['B'] - 8) * 0.3 > -abs(50 - 70) * 0.1 - abs(5 - 8) * 0.3 and 0 <= best['A'] <= 100 and isinstance(best['A'], int))
ok('3 심판 algo_search: 시간 상한이 이미 지났으면 오류, 범위 없는 손잡이도 오류',
   raises(SystemExit, lambda: JH.algo_search(lib.get('no_random'), kn, lambda k: 0.0, 30, deadline=time.time() - 1), '한 번도') and
   raises(SystemExit, lambda: JH.algo_search(lib.get('no_random'), JH.Knobs([{'name': 'Q', 'default': 1}], {'Q': {'step': 1}}), lambda k: 0.0, 5), '범위'))
r1 = hill_cmd(os.path.join(tmp, 'on.json'), '--algo', 'no_random', '--algo-budget', '30')
st = json.load(open(os.path.join(tmp, 'on.json'))) if r1.returncode == 0 else {}
t0 = st['tried'][0] if st.get('tried') else {}
rep_cli = json.loads(r1.stdout.strip().splitlines()[-1]) if r1.returncode == 0 else {}
ok('3 심판 명령줄: --algo no_random 이 후보를 찾아 기존 규칙(2판씩 + 문턱)으로 검증해 받음 - 상태 파일 tried 에 카드 키, 보고에 algo 칸 (후보 %s)' % (rep_cli.get('algo', {}).get('candidate'),),
   r1.returncode == 0 and t0.get('algo') == 'no_random' and t0.get('ok') is True and ',' in t0['knob'] and rep_cli['algo']['injected'] and rep_cli['algo']['calls'] <= 30 and st['champ'] != {'A': 50, 'B': 5}, (r1.returncode, r1.stderr[-300:], r1.stdout[-300:]))
r2 = hill_cmd(os.path.join(tmp, 'bad.json'), '--algo', 'nokey')
ok('3 심판 명령줄: --algo 에 없는 키를 주면 오류로 멈춤(조용히 기본으로 안 감)', r2.returncode != 0 and 'nokey' in (r2.stderr + r2.stdout))
r2b = hill_cmd(os.path.join(tmp, 'bad2.json'), '--algo', 'pe_run3')
ok('3 심판 명령줄: --algo 에 모양 다른 카드를 주면 오류', r2b.returncode != 0 and 'noisy_opt' in (r2b.stderr + r2b.stdout))

# ------------------------------------------------------------------ 4 되돌려 보내기
rr2 = np.random.RandomState(7)
objf = os.path.join(tmp, 'obj.jsonl')
with open(objf, 'w') as f:
    for ep in (1, 2):
        real = False
        for t in range(300):
            if t % 60 == 10: real = True; left = 20
            if real:
                left -= 1
                if left <= 0: real = False
            objs = []
            if real:
                objs.append({'kind': 'fireball', 'label': 1, 'id': 'a%d' % (t // 60), 'x': 10 + t % 60, 'y': 5, 'w': 4, 'h': 4})
            if rr2.rand() < 0.25:        # 한 틱 번쩍이는 헛 물체(자리가 매번 다름)
                objs.append({'kind': 'fireball', 'label': 0, 'id': 'n%d' % t, 'x': int(rr2.randint(60, 200)), 'y': int(rr2.randint(30, 90)), 'w': 4, 'h': 4})
            objs.append({'kind': 'wall', 'label': 1, 'id': 'w', 'x': 0, 'y': 0, 'w': 9, 'h': 9})
            f.write(json.dumps({'ep': ep, 't': t, 'objects': objs}) + '\n')
tool = os.path.join(HERE, 'algo_feedback.py'); env = {**os.environ, 'AF_ROOT': FAKE}
pf = os.path.join(tmp, 'persist.jsonl')
r = subprocess.run([sys.executable, tool, 'convert', '--objects', objf, '--shape', 'persist', '--out', pf, '--match', 'kind=fireball'], capture_output=True, text=True, env=env)
rows = [json.loads(l) for l in open(pf)] if r.returncode == 0 else []
j = json.loads(r.stdout) if r.returncode == 0 else {}
nreal = sum(sum(f) for f in rows[0]['truth']) if rows else 0; nfake = sum(len(f) - sum(f) for f in rows[0]['truth']) if rows else 0
ok('4 변환: persist 문제 2줄(판마다 1줄), 틱마다 상자 [x1,y1,x2,y2] 와 라벨 (판1 진짜 상자 %d, 헛 상자 %d)' % (nreal, nfake),
   j.get('rows') == 2 and j.get('ticks') == 600 and len(rows[0]['frames']) == 300 and nreal == 95 and nfake > 40 and rows[0]['frames'][10][0] == [20.0, 5.0, 24.0, 9.0] and rows[0]['shape'] == 'persist' and rows[0]['match'] == ['kind=fireball'], r.stderr[-300:])
pt = os.path.join(tmp, 'track.jsonl')
r = subprocess.run([sys.executable, tool, 'convert', '--objects', objf, '--shape', 'track_life', '--out', pt, '--match', 'kind=fireball'], capture_output=True, text=True, env=env)
trow = json.loads(open(pt).readline()) if r.returncode == 0 else {}
ok('4 변환: track_life 문제는 틱마다 상자 목록과 아이디 목록이 같은 길이', r.returncode == 0 and len(trow['frames']) == 300 == len(trow['truth_ids']) and all(len(a) == len(b) for a, b in zip(trow['frames'], trow['truth_ids'])) and trow['frames'][10][0] == [20.0, 5.0, 24.0, 9.0], r.stderr[-300:])
r = subprocess.run([sys.executable, tool, 'convert', '--objects', objf, '--shape', 'persist', '--out', os.path.join(tmp, 'z.jsonl'), '--label-key', 'nolabel'], capture_output=True, text=True, env=env)
ok('4 라벨 칸이 하나도 없으면 오류로 멈춤(문제 파일 안 만듦)', r.returncode != 0 and 'nolabel' in r.stderr and not os.path.exists(os.path.join(tmp, 'z.jsonl')))
r = subprocess.run([sys.executable, tool, 'convert', '--objects', os.path.join(tmp, 'none.jsonl'), '--shape', 'persist', '--out', os.path.join(tmp, 'z.jsonl')], capture_output=True, text=True, env=env)
ok('4 기록 파일이 없으면 오류', r.returncode != 0 and '없습니다' in r.stderr)
outj = os.path.join(tmp, 'rank.json')
r = subprocess.run([sys.executable, tool, 'rank', '--shape', 'persist', '--data', pf, '--keys', 'pe_run3,pe_always,pe_nan,pe_badshape', '--out', outj], capture_output=True, text=True, env=env)
rk = json.load(open(outj)) if os.path.exists(outj) else {}
names = [t['key'] for t in rk.get('ranked', [])]
bad_keys = {t['key'] for t in rk.get('failed', [])}
byk = {t['key']: t for t in rk.get('ranked', [])}
ok('4 줄 세우기: 기준선 둘 + 카드가 같이 나오고 3틱 연속 카드가 거르기 없음(_all_real)보다 F1 이 높음 (_all_real %.3f, _iou_prev %.3f, pe_run3 %.3f)' % (byk['_all_real']['f1'], byk['_iou_prev']['f1'], byk['pe_run3']['f1']) if names else '4 줄 세우기',
   r.returncode == 0 and {'_all_real', '_iou_prev', 'pe_run3', 'pe_always'} <= set(names) and byk['pe_run3']['f1'] > byk['_all_real']['f1'] and byk['pe_always']['f1'] == byk['_all_real']['f1'] and byk['pe_run3']['false_boxes'] < byk['_all_real']['false_boxes'], r.stderr[-300:] + r.stdout[-400:])
ok('4 줄 세우기: 오류 카드(NaN·모양 틀림)는 순위에서 빠지고 오류 줄로 적힘', bad_keys == {'pe_nan', 'pe_badshape'} and all(t['error'] for t in rk['failed']) and '오류' in r.stdout)
r = subprocess.run([sys.executable, tool, 'rank', '--shape', 'persist', '--data', pf], capture_output=True, text=True, env=env)
ok('4 줄 세우기: --keys 없이 persist 카드 전체(5장)를 돌림', r.returncode == 0 and 'pe_slow' in r.stdout and 'pe_run3' in r.stdout)
r = subprocess.run([sys.executable, tool, 'rank', '--shape', 'digit_read', '--data', pf], capture_output=True, text=True, env=env)
ok('4 줄 세우기: 지원 안 하는 모양은 분명한 오류', r.returncode != 0 and 'persist, track_life, motion_filter' in r.stderr)

pt2 = os.path.join(tmp, 'track_real.jsonl')
r = subprocess.run([sys.executable, tool, 'convert', '--objects', objf, '--shape', 'track_life', '--out', pt2, '--match', 'kind=fireball', '--match', 'label=1'], capture_output=True, text=True, env=env)
outt = os.path.join(tmp, 'rank_tl.json')
r2 = subprocess.run([sys.executable, tool, 'rank', '--shape', 'track_life', '--data', pt2, '--keys', 'tl_near,tl_nan,tl_boom', '--out', outt], capture_output=True, text=True, env=env)
rt = json.load(open(outt)) if os.path.exists(outt) else {}
byt = {t['key']: t for t in rt.get('ranked', [])}
ok('4 track_life 줄 세우기: 기준선 둘 + 가까운 중심 카드가 나오고 카드 IDF1 이 "틱마다 새 번호" 기준선보다 훨씬 높음 (새번호 %.3f, 가까운중심 %.3f, tl_near %.3f)' % (byt['_new_id_each_tick']['idf1'], byt['_nearest_center']['idf1'], byt['tl_near']['idf1']),
   r.returncode == 0 and r2.returncode == 0 and byt['tl_near']['idf1'] > 0.9 and byt['_new_id_each_tick']['idf1'] < 0.2 and byt['tl_near']['idsw'] == 0 and byt['tl_near']['frag'] == 1.0, (r2.stdout[-300:], r2.stderr[-200:]))
ok('4 track_life 줄 세우기: NaN 카드·예외 카드는 순위에서 빠지고 오류 줄로 적힘, 표에 IDF1·idsw·frag 칸', {t['key'] for t in rt.get('failed', [])} == {'tl_nan', 'tl_boom'} and all(t['error'] for t in rt['failed']) and 'IDF1' in r2.stdout and 'idsw' in r2.stdout)
rall = subprocess.run([sys.executable, tool, 'rank', '--shape', 'track_life', '--data', pt2], capture_output=True, text=True, env=env)
ok('4 track_life 줄 세우기: --keys 없이 track_life 카드 전체(3장)를 돌림', rall.returncode == 0 and all(k in rall.stdout for k in ('tl_near', 'tl_nan', 'tl_boom')))
pt3 = os.path.join(tmp, 'track_noid.jsonl')
open(pt3, 'w').write(json.dumps({'hwblocks_algo_feedback': 1, 'shape': 'track_life', 'problem': 'object_ids', 'ep': 1, 'frames': [[[0, 0, 4, 4]], [[1, 0, 5, 4]]], 'truth_ids': [[None], [None]], 'ticks': [0, 1]}) + '\n')
r3 = subprocess.run([sys.executable, tool, 'rank', '--shape', 'track_life', '--data', pt3, '--keys', 'tl_near'], capture_output=True, text=True, env=env)
ok('4 track_life 줄 세우기: 정답 번호가 하나도 없으면 점수를 만들지 않고 "점수 없음" 으로 적음(0점으로 둔갑 안 함)', r3.returncode == 0 and '점수 없음' in r3.stdout and '0.000' not in r3.stdout, r3.stdout[-300:])

objm = os.path.join(tmp, 'obj_motion.jsonl')
with open(objm, 'w') as f:
    for t in range(40):
        objs = [{'label': 0, 'x': 200.0 - 3 * t, 'y': 40.0, 'w': 10, 'h': 10, 'sx': 3.0, 'sy': 0.0},           # 배경: 플레이어가 오른쪽 3px 가면 화면에서 왼쪽 3px
                {'label': 1, 'x': 60.0 - 1 * t, 'y': 90.0, 'w': 10, 'h': 10, 'sx': 3.0, 'sy': 0.0}]          # 적: 세계에서 오른쪽 2px(화면 -1px)
        f.write(json.dumps({'ep': 1, 't': t, 'objects': objs}) + '\n')
pm = os.path.join(tmp, 'motion.jsonl')
r = subprocess.run([sys.executable, tool, 'convert', '--objects', objm, '--shape', 'motion_filter', '--out', pm], capture_output=True, text=True, env=env)
mrow = json.loads(open(pm).readline()) if r.returncode == 0 else {}
ok('4 변환: motion_filter 문제는 틱마다 상자·라벨·플레이어 이동(shifts)이 같은 길이로 들어감', r.returncode == 0 and len(mrow['frames']) == 40 == len(mrow['shifts']) and mrow['shifts'][5] == [3.0, 0.0] and mrow['truth'][3] == [0, 1], (r.stdout, r.stderr[-200:]))
outm = os.path.join(tmp, 'rank_mo.json')
rm_ = subprocess.run([sys.executable, tool, 'rank', '--shape', 'motion_filter', '--data', pm, '--keys', 'mo_ok,mo_nan', '--window', '4', '--out', outm], capture_output=True, text=True, env=env)
rmj = json.load(open(outm)) if os.path.exists(outm) else {}
bym = {t['key']: t for t in rmj.get('ranked', [])}
ok('4 motion_filter 줄 세우기: 이동 보정 카드 F1 이 보정 없는 화면 차분 기준선보다 높음 (mo_ok %.3f, _raw_diff_2px %.3f, _all_moving %.3f)' % (bym['mo_ok']['f1'], bym['_raw_diff_2px']['f1'], bym['_all_moving']['f1']),
   rm_.returncode == 0 and bym['mo_ok']['f1'] > 0.9 and bym['mo_ok']['f1'] > bym['_raw_diff_2px']['f1'] and bym['mo_ok']['precision'] > 0.9, (rm_.stdout[-400:], rm_.stderr[-200:]))
ok('4 motion_filter 줄 세우기: NaN 카드는 순위에서 빠지고 오류 줄로 적힘', {t['key'] for t in rmj.get('failed', [])} == {'mo_nan'} and all(t['error'] for t in rmj['failed']))
pmn = os.path.join(tmp, 'obj_noshift.jsonl')
open(pmn, 'w').write(json.dumps({'ep': 1, 't': 0, 'objects': [{'label': 1, 'x': 1, 'y': 1, 'w': 4, 'h': 4}]}) + '\n')
r = subprocess.run([sys.executable, tool, 'convert', '--objects', pmn, '--shape', 'motion_filter', '--out', os.path.join(tmp, 'zz.jsonl')], capture_output=True, text=True, env=env)
ok('4 motion_filter 변환: 플레이어 이동 칸(sx,sy)이 없으면 오류로 멈춤(0 이동으로 둔갑 안 함)', r.returncode != 0 and 'sx' in r.stderr and not os.path.exists(os.path.join(tmp, 'zz.jsonl')))
r = subprocess.run([sys.executable, tool, 'rank', '--shape', 'persist', '--data', pf], capture_output=True, text=True, env={**os.environ, 'AF_ROOT': tempfile.mkdtemp(prefix='noaf-')})
ok('4 알고리즘툴이 없으면 rank 가 "알고리즘툴 없음" 오류 한 줄로 멈춤', r.returncode == 2 and '알고리즘툴 없음' in r.stderr, (r.returncode, r.stderr[-200:]))

# ------------------------------------------------------------------ 5 진짜 알고리즘툴
real = os.path.expanduser('~/algo-fusion')
if os.path.isdir(os.path.join(real, 'algo_fusion')):
    before = subprocess.run(['git', '-C', real, 'status', '--short'], capture_output=True, text=True).stdout
    code = ('import sys,os;sys.path.insert(0,%r);import hwblocks_algo as A;l=A.AlgoLib(root=%r);print(len(l.keys()), l.source);' % (os.path.join(ROOT, 'py'), real)
            + 'import numpy as np;print(len(l.find(category="game")));k=l.find(shape="priority")[0]["key"];f=l.get(k);print(k,len(f(10,np.array([10,20]))))')
    r = subprocess.run([sys.executable, '-I', '-c', code], capture_output=True, text=True, env={k: v for k, v in os.environ.items() if k != 'AF_ROOT'})
    after = subprocess.run(['git', '-C', real, 'status', '--short'], capture_output=True, text=True).stdout
    out = r.stdout.split('\n') if r.returncode == 0 else ['0', '0']
    n_all, n_game = int(out[0].split()[0]), int(out[1])
    ok('5 진짜 알고리즘툴: 카드 %d 장(게임 카드 %d 장)을 읽고 priority 카드 하나를 부름' % (n_all, n_game), r.returncode == 0 and n_all >= 100, r.stderr[-300:])
    ok('5 알고리즘툴 폴더는 읽기만: git status 가 읽기 전과 같음(파일 안 생김)', before == after, (before, after))
    rl = A.AlgoLib(root=real)
    shapes = {sh: [c['key'] for c in rl.find(shape=sh)] for sh in ('digit_read', 'persist', 'noisy_opt', 'residual_fit')}
    if all(shapes.values()):
        # 진짜 digit_read 카드로 숫자 읽기(글꼴 10개, 약한 잡음)
        rs = np.random.RandomState(11)
        fonts = {d: (rs.rand(11, 10) > 0.5).astype(np.float32) for d in range(10)}
        rdb = HUD.HudReader((0, 11, 0, 24), templates=fonts)
        accs = {}
        for k in shapes['digit_read']:
            rdk = HUD.HudReader((0, 11, 0, 24), templates=fonts, algo=rl.get(k))
            good = 0
            for d in range(10):
                for _ in range(10):
                    gl = fonts[d].copy(); flip = rs.rand(*gl.shape) < 0.04; gl[flip] = 1 - gl[flip]
                    good += rdk.nearest(gl)[0] == d
            accs[k] = good / 100.0
        ok('5 진짜 digit_read 카드 %d 장이 HudReader 에서 돌고 4%% 잡음 글꼴 100개 중 90%% 이상 맞춤 %s' % (len(accs), {k: v for k, v in accs.items()}), min(accs.values()) >= 0.9, accs)
        # 진짜 persist 카드로 신호 거르기: 한 틱 번쩍임은 거르고 긴 켜짐은 통과
        flick = ([1, 0, 0] * 20)
        longrun = [0] * 5 + [1] * 25 + [0] * 5
        res = {}
        for k in shapes['persist']:
            fl = SG.SignalGate(algo=rl.get(k)).series(flick); lr = SG.SignalGate(algo=rl.get(k)).series(longrun)
            res[k] = (sum(fl), sum(lr))
        ok('5 진짜 persist 카드 %d 장이 SignalGate 에서 돌고 한 틱 번쩍임은 거르고(켜짐 0) 25틱 켜짐은 일부 통과 %s' % (len(res), res), all(a == 0 and b >= 10 for a, b in res.values()), res)
        # 진짜 noisy_opt 카드 + 판 끝 손잡이 찾기
        rngs = {}
        for k in shapes['noisy_opt']:
            nz = np.random.RandomState(5)
            best, calls, _ = JH.algo_search(rl.get(k), kn, lambda kk: -abs(kk['A'] - 70) * 0.1 - abs(kk['B'] - 8) * 0.3 + nz.randn() * 0.05, 40, seed=2)
            rngs[k] = (best, calls)
        ok('5 진짜 noisy_opt 카드 %d 장이 judge_hill algo_search 에서 예산(40) 안에서 돌고 값이 범위 안' % len(rngs), all(c <= 40 and 0 <= b['A'] <= 100 and 0 <= b['B'] <= 10 for b, c in rngs.values()), rngs)
        # 진짜 residual_fit 카드 + 보정층
        flips = {}
        for k in shapes['residual_fit']:
            Lk = RL.ResidualLayer(12, [RL.Head('d', 5, 4.5), RL.Head('j', 2, 3.5)], init_from=rl.get(k), dev_cap=0.2)
            rp = Lk.fit_init(X0, B0, A0); flips[k] = round(rp['dev'], 3)
        ok('5 진짜 residual_fit 카드 %d 장이 ResidualLayer.fit_init 에서 돌고 이탈이 상한(0.2) 안 %s' % (len(flips), flips), all(v <= 0.2 + 1e-9 for v in flips.values()), flips)
        rr5 = subprocess.run([sys.executable, tool, 'rank', '--shape', 'persist', '--data', pf], capture_output=True, text=True, env={k: v for k, v in os.environ.items() if k != 'AF_ROOT'})
        ok('5 진짜 persist 카드 전부를 우리 물체 기록(합성) 위에서 줄 세움 - 오류 없이 %d 장 + 기준선 2' % len(shapes['persist']), rr5.returncode == 0 and all(k in rr5.stdout for k in shapes['persist']) and '오류/점수 없음' not in rr5.stdout, rr5.stderr[-300:] + rr5.stdout[-600:])
    else:
        print('건너뜀 5 진짜 게임 카드(digit_read·persist·noisy_opt·residual_fit)가 아직 알고리즘툴에 없음 - 못 잼: %s' % {k: len(v) for k, v in shapes.items()})
else:
    print('건너뜀 5 진짜 알고리즘툴 없음(~/algo-fusion) - 못 잼')
print('전부 통과 %d건' % n_ok)
