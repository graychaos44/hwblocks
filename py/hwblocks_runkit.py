"""게임 실행기·측정 도구 공용 표준 옵션 (기본 모두 꺼짐, 표준 라이브러리만).

실행기 쪽에서 세 줄로 붙인다:
    ap = argparse.ArgumentParser(); runkit.add_run_args(ap); a = ap.parse_args()
    budget = runkit.budget_from_args(a, default_seconds=3000)      # --episodes 가 있으면 판 수로 끊음(시간은 안전 상한)
    rec = runkit.Recorders.from_args(a)                            # --log-confusion/--log-objects/--log-buttons (안 주면 전부 꺼짐, 비용 0)
판 단위 반복은 `run_episodes(budget, rec, 한판함수)` 가 해 주거나, 직접 `while budget.more(done): ...` 로 돌린다.

1) 판 수 고정: 시간으로 끊으면 팔마다 58·61·66판처럼 달라 비교가 흐려진다. `--episodes N` 이면 정확히 N 판을 끝내고 멈춘다.
   `--seconds S` 는 --episodes 와 같이 주면 안전 상한(넘으면 멈추고 stopped_by='time' 으로 알림), 혼자면 예전처럼 시간으로 끊는다.
5) 기록 켜고 끄기:
   --log-confusion 경로.json   신호(눈으로 본 값)와 RAM 라벨(참값)의 혼동표: 신호 이름별 {참값: {본 값: 횟수}} 와 이진이면 tp/fp/fn/tn·헛잡음률·놓침률
   --log-objects 경로.jsonl    틱마다 물체 목록(한 줄 = 한 틱, {ep,t,objects}). --log-objects-every K 로 K 틱마다만. 큰 파일이 되니 판당 크기를 먼저 어림할 것
   --log-buttons 경로.json     회로가 내려고 한 버튼과 실제로 보낸 버튼의 이탈률(틱 단위, 버튼별, 판별, 이유별 횟수)
10) 판 시작 흔들기(기본 꺼짐): 같은 시작에서 매 판이 똑같이 흘러 "안 본 시드" 의 뜻이 약해지는 것을 막는다.
   --start-noop N      판 시작에 0..N 틱 무작위로 아무 버튼도 안 보냄(무동작 시작)
   --sticky-p P        끈적 버튼(sticky actions, Machado 2018): 매 틱 확률 P 로 새 버튼 대신 직전에 보낸 버튼을 그대로 보냄
   --seed-pool 4000-4199 | 3,7,9   판마다 환경 시작 시드를 이 풀에서 뽑음(섞어서 한 바퀴, 다 쓰면 다시 섞음). --seed-seq 면 순서대로
   --shake-seed S      흔들기 난수의 기본 씨앗. 판의 흔들기는 (shake-seed, 그 판의 환경 시드) 만으로 정해지므로 앞선 판이나 시계와 무관하다
                       -> 박자 맞춤(시계에 안 묶임)에서 같은 환경 시드 + 같은 shake-seed 면 무동작 틱 수와 끈적 결정이 똑같다.
11) 판 번호·시드 묶음(기본 꺼짐): 한 시험 묶음을 여러 프로세스로 나눌 때 판 번호가 겹치지 않게, 연습/시험 시드를 가르게.
   --ep-start N        첫 판 번호(기본 1). run_one(ep, rec) 에 들어가는 번호, 물체 기록의 ep, 시드 풀 순서에 같이 반영된다
   --seed-group G      환경 시작 시드 = G*100000 + 판 번호 (연습 0, 시험 1 처럼 묶음을 가름; --seed-pool 과 같이 못 씀)
   물체 기록 한 줄에는 시드가 알려진 판이면 'seed' 가 같이 남는다(알려 주지 않으면 줄 모양이 예전과 같다).
"""
import hashlib, json, os, random, sys, time


