#!/usr/bin/env python3
"""judge_hill 시험용 장난감 점수 명령: 손잡이 THRESH 가 20, GAIN 이 4 에 가까울수록 점수가 높고 판마다 잡음이 섞인다.
  python3 toy_score.py --knob THRESH=10,GAIN=2,STEP=3 --episodes 5 --seed 1   ->  {"scores": [...]}  (판 번호는 --seed 와 호출 횟수 파일로 이어 세어 같은 씨앗이면 같은 점수열)"""
import argparse, json, os, random, sys, hashlib
ap = argparse.ArgumentParser(); ap.add_argument('--knob', default=''); ap.add_argument('--episodes', type=int, default=1); ap.add_argument('--seed', type=int, default=1)
ap.add_argument('--counter', default=None, help='호출 사이에 이어 세는 판 번호 파일(없으면 매번 0 부터)'); ap.add_argument('--noise', type=float, default=1.0)
a = ap.parse_args()
k = {kv.split('=')[0]: float(kv.split('=')[1]) for kv in a.knob.split(',') if kv}
base = -abs(k.get('THRESH', 10) - 20) * 0.3 - abs(k.get('GAIN', 2) - 4) * 0.5
start = 0
if a.counter:
    start = int(open(a.counter).read()) if os.path.exists(a.counter) else 0
    open(a.counter, 'w').write(str(start + a.episodes))
out = []
for i in range(a.episodes):
    r = random.Random(int(hashlib.sha256(('%d/%d' % (a.seed, start + i)).encode()).hexdigest()[:12], 16))
    out.append(base + r.gauss(0, a.noise))
print(json.dumps({'scores': out}))
