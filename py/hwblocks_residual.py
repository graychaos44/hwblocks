"""보정층(잔차) 부품: 회로가 고른 버튼 위에 작은 망이 점수를 얹는다 (잔차 정책, Silver 2018 식). numpy 만 쓴다.

최종 버튼 = argmax(보정 망 출력 + 회로가 고른 칸에 얹는 점수). 마지막 층(W2, b2)을 0 으로 시작하므로 보정이 0 이면 최종 선택은
회로와 비트까지 같다(얹는 점수가 양수라서 동점이 없다). 배움이 생기면 보정이 점수를 얹어 회로 선택을 뒤집을 수 있다.

헤드(버튼 종류) 마다 따로 정한다: 방향 9칸, 점프 2칸, 폭탄 2칸 처럼. `Head(이름, 칸 수, base_final, base_explore)`.
  base_final    최종 선택 때 회로 칸에 얹는 점수(클수록 회로를 따름)
  base_explore  탐험(표본 뽑기) 때 회로 칸에 얹는 점수. 안 주면 base_final. 탐험 온도 temp_explore 와 함께 탐험 이탈을 최종 이탈과 따로 조절한다.
                (점수 하나로 둘을 다 정하면 값에 따라 탐험 이탈과 최종 이탈이 반대로 움직인다: res2 실측, 점수를 낮추면 탐험 이탈 20~38%)
이탈 조절: 최종(탐험 끈) 선택이 회로와 다른 틱의 비율 = 이탈. 갱신 뒤 이탈이 dev_cap 을 넘으면 보정 크기(W2, b2)에 0~1 을 곱해 상한 아래로 되돌린다
  (이분법 투영, 곱한 뒤 그 층의 Adam 기억은 비움). 이탈이 dev_band=(하한, 상한) 밖이면 학습률을 x1.5 또는 /1.5(lr_min..lr_max).
Adam 첫 걸음: Adam 의 첫 걸음은 기울기 크기와 상관없이 학습률만큼 움직인다(res2 실측: 3걸음 뒤 이탈이 45% 로 튐). warmup 걸음 동안 학습률을 t/warmup 배로 키운다.
저장·이어 학습: path 가 있으면 npz 로 저장(가중치·Adam 기억·걸음 수·학습률, 통째로 쓴 뒤 바꿔치기), 갱신마다 파일을 다시 읽고 잠가서(flock)
  여러 프로세스가 한 파일을 같이 배울 수 있다. `ResidualLayer.load_or_init(path, ...)` 가 있으면 이어 하고 없으면 새로 만든다. 헤드 구성이 다르면 오류.
초기 보정 맞추기(기본 꺼짐): init_from="residual_fit 카드 키" 를 주면 `fit_init(X, B, A)` 로 마지막 층(W2, b2)을 처음부터 0 이 아니라 카드가 맞춘 보정으로 시작한다.
  알고리즘툴 규약 residual_fit(X, base_logits, target, max_flip) -> corr, corr(X, base_logits) -> 고친 점수. 헤드마다 base_logits = 회로가 고른 칸에 base_final 을 얹은 점수, target = 원하는 칸(A),
  max_flip = 회로와 다른 선택 비율 상한(기본 dev_cap, 없으면 0.1). 카드가 고친 점수와 base_logits 의 차이를 은닉 출력에 맞춰(릿지 회귀) W2, b2 로 옮긴다. 값 추정 칸은 0.
  맞춘 뒤 이탈이 dev_cap 을 넘으면 update 와 같은 이분법으로 크기를 줄인다. 안 주면(None) 지금 그대로 0 으로 시작하고 출력이 같다. 카드 키가 없으면 만들 때 바로 오류.
입력 칸 만들기(featurize)와 보상은 실행기 몫이다. 이 부품은 (입력 벡터, 회로가 고른 버튼) -> 최종 버튼과, 한 판 자료로 배우기만 한다.
"""
import json, os
import numpy as np

try:
    import fcntl
except ImportError:      # 윈도에서는 잠금 없이(한 프로세스만)
    fcntl = None


class Head:
    def __init__(self, name, n, base_final=4.0, base_explore=None):
        if n < 2:
            raise ValueError('헤드 %s: 칸 수는 2 이상이어야 합니다' % name)
        if not base_final > 0 or (base_explore is not None and not base_explore > 0):
            raise ValueError('헤드 %s: 회로 칸에 얹는 점수는 양수여야 합니다(0 이면 보정 0 일 때 회로와 같다는 보장이 깨집니다)' % name)
        self.name, self.n = str(name), int(n)
        self.base_final = float(base_final)
        self.base_explore = float(base_final if base_explore is None else base_explore)

    def spec(self):
        return {'name': self.name, 'n': self.n}


