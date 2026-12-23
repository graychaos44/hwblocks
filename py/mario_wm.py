"""마리오 작은 세계 모델 + 중간 심판 (배운 앞보기).

세계 모델 = (지금 관측 + 점프 계획) -> (24틱 뒤 x 변화, 죽음 여부). 계획 = 점프 길이 h1 (깊이 2 면 24틱 뒤 이어 h2).
점프 길이 후보 HOLDS 의 0 은 "반사 규칙에 맡김"(반사 눈앞 규칙이 스스로 뜀).
자료 = 에뮬 저장/복구로 반사 기본 정책을 굴려 얻은 정답표(배울 때만 쓰고, 심판 판단 때는 에뮬을 안 건드림).
외운 길(행동 열 재생) 없음. 6월 Go-Explore 기록 안 씀.
"""
import random
import time
from pathlib import Path

import numpy as np

import mario_full_env as F
import mario_team as T

HOLDS = (0, 6, 9, 12, 15)
NH = len(HOLDS)
HORIZON = 24
TRAIN_STAGES = ["1-2", "2-1", "3-1", "4-1", "5-1", "6-1", "7-1"]
HELD_STAGES = ["1-1", "8-1"]
EXTRA_STAGES = ["1-3", "2-3", "3-2", "3-3", "4-2", "4-3", "5-2", "5-3", "6-2", "6-3", "7-3"]   # 2차 모으기(시드 10 넘는 것)에서 학습 판을 넓힘. 남겨 둔 판은 그대로
COMPACT_DIM = 12
FLATR_KEEP = np.array([i for i in range(F.MarioFull.flat_dim()) if i not in (0, 7)])   # 평평한 벡터에서 세계 x 와 남은 시간을 뺀 것(판 식별 단서 제거)
FLAT_DIM = F.MarioFull.flat_dim()
IN_EXTRA = NH + (NH + 1)          # h1 원핫 + h2 원핫(+ 없음)
DEAD_COST = 1000.0
STICKY = 0.25


# ---------------------------------------------------------------- 특징
def compact_feats(st, fr, stuck):
    m = st["mario"]
    ri = T.reflex_inputs(st, fr, None, False, stuck)
    hz = T.hazards(st, fr, reach=8)
    wh = next((h.get("h", 0) for h in hz if h["type"] == "wall"), 0)
    pw = next((h.get("w", 0) for h in hz if h["type"] == "pit"), 0)
    return np.array([ri["wall_px"] / 127.0, ri["pit_px"] / 127.0, ri["en_dx"] / 127.0, ri["en_dy"] / 48.0,
                     m["vx"] / 40.0, m["vy"] / 10.0, m["power"] / 2.0, m["feet_row"] / 12.0, m["y"] / 255.0,
                     min(wh, 4) / 4.0, min(pw, 4) / 4.0, min(stuck, 30) / 30.0], dtype=np.float32)


def near_danger(st, fr, stuck):
    ri = T.reflex_inputs(st, fr, None, False, stuck)
    return min(ri["wall_px"], ri["pit_px"], ri["en_dx"]) <= 96


def plan_onehot(h1, h2):
    v = np.zeros(IN_EXTRA, dtype=np.float32)
    v[h1] = 1.0
    v[NH + (0 if h2 is None else h2 + 1)] = 1.0
    return v


# ---------------------------------------------------------------- 환경 도우미
def reset_shaken(env, rng):
    """시작 무작위 no-op 0~30틱."""
    env.env.reset()
    env.steps = 0
    env.max_x = 0
    env.done = False
    env.flag = False
    env.last_info = {}
    for _ in range(rng.randint(0, 30)):
        env.step(F.A_STILL)
        if env.done:
            env.env.reset()
            env.done = False
    env.steps = 0
    env.max_x = 0
    return env.state()


def step_sticky(env, act, prev, rng):
    if prev is not None and rng.random() < STICKY:
        act = prev
    env.step(act)
    return act


