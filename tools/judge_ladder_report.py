#!/usr/bin/env python3
"""docs/judge_ladder/<게임>.json 과 NOTES.md 를 읽어 docs/JUDGE_LADDER.md 를 만든다(표는 손으로 고치지 않는다)."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
D = ROOT / 'docs' / 'judge_ladder'
ORDER = ['pong', 'road_cross', 'bricks', 'shooter', 'falling_blocks', 'asterix']
NAMES = ['B0', 'B1', 'B2', 'B3', 'B4', 'J1', 'J1u', 'J2', 'J3k2', 'J3k3', 'J4q25', 'J4q50', 'J4q75', 'J5', 'J6h8', 'J6h32', 'J56']
DESC = {
    'B0': '반사만', 'B1': '추론 제안 항상 받음', 'B2': '무작위 50% 받음', 'B3': '지금 심판(저장된 로지스틱)', 'B4': '정답 심판(진짜 앞날을 굴려 나은 쪽, 천장)',
    'J1': '라벨 고치기(짝 롤아웃 12, 동점·잡음 제외, 균형)', 'J1u': 'J1 에서 균형 맞춤만 뺌(받아야 비율 그대로)', 'J2': '값 매기기(후보 값 회귀, 큰 쪽)', 'J3k2': '추리기 상위 2 후 반사가 고름', 'J3k3': '추리기 상위 3 후 반사가 고름',
    'J4q25': '반사 확신 하위 25% 때만 추론 부름', 'J4q50': '하위 50%', 'J4q75': '하위 75%', 'J5': '입력 늘리기(상태+반사 확신+후보 차이)',
    'J6h8': '은닉층 8', 'J6h32': '은닉층 32', 'J56': '입력 늘리기 + 은닉층 32(조합)'}


def load():
    out = {}
    for g in ORDER:
        p = D / f'{g}.json'
        if p.exists():
            out[g] = json.loads(p.read_text())
    return out


def recovery(d, n):
    """(J-B0)/(B4-B0). 천장-반사 차이가 두 신뢰구간 합성 이내면 None(재지 못함)."""
    b = d['branches']
    if n not in b or 'B0' not in b or 'B4' not in b:
        return None
    gap = b['B4']['mean'] - b['B0']['mean']
    if gap <= math.hypot(b['B0']['ci95'], b['B4']['ci95']):
        return None
    return (b[n]['mean'] - b['B0']['mean']) / gap


def fm(x, ci):
    return f'{x:.2f} +-{ci:.2f}'


def table(title, rows, head, note=''):
    s = [f'### {title}', '']
    if note:
        s += [note, '']
    s.append('| ' + ' | '.join(head) + ' |')
    s.append('|' + '|'.join(['---'] * len(head)) + '|')
    for r in rows:
        s.append('| ' + ' | '.join(str(x) for x in r) + ' |')
    return '\n'.join(s) + '\n'


def main():
    data = load()
    games = [g for g in ORDER if g in data]
    L = ['# 심판 사다리 (갈래 17개 x 게임 6종)', '',
         '이 문서의 표는 `tools/judge_ladder_report.py` 가 `docs/judge_ladder/*.json` 에서 만듭니다(손으로 고치지 않음). 실행 = `tools/judge_ladder_check.py` (collect, train, eval, report).', '']
    L.append(open(D / 'HEAD.md').read() if (D / 'HEAD.md').exists() else '')
    # 점수표
    rows = []
    for n in NAMES:
        rows.append([n] + [fm(data[g]['branches'][n]['mean'], data[g]['branches'][n]['ci95']) if n in data[g]['branches'] else '-' for g in games])
    L.append(table('점수 (판당 보상 합 평균 +- 95% 신뢰구간, 거름 측정)', rows, ['갈래'] + games,
                   '같은 환경 시드, 같은 반사, 같은 추론. 판 수는 아래 "측정 조건" 표.'))
    # 회수율
    rows = []
    for n in NAMES:
        if n in ('B0',):
            continue
        r = []
        for g in games:
            v = recovery(data[g], n)
            r.append('-' if v is None else f'{100 * v:.0f}%')
        rows.append([n] + r)
    gaprow = ['천장-반사 차이'] + [f'{data[g]["branches"]["B4"]["mean"] - data[g]["branches"]["B0"]["mean"]:+.2f}' if 'B4' in data[g]['branches'] else '-' for g in games]
    rows.append(gaprow)
    L.append(table('회수율 (J - B0) / (B4 - B0)', rows, ['갈래'] + games,
                   '"-" = 천장(B4)과 반사만(B0) 차이가 두 신뢰구간 합성 폭 이내라 회수율을 재지 못함(분모가 잡음). 100% 를 넘거나 0 아래도 그대로 적는다(추론 제안 자체 효과 포함).'))
    # 힘
    rows = []
    for n in NAMES:
        if n == 'B4':
            continue
        r = []
        for g in games:
            t = data[g]['branches'].get(n, {}).get('test')
            r.append('-' if not t or data[g]['info']['n_test_pairs'] < 100 else f'{t["acc_pct"]:.1f} / {t["majority_pct"]:.1f} ({t["power_pp"]:+.1f})')
        rows.append([n] + r)
    nt = ['시험 짝 수(받아야 %)'] + [f'{data[g]["info"]["n_test_pairs"]} ({data[g]["info"]["test_accept_pct"]}%)' for g in games]
    rows.append(nt)
    L.append(table('심판 정확도 / 다수 비율 (가려내는 힘 = 정확도 - 다수 비율, %p)', rows, ['갈래'] + games,
                   '시험 짝이 100 미만인 게임은 "-". 보류 자료(학습과 다른 시드 대역)에서 "제안이 반사 수보다 나은가" 를 맞힌 비율. 짝 = 제안이 반사 수와 달랐던 틱의 롤아웃 짝 비교(동점 제외). '
                   'J3 는 제안과 반사 수의 값 점수 순위를 비교한 것(실제 동작은 상위 k 추림). B0=늘 안 받음, B1=늘 받음, B2=무작위.'))
    # 부른 비율
    rows = []
    for n in NAMES:
        rows.append([n] + [f'{data[g]["branches"][n]["call_pct"]:.0f}%' if n in data[g]['branches'] else '-' for g in games])
    L.append(table('추론(앞보기)을 부른 틱 비율', rows, ['갈래'] + games, 'J3 는 추론을 부르지 않고 기존 선택지만 추린다(0%).'))
    # 요약
    summ = []
    for n in NAMES:
        if n in ('B0', 'B4'):
            continue
        rec = [recovery(data[g], n) for g in games]
        rv = [x for x in rec if x is not None]
        pw = [data[g]['branches'][n]['test']['power_pp'] for g in games if n in data[g]['branches'] and data[g]['branches'][n].get('test') and data[g]['info']['n_test_pairs'] >= 100]
        cl = [data[g]['branches'][n]['call_pct'] for g in games if n in data[g]['branches']]
        summ.append([n, DESC[n], f'{100 * sum(rv) / len(rv):.0f}% ({len(rv)}게임)' if rv else '-', f'{sum(pw) / len(pw):+.1f}' if pw else '-',
                     f'{sum(cl) / len(cl):.0f}%' if cl else '-'])
    L.append(table('요약: 갈래별 6게임 평균', summ, ['갈래', '무엇', '평균 회수율(잴 수 있는 게임만)', '평균 가려내는 힘(%p)', '추론 부른 비율'],
                   '회수율은 천장-반사 차이를 잴 수 있는 게임만 평균. 가려내는 힘은 6게임 단순 평균.'))
    # 게임별 최고
    best = []
    for g in games:
        b = data[g]['branches']
        cand = {n: v for n, v in b.items() if n != 'B4'}
        top = max(cand, key=lambda n: cand[n]['mean'])
        b0 = b['B0']
        top3 = sorted(cand, key=lambda n: -cand[n]['mean'])[:3]
        same = 'B0 와 신뢰구간 겹침' if cand[top]['mean'] - cand[top]['ci95'] <= b0['mean'] + b0['ci95'] else 'B0 보다 확실히 높음'
        best.append([g, top, fm(cand[top]['mean'], cand[top]['ci95']), ', '.join(top3), f'B0 {b0["mean"]:.2f} / B4 {b["B4"]["mean"]:.2f}', same])
    L.append(table('게임별 최고 갈래 (B4 제외)', best, ['게임', '최고', '점수', '상위 3', '기준', '판정']))
    # 능력 비교(같은 틀 안의 쌍 비교)
    pairs = [('라벨 고치기', 'J1', 'B3'), ('라벨 고치기, 균형 없이', 'J1u', 'B3'), ('균형 맞춤', 'J1', 'J1u'), ('입력 늘리기', 'J5', 'J1'), ('크기 8', 'J6h8', 'J1'), ('크기 32', 'J6h32', 'J1'), ('입력+크기 조합', 'J56', 'J5'),
             ('값 매기기', 'J2', 'B3'), ('추리기 k=2', 'J3k2', 'B3'), ('추리기 k=3', 'J3k3', 'B3'), ('요청 시점 50%', 'J4q50', 'B1')]
    rows = []
    for lab, a, b in pairs:
        r = []
        for g in games:
            va, vb = recovery(data[g], a), recovery(data[g], b)
            r.append('-' if va is None or vb is None else f'{100 * (va - vb):+.0f}%p')
        ok = [recovery(data[g], a) - recovery(data[g], b) for g in games if recovery(data[g], a) is not None and recovery(data[g], b) is not None]
        rows.append([f'{lab} ({a} - {b})'] + r + [f'{100 * sum(ok) / len(ok):+.0f}%p' if ok else '-'])
    L.append(table('능력별 효과: 회수율 차이(한 가지만 다른 쌍)', rows, ['능력(쌍)'] + games + ['평균'],
                   '"-" 는 천장 차이를 못 재는 게임. 쌍: 라벨(J1 vs B3, 같은 입력·같은 로지스틱), 입력(J5 vs J1), 크기(J6 vs J1), 조합(J56 vs J5), 값(J2 vs B3), 추리기(J3 vs B3), 시점(J4q50 vs B1).'))
    # 측정 조건
    rows = []
    for g in games:
        b = data[g]['branches']
        n0 = b['B0']['n']
        i = data[g]['info']
        rows.append([g, f'{n0} (시드 3개 합)', i['n_train_pairs'], i['n_test_pairs'], f'{sum(v["secs"] for v in b.values()):.0f}s'])
    L.append(table('측정 조건', rows, ['게임', '판 수', '학습 짝 수', '시험 짝 수', '측정 CPU 시간 합']))
    # 회로 대조
    rows = []
    for g in games:
        c = data[g].get('circuit', {})
        tot = sum(v['ticks'] for v in c.values())
        mis = sum(v['mismatch'] for v in c.values())
        cau = sum(1 for v in c.values() if v['planted_caught'])
        miss = [n for n, v in c.items() if not v['planted_caught']]
        rows.append([g, len(c), tot, mis, f'{cau}/{len(c)}', ', '.join(miss) if miss else '-'])
    L.append(table('회로 대조 (갈래 회로 17개, 파이썬 기준 구현과 기록한 틱 비교)', rows, ['게임', '회로 수', '대조한 틱', '어긋난 틱', '심은 결함 잡힘', '못 잡은 갈래']))
    if (D / 'NOTES.md').exists():
        L.append((D / 'NOTES.md').read_text())
    (ROOT / 'docs' / 'JUDGE_LADDER.md').write_text('\n'.join(L) + '\n')
    print('docs/JUDGE_LADDER.md 작성')


if __name__ == '__main__':
    main()
