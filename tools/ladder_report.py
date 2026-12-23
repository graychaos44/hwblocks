#!/usr/bin/env python3
"""docs/ladder/<게임>.json 들을 읽어 docs/LADDER.md 표를 다시 만든다(손으로 고치지 않는다)."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ORDER = ['pong', 'road_cross', 'bricks', 'shooter', 'falling_blocks', 'asterix', 'seaquest']

HEAD = """# 기초 게임 사다리

게임마다 같은 틀(`tools/ladder_lib.py`)로 네 가지를 같은 조건에서 비교합니다. 이 문서의 표는 `tools/ladder_report.py` 가 `docs/ladder/*.json` 에서 만듭니다(손으로 고치지 않음).

- 무작위: 행동을 무작위로 고름.
- 최고 상수: 모든 상수 행동(항상 그 행동 하나) 중 점수가 가장 높은 것.
- 손계산: 사람이 짠 규칙을 회로(`examples/ladder/<게임>_rule.hwt`)로 옮긴 것. 입력은 어댑터가 관측을 줄인 정수 칸.
- 학습 반사 + 배운 심판: 반사 = 행동마다 입력 선형 점수가 가장 큰 행동(교차엔트로피 방법으로 학습). 심판 = 반사 행동과 다른 제안(앞보기 롤아웃이 고른 수)을 받을지 정하는 선형 점수 > 0, 가중치는 롤아웃 결과(제안이 반사 수보다 나은가)로 로지스틱 회귀해 배움. 회로 = `examples/ladder/<게임>_learned.hwt`, 가중치 = `examples/ladder/<게임>_weights.json`.
- 점수: 판당 보상 합의 평균 +- 95% 신뢰구간(평균 +- 1.96 x 표준편차 / sqrt(판 수)). 판마다 걸음 상한이 있다(표 아래 게임별 줄).
- 측정: **거름 측정 300x3** = 판 300개 x 시드 3개(11, 22, 33). 판정용 1000x3 이 아니다. 네 가지가 같은 환경 시드를 쓴다. 학습용 환경 시드는 다른 대역이다.
- 어긋남: 회로를 노드 실행기로 매 틱 돌려 독립 파이썬 기준 구현과 대조한 어긋난 틱 수 / 전체 틱 수(손계산, 학습 회로 각각). 따로 기록한 틱은 파이썬 로더(`py/hwblocks_load.py`)와 f32 비트로도 대조했다.
- 심은 결함: 손계산 회로 글에 결함 하나를 심고, 학습 회로의 심판 부호와 반사 가중치를 바꿔서 같은 틱 기록을 다시 돌렸을 때 어긋남이 잡히면 "잡힘".
- 쉬움 의심: 최고 상수의 신뢰구간 위쪽 끝이 손계산의 아래쪽 끝 이상이면(상수가 손계산과 비슷) 적는다.

실행: `tools/ladder_run.sh <게임>` (autobot.slice, CPU 400%, 메모리 8G, 스레드 1개). 가벼운 판은 `tools/ladder_<게임>_check.py --light` 이고 `tools/check_all.sh` 에 들어 있다(venv_board 파이썬 `HW_BOARD_PYTHON` 이 없으면 건너뜀).

"""


def main():
    rows, notes = [], []
    for g in ORDER:
        p = ROOT / 'docs' / 'ladder' / f'{g}.json'
        if not p.exists():
            continue
        d = json.loads(p.read_text())
        pol, chk = d['policies'], d['check']
        f = lambda k: f'{pol[k]["mean"]:.2f} +-{pol[k]["ci95"]:.2f}'
        bc = d['best_const']
        easy = '쉬움 의심' if d['easy_suspect'] else '-'
        rows.append(f'| {g} | {f("random")} | {bc["action"]} {bc["mean"]:.2f} +-{bc["ci95"]:.2f} | {f("rule")} | {f("reflex")} | {f("learned")} | '
                    f'{chk["tick_mismatch_rule"]}/{chk["ticks_rule"]}, {chk["tick_mismatch_learned"]}/{chk["ticks_learned"]} | '
                    f'{"잡힘" if chk["planted_caught"] else "못 잡음"} | {easy} |')
        tr = d.get('train', {})
        j = tr.get('judge', {})
        jt = (f'심판 학습 표본 {j.get("samples")}' + (f', 받아야 정답 {j["accept_label_pct"]}%' if j.get('accept_label_pct') is not None else '') +
              (f', 정확도 {j["acc_pct"]}% (다수 {j.get("majority_pct")}%)' if j.get('acc_pct') is not None else '') +
              (f', {j["fallback"]}' if j.get('fallback') else '')) if j else '심판 학습 기록 없음'
        a = pol['learned']
        full = d['episodes_per_seed'] * len(d['seeds'])
        short = ', '.join(f'{k} {v["n"]}판' for k, v in pol.items() if v['n'] < full and not k.startswith('const'))
        shortnote = f' 시간 상한으로 줄어든 판 수: {short}.' if short else ''
        notes.append(f'- **{g}** ({d["title"]}): {d["source"]}. 판당 최대 {d["max_steps"]}걸음, {d["measure"]}. 행동 = {", ".join(d["actions"])}. '
                     f'모든 상수 행동: ' + ', '.join(f'{d["actions"][int(k[5:])]} {v["mean"]:.2f}' for k, v in pol.items() if k.startswith('const')) +
                     f'. {jt}. 학습 회로가 제안을 받아 앞보기를 한 걸음 수 {a["planned_steps"]}/{a["ticks"]}. '
                     f'비트 대조 {chk["bitcheck_rule"]}/{chk["bitcheck_learned"]} 어긋남({chk["bitcheck_ticks"]}틱). 시간 {d["seconds_total"]}초.{shortnote}')
    out = HEAD + '| 게임 | 무작위 | 최고 상수 | 손계산 | 학습 반사 단독 | 학습 반사 + 배운 심판 | 어긋남 틱 (손계산, 학습) | 심은 결함 | 비고 |\n|---|---|---|---|---|---|---|---|---|\n'
    out += '\n'.join(rows) + '\n\n## 게임별 줄\n\n' + '\n'.join(notes) + '\n'
    extra = ROOT / 'docs' / 'ladder' / 'NOTES.md'
    if extra.exists():
        out += '\n' + extra.read_text()
    (ROOT / 'docs' / 'LADDER.md').write_text(out)
    print('docs/LADDER.md 갱신', len(rows), '게임')


if __name__ == '__main__':
    main()