# ------------------------------------------------------------------ 1) 판 수 고정
class RunBudget:
    """판 수(episodes) 또는 시간(seconds) 으로 끊는다. 둘 다 주면 판 수가 목표이고 시간은 안전 상한."""

    def __init__(self, episodes=None, seconds=None, clock=time.monotonic):
        if episodes is not None and (int(episodes) != episodes or episodes < 1):
            raise ValueError('episodes 는 1 이상의 정수여야 합니다 (받은 값 %r)' % (episodes,))
        if seconds is not None and not seconds > 0:
            raise ValueError('seconds 는 0 보다 커야 합니다 (받은 값 %r)' % (seconds,))
        if episodes is None and seconds is None:
            raise ValueError('episodes 나 seconds 중 하나는 있어야 합니다(끝없이 도는 실행은 만들지 않습니다)')
        self.episodes = None if episodes is None else int(episodes)
        self.seconds = seconds
        self._clock = clock
        self.t0 = clock()
        self.stopped_by = None
        self.done = 0

    def elapsed(self):
        return self._clock() - self.t0

    def time_up(self):
        """판 안에서 쓰는 시간 검사. 판 수 모드에서는 안전 상한이 넘었을 때만 참(그 판은 미완으로 끝남)."""
        return self.seconds is not None and self.elapsed() >= self.seconds

    def more(self, done):
        """새 판을 시작해도 되나. done = 끝낸 판 수."""
        self.done = done
        if self.episodes is not None and done >= self.episodes:
            self.stopped_by = self.stopped_by or 'episodes'
            return False
        if self.time_up():
            self.stopped_by = self.stopped_by or 'time'
            return False
        return True

    def report(self, done=None):
        d = self.done if done is None else done
        return {'episodes_target': self.episodes, 'episodes_done': d, 'seconds_cap': self.seconds, 'seconds_elapsed': round(self.elapsed(), 2),
                'stopped_by': self.stopped_by or ('episodes' if self.episodes is not None and d >= self.episodes else None),
                'complete': self.episodes is None or d >= self.episodes}


def run_episodes(budget, rec, run_one, ep_start=1):
    """run_one(ep_index(ep_start 부터, 기본 1), rec) -> dict 를 판 수/시간 예산이 허락하는 만큼 부른다. 반환 (판별 결과 목록, budget.report).
    ep_start 는 첫 판 번호(--ep-start). 예산의 판 수 N 은 그대로 N 판이다(번호만 ep_start..ep_start+N-1)."""
    if int(ep_start) != ep_start or ep_start < 0:
        raise ValueError('ep_start 는 0 이상의 정수여야 합니다 (받은 값 %r)' % (ep_start,))
    results, done = [], 0
    while budget.more(done):
        ep = int(ep_start) + done
        rec.begin_episode(ep)
        r = run_one(ep, rec)
        rec.end_episode(ep)
        results.append(r); done += 1
    budget.more(done)
    return results, budget.report(done)


# ------------------------------------------------------------------ 5) 기록
def _bin(v):
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, (int, float)) and v in (0, 1):
        return int(v)
    return None


class ConfusionLog:
    """신호(본 값)와 RAM 라벨(참값) 혼동표. add(이름, 본 값, 참값)."""

    def __init__(self):
        self.m = {}

    def add(self, name, seen, truth):
        d = self.m.setdefault(str(name), {})
        d.setdefault(str(truth), {})
        d[str(truth)][str(seen)] = d[str(truth)].get(str(seen), 0) + 1

    def summary(self):
        out = {}
        for name, d in self.m.items():
            n = sum(c for row in d.values() for c in row.values())
            e = {'n': n, 'matrix': {t: dict(sorted(r.items())) for t, r in sorted(d.items())}}
            vals = {v for t, r in d.items() for v in list(r) + [t]}
            if vals <= {'0', '1', 'True', 'False'}:
                tp = fp = fn = tn = 0
                for t, r in d.items():
                    for s, c in r.items():
                        tb, sb = t in ('1', 'True'), s in ('1', 'True')
                        if sb and tb: tp += c
                        elif sb and not tb: fp += c
                        elif tb and not sb: fn += c
                        else: tn += c
                e.update({'tp': tp, 'fp': fp, 'fn': fn, 'tn': tn,
                          'false_alarm_rate': round(fp / (fp + tn), 4) if fp + tn else None,   # 헛잡음률: 참이 아닌데 켠 비율
                          'miss_rate': round(fn / (fn + tp), 4) if fn + tp else None,           # 놓침률: 참인데 못 켠 비율
                          'precision': round(tp / (tp + fp), 4) if tp + fp else None, 'recall': round(tp / (tp + fn), 4) if tp + fn else None})
            else:
                right = sum(c for t, r in d.items() for s, c in r.items() if s == t)
                e['exact_rate'] = round(right / n, 4) if n else None
            out[name] = e
        return out


