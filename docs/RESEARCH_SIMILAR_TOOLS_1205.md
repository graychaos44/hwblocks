# 비슷한 오픈소스 조사 (2026-12-05)

## 결론 (3줄)
1. **우리 것과 거의 같은 것은 못 찾음.** "프로그램을 학습 없이 정확한 가중치로 바꾼다" 까지는 여럿 있으나, "블록 화면 + 기억 칸 + 부품 44개 + 포트 자동 변환 + JS/Python 비트 일치 + 선생/이음 어댑터/RL 출발점" 을 한 묶음으로 가진 것은 없었다.
2. **가장 가까운 것 2개**: (a) Handwired (chenglou, JS 코드를 학습 없이 정확하고 미분 가능한 망으로 바꿈, 가중치를 풀어 학습하거나 일반 망에 붙여 같이 학습하는 용도까지 같다) (b) Tracr / ALTA (DeepMind, RASP/ALTA 프로그램을 트랜스포머 가중치로 컴파일, 해석기 결과와 가중치 결과 일치를 보장).
3. **가져올 만한 아이디어**: Tracr-Injection 의 "층별 증류(컴파일된 망의 내부 상태를 학생에게 맞추게 함)", ALTA 의 "기호 해석기 대 가중치 결과 자동 대조 + 실행 흔적(trace)으로 학습 지도", Transformer VM 의 "층 배치를 정수계획(MILP)으로 푸는 것", PSyKI 의 "KBANN 식 규칙 주입 후 미세조정" 을 비교 기준선으로.

확인 방법: GitHub API(별 수, 마지막 push, 라이선스, archived 여부) + README 원문 + 저장소 페이지 열람. 2026-12-05 기준. "마지막 커밋" 은 API 로 확인한 것만 날짜를 적었고, 나머지는 "push 날짜" 로 표기.

## 표 1. 가장 관련 큼 (프로그램 -> 학습 없는 가중치)
| 이름 | 링크 | 하는 일 한 줄 | 우리와 같은 점 | 다른 점 | 최근 활동 | 확인 여부 |
|---|---|---|---|---|---|---|
| Handwired | https://github.com/chenglou/handwired | 평범한 JS 코드(if/반복/상태)를 합산 + ReGLU 만으로 된 망으로 바꿈. 학습 없음, 정확, 미분 가능 | 학습 없이 정확한 가중치, 가중치 풀어서 학습, 얼린 프로그램을 일반 망에 붙여 끝까지 같이 학습, 모든 값이 float32 에서 정확한 정수/비트 | 입력이 JS 소스(블록 화면 없음), 부품 라이브러리·포트 규격 변환·기억 칸 개념 설명 없음, Python 쪽 비트 일치 언급 없음 | 별 약 2.2k, MIT, 마지막 커밋 2026-11-17 | 확인함 (API + README + 페이지) |
| shiki-net | https://github.com/mondaychen/shiki-net | shiki 의 JS 토크나이저를 Handwired 방식 망으로 컴파일해 GPU 에서 돌림 | 컴파일러가 문법/테마에서 가중치를 씀, 원본과 결과 완전 일치를 파일 단위로 검증 | 하나의 고정 응용(구문 강조), 도구가 아니라 데모 | 별 4, 라이선스 없음, 마지막 커밋 2026-10-16 | 확인함 (API + README) |
| Tracr | https://github.com/google-deepmind/tracr | RASP 프로그램을 트랜스포머 가중치로 컴파일(해석 가능성 연구용) | 학습 없이 같은 동작의 가중치, 프로그램 -> 가중치 컴파일러, 컴파일된 망을 다른 망으로 증류하는 연구가 이미 있음 | 입력이 RASP(글 형태), 트랜스포머 전용(JAX/Haiku), 블록 화면·기억 칸·부품 라이브러리 없음, 비트 일치 보증 말 없음 | 별 574, Apache-2.0, 2025-04-10 보관(archived), 마지막 push 2024-02-05 | 확인함 (API + 페이지) |
| ALTA | https://github.com/google-deepmind/alta | ALTA 언어 + 기호 해석기 + 트랜스포머 가중치 컴파일러(반복·Universal Transformer 포함) | 해석기 결과와 컴파일된 가중치 결과가 수치 오차 안에서 같다는 보증이 설계 핵심(우리의 JS/Python 일치와 닮음), 실행 흔적으로 MLP 지도학습 도구 포함 | 트랜스포머 전용, 블록 화면·부품 라이브러리 없음 | 별 36, Apache-2.0, 보관(archived), 마지막 커밋 2025-09-22 | 확인함 (API + README), 논문 요약은 검색 결과로만 |
| Transformer VM (Percepta) | https://github.com/Percepta-Core/transformer-vm | C 를 WebAssembly 로 바꿔, 계산으로 만든 가중치의 트랜스포머가 그 VM 을 정확히 실행. 층 배치를 MILP 로 풂 | 학습 없이 계산으로 만든 가중치, 그래프 평가기로 정답 대조, 비트/정수 정확성 | 목표가 "범용 컴퓨터 흉내", 규칙·논리 블록 도구가 아님, 블록 화면 없음 | 별 245, Apache-2.0, 마지막 커밋 2026-11-16 (API 상 archived 표시도 있음, 이유 미확인) | 확인함 (API + README) |
| transformer-oracle | https://github.com/gersh/transformer-oracle | 프로그램(RISC-V 계열)을 {-1,+1} 부호 표현의 트랜스포머 가중치로 만들어 Lean 증명 도구의 독립 검산기로 씀 | 학습 없는 가중치, 한 번 앞으로 계산 = CPU 한 사이클, 원본과 교차 검증 | 목적이 증명 검산, 소규모 개인 프로젝트 | 별 1, BSD-3-Clause, 마지막 커밋 2026-08-06 | 확인함 (API + README) |
| vm-in-transformer | https://github.com/NarendraPatwardhan/vm-in-transformer | "반복 트랜스포머가 프로그램 가능한 컴퓨터" 논문(Giannou 외, 2023) 식으로 12층 가중치를 손으로 구성해 VM 실행 | 학습 없이 구성된 가중치 | 개인 구현, 응용 틀 없음 | 별 5, 라이선스 없음, 마지막 push 2026-03-16 | 확인함 (API + README) |
| ai-compile / Strata | https://github.com/mikuteto-dev/ai-compile | 가중치 공간 프로그래밍용 고급 언어와 컴파일러 기반(자료상 형식 이론·언어 명세) | "프로그램 -> 가중치" 라는 방향 | 이미 학습된 대형 모델의 가중치 편집이 중심으로 보임(README 일부만 읽음), 실제 동작 여부 미검증, 신생 | 별 0, GPL-3.0, 마지막 커밋 2026-11-18 | 부분 확인 (README 앞부분만) |

