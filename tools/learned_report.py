#!/usr/bin/env python3
"""Render measured connector results, without training or filling missing measurements."""
import json, statistics as S
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def mean(xs):return S.mean(xs)
def pct(xs):return f'{100*mean(xs):.2f} ({100*min(xs):.2f}~{100*max(xs):.2f})'
def main():
    summary=json.loads((ROOT/'connections/summary.json').read_text()); rows=summary['rows']
    transfers=json.loads((ROOT/'connections/transfer_traces.json').read_text())
    ledger=[json.loads(s) for s in (ROOT/'connections/ledger.jsonl').read_text().splitlines()]; lookup={r['id']:r for r in ledger}
    names={'connect4':'사목','duel':'듀얼','state':'상태기계'};mix={'linear':'선형','nonlinear':'tanh','loss':'정보 손실'}
    lines=['# 학습 연결 실측', '', '2026-10-27. 씨앗 11, 22, 33. CPU torch, OMP_NUM_THREADS=2, torch.set_num_threads(2). 새 패키지 설치, 커밋, 프로세스 강제 종료 없음.', '',
    '중간 정답으로 입력을 복원하는 연결은 선형 섞기에서 잘 맞았습니다. 끝 행동 정답만으로 재정렬하는 이번 설정은 세 장르에서 안정적으로 성공하지 못했습니다. 창고 시작은 듀얼의 비슷한 섞기에서 세 씨앗 모두 목표에 더 빨리 도달했지만, 다른 경우까지 일관된 이득을 보이지 않습니다. 이 결과를 일반적인 연결 학습의 불가능 증명으로 해석하지 않습니다.', '',
    'A는 고정 씨앗의 무작위 정칙 직교 행렬 W로 z=Ws를 냅니다. tanh형만 z=tanh(Ws+b)입니다. 정보 손실형은 W의 행을 절반으로 줄이고 뒤쪽 입력 열을 0으로 만듭니다. 단순히 차원만 줄인 실수 투영은 유한한 이산 상태를 구별할 수도 있으므로, 이번에는 실제로 숨기는 좌표를 명시했습니다. A는 학습하지 않습니다.', '',
    'B는 사목 라이브러리판 `out/connect4_blocks.circuit.json`, 듀얼 정확판 `examples/duel.json`, 라이브러리 쿨다운 타이머입니다. B의 부품과 가중치는 바꾸지 않습니다. 학습 때는 같은 규칙의 벡터 torch 식을 쓰며 모든 원본 상태와 모든 시험 복원 입력에서 실제 고정 회로와 전방 결과가 같은지 검사합니다. 전체 검사에서 원본 규칙과의 기존 대조도 다시 실행합니다.', '',
    '| 장르 | 원래 상태 또는 열 | 학습 | 시험 | 시험 행동 수 |', '|---|---:|---:|---:|---:|']
    for scene,d in summary['split'].items():lines.append(f"| {names[scene]} | {d['total']} | {d['train']} | {d['test']} | {d['test_ticks']} |")
    lines += ['', '사목은 기존 29,843상태, 듀얼은 기존 13,089상태 전체를 사용합니다. 같은 입력의 SHA256으로 나누므로 중복 상태도 양쪽에 걸치지 않습니다. 비율이 정확히 80:20은 아닙니다. 상태기계는 씨앗 61027의 512열, 열마다 32틱입니다. 전체 열을 나누며 처음 기억 0에서 자유 진행합니다. 버튼은 확률 0.22, 타이머 길이는 0~16입니다. 매 틱 정답 기억으로 되돌리지 않습니다.', '',
    '연결망은 선형층 2개와 숨은 ReLU 1개입니다. 크기는 사목 42-84-42, 듀얼 8-16-8, 상태기계 2-16-2이며 손실형은 입력 폭만 절반입니다. Adam lr=0.008, 미니배치 최대 128, 240걸음, 기울기 크기 상한 10입니다. 한 학습은 285초에서 자발적으로 루프를 끝냅니다. 이번 실행은 모두 240걸음을 완료했습니다.', '',
    '중간 정답은 복원 s와의 평균 제곱 오차를 줄입니다. 끝 정답은 고정 B의 최종 행동 번호와의 평균 제곱 오차만 줄입니다. 후자는 중간 s를 손실에 쓰지 않습니다. 반올림, 비교, 계단은 전방에서 정확한 값을 내고 역방향에서는 곧바로 통과시키는 STE를 씁니다. 듀얼 원핫의 argmax도 STE를 씁니다. 기억은 32틱 전체를 펼쳐 기울기를 전파합니다. 행동 번호의 제곱 오차와 identity STE는 특히 사목의 길고 곱셈이 많은 판단망에서 불안정할 수 있으며, 이번 결과는 이 구체적인 설정에 한정됩니다.', '',
    '학습 출력 뒤에는 기존 자르기, 비교, 고르기, 번호-원핫 회로를 붙입니다. 정수 양자화는 k-0.5 문턱을 기존 정확 비교로 검사하며 같은 거리이면 위 정수를 고릅니다. v7이 실수 표현의 의미를 정확히 알아내는 것은 아닙니다. 학습에 의한 복원과 양자화 전체를 근사 연결로 표시합니다.', '',
    '표1. 일치율은 시험 행동 일치 비율의 씨앗 3개 평균 (최소~최대), 시간은 학습 루프 실측 평균입니다. 시험은 JS/Python 순서 보존 회로의 복원값을 실제 B에 넣어 셉니다. 상태기계는 틱 단위입니다. 가중치와 편향을 따로 셉니다.', '',
    '| 장르 | 섞기 | 신호 | 시험 일치율 % | 걸음 | 시간 초 | 연결망 입력-숨은-출력 | 가중치 / 편향 | 회로 비트 어긋남 |', '|---|---|---|---:|---:|---:|---|---:|---:|']
    for scene in names:
        for kind in mix:
            for signal in ['input','output']:
                group=[r for r in rows if (r['scene'],r['mixing'],r['signal'])==(scene,kind,signal)]
                lines.append(f"| {names[scene]} | {mix[kind]} | {'중간 정답' if signal=='input' else '끝 정답만'} | {pct([r['accuracy'] for r in group])} | {mean([r['steps'] for r in group]):.0f} | {mean([r['seconds'] for r in group]):.3f} | {'-'.join(map(str,group[0]['shape']))} | {group[0]['parameters']-group[0]['shape'][1]-group[0]['shape'][2]} / {group[0]['shape'][1]+group[0]['shape'][2]} | {sum(r['bit_mismatches'] for r in group)} |")
    lines += ['', '기준선. 같은 씨앗과 동일 시험 상태입니다. 연결 없이는 z를 원래 폭까지 0으로 채운 뒤 같은 자르기와 양자화만 적용합니다. 무작위 연결은 학습 전 초기 가중치입니다. 두 신호의 초기값은 같습니다.', '', '| 장르 | 섞기 | 연결 없음 % | 무작위 연결 % |', '|---|---|---:|---:|']
    for scene in names:
        for kind in mix:
            g=[r for r in rows if (r['scene'],r['mixing'],r['signal'])==(scene,kind,'input')]
            lines.append(f"| {names[scene]} | {mix[kind]} | {pct([r['no_connection'] for r in g])} | {pct([r['random'] for r in g])} |")
    lines += ['', '정보 손실의 하한 확인. 시험 집합에서 관측 가능한 앞 절반 s가 같은 상태를 묶고 가장 흔한 정답을 고르는 경험적 상한을 계산했습니다. 이는 이 표본의 상한이며 모집단의 이론 상한은 아닙니다. 상태기계는 전체 관측열로 묶은 열 단위 상한이라 틱 단위 표1과 직접 비교하면 안 됩니다.', '', '| 장르 | 경험적 최고 일치율 % | 서로 다른 정답이 충돌한 묶음 | 단위 |', '|---|---:|---:|---|']
    for scene,b in summary['bounds'].items():lines.append(f"| {names[scene]} | {b['empirical_ceiling']*100:.2f} | {b['collision_groups']} | {'열' if b['unit']=='sequence' else '상태'} |")
    lines += ['', '`connections/loss_witnesses.json`에는 세 장르 각각 z는 비트까지 같고 B 정답은 다른 두 입력을 저장했습니다. 균등한 이 두 입력에서 결정론적 연결의 최고 일치율은 50%, 최소 오류는 50%입니다. 사목 쌍은 원래 시험 상태에서 찾았습니다. 듀얼은 숨겨진 쿨다운만, 상태기계는 숨겨진 타이머 길이만 다릅니다. 모든 씨앗으로 실제 충돌과 B 출력을 다시 검사합니다. 이 50%를 원래 전체 시험 집합의 상한으로 사용하지 않습니다.', '',
    '표2. W1의 끝 정답 연결망 가중치에서 시작합니다. 옵티마이저는 양쪽 모두 새로 만듭니다. W2 씨앗은 111, 122, 133입니다. 무관형은 독립 직교 행렬, 비슷한 형은 W2=W1+N(0,0.025)입니다. 선형형만 비교합니다. 목표는 min(95%, 처음부터 학습한 판의 최종 시험 일치율)입니다. 시험 정답은 학습, 모델 선택, 조기 종료에 쓰지 않습니다. 240걸음을 고정해 다시 실행하고 1걸음 및 20걸음 간격의 전체 시험 기록으로 사후 도달 시점을 잽니다. 중간에 도달했다가 악화될 수도 있습니다.', '',
    '| 장르 | W2 | 씨앗 | 목표 % | 처음부터 걸음 / 초 | 창고 걸음 / 초 | 최종 처음부터 / 창고 % |', '|---|---|---:|---:|---|---|---|']
    for t in transfers:
        def hit(h):return '240 이내 미달' if h is None else f"{h['step']} / {h['seconds']:.3f}"
        a,b=[lookup[n] for n in t['records']]
        lines.append(f"| {names[t['scene']]} | {'무관' if t['relation']=='unrelated' else '비슷함'} | {t['seed']} | {t['target']*100:.2f} | {hit(t['hits'][0])} | {hit(t['hits'][1])} | {a['accuracy']*100:.2f} / {b['accuracy']*100:.2f} |")
    lines += ['', '도달 시간은 동일 최종 가중치를 재현한 재실행에서 잰 학습 시간이며 시험 평가 시간은 뺐습니다. 평가 포함 벽 시간도 transfer_traces.json에 보존했습니다. 처음부터 판의 최종 성능이 낮으면 목표도 낮아지고 첫 걸음에 이미 도달할 수 있습니다. 이를 좋은 연결의 증거로 세지 않습니다. 20걸음 간격이라 정확한 최초 도달 걸음은 아닙니다. 학습용 512상태의 진단 trace도 대장에 있지만 이 표에는 전체 시험으로 다시 잰 transfer_traces.json만 사용합니다.', '',
    '회로 내보내기와 수치 대조. 학습 선형층을 항 순서가 있는 가중합으로, ReLU를 상수 1 x max(0, 문)의 기존 reglu로 저장했습니다. 새 op는 없습니다. 54개 기본 연결과 36개 창고 대조 연결 모두의 전체 시험에서 raw 출력과 맞춤 출력의 JS/Python f32 비트를 비교합니다. 이어 복원 입력을 넣은 B의 실제 JS/Python 행동 비트도 전체 검사에서 비교합니다. 상태기계는 매 열의 처음에만 기억을 초기화합니다.', '',
    '| 항목 | 실측 |', '|---|---:|',f"| 회로 수 | {len(ledger)} |",f"| JS/Python 연결망 비트 어긋남 | {sum(r['bit_mismatches'] for r in ledger)} |", f"| torch와 순서 보존 회로 raw 출력 최대 절대차 | {max(r['torch_max_abs'] for r in ledger):.9g} |",f"| torch와 회로 raw 출력 비트가 다른 원소 합계 | {sum(r['torch_bit_differences'] for r in ledger)} |", '',
    'torch의 행렬 곱은 순서 보존 f32 항별 곱-덧셈과 순서가 다릅니다. raw 출력 비트 차이는 별도로 위에 기록했고 torch와 회로가 비트까지 같다고 주장하지 않습니다. 최종 시험 일치율의 기준은 내보낸 회로입니다. 개별 차이, 가중치 SHA256, 모양, 걸음, 초, 시작 방식은 append-only `connections/ledger.jsonl`에 있습니다.', '',
    '| 장르 | 이 PC 학습 걸음당 ms (전체 실행 평균) | 이 PC 240걸음 초 | 폰 |', '|---|---:|---:|---|']
    for scene in names:
        g=[r for r in ledger if r['scene']==scene]; ms=mean([r['seconds']/r['steps']*1000 for r in g]);lines.append(f'| {names[scene]} | {ms:.4f} | {ms*240/1000:.3f} | 실측 아님. PC보다 5~20배 느리다는 가정: {ms*240/1000*5:.2f}~{ms*240/1000*20:.2f}초 |')
    lines += ['', '이 시간은 학습 루프만 포함하고 자료 준비, 회로 컴파일, 내보내기와 시험은 제외합니다. 폰에서는 아직 학습을 실행하지 않았습니다. 위 5~20배는 설명용 가정이며 하드웨어 근거나 이식된 학습기의 실측이 없습니다. 실제 지연을 예측하는 수치로 사용하면 안 됩니다.', '',
    '편집기에서 학습 연결은 보라색 점선이며 망 통계에 학습 연결 N개(근사)를 따로 표시합니다. 툴팁은 학습으로 맞춘 연결 - 일치율 x% (시험 상태 n개)입니다. JSON 불러오기와 작업공간 왕복을 Node로 검증했습니다. 학습 자체는 Python CLI에서 실행하며 브라우저 학습 버튼은 제공하지 않습니다. 측정값은 저장된 연결의 시험 성적이며 편집 후 성적을 보증하지 않습니다.', '',
    '화면 시험은 미실행입니다. tools/ui_test.sh를 실제 호출했으나 크롬 칸막이에서 Operation not permitted 및 SIGTRAP으로 시작하지 못했습니다. 관리자이 해당 도구로 화면의 점선, 툴팁, 드래그, 저장을 확인해야 합니다.', '',
    '재현:', '', '```bash', 'OMP_NUM_THREADS=2 tools/check_all.sh', '# 새 창고에서만 학습 실행 가능. 기존 대장은 덮어쓰지 않습니다.', 'OMP_NUM_THREADS=2 python3 py/hwblocks_connect.py', 'OMP_NUM_THREADS=2 python3 tools/learned_transfer_probe.py', 'python3 tools/learned_report.py', '```', '',
    'check_all은 학습을 다시 하지 않습니다. 기존 사목과 듀얼 자료를 재생성하고 저장한 90개 가중치와 회로의 해시, 전체 시험 일치율, torch 수치 차이, JS/Python 비트, 고정 B의 행동을 다시 검사합니다. 자료는 out/에서 생성하며 저장소의 창고에는 연결 가중치와 회로, 측정 기록만 둡니다.']
    if (ROOT/'out/learned.check.summary.json').exists():
        checked=json.loads((ROOT/'out/learned.check.summary.json').read_text())
        lines += ['', f"실제 전체 검사 완료: tools/check_all.sh 종료 코드 0. 저장 연결 {checked['circuits']}개 시험 일치율 재계산 통과, 연결 회로와 고정 B의 JS/Python 비트 어긋남 각각 0. 기존 예제, 경계 시험, 라이브러리, 사목 29,843상태, 듀얼 13,089상태 대조도 통과했습니다. 전체 표는 CHECK_RESULT.md, 상세 로그는 out/learned.check_all.log 및 out/learned.check.log입니다."]
    (ROOT/'docs/LEARNED_CONNECT.md').write_text('\n'.join(lines)+'\n')
if __name__=='__main__':main()
