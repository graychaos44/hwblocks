#!/usr/bin/env python3
"""바깥 원본(HW_RL_SERVER, 내부 저장소)에서 옮겨 온 규칙 사본이 '같은 입력이면 같은 출력' 인지 실제로 돌려 대조한다.
tools/core_copy_check.py 는 파일 바이트(코드)를 대조하고, 이 도구는 거기에 더해 사본과 원본을 각각 따로 띄워(모듈 이름 충돌 방지)
같은 씨앗·같은 행동열로 판을 돌린 관측·보상·끝·승패를 모두 해시해 비교한다.
  사목(connect_four_env): 씨앗 60개 x 무작위 합법 행동, 듀얼(duel_env + duel_oracle 정책 / 무작위 행동): 씨앗 6개.
원본이 없으면(새 클론·맥) 건너뜀 - 종료 코드 0. 다르면 종료 코드 1.
사용: HW_RL_SERVER=<원본 폴더> python3 tools/outside_copy_equiv.py        (--trace <폴더> <종류> 는 진단용)"""
import hashlib, json, os, subprocess, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault('OMP_NUM_THREADS', '1')

def trace(folder, kind):
    sys.path[:0] = [folder]
    import numpy as np
    h = hashlib.sha256(); n = 0
    if kind == 'c4':
        from connect_four_env import ConnectFourEnv
        for seed in range(60):
            env, rng = ConnectFourEnv(seed=seed), np.random.RandomState(1000 + seed)
            obs = env.reset(); h.update(np.asarray(obs, dtype=np.float32).tobytes())
            for _ in range(60):
                a = int(rng.randint(0, 7)); obs, r, d, info = env.step(a)
                h.update(np.asarray(obs, dtype=np.float32).tobytes()); h.update(repr((round(float(r), 6), bool(d), sorted((k, bool(v)) for k, v in info.items()))).encode()); n += 1
                if d: break
    else:
        from duel_env import DuelEnv
        from duel_oracle import duel_oracle
        for seed in range(6):
            env, rng = DuelEnv(seed=seed), np.random.RandomState(2000 + seed)
            obs = env.reset(); h.update(np.asarray(obs, dtype=np.float32).tobytes())
            for t in range(200):
                a = int(duel_oracle(obs)) if t % 2 == 0 else int(rng.randint(0, 5))
                obs, r, d, info = env.step(a)
                h.update(np.asarray(obs, dtype=np.float32).tobytes()); h.update(repr((round(float(r), 6), bool(d), sorted((k, str(v)) for k, v in info.items()))).encode()); n += 1
                if d: break
    print(json.dumps({'steps': n, 'sha': h.hexdigest()[:16]}))

if len(sys.argv) > 1 and sys.argv[1] == '--trace':
    trace(sys.argv[2], sys.argv[3]); sys.exit(0)
RL = Path(os.environ.get('HW_RL_SERVER', '/nonexistent'))
pairs = [('c4', 'connect_four_env 사목', ROOT / 'reference/rules', RL / 'oss_games'), ('duel', 'duel_env+duel_oracle 듀얼', ROOT / 'reference/rules', RL)]
bad = 0
for kind, label, cp, orig in pairs:
    if not (orig / ('connect_four_env.py' if kind == 'c4' else 'duel_env.py')).exists():
        print(f'{label}: 원본 없음, 건너뜀'); continue
    out = []
    for folder in (cp, orig):
        r = subprocess.run([sys.executable, __file__, '--trace', str(folder), kind], capture_output=True, text=True, cwd=str(ROOT), env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'})  # 원본 폴더에 캐시 파일도 안 만든다
        if r.returncode != 0: print(f'{label}: 실행 실패 {folder}\n{r.stderr[-400:]}'); bad += 1; break
        out.append(json.loads(r.stdout.strip().splitlines()[-1]))
    else:
        same = out[0] == out[1] and out[0]['steps'] > 100
        print(f'{label}: 사본 {out[0]} 원본 {out[1]} -> ' + ('같음' if same else '다름')); bad += not same
sys.exit(1 if bad else 0)