## 표 2. 같은 방향의 이웃 (RASP 쪽, 규칙 주입 쪽, 논리 게이트 쪽)
| 이름 | 링크 | 하는 일 한 줄 | 우리와 같은 점 | 다른 점 | 최근 활동 | 확인 여부 |
|---|---|---|---|---|---|---|
| RASP 해석기 | https://github.com/tech-srl/RASP | 논문 "Thinking Like Transformers" 의 RASP 언어 해석기 | Tracr 의 입력 언어 | 가중치 컴파일 없음(해석기) | 별 346, MIT, 마지막 push 2024-09-16 | 확인함 (API) |
| yashbonde/rasp | https://github.com/yashbonde/rasp | RASP 구현 + 신경 함수로 만들기 시도(README 에 WIP 표시) | RASP -> 신경망 방향 | 미완성 느낌, 응용 없음 | 별 66, MIT, 마지막 커밋 2025-11-01 | 확인함 (API + README) |
| Tracr-Injection | https://github.com/tvergara/tracr-injection | Tracr 로 컴파일한 망의 내부 상태를 사전학습 언어모델에 층별 증류로 주입 | **"컴파일한 망을 선생으로 학생이 따라배움"** 과 똑같은 구도 | 학생이 큰 언어모델, 코드는 연구용 | 별 5, 라이선스 없음, push 2025-06-26. 논문 ACL Findings 2025 | 확인함 (API + README), 논문 내용은 검색 결과로만 |
| Learning Transformer Programs | https://github.com/princeton-nlp/TransformerPrograms | 반대 방향: 학습한 트랜스포머를 읽을 수 있는 Python 프로그램으로 변환 | 망 <-> 프로그램 대응 | 학습 -> 프로그램 (우리는 프로그램 -> 망) | 별 167, 라이선스 없음, 마지막 커밋 2024-05-21 | 확인함 (API + README) |
| decompiling_transformers | https://github.com/lacoco-lab/decompiling_transformers | 학습된 트랜스포머를 RASP 로 되돌리기(반대 방향) | 같은 언어 가족 | 반대 방향 | 별 17, 라이선스 없음, push 2026-05-25 | 확인함 (API + README) |
| inverse-tracr | https://github.com/William-Baker/inverse-tracr | 트랜스포머 -> RASP 변환(석사 논문) | 반대 방향 | 학생 프로젝트 | 별 0, MIT, push 2023-11-13 | 확인함 (검색 API) |
| InterpBench | https://github.com/FlyingPumba/interpbench | 정답 회로를 아는 트랜스포머 모음(Tracr 로 만든 것을 학습으로 다시 만든 것 포함)으로 해석 도구 시험 | 회로가 알려진 망을 시험 재료로 | 목적이 해석 도구 평가 | 별 19, MIT, push 2024-12-15 | 확인함 (검색 API), README 미열람 |
| PSyKI | https://github.com/psykei/psyki-python | 기호 규칙(Prolog 식)을 신경망에 주입하는 파이썬 플랫폼. KBANN(규칙 -> 망 구조·가중치) 등 포함 | 규칙을 망으로 넣고 미세조정하는 고전 방식(KBANN) 의 구현 | 규칙 -> 기존 망에 주입이 중심, 정확한 동작 보증·블록 화면 없음 | 별 15, Apache-2.0, 마지막 push 2026-11-30 | 확인함 (API + README 앞부분), KBANN 포함 여부는 PyPI 설명으로 확인 |
| Logic Tensor Networks | https://github.com/logictensornetworks/logictensornetworks | 논리식을 미분 가능한 손실로 바꿔 데이터 + 지식으로 학습 | 논리 -> 미분 가능한 형태 | 가중치를 만드는 게 아니라 학습 제약으로 씀 | 별 377, MIT, push 2026-12-04 | 확인함 (API) |
| Scallop | https://github.com/scallop-lang/scallop | 신경-기호 프로그래밍 언어(미분 가능한 논리 추론) | 기호 프로그램 + 신경망 연결 | 가중치 컴파일이 아니라 기호 추론 엔진 | 별 530, MIT, push 2026-06-26 | 확인함 (API) |
| difflogic | https://github.com/Felix-Petersen/difflogic | 미분 가능한 논리 게이트 망 학습 라이브러리(학습 후 순수 논리 게이트로 굳힘) | 논리 게이트가 부품, 게이트 망과 신경망 사이 변환 | 학습으로 게이트를 고름(프로그램에서 만드는 게 아님) | 별 828, MIT, 마지막 push 2024-03-19 | 확인함 (API) |
| Nengo | https://github.com/nengo/nengo | 기능(함수)을 지정하면 뉴런 집단 가중치를 풀어 만드는 뇌 모델 라이브러리(신경공학 프레임워크) | 원하는 동작에서 학습 없이 가중치를 계산, 모듈을 이어붙이는 구조, 시각화 도구(nengo-gui 별 124) 가 따로 있음 | 스파이킹 뉴런·뇌 모델이 중심, 비트 정확성 아님 | 별 961, 라이선스 표기 NOASSERTION, push 2026-08-02 | 확인함 (API), 내용은 설명문 수준만 |
| block-ml | https://github.com/supreme-gg-gg/block-ml | 끌어놓기 블록으로 Keras 신경망 학습 노트북을 만드는 웹 프로토타입 | 블록 화면으로 망을 짬 | 블록이 "층 배치" 이고 규칙·논리 컴파일이 아님 | 별 2, MIT, 날짜 미확인 | 확인함 (페이지), 날짜 못 봄 |