def rollout(env, n, mem, fr, stk, first, sticky_rng=None):
    """첫 틱에 first(점프 길이, 0/None 이면 기본) 를 강제하고 이어서 반사 규칙으로 n틱. 반환 (x 변화, 죽음, 끝남, mem, fr, stk)."""
    mem = list(mem)
    s_ = env.state()
    x0 = lx = s_["mario"]["x"]
    prev = None
    for k in range(n):
        m_ = s_["mario"]
        if m_["on_ground"]:
            fr = m_["feet_row"]
        stk = stk + 1 if m_["x"] <= lx else 0
        lx = m_["x"]
        ri = T.reflex_inputs(s_, fr, None, False, stk)
        if k == 0 and first and m_["on_ground"]:
            mem = [first - 1, 1]
            act = 4
        else:
            ro, mem = T.reflex_ref(ri, mem)
            act = ro["행동"]
        if sticky_rng is not None and prev is not None and sticky_rng.random() < STICKY:
            act = prev
        prev = act
        env.step(act)
        if env.done:
            break
        s_ = env.state()
    dead = bool(env.done and not env.flag and env.steps < env.max_steps)
    return env.mario_x() - x0, dead, bool(env.done), mem, fr, stk


def label_state(env, st, fr, stuck, rmem, rng):
    """한 상태에서 h1 5가지(깊이 1) + 각 h1 뒤 무작위 h2 하나(깊이 2)를 실제로 굴려 정답표를 만든다."""
    snap = T._snap(env)
    rows = []
    cf, fl = compact_feats(st, fr, stuck), env.flat(st)
    for i1, h1 in enumerate(HOLDS):
        dx1, dead1, done1, mem1, fr1, stk1 = rollout(env, HORIZON, rmem, fr, stuck, h1)
        rows.append((i1, -1, dx1, dead1, dx1, dead1))
        if done1 or dead1:
            rows.append((i1, rng.randrange(NH), dx1, dead1, dx1, dead1))
        else:
            i2 = rng.randrange(NH)
            dx2, dead2, _, _, _, _ = rollout(env, HORIZON, mem1, fr1, stk1, HOLDS[i2])
            rows.append((i1, i2, dx1, dead1, dx1 + dx2, dead2))
        T._restore(env, snap)
    return cf, fl, rows


# ---------------------------------------------------------------- 자료 모으기
def collect(stages, seconds, seed, out, max_steps=1200, log=print, episodes=None):   # episodes(기본 None=끔): 판 수로 끊기, 그때 seconds=None 이면 시간 상한 없음
    rng = random.Random(seed)
    envs = {s: F.MarioFull(s, max_steps=max_steps) for s in stages}
    C, FL, H1, H2, DX1, D1, DX2, D2, STG, EP = [], [], [], [], [], [], [], [], [], []
    t_end = time.time() + seconds if seconds is not None else float('inf')
    ep = 0
    n_state = 0
    while time.time() < t_end and (episodes is None or ep < episodes):
        stage = stages[ep % len(stages)]
        env = envs[stage]
        ep += 1
        st = reset_shaken(env, rng)
        fr = st["mario"]["feet_row"]
        last_x, stuck, rmem, prev, t, last_lab = st["mario"]["x"], 0, [0, 0], None, 0, -9
        follow = rng.random() < 0.6
        while not env.done and time.time() < t_end:
            m = st["mario"]
            if m["on_ground"]:
                fr = m["feet_row"]
            stuck = stuck + 1 if m["x"] <= last_x else 0
            last_x = m["x"]
            idle = rmem[0] == 0 and rmem[1] == 0 and m["on_ground"]
            nd = near_danger(st, fr, stuck)
            chosen = None
            if idle and ((nd and t - last_lab >= 3) or rng.random() < 0.03):
                last_lab = t
                cf, fl, rows = label_state(env, st, fr, stuck, rmem, rng)
                for (i1, i2, dx1, d1, dx2, d2) in rows:
                    C.append(cf); FL.append(fl); H1.append(i1); H2.append(i2); DX1.append(dx1); D1.append(d1)
                    DX2.append(dx2); D2.append(d2); STG.append(stage); EP.append(seed * 100000 + ep)
                n_state += 1
                if follow and nd:
                    chosen = HOLDS[rng.randrange(NH)]
            ri = T.reflex_inputs(st, fr, None, False, stuck)
            if chosen:
                rmem, act = [chosen - 1, 1], 4
            else:
                ro, rmem = T.reflex_ref(ri, rmem)
                act = ro["행동"]
            prev = step_sticky(env, act, prev, rng)
            st = env.state() if not env.done else st
            t += 1
        if ep % 5 == 0:
            log(f"[수집 {seed}] 판 {ep} 상태 {n_state} 줄 {len(H1)}")
    stage_names = np.array([s for s in stages])
    np.savez_compressed(out, compact=np.array(C, np.float32), flat=np.array(FL, np.float32), h1=np.array(H1, np.int8),
                        h2=np.array(H2, np.int8), dx1=np.array(DX1, np.float32), d1=np.array(D1, np.int8),
                        dx2=np.array(DX2, np.float32), d2=np.array(D2, np.int8), stage=np.array(STG),
                        ep=np.array(EP, np.int64), stages=stage_names)
    for e in envs.values():
        e.close()
    log(f"[수집 {seed}] 끝 판 {ep} 상태 {n_state} 줄 {len(H1)}")
    return n_state


