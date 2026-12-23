#!/usr/bin/env python3
"""심판 사다리 검사. venv_board 파이썬으로 실행.
  tools/judge_ladder_check.py --light                  가벼운 판(저장된 갈래 회로 16개 x 게임 6종, 판 2 x 시드 11): 회로 대조 + 심은 결함
  tools/judge_ladder_check.py collect <게임>...          학습 자료 모으기(롤아웃)
  tools/judge_ladder_check.py train <게임>...            갈래마다 학습, 회로 글 쓰기, 보류 자료 정확도
  tools/judge_ladder_check.py eval <게임>... [--eps N]    같은 환경 시드로 갈래 x 시드 3 측정(거름 측정), 회로 대조
  tools/judge_ladder_check.py report                     docs/JUDGE_LADDER.md 표 만들기
"""
import argparse
import json
import sys
import time
from multiprocessing import get_context
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
import judge_ladder_lib as J

OUT, EX, DOCS = J.OUT, J.EX, J.DOCS


def run_eval(games, n_eps, cap, procs, force=False, log=print):
    (OUT / 'eval').mkdir(parents=True, exist_ok=True)
    jobs = []
    for g in games:
        for b in J.BRANCHES:
            for s in J.SEEDS:
                jobs.append({'game': g, 'br': b['name'], 'seed': s, 'n': n_eps.get(g, n_eps['default']), 'cap': cap,
                             'rec': 3000 if s == J.SEEDS[0] else 0})
    heavy = {'B4': 0, 'B1': 1, 'J5': 1, 'J2': 1, 'J56': 1}
    jobs.sort(key=lambda j: (heavy.get(j['br'], 2), j['game']))
    todo = [j for j in jobs if force or not (OUT / 'eval' / f'{j["game"]}_{j["br"]}_{j["seed"]}.json').exists()]
    log(f'측정 작업 {len(todo)}개(전체 {len(jobs)}개), 병렬 {procs}')
    t0 = time.time()
    with get_context('fork').Pool(procs) as pool:
        for k, r in enumerate(pool.imap_unordered(J.eval_job, todo, chunksize=1)):
            (OUT / 'eval' / f'{r["game"]}_{r["br"]}_{r["seed"]}.json').write_text(json.dumps(r))
            log(f'  [{k + 1}/{len(todo)}] {r["game"]} {r["br"]} 시드 {r["seed"]} 판 {len(r["scores"])} 평균 {np.mean(r["scores"]) if r["scores"] else float("nan"):.2f} '
                f'앞보기 {r["calls"]}/{r["steps"]} {r["secs"]}s (누적 {time.time() - t0:.0f}s)')


def aggregate(game):
    """측정 파일 -> docs/judge_ladder/<게임>.json (갈래별 점수, 부른 비율, 정확도, 회로 대조)."""
    params = json.loads((EX / f'{game}_params.json').read_text())
    out = {'game': game, 'branches': {}, 'info': params['info']}
    rec_by = {}
    for b in J.BRANCHES:
        n = b['name']
        sc, calls, steps, per, secs = [], 0, 0, {}, 0
        for s in J.SEEDS:
            p = OUT / 'eval' / f'{game}_{n}_{s}.json'
            if not p.exists():
                continue
            r = json.loads(p.read_text())
            sc += r['scores']
            calls += r['calls']
            steps += r['steps']
            secs += r['secs']
            per[s] = float(np.mean(r['scores'])) if r['scores'] else None
            if s == J.SEEDS[0]:
                rec_by[n] = r['rec']
        if not sc:
            continue
        m, ci, cnt = J.mean_ci(sc)
        out['branches'][n] = {'mean': m, 'ci95': ci, 'n': cnt, 'call_pct': round(100 * calls / max(steps, 1), 2), 'per_seed': per, 'secs': round(secs, 1),
                              'test': params['info']['test'].get(n)}
    return out, rec_by


def cmd_eval(a):
    games = a.games or J.GAMES
    neps = {'default': a.eps, 'falling_blocks': a.eps_fall}
    run_eval(games, neps, a.cap, a.procs, a.force)
    for g in games:
        out, rec_by = aggregate(g)
        out['circuit'] = J.check_circuits(g, rec_by)
        DOCS.mkdir(parents=True, exist_ok=True)
        (DOCS / f'{g}.json').write_text(json.dumps(out, indent=1, ensure_ascii=False))


def cmd_light():
    """저장된 회로로 가볍게: 갈래 17개 x 6게임, 판 2(블록 쌓기 1) x 시드 11. 회로 매 틱 대조 0, 심은 결함 잡힘."""
    bad_total, miss = 0, []
    for g in J.GAMES:
        game = J.G.GAMES[g]
        P = J.load_P(game)
        params = json.loads((EX / f'{g}_params.json').read_text())
        rec_by = {}
        for b in J.BRANCHES:
            r = J.eval_job({'game': g, 'br': b['name'], 'seed': 11, 'n': 1, 'cap': 25, 'rec': 200})
            rec_by[b['name']] = r['rec']
        res = J.check_circuits(g, rec_by, log=lambda *x: None)
        nb = sum(v['mismatch'] for v in res.values())
        caught = sum(v['planted_caught'] for v in res.values())
        bad_total += nb
        print(f'[{g}] 회로 {len(res)}개 어긋남 틱 {nb}/{sum(v["ticks"] for v in res.values())} 심은 결함 잡힘 {caught}/{len(res)}')
        miss += [f'{g}:{n}' for n, v in res.items() if not v['planted_caught']]
    print('심은 결함 못 잡은 갈래:', miss if miss else '없음')
    sys.exit(1 if (bad_total or miss) else 0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', nargs='?', default='')
    ap.add_argument('games', nargs='*')
    ap.add_argument('--light', action='store_true')
    ap.add_argument('--procs', type=int, default=6)
    ap.add_argument('--eps', type=int, default=60)
    ap.add_argument('--eps-fall', type=int, default=30)
    ap.add_argument('--cap', type=float, default=3000)
    ap.add_argument('--cap-train', type=float, default=420)
    ap.add_argument('--cap-test', type=float, default=150)
    ap.add_argument('--force', action='store_true')
    a = ap.parse_args()
    if a.light or a.cmd == 'light':
        return cmd_light()
    games = a.games or J.GAMES
    if a.cmd == 'collect':
        for g in games:
            J.collect(g, a.procs, a.cap_train, a.cap_test)
    elif a.cmd == 'train':
        for g in games:
            J.train_branches(g)
    elif a.cmd == 'eval':
        a.games = games
        cmd_eval(a)
    elif a.cmd == 'report':
        import judge_ladder_report as R
        R.main()
    else:
        ap.print_help()


if __name__ == '__main__':
    main()