class ObjectLog:
    """틱마다 물체 목록을 jsonl 로 이어 쓴다. 끈 상태(경로 없음)는 만들지 않는다."""

    def __init__(self, path, every=1, max_objects=64):
        self.path, self.every, self.max_objects = path, max(1, int(every)), int(max_objects)
        self.f, self.ep, self.lines, self.truncated = None, 0, 0, 0
        self.seed = None          # 이번 판의 환경 시드(알려 주면 줄에 같이 적는다)

    def add(self, t, objects):
        if t % self.every:
            return
        if self.f is None:
            os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
            self.f = open(self.path, 'w', encoding='utf8')
        objs = list(objects)
        if len(objs) > self.max_objects:
            self.truncated += 1; objs = objs[:self.max_objects]
        row = {'ep': self.ep, 't': t, 'objects': objs}
        if self.seed is not None:
            row['seed'] = self.seed
        self.f.write(json.dumps(row, ensure_ascii=False) + '\n'); self.lines += 1

    def close(self):
        if self.f:
            self.f.close(); self.f = None


class ButtonLog:
    """회로가 내려고 한 버튼(intended)과 실제로 보낸 버튼(sent)의 이탈. 버튼은 dict{이름:0/1} · 눌린 이름 목록 · (정수 비트마스크 + names)."""

    def __init__(self, names=None):
        self.names = list(names) if names else None
        self.ticks = self.dev = 0
        self.per = {}
        self.why = {}
        self.eps = []
        self._ep = None

    def _set(self, b):
        if isinstance(b, dict):
            return {str(k) for k, v in b.items() if v}
        if isinstance(b, int) and not isinstance(b, bool):
            if not self.names:
                raise ValueError('정수 비트마스크 버튼은 ButtonLog(names=[...]) 로 이름을 알려 줘야 합니다')
            return {n for i, n in enumerate(self.names) if b >> i & 1}
        return {str(x) for x in b}

    def begin_episode(self, ep):
        self._ep = {'ep': ep, 'ticks': 0, 'deviation_ticks': 0}

    def end_episode(self, ep=None):
        if self._ep:
            e = self._ep; e['deviation_rate'] = round(e['deviation_ticks'] / e['ticks'], 4) if e['ticks'] else None
            self.eps.append(e); self._ep = None

    def add(self, intended, sent, why=None):
        i, s = self._set(intended), self._set(sent)
        self.ticks += 1
        d = i != s
        if self._ep is not None:
            self._ep['ticks'] += 1; self._ep['deviation_ticks'] += d
        for b in i | s:
            p = self.per.setdefault(b, {'intended_ticks': 0, 'sent_ticks': 0, 'dropped': 0, 'added': 0})
            p['intended_ticks'] += b in i; p['sent_ticks'] += b in s
            p['dropped'] += (b in i and b not in s); p['added'] += (b in s and b not in i)
        if d:
            self.dev += 1
            if why is not None:
                self.why[str(why)] = self.why.get(str(why), 0) + 1

    def summary(self):
        return {'ticks': self.ticks, 'deviation_ticks': self.dev, 'deviation_rate': round(self.dev / self.ticks, 4) if self.ticks else None,
                'per_button': {b: dict(sorted(p.items())) for b, p in sorted(self.per.items())}, 'why': dict(sorted(self.why.items())), 'episodes': self.eps}


