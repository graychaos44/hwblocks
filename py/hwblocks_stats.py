"""짝 비교·두 묶음 비교 통계 (표준 라이브러리만, scipy 없음).

부호검정(정확) · 윌콕슨 부호순위검정(작으면 정확, 크면 정규 근사 + 동점·연속 보정) · 피셔 정확검정(양쪽) ·
순열검정 · 필요한 판 수(비율·평균) · 묶음 사이 흔들림(순수 이항 대비 비).
모든 p 값은 양쪽 검정이다. 숫자 입력은 float, 판정 분기는 호출하는 쪽이 한다.
"""
import math, random
from statistics import NormalDist

_N = NormalDist()
Z_ALPHA = _N.inv_cdf(0.975)   # 1.959964 (p<0.05 양쪽)
Z_POWER = _N.inv_cdf(0.80)    # 0.841621 (검정력 80%)


def mean(x):
    x = list(x)
    return sum(x) / len(x) if x else float('nan')


def sd(x):
    """표본 표준편차(n-1)."""
    x = list(x)
    if len(x) < 2:
        return float('nan')
    mu = mean(x)
    return math.sqrt(sum((v - mu) ** 2 for v in x) / (len(x) - 1))


def _logchoose(n, k):
    return math.lgamma(n + 1) - math.lgamma(k + 1) - math.lgamma(n - k + 1)


def binom_two_sided(k, n, p=0.5):
    """정확 이항 양쪽 p: 관측 k 보다 일어나기 어렵거나 같은 모든 칸의 확률 합."""
    if n == 0:
        return 1.0
    pk = [math.exp(_logchoose(n, i) + i * math.log(p) + (n - i) * math.log1p(-p)) if 0 < p < 1 else float(i == (n if p >= 1 else 0)) for i in range(n + 1)]
    p0 = pk[k]
    return min(1.0, sum(v for v in pk if v <= p0 * (1 + 1e-9)))


def sign_test(diffs):
    """짝 차이(+/-)의 부호검정. 0 은 뺀다. 반환 dict(n, plus, minus, zero, p)."""
    d = [float(v) for v in diffs]
    plus = sum(v > 0 for v in d); minus = sum(v < 0 for v in d); zero = len(d) - plus - minus
    n = plus + minus
    return {'n': n, 'plus': plus, 'minus': minus, 'zero': zero, 'p': binom_two_sided(plus, n, 0.5) if n else 1.0}


def _ranks(vals):
    """평균 순위(동점은 평균). 반환 순위 목록(입력 순서)."""
    order = sorted(range(len(vals)), key=lambda i: vals[i])
    r = [0.0] * len(vals)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and vals[order[j + 1]] == vals[order[i]]:
            j += 1
        avg = (i + j) / 2 + 1
        for k in range(i, j + 1):
            r[order[k]] = avg
        i = j + 1
    return r


def wilcoxon_signed_rank(diffs, exact_max=25):
    """윌콕슨 부호순위검정(양쪽). 0 차이는 뺀다. 동점이 없고 n<=exact_max 면 정확, 그 밖은 정규 근사(동점·연속 보정).
    동점이 있는 작은 표본도 순위 2배를 정수로 보고 정확 분포를 쓴다(n<=exact_max).
    반환 dict(n, w_plus, w_minus, p, method)."""
    d = [float(v) for v in diffs if float(v) != 0.0]
    n = len(d)
    if n == 0:
        return {'n': 0, 'w_plus': 0.0, 'w_minus': 0.0, 'p': 1.0, 'method': 'none'}
    rk = _ranks([abs(v) for v in d])
    wp = sum(r for r, v in zip(rk, d) if v > 0)
    wm = sum(r for r, v in zip(rk, d) if v < 0)
    total = n * (n + 1) / 2
    if n <= exact_max:
        # 순위를 2배한 정수로 부분합 개수 세기: 각 순위를 +쪽에 넣거나 안 넣는 2^n 가지의 합 분포
        r2 = [int(round(2 * r)) for r in rk]
        S = sum(r2)
        cnt = {0: 1}
        for x in r2:
            new = dict(cnt)
            for s, c in cnt.items():
                new[s + x] = new.get(s + x, 0) + c
            cnt = new
        obs = int(round(2 * wp)); dev = abs(2 * obs - S)   # 평균에서 떨어진 정도(2배 단위의 2배)
        favor = sum(c for s, c in cnt.items() if abs(2 * s - S) >= dev)
        return {'n': n, 'w_plus': wp, 'w_minus': wm, 'p': min(1.0, favor / 2 ** n), 'method': 'exact'}
    mu = total / 2
    var = n * (n + 1) * (2 * n + 1) / 24
    ties = {}
    for r in rk:
        ties[r] = ties.get(r, 0) + 1
    var -= sum(t ** 3 - t for t in ties.values()) / 48
    if var <= 0:
        return {'n': n, 'w_plus': wp, 'w_minus': wm, 'p': 1.0, 'method': 'normal'}
    z = (abs(wp - mu) - 0.5) / math.sqrt(var)
    return {'n': n, 'w_plus': wp, 'w_minus': wm, 'p': min(1.0, 2 * (1 - _N.cdf(max(0.0, z)))), 'method': 'normal'}