def _softmax(l):
    e = np.exp(l - l.max(axis=-1, keepdims=True))
    return e / e.sum(axis=-1, keepdims=True)


class ResidualLayer:
    def __init__(self, n_in, heads, hidden=64, seed=12345, lr=0.03, lr_min=1e-4, lr_max=0.1, gamma=0.99, penalty=0.002, clip=1.0, vcoef=0.25,
                 nstep=3, warmup=5, dev_cap=None, dev_band=None, temp_explore=1.0, path=None, rng_seed=0, init_from=None):
        self.heads = list(heads)
        self.n_in, self.hidden = int(n_in), int(hidden)
        self.n_act = sum(h.n for h in self.heads)
        self.slices, o = [], 0
        for h in self.heads:
            self.slices.append(slice(o, o + h.n)); o += h.n
        self.lr, self.lr_min, self.lr_max, self.gamma, self.penalty, self.clip, self.vcoef, self.nstep = lr, lr_min, lr_max, gamma, penalty, clip, vcoef, int(nstep)
        self.warmup = int(warmup)
        self.dev_cap, self.dev_band, self.temp_explore = dev_cap, dev_band, float(temp_explore)
        self.path = path
        self.rng = np.random.default_rng(rng_seed)
        r = np.random.RandomState(seed)          # 모든 프로세스가 같은 시작 가중치(첫 층). 마지막 층은 0
        self.W = {'W1': (r.randn(self.n_in, self.hidden) / np.sqrt(self.n_in)).astype(np.float32), 'b1': np.zeros(self.hidden, np.float32),
                  'W2': np.zeros((self.hidden, self.n_act + 1), np.float32), 'b2': np.zeros(self.n_act + 1, np.float32)}
        self.M = {k: np.zeros_like(v) for k, v in self.W.items()}
        self.V = {k: np.zeros_like(v) for k, v in self.W.items()}
        self.adam_t = 0; self.n_updates = 0; self.scale_n = 0
        self.init_from = init_from
        self._init_card = None
        if init_from is not None:
            import sys
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            import hwblocks_algo as _A
            self._init_card = _A.resolve(init_from, 'residual_fit')

    def fit_init(self, X, B, A, max_flip=None, lam=1e-3):
        """init_from 카드로 마지막 층을 맞춘다. X 입력(n x n_in), B 회로가 고른 칸(n x 헤드 수), A 원하는 칸(n x 헤드 수). 보고 dict."""
        if self._init_card is None:
            raise ValueError('init_from 이 꺼져 있습니다(ResidualLayer(..., init_from="카드 키") 로 켜세요)')
        X = np.asarray(X, np.float64); B = np.asarray(B, int); A = np.asarray(A, int); n = len(X)
        if B.shape != (n, len(self.heads)) or A.shape != B.shape:
            raise ValueError('B, A 모양은 (%d, %d) 여야 합니다(받은 %s, %s)' % (n, len(self.heads), B.shape, A.shape))
        mf = float(max_flip if max_flip is not None else (self.dev_cap if self.dev_cap is not None else 0.1))
        H, _ = self._out(X)
        Y = np.zeros((n, self.n_act + 1)); flips = []
        for k, (h, sl) in enumerate(zip(self.heads, self.slices)):
            base = np.zeros((n, h.n)); base[np.arange(n), B[:, k]] = h.base_final
            corr = self._init_card(X, base, A[:, k], mf)
            new = np.asarray(corr(X, base), np.float64)
            if new.shape != base.shape or not np.all(np.isfinite(new)):
                raise ValueError('카드 %s 가 헤드 %s 에 (%d, %d) 모양의 유한한 점수를 돌려주지 않았습니다(받은 %s)' % (self._init_card.key, h.name, n, h.n, new.shape))
            Y[:, sl] = new - base
            flips.append(float((new.argmax(1) != base.argmax(1)).mean()))
        Hb = np.hstack([H, np.ones((n, 1))])
        Wf = np.linalg.solve(Hb.T @ Hb + lam * np.eye(Hb.shape[1]), Hb.T @ Y)
        Wf[:, self.n_act] = 0.0
        self.W['W2'] = Wf[:-1].astype(np.float32); self.W['b2'] = Wf[-1].astype(np.float32)
        scale = 1.0
        if self.dev_cap is not None and self.deviation(X, B) > self.dev_cap:
            lo, hi = 0.0, 1.0
            for _ in range(16):
                mid = (lo + hi) / 2
                if self.deviation(X, B, mid) <= self.dev_cap: lo = mid
                else: hi = mid
            scale = lo
            self.W['W2'] = (self.W['W2'] * scale).astype(np.float32); self.W['b2'] = (self.W['b2'] * scale).astype(np.float32)
        for k in ('W2', 'b2'):
            self.M[k][:] = 0; self.V[k][:] = 0
        self.save()
        return {'card': self._init_card.key, 'max_flip': mf, 'card_flip': flips, 'scale': scale, 'dev': self.deviation(X, B)}

    # ---------------------------------------------------------------- 앞으로 계산
    def _out(self, X, W=None):
        W = W or self.W
        X = np.asarray(X, np.float64)
        H = np.tanh(X @ W['W1'].astype(np.float64) + W['b1'])
        return H, H @ W['W2'].astype(np.float64) + W['b2']

    def scores(self, x):
        """보정 망 출력(헤드별 더하기 값 이어 붙임 + 값 추정 1칸). 마지막 층이 0 이면 전부 정확히 0."""
        _, out = self._out(np.asarray(x)[None])
        return out[0].astype(np.float32)

    def _logits(self, out, base, mode):
        """out: (n, n_act+1) 이고 base: (n, 헤드 수) 회로가 고른 칸. 헤드별 로짓 목록."""
        res = []
        for k, (h, sl) in enumerate(zip(self.heads, self.slices)):
            l = out[:, sl].copy()
            l[np.arange(len(l)), base[:, k]] += h.base_final if mode == 'final' else h.base_explore
            res.append(l)
        return res

    def act(self, x, base, explore=False):
        """최종 선택(tuple 헤드별 칸)과 보정 출력. explore=True 면 탐험 점수·온도로 표본을 뽑는다(최종 선택과 따로)."""
        _, out = self._out(np.asarray(x)[None])
        b = np.asarray(base, int)[None]
        if explore:
            ls = self._logits(out, b, 'explore')
            a = tuple(int(self.rng.choice(l.shape[1], p=_softmax(l[0] / self.temp_explore))) for l in ls)
        else:
            a = tuple(int(np.argmax(l[0])) for l in self._logits(out, b, 'final'))
        return a, out[0].astype(np.float32)

    def deviation(self, X, B, scale=1.0):
        """배치 틱에서 최종(탐험 끈) 선택이 회로 선택과 다른 비율. 보정 출력에 scale 을 곱해서 잼."""
        _, out = self._out(X)
        out = out.copy(); out[:, :self.n_act] *= scale
        ls = self._logits(out, np.asarray(B, int), 'final')
        d = np.zeros(len(out), bool)
        for k, l in enumerate(ls):
            d |= l.argmax(1) != np.asarray(B)[:, k]
        return float(d.mean())

    # ---------------------------------------------------------------- 기울기
    def loss_and_grad(self, X, B, A, G, adv=None):
        """정책 경사(탐험 분포 기준) + 값 추정 + 보정 크기 벌점. adv 를 주면 그대로 쓰고(기울기 확인용) 아니면 (G - 값추정) 을 표준화."""
        X = np.asarray(X, np.float64); B = np.asarray(B, int); A = np.asarray(A, int); G = np.asarray(G, np.float64)
        n = len(G)
        H, OUT = self._out(X)
        Vv = OUT[:, self.n_act]
        if adv is None:
            adv = G - Vv; adv = (adv - adv.mean()) / (adv.std() + 1e-6)
        dO = np.zeros_like(OUT); loss = 0.0; ix = np.arange(n)
        ls = self._logits(OUT, B, 'explore')
        for k, (sl, l) in enumerate(zip(self.slices, ls)):
            P = _softmax(l / self.temp_explore)
            oh = np.zeros_like(P); oh[ix, A[:, k]] = 1.0
            dO[:, sl] = -adv[:, None] * (oh - P) / self.temp_explore
            loss += float(-(adv * np.log(P[ix, A[:, k]] + 1e-300)).sum())
        d = OUT[:, :self.n_act]
        loss += self.penalty * float((d * d).mean(1).sum())
        dO[:, :self.n_act] += self.penalty * 2 * d / self.n_act
        loss += 0.5 * self.vcoef * float(((Vv - G) ** 2).sum()); dO[:, self.n_act] = self.vcoef * (Vv - G)
        dO /= n
        W2 = self.W['W2'].astype(np.float64)
        dH = dO @ W2.T * (1 - H * H)
        grads = {'W2': H.T @ dO, 'b2': dO.sum(0), 'W1': X.T @ dH, 'b1': dH.sum(0)}
        return loss / n, grads

    # ---------------------------------------------------------------- 갱신
    def update(self, X, B, A, R):
        """한 판 자료(X 입력, B 회로가 고른 칸, A 실제 낸 칸, R 틱별 보상)로 nstep 걸음. 반환 보고 dict. n<20 이면 건너뜀."""
        n = len(R)
        if n < 20:
            return {'n': n, 'skipped': True}
        G = np.zeros(n, np.float64); g = 0.0
        for t in range(n - 1, -1, -1):
            g = R[t] + self.gamma * g; G[t] = g
        lk = self._lock()
        try:
            self._reload()
            nrm = 0.0
            for _ in range(self.nstep):
                _, grads = self.loss_and_grad(X, B, A, G)
                nrm = float(np.sqrt(sum((v ** 2).sum() for v in grads.values())))
                sc = min(1.0, self.clip / (nrm + 1e-9))
                self.adam_t += 1; t = self.adam_t
                lr_t = self.lr * min(1.0, t / self.warmup) if self.warmup > 0 else self.lr
                for k in self.W:
                    gk = grads[k] * sc
                    self.M[k] = 0.9 * self.M[k] + 0.1 * gk; self.V[k] = 0.999 * self.V[k] + 0.001 * gk * gk
                    mh = self.M[k] / (1 - 0.9 ** t); vh = self.V[k] / (1 - 0.999 ** t)
                    self.W[k] = (self.W[k] - lr_t * mh / (np.sqrt(vh) + 1e-8)).astype(np.float32)
            dev_pre = self.deviation(X, B)
            scale = 1.0
            if self.dev_cap is not None and dev_pre > self.dev_cap:
                lo, hi = 0.0, 1.0
                for _ in range(16):
                    mid = (lo + hi) / 2
                    if self.deviation(X, B, mid) <= self.dev_cap: lo = mid
                    else: hi = mid
                scale = lo
                self.W['W2'] = (self.W['W2'] * scale).astype(np.float32); self.W['b2'] = (self.W['b2'] * scale).astype(np.float32)
                self.M['W2'][:] = 0; self.M['b2'][:] = 0; self.scale_n += 1
            dev = self.deviation(X, B)
            lr_used = self.lr
            if self.dev_band:
                if dev < self.dev_band[0]: self.lr = min(self.lr_max, self.lr * 1.5)
                elif dev > self.dev_band[1]: self.lr = max(self.lr_min, self.lr / 1.5)
            self.n_updates += 1
            self._write()
        finally:
            self._unlock(lk)
        return {'n': n, 'ret0': float(G[0]), 'gnorm': nrm, 'dev_pre': dev_pre, 'dev': dev, 'scale': scale, 'lr_used': lr_used, 'lr_next': self.lr, 'adam_t': self.adam_t, 'n_updates': self.n_updates}

    # ---------------------------------------------------------------- 저장·이어 학습
    def _lock(self):
        if not self.path or fcntl is None:
            return None
        f = open(self.path + '.lock', 'w'); fcntl.flock(f, fcntl.LOCK_EX); return f

    @staticmethod
    def _unlock(f):
        if f is not None:
            f.close()

    def _write(self):
        if not self.path:
            return
        tmp = self.path + '.tmp.npz'
        np.savez(tmp, heads=json.dumps([h.spec() for h in self.heads]), n_in=self.n_in, hidden=self.hidden, adam_t=self.adam_t, n_updates=self.n_updates, scale_n=self.scale_n, lr=self.lr,
                 **self.W, **{'m_' + k: v for k, v in self.M.items()}, **{'v_' + k: v for k, v in self.V.items()})
        os.replace(tmp, self.path)

    def _reload(self):
        if self.path and os.path.exists(self.path):
            self._read(self.path)

    def _read(self, path):
        z = np.load(path)
        if json.loads(str(z['heads'])) != [h.spec() for h in self.heads] or int(z['n_in']) != self.n_in or int(z['hidden']) != self.hidden:
            raise ValueError('저장 파일 %s 의 헤드·입력·은닉 구성이 지금 설정과 다릅니다(저장: %s, n_in %d, hidden %d)' % (path, str(z['heads']), int(z['n_in']), int(z['hidden'])))
        self.W = {k: z[k].copy() for k in ('W1', 'b1', 'W2', 'b2')}
        self.M = {k: z['m_' + k].copy() for k in self.W}; self.V = {k: z['v_' + k].copy() for k in self.W}
        self.adam_t, self.n_updates, self.scale_n, self.lr = int(z['adam_t']), int(z['n_updates']), int(z['scale_n']), float(z['lr'])

    def save(self):
        lk = self._lock()
        try: self._write()
        finally: self._unlock(lk)

    @classmethod
    def load_or_init(cls, path, n_in, heads, **kw):
        """path 에 저장본이 있으면 이어 하고(이어 하면 print 로 알림) 없으면 새로 만들어 저장한다."""
        self = cls(n_in, heads, path=path, **kw)
        lk = self._lock()
        try:
            if os.path.exists(path):
                self._read(path)
                print('[재개] 보정층 불러옴: 갱신 %d 번, Adam 걸음 %d (%s)' % (self.n_updates, self.adam_t, path), flush=True)
            else:
                self._write()
        finally:
            self._unlock(lk)
        return self
