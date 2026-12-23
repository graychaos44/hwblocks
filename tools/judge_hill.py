#!/usr/bin/env python3
"""범용 심판(손잡이 언덕 오르기). 표준 라이브러리만. 입력 = 손잡이 선언(hw.js knobs JSON) + 점수 함수(판마다 숫자 하나) + 받는 문턱.
챔피언(지금 값)과 후보(손잡이 하나를 한 칸 옮긴 값)를 같은 시기에 번갈아 두고, 후보 평균 점수가 챔피언보다 문턱(margin) 이상 높고 두 쪽이 K 판씩 차면 받고, 아니면 되돌린다.

받는 문턱과 블록 판 수는 근거 없는 첫 값으로 두지 않는다: `calibrate` 가 같은 회로를 여러 묶음 돌린 판 기록(A/A, tools/noise_aa.py 와 같은 jsonl)에서
판 하나의 표준편차 sigma 와 묶음 몫 tau 를 재서 K 와 margin 을 정한다(차이의 표준오차 = sqrt(2 (sigma^2/K + tau^2)), margin = z(1-alpha) x 그 값,
K = 보려는 효과 delta 를 검정력 80% 로 가르는 가장 작은 판 수. tau 가 delta 에 비해 크면 판 수로는 못 줄이니 feasible=false 로 알리고 delta 를 키우거나 묶음 수를 늘리라고 한다).

시간 상한에서 끊길 때 진행 중 후보 규칙(finalize): 한쪽이라도 K 판이 안 찼으면 받지 않는다(부분 자료로 받으면 문턱을 계산한 전제가 깨진다). 기본은 상태 파일에 그대로 두고
다음 실행이 같은 후보를 이어 채우며, 보고에 '미결(후보·판 수·부분 평균)' 으로 적는다. --drop-pending 이면 버리고 tried 에 '버림(시간 상한)' 으로 남긴다. 판 단위 자료는 어느 쪽이든 로그에 남는다.

알고리즘 고르기(기본 꺼짐): run --algo <noisy_opt 카드 키> [--algo-budget B] [--algo-n N] 면 챔피언을 찾는 방식 앞에 알고리즘툴 카드(SPSA 등)가 먼저 손잡이 값을 찾는다.
  카드 모양 noisy_opt(fn_noisy, x0, lo, hi, budget, rng) -> (x_best, y_est) (작을수록 좋다). fn_noisy(x) = 그 값으로 점수 명령을 N 판 돌린 평균 점수의 부호를 뒤집은 값, budget 번까지 부른다.
  카드가 낸 값은 바로 받지 않고 후보로 넣어, 기존 규칙(챔피언과 후보가 K 판씩 차고 문턱 이상 높아야 받음)으로 검증한다. 안 받으면 챔피언은 그대로다.
  모든 손잡이에 범위(min·max)가 있어야 한다. 안 주면(기본) 지금 방식 그대로이고 상태 파일도 안 바뀐다. 상태 파일 tried 에 algo 칸(카드 키·부른 횟수)이 남는다.
명령:
  calibrate --bundle 이름=파일[,파일] ... --score 키 [--delta D] [--alpha 0.1] [--kmax 40] -o calib.json
  run --hwt 회로.hwt | --knobs-json 목록.json --score-cmd '명령 {knob_args} --episodes {n}' [--calib calib.json | --k K --margin M] --state s.json --max-rounds R --max-seconds T [--spec spec.json] [--seed S] [--alt-block B]
      점수 명령은 표준출력에 {"scores":[...]} 또는 숫자 하나를 낸다(판 n 개의 점수). {knob_args} = `--knob 이름=값,...`, {knobs} = `이름=값,...`.
  status --state s.json        apply --state s.json       (챔피언을 --knob 인자로 출력)
손잡이 이동 단위: spec.json 의 {"이름": {"step": 1, "values": [..], "integer": true}} 또는 기본값(정수면 1, 아니면 (최대-최소)/10). 범위가 없는 손잡이는 step 이 필요하다.
"""
import argparse, fcntl, json, math, os, random, subprocess, sys, time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'py')); sys.path.insert(0, HERE)
import hwblocks_stats as S  # noqa: E402