# ---------------------------------------------------------------- 모델 (numpy 로 추론)
SIZES = {"small": ("compact", [16]), "mid": ("flatr", [64, 64]), "large": ("flatr", [256, 256, 256])}


class WM:
    """MLP. 입력 = 관측 특징 + 점프 계획 원핫. 출력 2 = (x 변화/300, 죽음 로짓)."""

    def __init__(self, kind, Ws, bs, mu=None, sd=None):
        self.kind, self.Ws, self.bs = kind, [np.asarray(w, np.float32) for w in Ws], [np.asarray(b, np.float32) for b in bs]
        self.mu, self.sd = mu, sd

    def n_params(self):
        return sum(w.size + b.size for w, b in zip(self.Ws, self.bs))

    def forward(self, x):
        h = x
        for i, (w, b) in enumerate(zip(self.Ws, self.bs)):
            h = h @ w + b
            if i < len(self.Ws) - 1:
                h = np.maximum(h, 0)
        return h

    def predict(self, obs, h1, h2):
        """obs = 한 상태 특징 벡터(kind 맞춤). h1, h2 = 인덱스 배열 (h2 -1 = 깊이 1). 반환 (dx 픽셀, 죽음 로짓)."""
        n = len(h1)
        x = np.empty((n, len(obs) + IN_EXTRA), np.float32)
        x[:, :len(obs)] = (obs - self.mu) / self.sd if self.mu is not None else obs
        oh = np.zeros((n, IN_EXTRA), np.float32)
        oh[np.arange(n), h1] = 1
        oh[np.arange(n), NH + np.asarray(h2) + 1] = 1
        x[:, len(obs):] = oh
        o = self.forward(x)
        return o[:, 0] * 300.0, o[:, 1]

    def save(self, path):
        d = {"kind": self.kind, "n": len(self.Ws)}
        for i, (w, b) in enumerate(zip(self.Ws, self.bs)):
            d[f"W{i}"], d[f"b{i}"] = w, b
        if self.mu is not None:
            d["mu"], d["sd"] = self.mu, self.sd
        np.savez(path, **d)

    @staticmethod
    def load(path):
        z = np.load(path, allow_pickle=False)
        n = int(z["n"])
        return WM(str(z["kind"]), [z[f"W{i}"] for i in range(n)], [z[f"b{i}"] for i in range(n)],
                  z["mu"] if "mu" in z else None, z["sd"] if "sd" in z else None)


def load_data(files):
    parts = [np.load(f, allow_pickle=False) for f in files]
    keys = ["compact", "flat", "h1", "h2", "dx1", "d1", "dx2", "d2", "stage", "ep"]
    out = {k: np.concatenate([p[k] for p in parts]) for k in keys}
    out["flatr"] = out["flat"][:, FLATR_KEEP]
    return out


def rows_to_xy(D, kind, idx):
    """한 줄 = 한 (상태, 계획). 깊이 1 줄 h2=-1 은 24틱 목표, 깊이 2 줄은 48틱 목표."""
    obs = D[kind][idx]
    h1, h2 = D["h1"][idx].astype(int), D["h2"][idx].astype(int)
    depth1 = h2 < 0
    dx = np.where(depth1, D["dx1"][idx], D["dx2"][idx])
    dead = np.where(depth1, D["d1"][idx], D["d2"][idx]).astype(np.float32)
    return obs, h1, h2, dx, dead


def build_x(obs, h1, h2, mu, sd):
    n = len(h1)
    x = np.zeros((n, obs.shape[1] + IN_EXTRA), np.float32)
    x[:, :obs.shape[1]] = (obs - mu) / sd
    x[np.arange(n), obs.shape[1] + h1] = 1
    x[np.arange(n), obs.shape[1] + NH + h2 + 1] = 1
    return x