def fisher_exact(a, n1, b, n2):
    """피셔 정확검정(양쪽). 첫 묶음 n1 판 중 a 번, 둘째 n2 판 중 b 번 일어남. 반환 p."""
    K = a + b; N = n1 + n2

    def pr(k):
        return math.exp(_logchoose(n1, k) + _logchoose(n2, K - k) - _logchoose(N, K))
    p0 = pr(a)
    return min(1.0, sum(pr(k) for k in range(max(0, K - n2), min(n1, K) + 1) if pr(k) <= p0 * (1 + 1e-9)))


def permutation_test(x, y, n=4000, seed=7):
    """평균 차의 순열검정(양쪽, 몬테카를로 n 번). 반환 p = (닿은 수 + 1) / (n + 1)."""
    x = list(x); y = list(y)
    rnd = random.Random(seed)
    d0 = abs(mean(x) - mean(y)); z = x + y; c = 0
    for _ in range(n):
        rnd.shuffle(z)
        c += abs(mean(z[:len(x)]) - mean(z[len(x):])) >= d0 - 1e-9
    return (c + 1) / (n + 1)


def n_per_arm_proportion(p1, p2, alpha_z=Z_ALPHA, power_z=Z_POWER):
    """두 비율 p1 대 p2 를 가르려면 팔당 몇 판(판이 서로 독립일 때). 올림."""
    if p1 == p2:
        return None
    pb = (p1 + p2) / 2
    num = (alpha_z * math.sqrt(2 * pb * (1 - pb)) + power_z * math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2
    return math.ceil(num / (p1 - p2) ** 2)


def n_per_arm_mean(delta, sigma, alpha_z=Z_ALPHA, power_z=Z_POWER):
    """평균 차 delta 를 가르려면 팔당 몇 판(판 하나 표준편차 sigma, 독립일 때). 올림."""
    if not delta:
        return None
    return math.ceil(2 * ((alpha_z + power_z) * sigma / delta) ** 2)


def bundles_needed(delta, v1, n_per_bundle, tau2, alpha_z=Z_ALPHA, power_z=Z_POWER):
    """묶음 몫 tau2(묶음마다 붙는 분산)가 있을 때 팔당 필요 묶음 수. 두 팔 평균 차의 분산 = 2*(v1/n + tau2) 로 둔다.
    v1 = 판 하나의 분산, n_per_bundle = 묶음당 판 수."""
    if not delta:
        return None
    return 2 * (tau2 + v1 / n_per_bundle) * ((alpha_z + power_z) / delta) ** 2


def between_bundle(values, n_per_bundle, kind, sigma=None):
    """묶음별 값(비율 또는 평균) 목록의 흔들림.
    kind='rate' 이면 순수 이항 기대 sqrt(p(1-p)/n), kind='mean' 이면 sigma/sqrt(n) (sigma = 판 하나 표준편차).
    반환 dict(k, min, max, sd, expected_sd, ratio, tau2 = 묶음 몫 분산 = max(0, 관측분산 - 기대분산))."""
    v = list(values)
    if len(v) < 2:
        return {'k': len(v), 'min': min(v) if v else None, 'max': max(v) if v else None, 'sd': None, 'expected_sd': None, 'ratio': None, 'tau2': None}
    s = sd(v)
    if kind == 'rate':
        p = mean(v); e = math.sqrt(p * (1 - p) / n_per_bundle)
    else:
        e = sigma / math.sqrt(n_per_bundle)
    return {'k': len(v), 'min': min(v), 'max': max(v), 'sd': s, 'expected_sd': e, 'ratio': (s / e) if e > 0 else None, 'tau2': max(0.0, s * s - e * e)}


def bootstrap_ci_mean(x, n=4000, seed=7, level=0.95):
    """평균의 부트스트랩 신뢰구간(백분위). 짝 차이 목록에 쓰면 짝 평균 차의 구간. 반환 (아래, 위)."""
    x = list(x)
    if not x:
        return (float('nan'), float('nan'))
    rnd = random.Random(seed); m = len(x)
    means = sorted(sum(x[rnd.randrange(m)] for _ in range(m)) / m for _ in range(n))
    lo = means[int((1 - level) / 2 * n)]; hi = means[min(n - 1, int((1 + level) / 2 * n))]
    return (lo, hi)