class Recorders:
    """표준 기록 묶음. 끈 기록은 None 이고 아래 한 줄 메서드는 아무것도 안 한다(비용 0)."""

    def __init__(self, confusion_path=None, objects_path=None, buttons_path=None, objects_every=1, button_names=None):
        self.confusion_path, self.objects_path, self.buttons_path = confusion_path, objects_path, buttons_path
        self.confusion = ConfusionLog() if confusion_path else None
        self.objects = ObjectLog(objects_path, objects_every) if objects_path else None
        self.buttons = ButtonLog(button_names) if buttons_path else None
        self.enabled = bool(confusion_path or objects_path or buttons_path)

    @classmethod
    def from_args(cls, a, button_names=None):
        return cls(getattr(a, 'log_confusion', None), getattr(a, 'log_objects', None), getattr(a, 'log_buttons', None), getattr(a, 'log_objects_every', 1) or 1, button_names)

    def signal(self, name, seen, truth):
        if self.confusion is not None:
            self.confusion.add(name, seen, truth)

    def object_tick(self, t, objects):
        if self.objects is not None:
            self.objects.add(t, objects)

    def button_tick(self, intended, sent, why=None):
        if self.buttons is not None:
            self.buttons.add(intended, sent, why)

    def begin_episode(self, ep, seed=None):
        """seed 를 알려 주면 물체 기록 줄에 'seed' 가 같이 남는다(안 주면 예전과 같은 줄 모양)."""
        if self.objects is not None:
            self.objects.ep = ep; self.objects.seed = seed
        if self.buttons is not None:
            self.buttons.begin_episode(ep)

    def set_seed(self, seed):
        """run_one 안에서 환경 시드가 정해진 뒤 부르면 그 판의 물체 기록 줄에 'seed' 가 붙는다(run_episodes 는 판 시작에 시드를 모르므로)."""
        if self.objects is not None:
            self.objects.seed = seed

    def end_episode(self, ep=None):
        if self.buttons is not None:
            self.buttons.end_episode(ep)

    def close(self, run_report=None):
        """파일을 쓰고 닫는다(통째로 쓴 뒤 바꿔치기). 반환 {기록 이름: 경로}."""
        written = {}
        for kind, path, obj in (('confusion', self.confusion_path, self.confusion), ('buttons', self.buttons_path, self.buttons)):
            if obj is not None:
                data = {'hwblocks_runkit': 1, 'kind': kind, 'summary': obj.summary()}
                if run_report is not None:
                    data['run'] = run_report
                os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
                tmp = path + '.tmp'
                with open(tmp, 'w', encoding='utf8') as f:
                    json.dump(data, f, ensure_ascii=False, indent=1)
                os.replace(tmp, path); written[kind] = path
        if self.objects is not None:
            self.objects.close()
            if self.objects.lines:
                written['objects'] = self.objects_path
        return written


# ------------------------------------------------------------------ 10) 판 시작 흔들기
def parse_seed_pool(text):
    """'4000-4199' 또는 '3,7,9' 또는 '10-12,20' -> 정수 목록."""
    out = []
    for part in str(text).split(','):
        part = part.strip()
        if not part:
            continue
        if '-' in part:
            a, b = part.split('-', 1)
            lo, hi = int(a), int(b)
            if hi < lo:
                raise ValueError('시드 범위 %s 가 거꾸로입니다' % part)
            out.extend(range(lo, hi + 1))
        else:
            out.append(int(part))
    if not out:
        raise ValueError('시드 풀이 비었습니다: %r' % (text,))
    return out


SEED_GROUP_STRIDE = 100000


def check_seed_group(g):
    if int(g) != g or g < 0:
        raise ValueError('seed-group 은 0 이상의 정수여야 합니다 (받은 값 %r)' % (g,))
    return int(g)


def group_seed(group, ep):
    """시드 묶음 G 의 판 번호 ep 의 시드 = G*100000 + ep. ep 가 100000 이상이면 다음 묶음과 겹치니 오류."""
    group = check_seed_group(group)
    if int(ep) != ep or not 0 <= ep < SEED_GROUP_STRIDE:
        raise ValueError('판 번호 %r 은 0..%d 이어야 시드 묶음이 안 겹칩니다' % (ep, SEED_GROUP_STRIDE - 1))
    return group * SEED_GROUP_STRIDE + int(ep)