## 못 찾은 것 (지어내지 않음)
- 블록(Blockly 류) 화면으로 규칙·논리를 짜서 정확한 신경망 가중치로 컴파일하는 도구: **못 찾음.** Blockly 계열은 층 배치형(block-ml 정도)뿐이었고 별 수도 미미함.
- KBANN 의 단독 공개 구현 저장소: **못 찾음** (PSyKI 안에 포함된 것으로만 확인, 검색 설명문 기준).
- ALTA 를 PyTorch 로 옮긴 저장소, Tracr 의 PyTorch 정식 판: **못 찾음** (Tracr-Injection 은 Tracr 로 컴파일하고 PyTorch 로 불러오는 도우미를 가짐).
- "부품 라이브러리 + 포트 규격 자동 변환 + 이음 어댑터" 에 해당하는 것: **못 찾음.**
- 깃허브 API 한도 때문에 Looped-Transformer 계열 개별 저장소 상세는 안 열었음(논문 "Looped Transformers as Programmable Computers" 만 vm-in-transformer README 로 확인).

## 우리가 가져올 만한 것 (제안, 아직 안 해봄)
1. **층별 증류 (Tracr-Injection)**: 우리 컴파일 망의 중간 값(기억 칸 포함)을 학생 망의 중간 층에 맞추게 하는 보조 손실. 출력만 따라하기보다 내부 변수가 학생 안에 해석 가능하게 생긴다고 보고됨. 효과는 우리 환경에서 재봐야 함.
2. **해석기 대 가중치 자동 대조 (ALTA)**: 기호 해석기와 컴파일된 가중치를 같은 입력으로 돌려 비교하는 시험 틀. 우리의 JS/Python 비트 일치 시험과 같은 정신이라 설계 비교용.
3. **얼린 프로그램 + 일반 망 끝까지 학습 (Handwired)**: 우리가 하려는 "이음 어댑터 / RL 출발점" 과 겹침. 그쪽 데모(nanoGPT 에 얼린 프로그램 붙이기)를 돌려 비교하면 좋음. 이미 규약 메모리에 "Handwired 원본은 대조용" 으로 적혀 있음.
4. **층 배치 풀이 (Transformer VM)**: 연산 순서·층 수를 MILP 로 최적화하는 방식. 우리 블록이 길어질 때 깊이를 줄이는 데 참고.
5. **KBANN 식 기준선 (PSyKI)**: "규칙을 학습 없이 정확하게 컴파일" 이 "규칙을 대략 주입 후 미세조정" 보다 낫다는 비교표를 만들 때 상대 측으로 사용.
