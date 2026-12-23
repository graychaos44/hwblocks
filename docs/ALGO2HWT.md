# 알고리즘 카드 -> .hwt 자동 변환 (algo2hwt, 2026-12-11)

모델이 손으로 못 채우는 상자 고르기 같은 알고리즘을, 알고리즘툴(algo-fusion) 카드(priority 함수)에서 회로로 자동으로 바꿔 라이브러리에 올립니다. 손으로 옮기는 것이 아니라 변환기 `tools/algo2hwt.py` 가 파이썬 소스(AST)를 읽어 만듭니다.

## 쓰는 법

```bash
python3 tools/algo2hwt.py --card funsearch_or --out examples/algo/funsearch_or.hwt --lib   # 카드 키(AF_ROOT 의 cards.py) -> .hwt + 1000경우 대조 + library/algo/ 등록
python3 tools/algo2hwt.py --src my.py --func my_priority --K 8 --cap 150                   # 내 파이썬 함수 priority(item, bins) -> .hwt
python3 tools/algo2hwt.py --all --lib --json docs/ALGO2HWT_RESULT_1211.json                # 6장 전부
python3 tools/algo2hwt.py --mix-select funsearch_or,eoh_paper                              # 골라쓰기(select) 부품 + 상자 수 대조
node tools/hw.js lib 보기 funsearch_or --표                                                 # 모델이 찾는 곳: 포트·쓰는 법·일치율
```

환경: `AF_ROOT`(알고리즘툴 폴더, 읽기만. 없으면 신경망툴 옆 `algo-fusion`, 그다음 `~/algo-fusion`), 파이썬은 numpy 있는 것. 모델이 쓸 때는 `사용 funsearch_or` 후 `호출(funsearch_or, 물건, 상자0, ..., 상자7)` = 고른 상자 번호(0..7, 막힌 상자는 -1, 앞 번호 우선).

## 무엇을 옮기나

- 입력 = 물건 1칸 + 상자 K칸(안 들어가는 상자 -1), 출력 = 고른 상자 번호. 점수가 가장 큰 상자(같으면 앞 번호)를 토너먼트로 고릅니다. 들어가는 상자만 이은 목록 기준(파이썬 카드가 `bins[valid]` 를 받는 것과 같음)이라 `len`, `arange`, 이웃 차이(`score[1:] -= score[:-1]`), `max(bins)` 도 그 목록 기준으로 옮깁니다.
- 정확: 더하기·빼기·상수 곱·최소·최대·절댓값·비교·`np.where`·계단(`np.searchsorted`)·상수 표 읽기·같은 바탕값의 함수(정수 칸 전수 표)·`max/min/sum/len`.
- 근사(머리 주석에 "근사:" 로 적힘): exp·sqrt·log 등(정수 전수 표 또는 값 범위 격자 표), 변수끼리 나누기(역수 표 x 곱), 변수 지수, `percentile`/`median`(정렬망 + 개수별 보간 칸).
- 못 옮기는 것은 `줄 N: 식 - 이유` 오류로 멈춥니다(예: `np.argsort`, 조각 읽기, `int()`).
- 생성할 때마다 무작위 1000경우(시드 1211)에서 파이썬 카드 결정과 회로 결정이 같은지 세어 .hwt 머리 주석과 결과 json 에 적습니다. 정확 변환은 1000/1000 이어야 통과.

## 6장 결과 (상자 8칸, 용량 150, 무작위 1000경우)

| 카드 | 변환 | 부품 수 | 층 | 일치 | 근사한 것 |
|---|---|---:|---:|---:|---|
| first_fit | 정확 | 86 | 28 | 1000/1000 | - |
| best_fit | 정확 | 86 | 60 | 1000/1000 | - |
| funsearch_or | 정확 | 1286 | 60 | 1000/1000 | - |
| funsearch_weibull | 근사 | 5501 | 95 | 1000/1000 | 거듭제곱, 변수 나누기 |
| eoh_paper | 근사 | 3815 | 68 | 1000/1000 | exp, sqrt, 변수 나누기 |
| eoh_code | 근사 | 17381 | 132 | 855/1000 | exp, log1p, percentile, median, 변수 나누기(격자 표) |

eoh_code 는 값 범위 격자 표(칸 256, 스칼라 2048)가 겹겹이 쌓여 어긋납니다(이 카드는 상자 수 대조에 쓰지 말 것). 라이브러리 시험 쌍(`library/algo/<카드>.test.json`, 300쌍)의 기준값은 정확·완전일치 카드는 파이썬 카드 결정, eoh_code 는 회로의 현재 결정(회귀 방지)입니다. 기준 규칙 `tools/algo_rules.js` 는 시험 파일 값을 찾아 `check_library.js` 와 맞춥니다.

## 섞기: 골라쓰기(select) 부품

`examples/algo/mix_select_funsearch_or_eoh_paper.hwt`: 처음 20개 물건 평균 > 용량별 중앙값이면 hi, 아니면 lo 칸의 카드(알고리즘툴 `SelectPolicy` 와 같은 규칙, 표 값은 `results/ledger_1210.tsv` 의 합격 행에서 읽음). 기억 칸 3개(물건 수·합·지금 쓰는 카드). 입력 `first`(문제 첫 물건이면 1)·`cap`·`item`·`b0..b7`.

| 문제 | 용량 | 물건 | 하한 | 파이썬 select | 회로 select | funsearch_or | eoh_paper | 한 걸음 일치 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| OR u120_00 | 150 | 120 | 48 | 51 | 51 | 51 | 57 | 112/112 |
| OR u250_00 | 150 | 250 | 99 | 101 | 101 | 101 | 107 | 221/221 |
| Weibull c100 | 100 | 250 | 101 | 107 | 107 | 105 | 108 | 100/100 |

후보 상자가 8개를 넘는 걸음(각 8, 29, 150걸음)은 파이썬 카드가 대신 고릅니다. 결과 `docs/ALGO2HWT_MIX_1211.json`. 한계: 용량이 표에 없으면 기본 카드, 용량 150 초과는 부모 카드 포트 밖, 부모는 2개만.