Z_B = S.Z_POWER


def zq(p):
    return S._N.inv_cdf(p)


# ------------------------------------------------------------------ 손잡이
class Knobs:
    """손잡이 목록(hw.js knobs 의 knobs 배열) + 이동 단위."""

    def __init__(self, items, spec=None):
        spec = spec or {}
        self.order = [k['name'] for k in items]
        self.d = {}
        for k in items:
            sp = spec.get(k['name'], {})
            lo, hi = k.get('min'), k.get('max')
            default = k.get('default', k.get('value'))
            integer = sp.get('integer', float(default).is_integer() and (lo is None or float(lo).is_integer()) and (hi is None or float(hi).is_integer()))
            step = sp.get('step')
            if 'values' not in sp and step is None:
                if integer: step = 1
                elif lo is not None and hi is not None: step = (hi - lo) / 10.0
                else: raise ValueError("손잡이 '%s' 는 범위가 없어 이동 단위가 필요합니다 (spec 의 step)" % k['name'])
            self.d[k['name']] = {'min': lo, 'max': hi, 'default': default, 'step': step, 'values': sp.get('values'), 'integer': integer}

    def defaults(self):
        return {n: self.d[n]['default'] for n in self.order}

    def neighbors(self, name, v):
        d = self.d[name]
        if d['values']:
            vals = d['values']
            if v not in vals: raise ValueError('값 %r 이(가) %s 의 값 목록에 없습니다' % (v, name))
            i = vals.index(v)
            return [vals[j] for j in (i - 1, i + 1) if 0 <= j < len(vals)]
        out = []
        for s in (-1, 1):
            nv = v + s * d['step']
            if d['integer']: nv = int(round(nv))
            else: nv = round(nv, 10)
            if (d['min'] is not None and nv < d['min']) or (d['max'] is not None and nv > d['max']) or nv == v: continue
            out.append(nv)
        return out


# ------------------------------------------------------------------ 보정(문턱·판 수)
def calibrate(bundles, delta=None, alpha=0.1, power=0.8, kmax=40, kmin=2):
    """bundles: [[점수, ...], ...] 같은 회로 묶음별 판 점수. 반환 dict(K, margin, sigma, tau2, feasible, ...)."""
    allv = [v for b in bundles for v in b]
    if len(allv) < 4: raise ValueError('판이 너무 적어 흔들림을 못 잽니다(4개 이상)')
    # 판 하나의 표준편차: 묶음 안 분산의 평균(묶음 몫을 넣지 않기 위해) — 묶음이 하나면 전체
    within = [S.sd(b) ** 2 for b in bundles if len(b) > 1]
    sigma = math.sqrt(S.mean(within)) if within else S.sd(allv)
    nbar = S.mean([len(b) for b in bundles])
    means = [S.mean(b) for b in bundles if b]
    bb = S.between_bundle(means, nbar, 'mean', sigma=sigma)
    tau2 = bb['tau2'] if bb['tau2'] is not None else 0.0
    zA, zB = zq(1 - alpha), zq(power)
    notes = []
    if len(bundles) < 2:
        notes.append('묶음이 하나라 묶음 몫(tau)을 못 쟀습니다(0 으로 둠). 같은 회로를 여러 번 돌린 묶음을 더 주세요.')
    if delta is None:
        delta = 2 * sigma / math.sqrt(max(kmin, 10))   # 보려는 효과를 안 주면 10판으로 가를 수 있는 크기
        notes.append('delta 를 안 줘서 판 10개 기준 값(%.4g)으로 둠' % delta)
    sd_for = lambda K: math.sqrt(2 * (sigma ** 2 / K + tau2))
    feasible, K = False, kmax
    for k in range(kmin, kmax + 1):
        if delta >= (zA + zB) * sd_for(k): feasible, K = True, k; break
    sdd = sd_for(K)
    if not feasible:
        notes.append('묶음 몫 때문에 판 수 %d 로도 효과 %.4g 를 못 가릅니다(남는 표준오차 %.4g). delta 를 키우거나 묶음(라운드)을 늘려 평균내세요.' % (kmax, delta, sdd))
    return {'sigma': sigma, 'tau2': tau2, 'n_bundles': len(bundles), 'n_games': len(allv), 'delta': delta, 'alpha': alpha, 'power': power, 'K': K,
            'sd_diff': sdd, 'sd_diff_if_independent': sigma * math.sqrt(2.0 / K), 'margin': zA * sdd, 'feasible': feasible, 'notes': notes}


