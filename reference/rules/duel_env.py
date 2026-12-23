"""경량 1대1 검술결투(Duel) 환경 — 페르시아왕자류 검술전투 대비 능력 어댑터.

squad(다수 유닛 전술)와 다른 점: 상대는 1명뿐이고, "상대 동작 예고(telegraph)를 보고
그 타이밍에 맞춰 막거나 피하거나 반격"하는 반응형 근접전투 능력을 검증한다.
페르시아왕자 특유의 "적이 칼을 들면 막기, 빈틈 보이면 공격" 패턴과 동일 구조.

상태: 거리(원거리/근거리), 상대 예고상태(무방비/준비중/공격중/빈틈). 상대는 거리 좁히기+
예고 있는 공격+가끔 페인트(가짜 준비 후 취소)를 섞은 스크립트.
액션 5개: 전진/후퇴/공격/막기/대기. 관측: 거리, 상대상태 원핫(4), 내HP, 상대HP, 자기쿨다운.
"""
import os
import numpy as np

HP_MAX = int(os.environ.get("DUEL_HP", "3"))
ATTACK_WINDUP = int(os.environ.get("DUEL_WINDUP", "2"))   # 07-04: hard버전=1로 예고시간 단축
PARRY_STUN = 1       # 막았을 때 상대가 빈틈을 보이는 스텝 수


class DuelEnv:
    STATE_IDLE, STATE_WINDUP, STATE_ATTACK, STATE_OPEN = range(4)

    def __init__(self, horizon=150, seed=None):
        self.rng = np.random.RandomState(seed)
        self.T = horizon
        self.obs_dim = 1 + 4 + 1 + 1 + 1
        self.n_act = 5  # 0전진 1후퇴 2공격 3막기 4대기
        self.reset()

    def reset(self):
        r = self.rng
        self.t = 0
        # 시작 상태 무작위화(승리 조건 불변: 상대 HP<=0): 거리·양측 HP·상대 예고상태·쿨다운을
        # 매 reset 마다 self.rng 로 뽑는다. (기존 고정값 → reuse 시 항상 동일 관측이 결함)
        self.dist = float(r.uniform(0.0, 1.0))
        self.my_hp = int(r.randint(4, 7))       # 4~6
        self.enemy_hp = int(r.randint(1, 3))    # 1~2
        self.enemy_state = int(r.randint(0, 4))
        self.enemy_timer = int(r.randint(0, ATTACK_WINDUP + 1))
        self.my_cd = int(r.randint(0, 3))
        self.done_win = None
        return self._obs()

    def _enemy_ai(self):
        if self.enemy_state == self.STATE_IDLE:
            if self.dist > 0.3:
                self.dist = max(0.0, self.dist - 0.25)  # 접근
            elif self.rng.rand() < 0.35:
                self.enemy_state = self.STATE_WINDUP
                self.enemy_timer = ATTACK_WINDUP
        elif self.enemy_state == self.STATE_WINDUP:
            self.enemy_timer -= 1
            if self.enemy_timer <= 0:
                if self.rng.rand() < 0.2:  # 페인트(가짜 준비 취소)
                    self.enemy_state = self.STATE_IDLE
                else:
                    self.enemy_state = self.STATE_ATTACK
        elif self.enemy_state == self.STATE_ATTACK:
            self.enemy_state = self.STATE_IDLE  # 공격은 1스텝 소모 후 종료(처리는 step()에서)
        elif self.enemy_state == self.STATE_OPEN:
            self.enemy_timer -= 1
            if self.enemy_timer <= 0:
                self.enemy_state = self.STATE_IDLE

    def _obs(self):
        onehot = [0.0] * 4
        onehot[self.enemy_state] = 1.0
        return np.array([self.dist] + onehot + [self.my_hp / HP_MAX, self.enemy_hp / HP_MAX, min(1.0, self.my_cd / 2)], dtype=np.float32)

    def step(self, a):
        self.t += 1
        reward = -0.01
        enemy_attacking_now = (self.enemy_state == self.STATE_ATTACK)

        if self.my_cd > 0:
            self.my_cd -= 1

        if a == 0:  # 전진
            self.dist = max(0.0, self.dist - 0.2)
        elif a == 1:  # 후퇴
            self.dist = min(1.0, self.dist + 0.2)
            enemy_attacking_now = False  # 거리 벌리면 공격 안 맞음
        elif a == 2 and self.my_cd == 0:  # 공격
            if self.dist < 0.25:
                if self.enemy_state == self.STATE_OPEN:
                    self.enemy_hp -= 1; reward += 2.0
                else:
                    reward -= 0.1  # 헛스윙
            self.my_cd = 2
        elif a == 3:  # 막기
            if enemy_attacking_now and self.dist < 0.25:
                enemy_attacking_now = False
                self.enemy_state = self.STATE_OPEN
                # +1: 이 스텝 끝의 _enemy_ai()가 즉시 1을 까먹으므로, 다음 스텝에 실제로
                # OPEN 상태가 관측되게 하려면 여유분 1이 더 필요함(안 그러면 같은 스텝 안에서
                # 바로 IDLE로 돌아가 에이전트가 "빈틈"을 한 번도 못 봄 — 07-04 실측으로 발견).
                self.enemy_timer = PARRY_STUN + 1
                reward += 0.5  # 막기 성공 보너스

        if enemy_attacking_now and self.dist < 0.25:
            self.my_hp -= 1
            reward -= 1.0

        self._enemy_ai()

        done = False; won = False
        if self.enemy_hp <= 0:
            done = True; won = True; reward += 10.0
        elif self.my_hp <= 0:
            done = True; won = False; reward -= 5.0
        elif self.t >= self.T:
            done = True; won = False

        return self._obs(), reward, done, {"won": won}
