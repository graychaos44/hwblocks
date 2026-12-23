"""duel 오라클 — 규칙 기반 최적 정책 (2026-08-11)

`ALGO_CATALOG.md` §2-6 전투·대전: **방어 타이밍 = 반응 임계 + TTC (반응형, 권장 A★)**.
duel 은 방어만으로는 못 이기므로(승리 조건 = 상대 HP 0) **막기 → 빈틈 → 반격** 루프를 더한다.
격투게임의 표준 개념 그대로다 — parry 후 punish window.

## env 규칙에서 읽어낸 것 (duel_env.py 실측)
- 공격(2)은 **거리 < 0.25 이고 상대가 OPEN** 일 때만 데미지. 그 외에는 헛스윙(-0.1)
- 막기(3)는 **상대가 ATTACK 이고 거리 < 0.25** 일 때만 성공 → 상대를 OPEN 으로 만든다
- 따라서 **막기가 유일한 득점 기회 생성기**다. 막지 않으면 OPEN 이 안 생기고, 공격할 곳이 없다
- 공격 쿨다운 2스텝. 상대 HP 1~2, 내 HP 4~6
- WINDUP 중에는 막아도 소용없다(그 스텝의 ATTACK 여부로 판정). 20% 는 페인트로 취소된다

## 정책 (obs -> 행동)
    dist >= 0.25              -> 전진   (근접해야 막기·공격이 성립)
    상대 OPEN 이고 쿨다운 0   -> 공격   (유일한 득점 창)
    상대 ATTACK               -> 막기   (안 막으면 HP -1, 막으면 OPEN 생성)
    그 밖(IDLE·WINDUP)        -> 대기   (헛스윙은 손해, 상대가 나오길 기다린다)

obs 배치: [dist, onehot4(IDLE/WINDUP/ATTACK/OPEN), my_hp/3, enemy_hp/3, min(1, cd/2)]
"""
import os
import sys

import numpy as np

os.environ.setdefault("OMP_NUM_THREADS", "1")

A_FORWARD, A_BACK, A_ATTACK, A_GUARD, A_WAIT = 0, 1, 2, 3, 4
S_IDLE, S_WINDUP, S_ATTACK, S_OPEN = 0, 1, 2, 3
MELEE_RANGE = 0.25


def duel_oracle(obs):
    """규칙 기반 정책. 학습 없음. 이 게임의 '사용법'을 그대로 적은 것."""
    o = np.asarray(obs, dtype=np.float32)
    dist = float(o[0])
    state = int(np.argmax(o[1:5]))
    cd = float(o[7])                      # min(1, my_cd/2). 0 이면 즉시 공격 가능

    if dist >= MELEE_RANGE:
        return A_FORWARD
    if state == S_OPEN and cd <= 0.0:
        return A_ATTACK
    if state == S_ATTACK:
        return A_GUARD
    return A_WAIT


def _eval(policy, n_ep, seed0):
    from duel_env import DuelEnv
    wins, steps = 0, 0
    acts = np.zeros(5, dtype=np.int64)
    for ep in range(n_ep):
        e = DuelEnv(seed=seed0 + ep)
        o, done, info = e.reset(), False, {}
        while not done:
            a = policy(o)
            acts[a] += 1
            o, _r, done, info = e.step(a)
            steps += 1
        wins += int(info.get("won", False))
    return wins / n_ep * 100.0, steps / n_ep, acts


def main():
    n_ep = int(os.environ.get("N_EP", "1000"))
    names = ["전진", "후퇴", "공격", "막기", "대기"]
    print(f"=== duel 오라클 평가 ({n_ep}에피 × 시드3)")
    wps = []
    for s in (20000, 30000, 40000):
        wp, ln, acts = _eval(duel_oracle, n_ep, s)
        wps.append(wp)
        tot = acts.sum() or 1
        dist = "  ".join(f"{names[i]} {100*acts[i]/tot:4.1f}%" for i in range(5))
        print(f"  시드{s}  승률 {wp:6.2f}%  평균 {ln:5.1f}스텝  |  {dist}")
    print(f"\n  중앙값 {sorted(wps)[1]:.2f}%  범위 {min(wps):.2f}~{max(wps):.2f}")
    print("  (대조: 무작위 15.9% · 상수 최고 2.5% · c8 코어 60.5% · c23 코어 29.3%)")


if __name__ == "__main__":
    main()
