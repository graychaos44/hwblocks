"""신호를 시간으로 거르는 부품의 파이썬 판(표준 라이브러리만). 회로 부품 library/state/signal_gate 와 같은 규칙이다(대조: tools/check_signal_gate.js).

켜기:  센 신호(strong)가 N 틱 연속이면 그 틱에 바로 켠다(한 틱 번쩍이는 불덩이 같은 오인을 N>=2 로 거른다).
끄기:  켜진 뒤 유지 신호가 거짓인 틱이 M 번 연속이면 끈다(M=1 이면 바로). 유지 신호 = hold 이면 약한 신호(weak), 아니면 센 신호.
한 번 켜지면 유지:  hold=True 로 두면 센 조건이 깨져도 약한 조건(예: 바닥에 닿은 덩어리)만 이어지면 켜진 채 간다.
알고리즘 고르기(기본 꺼짐): algo="persist 카드 키" 를 주면 켜짐 판정을 알고리즘툴 카드가 한다. 꺼져 있으면(None) 위의 규칙 그대로이고 출력이 한 비트도 안 바뀐다.
  알고리즘툴 규약 persist(det_seq: 틱마다 상자 목록[N,4] 의 열) -> 마지막 틱 상자별 진짜인가(bool). 센 신호가 1 인 틱에 상자 하나([0,0,10,10] 고정)를 넣고 0 인 틱엔 빈 목록을 넣어
  최근 algo_window 틱(기본 16)을 카드에 주고, 센 신호가 1 인 틱에 카드가 "진짜" 라 하면 켬, 아니면 끔. n_on·m_off·hold·weak 는 카드가 정하므로 쓰이지 않는다(무시).
  카드 키가 없거나 모양이 다르면 만들 때 바로 오류.
"""
import os, sys


class SignalGate:
    def __init__(self, n_on=2, m_off=1, hold=False, algo=None, algo_window=16):
        if not (1 <= int(n_on) <= 16 and 1 <= int(m_off) <= 16):
            raise ValueError('n_on, m_off 는 1..16 정수여야 합니다 (회로 부품과 같은 범위)')
        self.n_on, self.m_off, self.hold = int(n_on), int(m_off), bool(hold)
        self.algo, self.algo_window = algo, int(algo_window)
        self._card = None
        if algo is not None:
            if self.algo_window < 1:
                raise ValueError('algo_window 는 1 이상이어야 합니다')
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            import hwblocks_algo as _A
            self._card = _A.resolve(algo, 'persist')
        self.reset()

    def reset(self):
        self.run = 0      # 센 신호가 이어진 틱 수(16 에서 멈춤, 회로의 '센 틱')
        self.gap = 0      # 켜진 뒤 유지 신호가 거짓으로 이어진 틱 수(회로의 '빈 틱')
        self.on = 0
        self._hist = []

    def _algo_step(self, strong):
        import numpy as np
        self._hist.append(np.array([[0.0, 0.0, 10.0, 10.0]]) if strong else np.zeros((0, 4)))
        self._hist = self._hist[-self.algo_window:]
        if not strong:
            return 0
        out = np.asarray(self._card(list(self._hist)))
        if out.shape != (1,):
            raise ValueError('persist 카드 %s 가 상자 1개에 %s 모양을 돌려줬습니다(마지막 틱 상자 수만큼의 bool 이어야 함)' % (self._card.key, out.shape))
        return 1 if bool(out[0]) else 0

    def step(self, strong, weak=None):
        if self._card is not None:
            self.on = self._algo_step(1 if strong else 0)
            return self.on
        strong = 1 if strong else 0
        weak = strong if weak is None else (1 if weak else 0)
        self.run = min(self.run + 1, 16) if strong else 0
        turn = self.run >= self.n_on
        keep = weak if self.hold else strong
        self.gap = 0 if (turn or keep) else min(self.gap + 1, 16)
        self.on = 1 if (turn or (self.on and self.gap < self.m_off)) else 0
        return self.on

    def series(self, strong, weak=None):
        self.reset()
        return [self.step(s, None if weak is None else weak[i]) for i, s in enumerate(strong)]