def train_wm(D, size, train_idx, epochs=60, seed=0, wd=1e-4, lr=2e-3, log=print, kind=None, hid=None, drop=0.0, noise=0.0,
             rank_w=0.0, tau=100.0):
    """train_idx 는 상태 단위로 10줄씩 묶인 줄 번호(상태 하나 = 연속 10줄: 깊이 1, 깊이 2 교대).
    rank_w > 0 이면 같은 상태의 깊이 1 후보 5개에 대해 '정답 점수 분포 vs 예측 점수 분포' 순위 손실을 더한다(고르기를 직접 겨냥)."""
    import torch
    torch.set_num_threads(1)
    torch.manual_seed(seed)
    k0, h0 = SIZES[size]
    kind, hid = kind or k0, hid or h0
    obs, h1, h2, dx, dead = rows_to_xy(D, kind, train_idx)
    mu, sd = obs.mean(0), obs.std(0) + 1e-3
    X = torch.tensor(build_x(obs, h1, h2, mu, sd))
    Y = torch.tensor(np.stack([np.clip(dx, -100, 400) / 300.0, dead], 1).astype(np.float32))
    ns = X.shape[0] // 10
    X3, Y3 = X.view(ns, 10, -1), Y.view(ns, 10, 2)
    dims = [X.shape[1]] + hid + [2]
    layers = []
    for i in range(len(dims) - 1):
        layers.append(torch.nn.Linear(dims[i], dims[i + 1]))
        if i < len(dims) - 2:
            layers.append(torch.nn.ReLU())
            if drop > 0:
                layers.append(torch.nn.Dropout(drop))
    net = torch.nn.Sequential(*layers)
    opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=wd)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    g = torch.Generator().manual_seed(seed)
    nobs = obs.shape[1]
    d1_rows = torch.tensor([0, 2, 4, 6, 8])

    def score(o):
        return o[..., 0] * 300.0 - DEAD_COST * torch.clamp(0.5 + o[..., 1] / 5.0, 0.0, 1.0)

    for ep in range(epochs):
        perm = torch.randperm(ns, generator=g)
        tot = 0.0
        for i in range(0, ns, 64):
            b = perm[i:i + 64]
            xb, yb = X3[b], Y3[b]
            if noise > 0:
                xb = xb + noise * torch.randn_like(xb) * (torch.arange(xb.shape[2]) < nobs).float()
            o = net(xb)
            loss = torch.nn.functional.mse_loss(o[..., 0], yb[..., 0]) * 10 + torch.nn.functional.binary_cross_entropy_with_logits(o[..., 1], yb[..., 1])
            if rank_w > 0:
                od, yd = o[:, d1_rows], yb[:, d1_rows]
                ts = yd[..., 0] * 300.0 - DEAD_COST * yd[..., 1]
                ps = score(od)
                loss = loss + rank_w * torch.nn.functional.kl_div(torch.log_softmax(ps / tau, 1), torch.softmax(ts / tau, 1), reduction="batchmean")
            opt.zero_grad(); loss.backward(); opt.step()
            tot += float(loss) * len(b)
        sched.step()
        if ep % 20 == 0 or ep == epochs - 1:
            log(f"[학습 {size}] 에포크 {ep} 손실 {tot / ns:.4f}")
    net.eval()
    Ws = [m.weight.detach().numpy().T.copy() for m in net if isinstance(m, torch.nn.Linear)]
    bs = [m.bias.detach().numpy().copy() for m in net if isinstance(m, torch.nn.Linear)]
    return WM(kind, Ws, bs, mu, sd)


def auc(score, label):
    label = np.asarray(label).astype(bool)
    if label.all() or (~label).all():
        return float("nan")
    order = np.argsort(score, kind="mergesort")
    ranks = np.empty(len(score))
    ranks[order] = np.arange(1, len(score) + 1)
    # 동점 평균 순위
    s = np.asarray(score)
    uniq, inv = np.unique(s, return_inverse=True)
    sums = np.bincount(inv, ranks)
    cnt = np.bincount(inv)
    ranks = (sums / cnt)[inv]
    n1, n0 = label.sum(), (~label).sum()
    return float((ranks[label].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))


