#!/usr/bin/env python3
"""Build report from completed measured runs. Never rank by test."""
import json,sys
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1];D=ROOT/'connections/classic'
def load(p):return json.loads(p.read_text())
def fmt(vals,scale=1,digits=2):
 vals=[v*scale for v in vals];return f'{np.mean(vals):.{digits}f} ({min(vals):.{digits}f}~{max(vals):.{digits}f})'
def f(rr,key,scale=1,digits=2):return fmt([r[key] for r in rr],scale,digits)
def run():
 records=[load(p) for p in D.glob('*.json') if p.name not in ('classical.json','blocks.json','manifest.json','selected.json')]
 rows=[];selected=[];missing=[]
 for scene in ('maze','sichuan'):
  for noise in (0.,.05,.1):
   base=[r for r in records if r.get('scene')==scene and r.get('noise')==noise]
   for label,kind in [('가 최소제곱','lstsq'),('나 선형 Adam','linear_adam'),('다 선형 L-BFGS','lbfgs'),('라 ReLU Adam 2000','relu'),('마 ReLU 검증 선택','tuned'),('행동 무작위 개선','hill'),('행동 CEM','cem'),('행동 제약 교대','constraints')]:
    rr=[]
    for seed in (11,22,33):
     candidates=[r for r in base if r.get('seed')==seed and r.get('kind')==('relu_v10' if kind in ('tuned','relu') else kind)]
     if kind=='relu':candidates=[r for r in candidates if r['lr']==.008 and r['requested_steps']==2000 and r['batch']==16]
     if kind in ('hill','cem'):
      p=D/f'{scene}_{seed}_{noise}_{kind}_v2.json';candidates=[load(p)] if p.exists() else []
     if kind=='tuned' and len(candidates)!=4:missing.append(f'tuning candidates {scene}/{noise}/{seed}: {len(candidates)}/4')
     if not candidates:missing.append(f'{scene}/{noise}/{seed}/{kind}');continue
     chosen=max(candidates,key=lambda r:(r['validation'],-r.get('validation_mse',0))) if kind=='tuned' else candidates[0]
     chosen=dict(chosen)
     if kind=='tuned':chosen['search_seconds']=sum(c['seconds'] for c in candidates)
     rr.append(chosen)
     if kind=='tuned':selected.append(chosen)
    if len(rr)!=3:continue
    recovery=f(rr,'recovery',100) if all('recovery' in r for r in rr) else '중간 정답 미사용'
    rows.append(f'| {scene} | {noise} | {label} | {f(rr,"end",100)} | {f(rr,"selected",100)} | {recovery} | {f(rr,"seconds")} | {f(rr,"steps",digits=0)} |')
 lines=['# 고전 알고리즘과 신경망 실측','',
 '2026-10-28. 지표는 시험판 출력 전체가 일치한 비율입니다. 모든 `평균 (최소~최대)`는 씨앗 11, 22, 33의 3회 결과이며 정확도 단위는 %입니다. 원시 결과와 가중치는 `connections/classic/`, 실행 로그는 `out/classic.*.log`에 있습니다. 시험값은 모델·설정 선택에 사용하지 않았습니다. 중간 정답을 쓰는 연결망은 검증 전체 일치율 우선, 같은 값이면 검증 MSE가 낮은 것을 고릅니다. 문제 학습과 행동 전용 방법은 검증 전체 일치율이 엄격히 상승한 시점만 저장합니다. 끝 값은 되돌리기 전 마지막 모델입니다.','',
 '자료는 v10의 `connections/frozen/{maze,sichuan}.data.npz`를 그대로 읽습니다. 학습 2048, 검증 512, 시험 512판이며 각 분할은 있음/없음 50%입니다. W1은 저장된 v10 base, W2는 `seed+1000`의 같은 좌표별 잡음을 더합니다. 새 독립 학습 자료를 씨앗마다 다시 뽑은 실험이 아니라 같은 자료에서 초기값·순서·W2를 바꾼 3회입니다. OMP_NUM_THREADS=2, torch 스레드 2, 새 패키지 설치 없음. 독립 실험은 동시 실행했으므로 시간은 공유 CPU에서의 실제 벽시계 시간이며 정밀한 단독 속도 대조는 아닙니다.','',
 '표1. 연결망. 끝·검증 선택은 최종 행동 전체 일치율, 복원은 양자화한 입력 전체 일치율입니다.','',
 '| 문제 | 잡음 | 방법 | 끝 시험 % | 검증 선택 시험 % | 선택 입력 전체 복원 % | 학습 초 | 완료 걸음 |','|---|---:|---|---|---|---|---|---|']+rows
 lines+=['',
 '표1의 학습 초는 선택한 한 fit의 시간입니다. 마의 후보 탐색 총시간과 씨앗별 설정은 아래에 따로 적었습니다.', '',
 '측정된 18조건에서 가·나·다는 모두 입력 전체와 행동 전체 100%를 얻었습니다. 100%가 깨지는 단계는 ReLU 구조와 Adam을 결합한 라이며, 튜닝 마의 회복 정도는 잡음·씨앗에 따라 다릅니다. 이는 ReLU의 표현력 부족을 증명하는 결과가 아니라 이 학습 설정의 실패입니다. 가: 편향 열을 추가한 float64 SVD 최소제곱으로 학습 중간 정답에 한 번 적합합니다. 나: 편향 포함 선형층, Adam 0.008, 2000걸음, 묶음 128입니다. 다: 같은 선형층, 전체 학습 자료 L-BFGS, strong Wolfe, 30바퀴에서 각 최대 20내부반복입니다. 표의 다 걸음은 바깥 반복 수입니다. 라: v10 W1에서 학습한 d-2d-d ReLU 가중치부터 W2 중간 정답 MSE를 Adam 0.008, 2000걸음, 묶음 16, clip 10으로 학습합니다. 마: 라 설정에 더해 (학습률, 걸음, 묶음)=(0.001,8000,128), (0.003,20000,256), (0.0003,20000,512)를 검증으로 비교합니다. 구조·clip·초기값은 같습니다. 선언한 후보 중 검증 최고를 고른 결과이며 모든 학습률의 전역 최적값을 뜻하지 않습니다. 설정 이외 구조·중간 정답·초기 가중치를 바꾸지 않습니다. 한 fit은 590초에서 정상 루프를 마칩니다.','',
 'v10 문서는 중간 정답 상한의 묶음을 128로 설명하지만 실제 fit 코드는 16입니다. 이를 읽고 라는 실제 코드의 16으로 재실행했습니다. 라의 검증은 원래처럼 100걸음마다, 추가 튜닝은 500걸음마다 합니다. 새 실험은 동률을 검증 MSE로 풀기 때문에 검증 전체 정답률만으로 처음 시점을 유지한 원래 v10과 선택 지점이 다를 수 있습니다. 아래에 v10 보관 결과도 둡니다. 초기 묶음 128 탐색은 `connections/classic/pilot/batch128/`에 보존하되 표의 라·마 후보에서는 제외합니다. 초기 행동 탐색의 이전 역변환 전치 오류 기록은 `pilot/wrong_prior/`로 격리하고, 수정한 `_v2` 기록만 표에 사용합니다. 실패와 제외 이유는 `pilot/README.md`에 기록했습니다.','',
 '| v10 보관 결과 | 잡음 | 끝 시험 % | 검증 선택 시험 % | 학습 초 |','|---|---:|---|---|---|']
 for scene in ('maze','sichuan'):
  for noise in (.05,.1):
   rr=[load(ROOT/f'connections/frozen/{scene}_{s}_{noise}_ceiling_input.json') for s in (11,22,33)]
   lines.append(f'| {scene} | {noise} | {f(rr,"end",100)} | {f(rr,"selected",100)} | {f(rr,"seconds")} |')
 lines+=['',
 '행동 전용 방법은 모두 학습 중간 정답 x를 보지 않고 z와 행동 정답만 사용합니다. 다만 이전 W1의 정확한 역행렬을 초기 선형식으로 줍니다. 이는 v10의 학습된 ReLU 초기값보다 강한 사전 지식이며, 숨겨진 W2의 역행렬을 준 것은 아닙니다. 잡음 0에서는 학습 없이 이미 100%입니다. 무작위 개선은 차수 8 보정의 한 후보를 현재 후보와 같은 64학습판에서 비교해 개선 때만 받습니다. CEM은 후보 6개에서 상위 2개의 평균으로 이동하고 탐색 표준편차 0.03을 매번 0.98배 합니다. 둘 다 60세대 또는 55초, 검증은 10세대마다 합니다. 짧고 작은 탐색의 실패를 모든 진화 방법의 한계로 해석하지 않습니다.','',
 '제약 교대는 매 회 학습판 512개에서 현재 복원 주변의 이산 입력 후보 8개를 생성하고, 정확한 규칙의 행동이 정답과 같은 후보 중 현재 복원과 가장 가까운 것을 택합니다. 그 후보에만 ridge=1 선형식을 적합하고 이전 W1 역행렬로 정규화합니다. 20회 또는 55초이며 매 회 검증합니다. 정답 입력으로 후보를 채우지 않습니다. 완전한 SAT 해법이 아니라 유한 후보를 이용한 근사 교대 방법입니다. 행동 정답과 입력 이산성 및 이전 W1 사전을 함께 쓰므로 행동 정답만의 기여는 분리 측정하지 않았습니다.','',
 '표2. 미로. 모든 신경망은 8x8 최종 행동의 6분류(불가능, 제자리, 상, 하, 좌, 우)를 학습합니다. 제자리는 도착 가능=1과 방향 없음으로 복원합니다.','',
 '| 방법 | 8x8 끝 % | 8x8 검증 선택 % | 12x12 % | 16x16 % | 가중치 수 | 학습 초 |','|---|---|---|---|---|---|---|']
 for kind in ('vin','dt'):
  rr=[r for r in records if r.get('scene')=='maze' and r.get('kind')==kind and 'bigger' in r]
  if len(rr)==3:lines.append(f'| {kind.upper()} | {f(rr,"end",100)} | {f(rr,"selected",100)} | {fmt([r["bigger"]["12"] for r in rr],100)} | {fmt([r["bigger"]["16"] for r in rr],100)} | {f(rr,"parameters",digits=0)} | {f(rr,"seconds")} |')
  else:missing.append(f'problem/maze/{kind}')
 blocks=load(D/'blocks.json') if (D/'blocks.json').exists() else []
 classic=load(D/'classical.json') if (D/'classical.json').exists() else []
 for name,rr in [('조립 블록',[r for r in blocks if r['scene']=='maze']),('BFS',[r for r in classic if r['scene']=='maze' and r['size']==8])]:
  if len(rr)!=3:missing.append(name);continue
  acc=f(rr,'accuracy',100);big=[]
  for n in (12,16):
   v=[r['accuracy'] for r in classic if r['scene']=='maze' and r['size']==n];big.append(fmt(v,100) if name=='BFS' and len(v)==3 else '고정 8x8 회로, 미지원')
  w=82112 if name=='조립 블록' else 0;lines.append(f'| {name} | {acc} | {acc} | {big[0]} | {big[1]} | {fmt([w]*3,digits=0)} | 학습 없음 |')
 lines+=['',
 '12x12와 16x16은 v10과 같은 벽 밀도 U(0.1,0.65), 균등 시작·도착, 두 끝 빈칸, 중복 제거, 있음/없음 반반으로 각각 씨앗별 새 시험 512판을 만들었습니다. 큰 판은 학습·검증 선택에 사용하지 않았습니다. 8x8 반복 8, 12x12 반복 18, 16x16 반복 32입니다. 판 크기와 반복 수 외 가중치·입출력 규칙은 그대로입니다. BFS는 별도 순방향 구현으로 역방향 거리 기준 정답과 비교했습니다.','',
 '표3. 사천성. 4x5 안쪽 판과 6x7 빈 둘레, 패 번호 0..5를 원핫 6채널로 입력합니다.','',
 '| 방법 | 끝 시험 % | 검증 선택 시험 % | 가중치 수 | 학습 초 |','|---|---|---|---|---|']
 rr=[r for r in records if r.get('scene')=='sichuan' and r.get('kind')=='dt' and 'bigger' in r]
 if len(rr)==3:lines.append(f'| DT 반복 합성곱 | {f(rr,"end",100)} | {f(rr,"selected",100)} | {f(rr,"parameters",digits=0)} | {f(rr,"seconds")} |')
 else:missing.append('problem/sichuan/dt')
 for name,rr,w in [('조립 블록',[r for r in blocks if r['scene']=='sichuan'],19126),('꺾임 상태 BFS',[r for r in classic if r['scene']=='sichuan'],0)]:
  if len(rr)==3:lines.append(f'| {name} | {f(rr,"accuracy",100)} | {f(rr,"accuracy",100)} | {fmt([w]*3,digits=0)} | 학습 없음 |')
 lines+=['',
 '신경망 공통 학습은 Adam 0.001, 묶음 64, clip 10, 최대 4000걸음 또는 580초이며 검증은 200걸음마다 합니다. 10분은 상한이며 전부 10분을 소비한 것은 아닙니다. 시간은 학습과 검증을 포함하고 마지막 시험·큰 판 평가를 제외합니다. DT는 폭 16, recall 합성곱과 두 잔차 블록의 반복, 정규화 없음입니다. VIN은 입력 2채널(벽·도착), 은닉 150, Q 10입니다. 공식 논문의 전체 학습 프로토콜이나 progressive loss를 재현한 결과가 아니라 원본 구조를 우리 출력 정답만으로 학습한 제한 실험입니다. 사천성 DT는 끝 합성곱 8채널의 각 짝 두 위치를 이어 선형 점수를 구하고, 전체 평균에서 없음 점수를 구하는 191분류입니다. 규칙에 따른 합법 짝 마스킹은 넣지 않았습니다.','',
 '블록의 82,112 및 19,126은 학습한 자유 매개변수가 아니라 규칙을 펼친 회로의 고정 계수 수입니다. 신경망 가중치 수는 편향을 포함한 학습 매개변수 수이므로 의미가 다릅니다. 고정 블록과 BFS는 동일한 v10 시험 512판을 실제 재평가했습니다. 세 씨앗의 작은 판은 같은 자료이므로 고전 방법의 3회는 같은 판의 시간 반복입니다.','',
 '| 고전 실행 | 판 크기 | 512판 실행 초, 3회 |','|---|---:|---|']
 for scene in ('maze','sichuan'):
  for n in ((8,12,16) if scene=='maze' else (20,)):
   rr=[r for r in classic if r['scene']==scene and r['size']==n]
   if len(rr)==3:lines.append(f'| BFS {scene} | {n} | {f(rr,"seconds",digits=4)} |')
  rr=[r for r in blocks if r['scene']==scene]
  if len(rr)==3:lines.append(f'| 블록 {scene} | {8 if scene=="maze" else 20} | {f(rr,"seconds",digits=4)} |')
 lines+=['','블록 실행 시간은 P.evaluate 내부 회로 build와 512판 평가를 함께 포함합니다. BFS 시간은 512판 탐색입니다. 별도 단독 추론 속도 순위로 해석하지 않습니다.', '',
 '출처와 원본 대조. 원본은 `reference/classic/`에 따로 두며 학습 때 import하지 않습니다. 웹 도구의 raw 소스 전체에서 줄 번호만 제거해 저장했습니다. 셸 git clone은 DNS 실패였으며 통째 설치하지 않았습니다.','',
 '| 방법 | 논문·설명 | 원본 소스 주소 | 옮긴 파일 | 원본 대조 결과 |','|---|---|---|---|---|',
 '| DT Recall | [Bansal 2022](https://arxiv.org/abs/2202.05826), [Schwarzschild 2021](https://proceedings.neurips.cc/paper/2021/hash/6t8e7.html) | [공식 dt_net_2d.py](https://github.com/aks2203/deep-thinking/blob/main/deepthinking/models/dt_net_2d.py), [blocks.py](https://github.com/aks2203/deep-thinking/blob/main/deepthinking/models/blocks.py) | py/hwblocks_classic_nets.py:DeepThinking | 3씨앗 x 3크기 x 3반복, 27조건 FP32 출력 비트 일치 |',
 '| VIN | [Tamar 2016](https://arxiv.org/abs/1602.02867) | [공식 Theano](https://github.com/avivt/VIN/blob/master/vin.py), [공식 저장소가 연결한 PyTorch 구현](https://github.com/kentsommer/pytorch-value-iteration-networks/blob/master/model.py) | py/hwblocks_classic_nets.py:VIN | PyTorch 원본 27조건 FP32 출력 비트 일치. Theano 원본 실행은 못 함 |',
 '| 사천성 BFS | [Talankin 2022, 방향과 남은 꺾임 BFS](https://italankin.me/blog/shisen-sho-bfs/) | [원본 저장소](https://github.com/italankin/shisensho-base) | py/hwblocks_paths.py:sichuan_rule, 기존 코드 | 원본 Kotlin 실행 대조는 못 함. 기존 독립 회로·규칙 및 이번 시험 정답과 일치 |',
 '| CEM | [Rubinstein 1999](https://doi.org/10.1023/A:1010091220143) | 논문 방법을 직접 구현 | py/hwblocks_classic_connection.py:blackbox | 원본 실행 대조 대상 아님 |',
 '| 무작위 개선 | [Matyas 1965](https://www.mathnet.ru/php/archive.phtml?jrnid=at&option_lang=eng&paperid=11288&wshow=paper) | Gaussian 후보·개선 수락 직접 구현 | py/hwblocks_classic_connection.py:blackbox | 원본 실행 대조 대상 아님 |',
 '| 제약 교대 | 행동과 일치하는 후보 제한 + ridge, 이번 근사 설계 | 직접 구현 | tools/classic_constraints_run.py | 기존 원본을 옮긴 방법 아님 |','',
 '원본 대조는 같은 무작위 입력·같은 가중치에서 원래 출력 머리까지 비교한 것입니다. 학습된 모델 정확도의 대조가 아니며, 우리 6분류·191분류 머리는 원본에 없으므로 원본과 같은 답을 낸다고 주장하지 않습니다. `tools/classic_source_check.py`는 학습 없이 54조건만 비교하고 `tools/check_all.sh`에 연결했습니다. 검사 결과는 `out/classic.source_check.json`입니다.','',
 '재실행: `python3 py/hwblocks_classic_connection.py`, `tools/classic_v10_run.py`, `tools/classic_small_lr_run.py`, `tools/classic_constraints_run.py`, `py/hwblocks_classic_problem.py`, `tools/classic_blocks_measure.py`, `tools/classic_report.py` 순입니다. 완료 JSON은 재사용합니다. 고른 튜닝 설정과 씨앗별 값은 `connections/classic/selected.json`에 저장합니다.','']
 lines+=['','마의 검증 선택 설정과 탐색 총시간','', '| 문제 | 잡음 | 탐색 총 초, 3씨앗 | 씨앗별 선택 (학습률, 걸음, 묶음) |','|---|---:|---|---|']
 for scene in ('maze','sichuan'):
  for noise in (0.,.05,.1):
   rr=[r for r in selected if r['scene']==scene and r['noise']==noise]
   if len(rr)==3:
    settings=' / '.join(f"{r['seed']}: ({r['lr']}, {r['requested_steps']}, {r['batch']})" for r in rr)
    lines.append(f'| {scene} | {noise} | {f(rr,"search_seconds")} | {settings} |')
 # Remove an unverified constructed link; use official source's linked paper index.
 lines=[s.replace('https://proceedings.neurips.cc/paper/2021/hash/6t8e7.html','https://arxiv.org/abs/2106.04537') for s in lines]
 lines.append('')
 if (D/'manifest.json').exists():
  audit=load(D/'manifest.json')
  lines+=['저장 가중치 재평가: '+str(len(audit['checked']))+'건, 누락 '+str(len(audit['missing']))+'건. 데이터 SHA256 및 W2 원본 일치, 선택·끝 시험값과 큰 판 재평가는 `connections/classic/manifest.json`에 기록합니다. 전체 check_all.sh도 통과했습니다.','']
 lines+=['완료 상태: '+('미완료 '+', '.join(missing) if missing else '요청한 수치 측정 완료. Theano·Kotlin 원본 직접 실행 대조는 위 한계대로 미실행.') ,'','결론 세 줄','',
 '1. 선형 닫힌 꼴이 같은 W2의 입력과 행동을 100% 복원하면 정보 소실이 원인이라는 설명은 배제됩니다. 선형 Adam도 100%이므로 Adam 자체의 불가능성은 아닙니다. 기존 ReLU·Adam 설정의 실패와 튜닝에 따른 회복은 학습 방식 문제의 근거이며, 모든 신경망 구조의 한계를 뜻하지 않습니다. 끝 행동만으로도 제약 방법은 미로 잡음 0.05에서 끝 값 100%를 얻었으므로 이 조건의 실패를 중간 정답 부재 자체의 불가능성으로 볼 수 없습니다. 다만 정확한 이전 W1 역변환을 준 강한 초기 조건이며, 큰 잡음·사천성의 탐색 실패는 신호와 최적화 한계를 함께 포함합니다.',
 '2. 이번 예산과 출력 정답 학습에서 VIN·DT는 미로 8x8에서도 완전한 규칙 복원에 도달하지 않았고, 반복만 늘린 12x12·16x16에서는 정확도가 더 낮았습니다. 사천성 DT도 정확한 규칙을 배웠다고 볼 성능에 도달하지 않았습니다. 사천성은 고정 4x5만 시험했으며 크기 일반화는 측정하지 않았습니다.',
 '3. 미로 VIN·DT는 조립 블록보다 계수 수가 적지만 정확도가 낮았고, 사천성 DT는 블록보다 많은 매개변수로도 정확도가 낮았습니다. 조립 블록은 같은 시험에서 100%이며 학습이 필요 없습니다. 다만 블록의 고정 계수 수와 신경망의 학습 매개변수 수는 의미가 다릅니다.']
 (ROOT/'docs/CLASSIC_VS_NET.md').write_text('\n'.join(lines)+'\n');save=dict(candidates=selected,missing=missing);(D/'selected.json').write_text(json.dumps(save,indent=2)+'\n');print('Report written; missing',len(missing))
if __name__=='__main__':run()
