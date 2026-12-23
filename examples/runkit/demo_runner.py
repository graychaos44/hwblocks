#!/usr/bin/env python3
"""표준 실행 옵션(py/hwblocks_runkit.py)을 실행기에 붙이는 최소 예제. 장난감 판(무작위 길이, 신호 하나, 버튼 둘)을 돌린다.
  python3 examples/runkit/demo_runner.py --episodes 20 --seed 3                  # 판 수 고정
  python3 examples/runkit/demo_runner.py --seconds 5                               # 시간 고정(예전 방식)
  python3 examples/runkit/demo_runner.py --episodes 20 --log-confusion c.json --log-objects o.jsonl --log-buttons b.json
옵션을 안 주면 기록 파일은 하나도 안 만들어진다(기본 꺼짐)."""
import argparse, json, os, random, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'py'))
import hwblocks_runkit as RK


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--seed', type=int, default=1)
    RK.add_run_args(ap)
    a = ap.parse_args(argv)
    budget = RK.budget_from_args(a, default_seconds=2.0)
    rec = RK.Recorders.from_args(a, button_names=['A', 'B'])
    shake = RK.StartShake.from_args(a)

    def one(ep, rec):
        env_seed = shake.env_seed(ep, default=a.seed * 1000 + ep)    # 판의 시작 시드(풀이 없으면 --seed 에서, --seed-group 이면 G*100000+판 번호)
        rec.set_seed(env_seed)                                          # 물체 기록 줄에 시드가 같이 남음(algo_feedback convert 가 겹침 검사에 씀)
        rnd = random.Random(env_seed)                                   # 판의 내용은 환경 시드로만 정해짐(앞선 판·시계와 무관)
        es = shake.episode(env_seed)
        n = rnd.randint(20, 60) + es.noop_ticks
        for t in range(n):
            truth = 1 if rnd.random() < 0.3 else 0
            seen = truth if rnd.random() > 0.1 else 1 - truth          # 눈이 가끔 틀림
            rec.signal('tank', seen, truth)
            rec.object_tick(t, [{'label': 'tank', 'x': rnd.randint(0, 300), 'y': rnd.randint(0, 220)}] * (1 + t % 3))
            want = ['A'] if seen else ['B']
            sent = want if rnd.random() > 0.05 else []                  # 가끔 실행기가 버튼을 못 보냄
            if shake.enabled: sent = es.filter(tuple(sent), noop=())      # 판 시작 흔들기(무동작 N틱·끈적 버튼). 꺼져 있으면 건드리지 않음
            rec.button_tick(want, sent, why=None if list(sent) == want else "dropped")
        return {'ep': ep, 'ticks': n, 'env_seed': env_seed, 'noop': es.noop_ticks, 'sticky_hits': es.sticky_hits}

    results, rep = RK.run_episodes(budget, rec, one, ep_start=RK.ep_start_from_args(a))
    written = rec.close(rep)
    print(json.dumps({'episodes': len(results), 'ticks': sum(r['ticks'] for r in results), 'eps': [r['ep'] for r in results], 'seeds': [r['env_seed'] for r in results], 'noops': [r['noop'] for r in results], 'sticky_hits': sum(r['sticky_hits'] for r in results), 'run': rep, 'written': written}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