def _rng_for(shake_seed, env_seed):
    # 파이썬 hash() 는 실행마다 달라서 쓰지 않는다: sha256 으로 (흔들기 씨앗, 환경 시드) -> 정수
    return random.Random(int(hashlib.sha256(('%s/%s' % (shake_seed, env_seed)).encode()).hexdigest()[:16], 16))


class EpisodeShake:
    """한 판의 흔들기. noop_ticks = 시작 무동작 틱 수(판 시작에 한 번 뽑음). filter(wanted) = 이번 틱에 실제로 보낼 버튼."""

    def __init__(self, shake, env_seed):
        self.shake, self.env_seed = shake, env_seed
        self.rng = _rng_for(shake.shake_seed, env_seed)
        self.noop_ticks = self.rng.randint(0, shake.noop_max) if shake.noop_max > 0 else 0   # 첫 난수: 켠 옵션과 상관없이 호출 순서가 일정하도록 위에서 고정
        self.t = 0
        self.prev_sent = None
        self.sticky_hits = 0

    def filter(self, wanted, noop=None):
        """회로가 원하는 버튼 -> 보낼 버튼. 무동작 구간은 noop(기본 None) 을 보낸다. 끈적: 확률 sticky_p 로 직전에 보낸 버튼. 둘 다 꺼지면 wanted 그대로."""
        t = self.t; self.t += 1
        draw = self.rng.random() if self.shake.sticky_p > 0 else 1.0     # 틱마다 정확히 한 번(켠 경우) -> 판 결과가 값이 아니라 틱 수로만 정해짐
        if t < self.noop_ticks:
            sent = noop
        elif t > self.noop_ticks and draw < self.shake.sticky_p:   # 무동작 구간 바로 뒤 첫 틱은 되풀이할 직전 버튼이 없다
            sent = self.prev_sent; self.sticky_hits += 1
        else:
            sent = wanted
        self.prev_sent = sent
        return sent


class StartShake:
    """판 시작 흔들기 설정. enabled=False 면 아무것도 안 바꾼다(env_seed 는 default 그대로, filter 는 그대로, noop 0)."""

    def __init__(self, noop_max=0, sticky_p=0.0, seed_pool=None, seed_seq=False, shake_seed=0, seed_group=None):
        if noop_max < 0 or int(noop_max) != noop_max:
            raise ValueError('start-noop 은 0 이상의 정수여야 합니다')
        if not 0.0 <= sticky_p < 1.0:
            raise ValueError('sticky-p 는 0 이상 1 미만이어야 합니다 (1 이면 첫 버튼만 영원히 보냄)')
        self.noop_max, self.sticky_p, self.shake_seed = int(noop_max), float(sticky_p), shake_seed
        self.pool = parse_seed_pool(seed_pool) if isinstance(seed_pool, str) else (list(seed_pool) if seed_pool else None)
        self.seed_seq = bool(seed_seq)
        self.seed_group = None if seed_group is None else check_seed_group(seed_group)
        if self.seed_group is not None and self.pool:
            raise ValueError('--seed-group 과 --seed-pool 은 같이 못 씁니다(시드를 정하는 방법이 둘이 됨)')
        self.enabled = bool(self.noop_max or self.sticky_p or self.pool or self.seed_group is not None)

    @classmethod
    def from_args(cls, a):
        return cls(getattr(a, 'start_noop', 0) or 0, getattr(a, 'sticky_p', 0.0) or 0.0, getattr(a, 'seed_pool', None) or None, getattr(a, 'seed_seq', False), getattr(a, 'shake_seed', 0),
                   getattr(a, 'seed_group', None))

    def env_seed(self, ep_index, default=None):
        """ep_index 번째 판(--ep-start 를 넣은 판 번호)의 환경 시작 시드. --seed-group G 면 G*100000+판 번호. 풀이 없으면 default. 풀은 shake_seed 로 섞은 한 바퀴씩(다 쓰면 다음 바퀴를 다시 섞음), --seed-seq 면 순서대로."""
        if self.seed_group is not None:
            return group_seed(self.seed_group, ep_index)
        if not self.pool:
            return default
        n = len(self.pool); lap, i = divmod(ep_index - 1, n)
        if self.seed_seq:
            return self.pool[i]
        order = list(range(n)); random.Random(int(hashlib.sha256(('%s/lap%d' % (self.shake_seed, lap)).encode()).hexdigest()[:16], 16)).shuffle(order)
        return self.pool[order[i]]

    def episode(self, env_seed):
        return EpisodeShake(self, env_seed)