class GateBank:
    """번호(id) -> SignalGate 묶음. 번호가 N 틱 연속으로 안 보이면 그 문을 자동으로 지운다(기본 꺼짐: 안 쓰면 아무 영향 없음, SignalGate 는 그대로).
    움직이는 물체가 여럿일 때 물체마다 문을 따로 들고 번호 관리를 하던 손코딩을 줄인다. 추적 번호는 hwblocks_blobs.Tracker 가 준다.

    GateBank(drop_after=3, n_on=2, m_off=1, hold=False, algo=None, algo_window=16)   (나머지 칸은 SignalGate 와 같은 뜻이고 새 문마다 그대로 쓴다)
    step(seen, weak=None) -> {번호: 켜짐 0/1}   틱마다 한 번.
        seen = 이번 틱에 센 신호가 있는 번호의 목록(전부 센 신호 1) 또는 {번호: 센 신호} 사전(값이 거짓이면 센 신호 0 = 보이지만 조건 불만족).
        weak = {번호: 약한 신호} (선택, hold=True 일 때 유지 신호)
        처음 보는 번호는 새 문을 만들어 바로 이번 틱을 먹인다. 이미 있는데 seen 에 없는 번호는 센 신호 0 을 먹이고 안 보인 횟수를 1 올리며,
        안 보인 횟수가 drop_after 에 닿으면 그 틱 결과를 낸 뒤 지운다(3 이면 두 번 쉬어도 살고 세 번째에서 삭제). 보이면 횟수는 0 으로 돌아간다.
        반환은 이번 틱에 문이 있는 모든 번호(방금 지워진 번호는 빠짐).
    on(번호) -> 0/1(없으면 0) · drop(번호) · reset() · len(bank) · 번호 in bank · ids()
    Tracker 와 잇기(손코딩과 같은 결과): tracks = tracker.update(blobs); on = bank.step([t.id for t in tracks if t.miss == 0])
      (Tracker 도 drop_after 가 같으면 트랙과 문이 같은 틱에 사라진다)
    """

    def __init__(self, drop_after=3, **gate_kw):
        if int(drop_after) != drop_after or drop_after < 1:
            raise ValueError('drop_after 는 1 이상의 정수여야 합니다 (받은 값 %r)' % (drop_after,))
        self.drop_after = int(drop_after)
        self.gate_kw = dict(gate_kw)
        SignalGate(**self.gate_kw)          # 칸 값이 틀리면 첫 번호가 나오기 전에 바로 오류
        self.reset()

    def reset(self):
        self.gates, self.miss, self.dropped = {}, {}, 0

    def step(self, seen, weak=None):
        strong = dict(seen) if isinstance(seen, dict) else {i: 1 for i in seen}
        weak = weak or {}
        for i in strong:
            if i not in self.gates:
                self.gates[i] = SignalGate(**self.gate_kw)
            self.miss[i] = 0
        out = {}
        for i in list(self.gates):
            if i in strong:
                out[i] = self.gates[i].step(strong[i], weak.get(i))
            else:
                self.miss[i] += 1
                out[i] = self.gates[i].step(0, weak.get(i))
                if self.miss[i] >= self.drop_after:
                    self.drop(i); out.pop(i); self.dropped += 1
        return out

    def on(self, i):
        g = self.gates.get(i)
        return g.on if g is not None else 0

    def drop(self, i):
        self.gates.pop(i, None); self.miss.pop(i, None)

    def ids(self):
        return list(self.gates)

    def __len__(self):
        return len(self.gates)

    def __contains__(self, i):
        return i in self.gates



def ref(inp, state, knobs):
    """hw.js crosscheck <회로> py/hwblocks_signal.py:ref — 입력 칸 이름 strong, weak(없으면 센 신호와 같음), 손잡이 N, M, HOLD 를 받는다."""
    g = state.get('gate')
    if g is None:
        g = state['gate'] = SignalGate(knobs['N'], knobs['M'], knobs['HOLD'])
    return {'켜짐': g.step(inp['strong'], inp.get('weak'))}