# ------------------------------------------------------------------ 심판
class HillJudge:
    def __init__(self, state_path, knobs, K, margin, seed=0, hints=None, alpha_test=None):
        self.path, self.knobs, self.K, self.margin = state_path, knobs, int(K), float(margin)
        self.rnd = random.Random(1215 + seed); self.hints = hints; self.alpha_test = alpha_test

    def _lock(self):
        f = open(self.path + '.lock', 'w'); fcntl.flock(f, fcntl.LOCK_EX); return f

    def _load(self):
        if os.path.exists(self.path) and os.path.getsize(self.path) > 0:
            return json.load(open(self.path, encoding='utf8'))
        return {'champ': self.knobs.defaults(), 'cand': None, 'round': 0, 'tried': [], 'inflight': {'champ': 0, 'cand': 0}, 'n_ep': 0, 'K': self.K, 'margin': self.margin, 'pending_resumed': 0}

    def _save(self, st):
        tmp = self.path + '.tmp'; json.dump(st, open(tmp, 'w', encoding='utf8'), ensure_ascii=False); os.replace(tmp, self.path)

    def reset_inflight(self):
        """실행을 시작할 때: 이전 실행이 끊겨 끝내지 못한 예약(inflight)을 0 으로. 이미 채운 판(done)은 그대로."""
        f = self._lock()
        try:
            st = self._load(); st['inflight'] = {'champ': 0, 'cand': 0}
            if st['cand'] is not None: st['pending_resumed'] += 1
            st['K'], st['margin'] = self.K, self.margin; self._save(st)
        finally: f.close()

    def inject_candidate(self, knobs_dict, why, algo=None):
        """바깥(알고리즘 카드)이 정한 후보를 진행 중 후보로 넣는다. 이미 진행 중 후보가 있으면 건드리지 않고 False. 이후 begin/end 가 기존 규칙으로 검증한다."""
        f = self._lock()
        try:
            st = self._load()
            if st['cand'] is not None:
                return False
            ch = st['champ']; changed = [n for n in self.knobs.order if knobs_dict[n] != ch[n]]
            if not changed:
                return False
            st['cand'] = {'knobs': dict(knobs_dict), 'knob': ','.join(changed), 'from': [ch[n] for n in changed], 'to': [knobs_dict[n] for n in changed], 'why': why, 'algo': algo, 'done': {'champ': [], 'cand': []}}
            self._save(st); return True
        finally: f.close()

    def _propose(self, st):
        ch, rejected = st['champ'], {(t['knob'], json.dumps(t['to'])) for t in st['tried'][-12:] if t.get('ok') is False}
        cands = []
        if self.hints:
            for k, v, why in self.hints(st):
                if v != ch[k]: cands.append((k, v, why))
        for k, v, why in cands:
            if (k, json.dumps(v)) not in rejected: return k, v, why
        opts = [(k, v) for k in self.knobs.order for v in self.knobs.neighbors(k, ch[k]) if (k, json.dumps(v)) not in rejected]
        if not opts: opts = [(k, v) for k in self.knobs.order for v in self.knobs.neighbors(k, ch[k])]
        if not opts: return None
        k, v = self.rnd.choice(opts)
        return k, v, '근거 신호 없음 -> 무작위로 %s 를 %s -> %s' % (k, ch[k], v)

    def begin(self, n=1):
        """다음 n 판을 어느 쪽(챔피언/후보)으로, 어느 값으로 둘지. 번갈아: 채운 판+예약이 적은 쪽."""
        f = self._lock()
        try:
            st = self._load()
            if st['cand'] is None:
                p = self._propose(st)
                if p is None: return None
                k, v, why = p; cand = dict(st['champ']); cand[k] = v
                st['cand'] = {'knobs': cand, 'knob': k, 'from': st['champ'][k], 'to': v, 'why': why, 'done': {'champ': [], 'cand': []}}
            c, fl = st['cand'], st['inflight']
            cnt = {a: len(c['done'][a]) + fl[a] for a in ('champ', 'cand')}
            if cnt['champ'] >= self.K and cnt['cand'] >= self.K: return {'wait': True, 'round': st['round'] + 1}   # 예약이 다 찼음(끝나길 기다림)
            arm = 'champ' if cnt['champ'] <= cnt['cand'] else 'cand'
            if cnt[arm] >= self.K: arm = 'cand' if arm == 'champ' else 'champ'
            n = max(1, min(n, self.K - cnt[arm]))
            fl[arm] += n; st['n_ep'] += n
            self._save(st)
            return {'arm': arm, 'n': n, 'knobs': dict(st['champ'] if arm == 'champ' else c['knobs']), 'round': st['round'] + 1, 'why': c['why'] if arm == 'cand' else '챔피언 대조'}
        finally: f.close()

    def end(self, meta, scores):
        """meta = begin 이 돌려준 것, scores = 그 판들의 점수 목록. 블록이 다 차면 판정 dict 를 돌려준다(아니면 None)."""
        if isinstance(scores, (int, float)): scores = [scores]
        f = self._lock()
        try:
            st = self._load(); c = st['cand']
            st['inflight'][meta['arm']] = max(0, st['inflight'][meta['arm']] - meta['n'])
            if c is None or meta['round'] != st['round'] + 1:
                self._save(st); return None          # 다른 라운드 판은 버림(이미 판정난 라운드)
            c['done'][meta['arm']].extend(float(s) for s in scores)
            dec = None
            if len(c['done']['champ']) >= self.K and len(c['done']['cand']) >= self.K:
                a, b = c['done']['champ'][:self.K], c['done']['cand'][:self.K]
                mc, mk = S.mean(a), S.mean(b); diff = mk - mc
                ok = diff >= self.margin
                p = S.permutation_test(a, b, n=2000, seed=7) if self.alpha_test is not None else None
                if ok and p is not None and p > self.alpha_test: ok = False
                why = '후보 평균 %.4g 대 챔피언 %.4g (차 %+.4g, 문턱 +%.4g, 블록 %d판)%s -> %s' % (mk, mc, diff, self.margin, self.K, ('' if p is None else ' 순열검정 p=%.3f' % p), '받음' if ok else '되돌림')
                st['round'] += 1
                rec = {'round': st['round'], 'knob': c['knob'], 'from': c['from'], 'to': c['to'], 'ok': ok, 'diff': diff, 'mean_champ': mc, 'mean_cand': mk, 'why': why, 'propose_reason': c['why']}
                if c.get('algo'): rec['algo'] = c['algo']
                st['tried'].append(rec)
                if ok: st['champ'] = dict(c['knobs'])
                st['cand'] = None; dec = st['tried'][-1]
            self._save(st); return dec
        finally: f.close()

    def finalize(self, drop_pending=False):
        """시간 상한에서 끊길 때 진행 중 후보 처리. 부분 자료로는 받지 않는다. 반환 보고 dict."""
        f = self._lock()
        try:
            st = self._load(); c = st['cand']; st['inflight'] = {'champ': 0, 'cand': 0}; rep = {'champion': st['champ'], 'rounds_done': st['round'], 'pending': None}
            if c is not None:
                a, b = c['done']['champ'], c['done']['cand']
                info = {'knob': c['knob'], 'from': c['from'], 'to': c['to'], 'n_champ': len(a), 'n_cand': len(b), 'K': self.K, 'partial_mean_champ': S.mean(a) if a else None, 'partial_mean_cand': S.mean(b) if b else None}
                if drop_pending:
                    st['tried'].append({'round': st['round'] + 1, 'knob': c['knob'], 'from': c['from'], 'to': c['to'], 'ok': None, 'status': '버림(시간 상한)', **{k: info[k] for k in ('n_champ', 'n_cand')}})
                    st['cand'] = None; rep['pending'] = {**info, 'action': '버림'}
                else: rep['pending'] = {**info, 'action': '미결: 상태 파일에 그대로 두고 다음 실행이 같은 후보를 이어 채움'}
            self._save(st); return rep
        finally: f.close()