def eval_wm(wm, D, idx):
    """정확도: 깊이 1/2 각각 x 오차, 죽음 정확도·AUC, 후보 고르기 후회(깊이 1)."""
    kind = wm.kind
    obs, h1, h2, dx, dead = rows_to_xy(D, kind, idx)
    n = len(h1)
    x = build_x(obs, h1, h2, wm.mu, wm.sd)
    o = wm.forward(x)
    pdx, pd = o[:, 0] * 300.0, 1 / (1 + np.exp(-np.clip(o[:, 1], -30, 30)))
    res = {}
    for name, sel in (("깊이1", h2 < 0), ("깊이2", h2 >= 0)):
        if sel.sum() == 0:
            continue
        base = float(np.mean(np.abs(dx[sel] - np.median(dx[sel]))))
        res[name] = {"n": int(sel.sum()), "x오차": float(np.mean(np.abs(pdx[sel] - dx[sel]))), "x오차_기준(중앙값)": base,
                     "죽음_정확도": float(np.mean((pd[sel] > 0.5) == (dead[sel] > 0.5))),
                     "죽음_기준(안죽음)": float(np.mean(dead[sel] < 0.5)), "죽음_AUC": auc(pd[sel], dead[sel]),
                     "죽음비율": float(dead[sel].mean())}
    # 후보 고르기 후회: 같은 (ep, 상태) 의 깊이 1 다섯 줄 묶음 -> 줄 순서가 상태 단위 10줄(깊이1, 깊이2 교대)이라 10줄씩 묶는다
    reg, hit, reg_const = [], 0, []
    ntot = 0
    ii = np.asarray(idx)
    for s in range(0, len(ii) - 9, 10):
        blk = np.arange(s, s + 10)
        d1 = blk[h2[blk] < 0]
        if len(d1) != NH:
            continue
        true = dx[d1] - DEAD_COST * dead[d1]
        pred = pdx[d1] - DEAD_COST * pd[d1]
        c = int(np.argmax(pred))
        reg.append(float(true.max() - true[c]))
        reg_const.append(float(true.max() - true[0]))      # 늘 "반사에 맡김"
        hit += int(true[c] >= true.max() - 15)
        ntot += 1
    if ntot:
        res["고르기"] = {"상태수": ntot, "후회(px)": float(np.mean(reg)), "후회_늘반사맡김(px)": float(np.mean(reg_const)),
                      "거의최선비율": hit / ntot}
    return res


def hard_p(z):
    """판단용 죽음 확률: 굳은 시그모이드 (회로에 지수가 없어 같은 식을 파이썬 판단에도 쓴다). 정확도 표는 진짜 시그모이드."""
    return np.clip(0.5 + np.asarray(z) / 5.0, 0.0, 1.0)


# ---------------------------------------------------------------- 심판: 세계 모델로 후보 계획 굴려 고르기
class WMJudge:
    def __init__(self, wm, depth, margin=0.0):
        """margin > 0 이면 '반사에 맡김'(후보 0)보다 점수가 margin(px) 이상 높을 때만 점프 길이를 오더로 냄(보수적 심판)."""
        self.wm, self.depth, self.margin = wm, depth, float(margin)
        # 깊이 2 후보표는 미리 만든다
        self.h1_2 = np.repeat(np.arange(NH), NH)
        self.h2_2 = np.tile(np.arange(NH), NH)
        self.h1_1 = np.arange(NH)
        self.h2_1 = -np.ones(NH, int)

    def decide(self, st, fr, stuck, env):
        """반환 점프 길이 (0 = 반사에 맡김)."""
        obs = compact_feats(st, fr, stuck) if self.wm.kind == "compact" else env.flat(st)
        if self.wm.kind == "flatr":
            obs = obs[FLATR_KEEP]
        if self.depth == 1:
            dx, z = self.wm.predict(obs, self.h1_1, self.h2_1)
            sc = dx - DEAD_COST * hard_p(z)
        else:
            dx, z = self.wm.predict(obs, self.h1_2, self.h2_2)
            sc = (dx - DEAD_COST * hard_p(z)).reshape(NH, NH).max(1)
        b = int(np.argmax(sc))
        if b != 0 and sc[b] - sc[0] < self.margin:
            b = 0
        return HOLDS[b]


def oracle_decide(env, st, fr, stuck, rmem, samples=1, rng=None):
    """samples > 1 이면 끈끈한 행동을 섞어 여러 번 굴려 평균(흔든 조건에서도 앞보기가 버티는지)."""
    snap = T._snap(env)
    best, bh = None, 0
    for h in T.ORACLE_HOLDS:
        sc = 0.0
        for _ in range(samples):
            dx, dead, done, *_ = rollout(env, T.ORACLE_ROLL, rmem, fr, stuck, h if h else None, sticky_rng=rng if samples > 1 else None)
            sc += (dx - (DEAD_COST if dead else 0)) / samples
            T._restore(env, snap)
        if best is None or sc > best:
            best, bh = sc, h
    return bh