# ------------------------------------------------------------------ 실행기에 붙이기
def add_run_args(ap):
    g = ap.add_argument_group('표준 실행 옵션 (기본 모두 꺼짐)')
    g.add_argument('--episodes', type=int, default=None, help='판 수로 끊기: 정확히 N 판을 끝내고 멈춘다. --seconds 와 같이 주면 시간은 안전 상한')
    g.add_argument('--seconds', type=float, default=None, help='시간으로 끊기(혼자면 예전처럼). --episodes 와 같이 주면 안전 상한')
    g.add_argument('--log-confusion', default=None, metavar='경로.json', help='신호-RAM 라벨 혼동표를 이 파일에 쓴다')
    g.add_argument('--log-objects', default=None, metavar='경로.jsonl', help='틱마다 물체 목록을 이 파일에 쓴다(큰 파일 주의)')
    g.add_argument('--log-objects-every', type=int, default=1, metavar='K', help='물체 목록을 K 틱마다만 쓴다')
    g.add_argument('--log-buttons', default=None, metavar='경로.json', help='회로가 내려고 한 버튼과 실제 보낸 버튼의 이탈률을 이 파일에 쓴다')
    s = ap.add_argument_group('판 시작 흔들기 (기본 모두 꺼짐)')
    s.add_argument('--start-noop', type=int, default=0, metavar='N', help='판 시작에 0..N 틱 무작위 무동작')
    s.add_argument('--sticky-p', type=float, default=0.0, metavar='P', help='끈적 버튼: 확률 P 로 직전에 보낸 버튼 유지(Machado 2018)')
    s.add_argument('--seed-pool', default=None, metavar='4000-4199', help='판마다 시작 시드를 풀에서 뽑음(범위 또는 쉼표 목록)')
    s.add_argument('--seed-seq', action='store_true', help='시드 풀을 섞지 않고 순서대로')
    s.add_argument('--shake-seed', type=int, default=0, metavar='S', help='흔들기 난수 씨앗(같은 환경 시드와 같이 같으면 같은 흔들기)')
    n = ap.add_argument_group('판 번호·시드 묶음 (기본 꺼짐)')
    n.add_argument('--ep-start', type=int, default=1, metavar='N', help='첫 판 번호(기본 1). 여러 프로세스로 나눌 때 번호가 안 겹치게. 물체 기록의 ep 에도 반영')
    n.add_argument('--seed-group', type=int, default=None, metavar='G', help='환경 시작 시드 = G*100000 + 판 번호(연습/시험 묶음 가르기). --seed-pool 과 같이 못 씀')
    return ap


def ep_start_from_args(a):
    """--ep-start 값(안 주면 1). run_episodes(..., ep_start=RK.ep_start_from_args(a)) 로 넘긴다."""
    v = getattr(a, 'ep_start', 1)
    v = 1 if v is None else v
    if int(v) != v or v < 0:
        raise ValueError('--ep-start 는 0 이상의 정수여야 합니다 (받은 값 %r)' % (v,))
    return int(v)


def budget_from_args(a, default_seconds=None):
    """--episodes 가 있으면 판 수 모드(--seconds 는 안전 상한, 없으면 상한 없음). 둘 다 없으면 default_seconds(없으면 오류)."""
    ep, sec = getattr(a, 'episodes', None), getattr(a, 'seconds', None)
    if ep is None and sec is None:
        sec = default_seconds
    return RunBudget(episodes=ep, seconds=sec)