# ------------------------------------------------------------------ 명령줄
def load_knobs(a):
    if a.hwt:
        r = subprocess.run(['node', os.path.join(HERE, 'hw.js'), 'knobs', a.hwt], capture_output=True, text=True)
        j = json.loads(r.stdout)
        if not j.get('ok'): raise SystemExit('오류: hw.js knobs 실패: %s' % (j.get('error') or r.stderr))
        items = j['knobs']
    elif a.knobs_json:
        j = json.load(open(a.knobs_json, encoding='utf8')); items = j['knobs'] if isinstance(j, dict) else j
    else:
        raise SystemExit('오류: --hwt 또는 --knobs-json 이 필요합니다')
    if not items: raise SystemExit('오류: 손잡이가 하나도 없습니다')
    return Knobs(items, json.load(open(a.spec, encoding='utf8')) if a.spec else None)


def fmt(kn): return ','.join('%s=%s' % (k, kn[k]) for k in sorted(kn))


def cmd_calibrate(a):
    import noise_aa as NA
    bundles = []
    for b in a.bundle:
        name, _, spec = b.partition('=')
        recs = NA.load_jsonl(spec)
        vals = [float(v) for v in (NA.getk(r, a.score) for r in recs) if isinstance(v, (int, float))]
        if len(vals) < 2: raise SystemExit("오류: 묶음 %s 에서 키 '%s' 를 읽은 판이 %d 개뿐입니다" % (name, a.score, len(vals)))
        bundles.append(vals)
    c = calibrate(bundles, a.delta, a.alpha, kmax=a.kmax)
    c['score_key'] = a.score
    json.dump(c, open(a.o, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    print(json.dumps(c, ensure_ascii=False)); return 0


def run_score_cmd(cmd, knobs, n):
    line = cmd.replace('{knob_args}', '--knob ' + fmt(knobs)).replace('{knobs}', fmt(knobs)).replace('{n}', str(n))
    r = subprocess.run(line, shell=True, capture_output=True, text=True)
    if r.returncode != 0: raise SystemExit('오류: 점수 명령이 실패했습니다(%d): %s\n%s' % (r.returncode, line, r.stderr[-500:]))
    out = r.stdout.strip().splitlines()[-1]
    j = json.loads(out)
    return [float(v) for v in (j['scores'] if isinstance(j, dict) else (j if isinstance(j, list) else [j]))]


class _OutOfTime(Exception):
    pass


def algo_search(card, knobs, evaluate, budget, seed=0, deadline=None):
    """noisy_opt 카드로 손잡이 값 찾기. evaluate(손잡이 dict) -> 평균 점수(클수록 좋음). 반환 (후보 dict, 카드가 부른 횟수, 보고 dict).
    범위(min·max)가 없는 손잡이가 있으면 오류. 시간 상한(deadline, time.time 기준)이 넘으면 그때까지 가장 좋았던 값을 낸다."""
    import numpy as np
    order = knobs.order
    for n in order:
        if knobs.d[n]['min'] is None or knobs.d[n]['max'] is None:
            raise SystemExit("오류: --algo 는 모든 손잡이에 범위(min·max)가 있어야 합니다 ('%s' 에 없음)" % n)
    lo = np.array([float(knobs.d[n]['min']) for n in order]); hi = np.array([float(knobs.d[n]['max']) for n in order])
    x0 = np.array([float(knobs.defaults()[n]) for n in order])

    def to_knobs(x):
        out = {}
        for n, v in zip(order, np.minimum(np.maximum(np.asarray(x, float), lo), hi)):
            d = knobs.d[n]
            if d['values']: out[n] = min(d['values'], key=lambda u: abs(u - v))
            elif d['integer']: out[n] = int(round(v))
            else: out[n] = round(float(v), 10)
        return out

    seen, calls = {}, [0]

    def fn_noisy(x):
        if deadline is not None and time.time() >= deadline: raise _OutOfTime()
        calls[0] += 1
        kn = to_knobs(x); y = evaluate(kn)
        seen.setdefault(fmt(kn), (kn, []))[1].append(y)
        return -float(y)

    rng = np.random.default_rng(1215 + seed)
    stopped = None
    try:
        xb, yb = card(fn_noisy, x0, lo, hi, int(budget), rng)
        best = to_knobs(xb)
    except _OutOfTime:
        stopped = '시간 상한'
        best = None
    if best is None:
        if not seen: raise SystemExit('오류: 시간 상한 안에 점수를 한 번도 못 쟀습니다')
        best = max(seen.values(), key=lambda t: sum(t[1]) / len(t[1]))[0]
    return best, calls[0], {'card': card.key, 'budget': int(budget), 'calls': calls[0], 'stopped_by': stopped, 'distinct_values_seen': len(seen)}


def cmd_run(a):
    knobs = load_knobs(a)
    if a.calib:
        cal = json.load(open(a.calib, encoding='utf8')); K, margin = cal['K'], cal['margin']
        if not cal.get('feasible', True): print('주의: 보정이 feasible=false 입니다(%s). 받은 값은 흔들림 안일 수 있습니다.' % '; '.join(cal.get('notes', [])), file=sys.stderr)
    elif a.k and a.margin is not None:
        K, margin = a.k, a.margin; print('주의: 문턱과 판 수를 보정 없이 직접 줬습니다(근거 없는 첫 값). calibrate 로 정하세요.', file=sys.stderr)
    else: raise SystemExit('오류: --calib 또는 (--k 와 --margin) 이 필요합니다')
    J = HillJudge(a.state, knobs, K, margin, a.seed, alpha_test=a.alpha_test)
    J.reset_inflight()
    t0, rounds0 = time.time(), json.load(open(a.state))['round'] if os.path.exists(a.state) else 0
    algo_rep = None
    if a.algo:
        import hwblocks_algo as _A
        try: card = _A.resolve(a.algo, 'noisy_opt')
        except _A.AlgoError as e: raise SystemExit('오류: %s' % e)
        dl = None if a.max_seconds is None else t0 + a.max_seconds * 0.8      # 시간 상한의 80% 까지 찾고 나머지는 검증에
        best, calls, algo_rep = algo_search(card, knobs, lambda kn: sum(run_score_cmd(a.score_cmd, kn, a.algo_n)) / a.algo_n, a.algo_budget, a.seed, dl)
        injected = J.inject_candidate(best, '알고리즘 카드 %s 가 낸 값 %s (점수 명령 %d 번 부름)' % (card.key, fmt(best), calls), algo=card.key)
        algo_rep.update({'candidate': best, 'injected': injected})
        print('알고리즘 카드 %s: 후보 %s (%d 번 잼) -> %s' % (card.key, fmt(best), calls, '검증 블록에 넣음' if injected else '챔피언과 같거나 진행 중 후보가 있어 넣지 않음'), flush=True)
    log = open(a.log, 'a', encoding='utf8') if a.log else None
    stop = None
    while True:
        st = J._load()
        if a.max_rounds is not None and st['round'] - rounds0 >= a.max_rounds: stop = '라운드 상한'; break
        if a.max_seconds is not None and time.time() - t0 >= a.max_seconds: stop = '시간 상한'; break
        meta = J.begin(a.alt_block)
        if meta is None: stop = '후보 없음'; break
        if meta.get('wait'): time.sleep(0.05); continue
        scores = run_score_cmd(a.score_cmd, meta['knobs'], meta['n'])
        dec = J.end(meta, scores)
        if log: log.write(json.dumps({'t': time.strftime('%H:%M:%S'), 'arm': meta['arm'], 'knobs': meta['knobs'], 'scores': scores, 'round': meta['round'], 'why': meta['why']}, ensure_ascii=False) + '\n'); log.flush()
        if dec: print('라운드 %d: %s' % (dec['round'], dec['why']), flush=True)
    rep = J.finalize(drop_pending=a.drop_pending)
    if algo_rep: rep['algo'] = algo_rep
    rep['stopped_by'] = stop; rep['knob_args'] = '--knob ' + fmt(rep['champion']); rep['K'], rep['margin'] = K, margin
    print(json.dumps(rep, ensure_ascii=False)); return 0


def cmd_status(a):
    st = json.load(open(a.state, encoding='utf8'))
    print(json.dumps({'champion': st['champ'], 'round': st['round'], 'K': st.get('K'), 'margin': st.get('margin'), 'tried': st['tried'], 'pending': None if st['cand'] is None else {'knob': st['cand']['knob'], 'to': st['cand']['to'], 'n_champ': len(st['cand']['done']['champ']), 'n_cand': len(st['cand']['done']['cand'])}}, ensure_ascii=False)); return 0


def cmd_apply(a):
    st = json.load(open(a.state, encoding='utf8')); print('--knob ' + fmt(st['champ'])); return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest='cmd', required=True)
    c = sp.add_parser('calibrate'); c.add_argument('--bundle', action='append', required=True); c.add_argument('--score', required=True); c.add_argument('--delta', type=float, default=None)
    c.add_argument('--alpha', type=float, default=0.1); c.add_argument('--kmax', type=int, default=40); c.add_argument('-o', required=True)
    r = sp.add_parser('run'); r.add_argument('--hwt'); r.add_argument('--knobs-json'); r.add_argument('--spec'); r.add_argument('--score-cmd', required=True); r.add_argument('--calib')
    r.add_argument('--k', type=int); r.add_argument('--margin', type=float); r.add_argument('--state', required=True); r.add_argument('--log'); r.add_argument('--max-rounds', type=int); r.add_argument('--max-seconds', type=float)
    r.add_argument('--seed', type=int, default=0); r.add_argument('--alt-block', type=int, default=1); r.add_argument('--drop-pending', action='store_true'); r.add_argument('--alpha-test', type=float, default=None)
    r.add_argument('--algo', default=None, help='noisy_opt 카드 키(알고리즘툴). 안 주면 지금 방식'); r.add_argument('--algo-budget', type=int, default=40, help='카드가 점수를 재 볼 수 있는 횟수'); r.add_argument('--algo-n', type=int, default=1, help='한 번 잴 때 돌리는 판 수')
    for nm in ('status', 'apply'):
        p = sp.add_parser(nm); p.add_argument('--state', required=True)
    a = ap.parse_args(argv)
    if a.cmd == 'run' and a.max_rounds is None and a.max_seconds is None: raise SystemExit('오류: --max-rounds 나 --max-seconds 중 하나는 필요합니다(끝없는 실행은 만들지 않습니다)')
    return {'calibrate': cmd_calibrate, 'run': cmd_run, 'status': cmd_status, 'apply': cmd_apply}[a.cmd](a)


if __name__ == '__main__':
    sys.exit(main())
