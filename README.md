<div align="center">

# 🧱 hwblocks

**블록을 조립해 신경망 가중치(`.hwc`)로 컴파일하는 게임용 매크로식 오토봇 · 회로 제작 도구**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Status: Hobby Project](https://img.shields.io/badge/Status-Hobby%20Project%20%28Slow%20Updates%29-orange.svg)](#프로젝트-안내)
[![Built with AI](https://img.shields.io/badge/Built%20with-AI%20Agents-8A2BE2.svg)](#프로젝트-안내)
[![Stack](https://img.shields.io/badge/Stack-Web%20%2F%20WASM%20%2F%20Rust%20%2F%20Python-2ea44f.svg)](#파일-구조)


[![Live Editor](https://img.shields.io/badge/Live%20Demo-웹%20블록%20편집기-ff69b4.svg)](https://graychaos44.github.io/hwblocks/web/) [![Live Calculator](https://img.shields.io/badge/Live%20Demo-게임%20반자동%20계산기-00b894.svg)](https://graychaos44.github.io/hwblocks/experiments/game_calculator/demo.html)

**설치 없이 바로 해보기**: [웹 블록 편집기 열기](https://graychaos44.github.io/hwblocks/web/) · [게임 반자동 계산기 열기](https://graychaos44.github.io/hwblocks/experiments/game_calculator/demo.html)

</div>

---

## 프로젝트 안내

> **취미 프로젝트 & AI 개발 중 안내**
>
> - 이 저장소는 **게임용 매크로식 오토봇과 결정론적 판단 회로를 신경망 형태로 조립해 보는 개인 취미 프로젝트**입니다.
> - **AI 에이전트들과 함께 실험·개발을 진행 중**이며, 취미로 틈틈이 만지다 보니 **업데이트가 느리거나 불규칙할 수 있습니다.**
> - 완벽한 상용 완성품보다는 *"학습(경사하강법) 없이 규칙·판단·반사 로직을 직접 신경망 레이어로 컴파일하면 어디까지 될까?"* 를 탐구하는 오픈 실험실로 가볍게 봐주세요!

### 무엇을 하는 도구인가요?

보통 게임 오토봇은 `if/else` 매크로 스크립트로 짜거나, 강화학습 블랙박스 신경망으로 학습시킵니다.
**`hwblocks`**는 그 중간을 노립니다.

1. **블록 / 텍스트 회로(`.hwt`)로 규칙 조립**: 스크래치 스타일의 웹 블록 편집기(`web/index.html`)나 텍스트 회로 문법으로 조건·비교·타이머·표읽기·반사 판단 로직을 레고처럼 조립합니다.
2. **학습 없이 신경망 가중치로 직접 컴파일**: 조립한 규칙이 곧바로 **층별 희소 행렬 신경망(Handwired 스타일)**으로 컴파일됩니다. 입력과 기억 칸을 읽고 `f32` 행렬 연산만으로 매 틱 출력과 다음 상태를 계산합니다.
3. **100% 투명한 검증과 비트 대조**: 블랙박스 모델과 달리 어느 층의 어떤 회로가 판단을 내렸는지 끝까지 추적·디버깅할 수 있으며, Rust/WASM/JS/Python 기준 구현과 비트 단위로 대조 검증합니다.

```text
[블록 편집기 / .hwt 회로] ──▶ [hwblocks 컴파일러 (JS / Rust / WASM)] ──▶ [희소 신경망 (.hwc / JSON)]
                                                                                   │
[게임 화면 관측 / 상태 입력] ──────────────────▶ [매 틱 f32 순전파 실행] ──────────┘
                                                         │
                                                         ▼
                                         [결정론적 행동 출력 / 다음 기억 갱신]
```

### 주요 특징

- **제로 학습(Zero-Training) 결정론적 회로**: 정확한 규칙과 반사 로직을 만드는 데 GPU 학습이나 외부 패키지 설치가 필요 없습니다.
- **서버 없이 브라우저에서 바로 실행**: `web/index.html`을 열기만 하면 블록 조립 → 층·가중치 수 확인 → 1틱/N틱 시뮬레이션까지 즉시 실행됩니다.
- **게임용 반자동 계산기 & 오토봇 템플릿**: 탄약·쿨타임·타격 수 계산기(`experiments/game_calculator/demo.html`), 장르별 템플릿(`templates/`), 세계 모델 + 반사 회로 결합 예제(`examples/`)를 포함합니다.
- **깔끔한 라이선스 & 에셋 분리**: [MIT License](LICENSE)를 따르며, 참고한 Handwired 라이선스는 [LICENSE-HANDWIRED](LICENSE-HANDWIRED)에 보존했습니다. 제3자 게임 ROM·이미지·사운드 에셋은 일체 포함하지 않습니다.

규격 상세는 [docs/SPEC.md](docs/SPEC.md)에서 확인할 수 있습니다.

---

## 빠른 시작

- [블록 편집기](web/index.html)에서 회로를 만들고 [사용 설명서](docs/MANUAL.md)에서 입력과 출력을 확인할 수 있습니다.
- [반자동 계산기 예제](experiments/game_calculator/demo.html)는 인터넷 연결 없이 실행됩니다. 관측을 바꾸면 필요한 타격 수, 탄약 부족량, 수집량, 남은 대기 시간과 다음 행동 제안이 달라집니다. [연결하고 검사하는 방법](experiments/game_calculator/ASSIST.md)
- [최소 소요 시간 계산](docs/CALC.md)과 [회로 연결 규칙](docs/ROUTER_WIRING.md)을 별도로 확인할 수 있습니다. [로컬 검사 순서](docs/QUICK_CHECK.md)에는 테스트에 필요한 파일을 준비하는 방법이 있습니다.

## 여는 법

`web/index.html`을 브라우저에서 파일로 여세요. 서버가 필요 없습니다. Blockly 10.4.3의 `blockly_compressed.js`, `blocks_compressed.js`, `msg/ko.js`를 unpkg에서 불러오므로 처음 열 때 인터넷 연결이 필요합니다. Blockly의 미디어 경로도 같은 판을 사용합니다.

인터넷 없이 편집하려면 미리 받은 Blockly 10.4.3 배포 폴더(`package.json`, 스크립트, `msg/ko.js`, `media/` 포함)를 준비합니다. 저장소 맨 위에서 `node tools/prepare_offline.js /경로/blockly`를 실행한 뒤 `out/offline/index.html`을 여세요. 편집기나 부품을 갱신하면 사본을 다시 만드세요. 글 회로는 Blockly 없이 `node tools/hw.js run examples/hwt/toggle.hwt`로 실행할 수 있습니다.

**처음이신가요?** [블록 조립 입문서](docs/FIRST_STEPS.md)에서 숫자 칸과 조건 칸의 차이를 살펴보세요. [그림으로 배우는 예제 5개](https://graychaos44.github.io/hwblocks/web/?v=learn1&guide=1)는 편집기에서 직접 열거나 JSON으로 받을 수 있습니다.

처음에는 빈 작업판이 열립니다. **예제 → 반복으로 점수 더하기**를 열고 초록 깃발을 누르면 2를 세 번 더한 결과 6을 볼 수 있습니다. **편집으로** 돌아가서 반복 횟수를 5로 바꾸면 다음 실행 결과는 10입니다. **회로 부품**에서 기존 편집기의 입출력·계산·기억 블록을 사용할 수 있습니다. [조립과 실행 방법](docs/MANUAL.md)을 참고하세요.

입력 칸과 기억 칸의 "정수" 체크칸을 켜면 정수만 허용하고 JSON에 `"grid": 1`을 저장합니다. 최소와 최대도 함께 선언하면 범위와 격자를 증명한 비교를 짧은 망으로 만듭니다. 소수를 쓰려면 체크를 끄세요.

## 허용 폭 e (근사 비교)

판단 블록에서 `>`, `>=`, `==`을 고를 때 "허용 폭 e" 칸에 양수를 넣으면 그 비교는 근사가 됩니다. 두 값의 차가 e만큼 떨어져 있으면 정확히 답하고, 그 안의 "애매 구간"에서는 정확한 답과 다를 수 있습니다. 칸을 비워 두면 지금처럼 정확합니다. 망 통계의 "근사 비교" 수는 허용 폭을 쓴 비교 개수입니다. 쓰는 법과 애매 구간은 [MANUAL](docs/MANUAL.md)의 "허용 폭" 절에 있습니다. 근사 판 예제는 `examples/duel_approx.json`(허용 폭 1e-6)입니다.

저장은 회로 JSON 내려받기, 불러오기는 JSON 파일 올리기입니다. 예제는 파일 접근 제한을 피하도록 페이지에도 포함되어 있습니다. 사용법과 JSON 약속은 [docs/MANUAL.md](docs/MANUAL.md)를 보세요.

## 파일 구조

| 경로 | 내용 |
|---|---|
| `web/index.html` | 서버 없이 여는 세 칸 화면과 내장 예제 |
| `web/blocks.js` | 한국어 블록 정의와 회로 JSON 변환 |
| `web/hwcore.js` | Blockly에 의존하지 않는 UMD 컴파일러와 틱 실행기 |
| `examples/*.json` | 40틱 입력열이 포함된 예제. 토글, 카운터, 표읽기, 듀얼 3종(duel 정확, duel_env 격자 선언, duel_approx 허용 폭 1e-6)과 격자 없는 counter_full 대조본, 사목 한 수 이기기 막기(connect4, 판 42칸) |
| `tools/make_connect4.js` | 사목 회로 생성기. `examples/connect4.json`과 페이지 예제를 만든다 |
| `tools/connect4_check.py` | 사목 망과 원본 connect_four_env 의 한 수 이기기·막기 규칙을 대조한다 |
| `tools/run_node.js` | Node 틱 결과와 16진 f32 비트 출력 |
| `tools/hw.js` | 터미널 도구(lib, check, review, run, export, verify, convert, crosscheck, build). `tools/hwt.js`(.hwt 읽고 쓰기), `tools/hw_lib.js`, `tools/hw_review.js` 가 같이 씁니다 |
| `docs/HWT.md` | 글로 쓰는 회로(.hwt) 문법 정본과 블록 22종 대응표 |
| `tools/hw_cli_check.js` | 터미널 도구 시험. 결과 `docs/HW_CLI_RESULT.md` |
| `py/hwblocks_load.py` | Handwired 회로 재구성, 기준평가 비트 대조, .hwc 내보내기 |
| `templates/<장르>/`, `py/hwblocks_template.py` | 게임별 화면 읽기와 장르 공통 판단, 학습 칸을 묶은 템플릿 |
| `tools/check_all.sh` | 예제와 경계 시험, 부품 목록 및 비트 대조 |
| `tools/edge_test.js` | 짧은 비교와 원래 긴 사슬의 경계 비트 대조 |
| `tools/bench.js` | 수정 전후 10만 틱 측정 |
| `docs/OPT_RESULT.md` | 망 크기, 속도, 검증 결과 |
| `docs/CHECK_RESULT.md` | 실제 실행 결과 |
| `docs/DUEL_CHECK.md` | 듀얼 변형 5종과 손 옮김 망의 규칙 대조 |
| `docs/DUEL_SHORT.md` | 듀얼 망 줄이기 결과 표와 duel_env 설명 |
| `out/` | 대조 JSON, 로그, .hwc 출력물. Git 제외 |
| `LICENSE-HANDWIRED` | 참고한 Handwired의 MIT 라이선스 전문 |

## 대조 방법

이 작업 환경에는 시스템 Node 22와 `python3`을 사용합니다. 기준 구현 `handwired_core.py`와 원본 규칙은 저장소 안 사본(`py/`, `reference/rules/`)을 씁니다. 원본과 같은지는 `tools/core_copy_check.py`가 봅니다.

```bash
cd <저장소>
OMP_NUM_THREADS=2 tools/check_all.sh
```

예제마다 Node로 실행한 뒤, 같은 JSON을 Python의 `회로`와 `칸표`로 다시 만듭니다. 매 틱 `기준평가`를 호출하고 현재 칸, 다음 칸, 출력의 IEEE 754 f32 비트를 모두 비교합니다. `어긋남 0`일 때만 `회로내보내기`로 `out/이름.hwc`를 만듭니다. 실패 시 스크립트는 0이 아닌 종료 코드를 반환하며 원인을 결과 문서에 남깁니다. `.hwc`는 칸 정책 3과 다음값 wire를 포함하므로 PC와 폰 C 실행기의 닫힌 고리에 사용할 수 있습니다.

한 예제만 실행하려면:

```bash
OMP_NUM_THREADS=2 node tools/run_node.js examples/toggle.json > /tmp/toggle.node.json
OMP_NUM_THREADS=2 python3 py/hwblocks_load.py \
  examples/toggle.json /tmp/toggle.node.json --export /tmp/toggle.hwc
```

`hwcore.js`는 Node에서 `require('./web/hwcore.js')`, 브라우저에서 `HWCore`로 사용할 수 있습니다. `compile(json)`, `statistics(program)`, `createRunner(program).step(input)`, `hex(value)`가 공개 함수입니다. 반복 계산에는 `runner.advance(input)`을 쓰면 틱마다 배열이나 결과 객체를 만들지 않습니다. 출력은 `runner.values[program.outputs[i].wire]`로 읽으며 이 버퍼는 다음 틱에 덮어씁니다. `step(input, result)`에 기존 결과 객체를 넘겨 재사용할 수도 있습니다.

속도 측정은 설치 없이 실행합니다. 기준선은 현재 HEAD의 파일이며 같은 입력열로 비교합니다.

```bash
git show HEAD:web/hwcore.js > out/hwcore_before.cjs
OMP_NUM_THREADS=2 node tools/bench.js > out/bench.json
```

`step`의 결과 객체를 만드는 시간도 포함한 수정 전후 수치와, 결과 버퍼를 직접 읽는 `advance` 수치를 따로 기록합니다.

## 새로 받은 뒤 검사 돌리기

`git clone` 한 저장소에는 `out/`과 `connections/frozen/*.npz`가 없습니다(git 에 올리지 않는 파일). 아래 순서로 한 번 준비한 뒤 검사합니다.

```bash
bash tools/bootstrap_out.sh     # 준비: 원본 sha256 대조, 사목·듀얼 상태, 얼린 연결망 데이터, 사목 블록판 회로
bash tools/check_all.sh         # 전체 검사 (결과: docs/CHECK_RESULT.md)
```

`bootstrap_out.sh`는 이미 있는 파일은 건너뛰고 `--force`면 다시 만듭니다. torch 가 없으면 듀얼 상태와 얼린 연결망 데이터를 건너뛰었다고 표시하고 끝 코드 3 으로 끝납니다(조용히 통과하지 않습니다). `reference/classic`은 git 에 들어 있고 sha256 이 다르면 실패합니다.

**12월 18일 변경** · 이제 `bootstrap_out.sh`는 torch가 없어도 numpy로 듀얼 상태를 만듭니다. 얼린 연결망 자료를 만들 수 없으면 그 항목을 표시하고 종료 코드 3을 냅니다.

환경변수(정하는 곳은 `tools/hw_env.sh`, node 는 `tools/hw_env.js`, 파이썬은 `tools/hw_env.py`):

| 변수 | 뜻 | 안 정하면 |
|---|---|---|
| `HW_PYTHON` | 검사에 쓸 파이썬 실행 파일(torch, numpy 필요) | `python3`이 있으면 그것, 없으면 PATH 의 `python3` |
| `HW_CHROME` | 화면 자동 시험(`tools/ui_test.js`)에 쓸 크롬 | 플레이라이트 헤드리스 셸(리눅스·맥) > 설치된 크롬 순으로 찾음 |
| `HW_PIN_CMD` | 계산을 코어에 묶는 앞붙이 명령. 빈값 또는 `none`이면 아무것도 안 붙임 | 리눅스이고 `taskset -c 8-23`이 되면 그것, 아니면 안 붙임 |

예: `HW_PYTHON=$HOME/venv/bin/python HW_PIN_CMD=none bash tools/check_all.sh`. 파이썬을 못 돌리면 `check_library.js`, `check_adapters.js`는 한 줄로 이유를 말하고 0 이 아닌 코드로 끝납니다.
12-06 부터 검사는 `<내부 저장소>` 없이 돕니다. 기준 구현은 `py/handwired_core.py`, 원본 규칙(사목·듀얼 환경, 듀얼 정답 규칙, 듀얼 손배선 망)은 `reference/rules/`에 사본이 있고, 원본이 있는 기기에서는 `tools/core_copy_check.py`가 바이트·가중치로 대조해 다르면 경고합니다. 듀얼 검사와 학습 연결은 torch 가 필요합니다. 그 폴더가 없는 기계에서는 이 검사들이 돌지 않습니다.
Rust 시험(`cargo test`의 `malformed.rs`)은 `out/*.hwc`와 `out/rust_bad/`가 필요하며, 없으면 먼저 돌릴 명령을 메시지로 알려 줍니다.

**학습 검사만 실행하기** · 위의 토치 필요 안내에서 듀얼과 저장 가중치 검사는 이제 제외됩니다.
Node.js와 numpy가 있으면 새 사본에서 바로 `HW_PYTHON=python3 bash tools/check_all.sh --train-only`를 실행하세요.
합성 자료 학습, 듀얼, 학습 연결 90건과 재정렬 108건을 검사합니다. torch가 있으면 기존 계산을 쓰고, 없으면 `py/hwblocks_train.py`의 넘파이 계산을 씁니다.
새 연결을 훈련하거나 장치 대조를 포함한 전체 검사를 실행하려면 torch가 필요합니다.

러스트 손상 파일 시험만 준비할 때는 아래 명령으로 빠진 예제를 만들 수 있습니다. 파이썬과 바이트를 대조하는 시험에는 파이썬이 내보낸 원본을 사용하세요.

```bash
cargo build --offline -j 4 --bin hwrun --manifest-path rust/hwcore/Cargo.toml
mkdir -p out
for n in toggle table counter_full duel_env; do
    test -s "out/$n.hwc" || rust/hwcore/target/debug/hwrun --circuit "examples/$n.json" --export "out/$n.hwc" > /dev/null
done
python3 tools/make_rust_bad.py
cargo test --offline -j 4 --manifest-path rust/hwcore/Cargo.toml --test malformed
```

## 터미널에서 쓰기

웹 편집기 없이 터미널만으로 회로를 만들고 검사하고 돌리고 내보낼 수 있습니다. 회로를 글(`.hwt`)로 쓰고, `tools/hw.js` 가 편집기와 같은 컴파일러(`compileState`)로 컴파일합니다. 문법은 [docs/HWT.md](docs/HWT.md), 시험 결과는 [docs/HW_CLI_RESULT.md](docs/HW_CLI_RESULT.md) 입니다.

```bash
node tools/hw.js lib 목록 --표                                  # 1. 쓸 라이브러리 부품 찾기 (lib 보기 <id> 로 포트와 쓰는 법)
cat > my.hwt <<'EOF'                                            # 2. .hwt 쓰기 (예: examples/hwt/toggle.hwt)
정하기 누름 = 입력(누름, 정수=참)
정하기 켜짐 = 기억(켜짐, 최소=0, 최대=1, 정수=참)
기억(켜짐, 최소=0, 최대=1, 정수=참, 다음=고르기(누름, 아니다(켜짐), 켜짐))
출력 결과 = 켜짐
EOF
node tools/hw.js check my.hwt --표                              # 3. 컴파일 오류와 망 통계(줄:칸 으로 알려 줌)
node tools/hw.js run my.hwt --inputs '[[1],[0],[1]]' --표       # 4. 틱별 출력과 기억 칸
node tools/hw.js export my.hwt -o out/my.hwc                    # 5. .hwc 내보내기(파이썬 기준 구현과 비트 대조)
```

입력 틱은 파일에 `틱 [1, 0] * 7` 처럼 되풀이 수를 붙여 줄여 쓸 수 있습니다.

예제: `examples/harness/mcp_harness.js`(MCP 대조 하네스 20줄), `examples/embed_lcg/`(호스트와 하네스가 같은 입력열을 만드는 공유 LCG, [EMBED.md](docs/EMBED.md)), `examples/line_table/gen_lines.js`(줄 표 생성기와 3x3 승자 회로). 모두 `node tools/upgrade_1210_check.js 5` 가 실행해 대조합니다.

같은 일을 하는 다른 형태의 비용 비교: `node tools/hw.js check a.hwt --compare b.circuit.json --표` (기본 꺼짐). 층·가중치·연산·부품 수를 나란히 놓고 차이와 비율(다른 쪽/기준)을 보여 줍니다. 쉼표로 여러 개를 줄 수 있고, 옵션이 없으면 출력은 예전과 같습니다.

`review`(정적 리뷰), `verify`(JS 와 러스트 hwrun 비트 대조), `convert`(.hwt 와 블록 JSON 상호 변환), `build`(check, review, run, verify, export 한 번에)도 있습니다. 기본 출력은 JSON 한 덩어리, `--표` 는 사람용 글이고 실패하면 0 이 아닌 종료 코드입니다. `node tools/hw.js help` 로 전체 명령을 봅니다.

### 러스트로 글 회로 실행하기

    cargo build --offline -j 4 --release --bin hwrun --manifest-path rust/hwcore/Cargo.toml
    rust/hwcore/target/release/hwrun --hwt examples/hwt/toggle.hwt --ticks 5 --export toggle.hwc

`hwrun --hwt`는 자바스크립트와 파이썬 없이 글 회로를 읽고 틱별 비트를 JSON으로 출력합니다. `--export`를 생략하면 파일을 쓰지 않습니다. [문법과 실행 옵션](docs/HWT.md)

컨테이너를 쓸 때는 먼저 저장소 맨 위에서 `REPO=$(pwd)`로 작업 경로를 정합니다.

- #3 cargo 없는 기기에서 `hwrun` 만들기: cargo 가 `~/.cargo/bin` 에만 있고 PATH 밖인 경우가 있습니다. 없으면 컨테이너로: `podman run --rm -v $REPO:/w:Z -w /w/rust/hwcore docker.io/library/rust:1 bash -c 'cargo build --release --bin hwrun'` (약 14초, 이슈 #3 실측).

## 출처

Handwired: Cheng Lou, MIT, 참고 커밋 `257856e`.
원본: <https://github.com/chenglou/handwired>.
Copyright (c) 2026 Cheng Lou. 라이선스 전문은 [LICENSE-HANDWIRED](LICENSE-HANDWIRED)에 보존했습니다.

층별 희소 망, 곱렐루, 비트반올림, 표읽기와 틱 상태 정책을 참고했습니다. 비교 기준은 읽기 전용 Python 판 `<내부 저장소>/scopelib/handwired_core.py`이며 C 계산 규칙은 `<내부 저장소>/phone_bench/handwired_1024/hw_run.c`를 따릅니다. 원본 자료와 학습 자료는 저장소에 복사하지 않습니다.

## 1차 다듬기

계산 메뉴에 최소, 최대, 절댓값, 자르기, 2의 거듭제곱 상수 나누기를 추가했습니다. 판단 메뉴에는 그리고, 또는, 아니다가 있으며 입력과 결과는 0/1입니다. 방향 입력은 이름, 칸 개수, 읽을 칸 번호를 정하는 원핫 묶음입니다. Python에서도 `원핫선언`을 적용하고 실행 중 정확히 하나만 1인지 확인합니다.

상단의 듀얼 규칙 버튼을 누르고 한 틱 또는 N틱을 실행하세요. 출력 행동은 0 전진, 2 공격, 3 막기, 4 대기입니다. 거리 0.25 이상이면 전진하고, 가까우면 상대 빈틈과 쿨다운을 먼저 보고 공격, 다음으로 상대 공격을 보고 막기, 나머지는 대기합니다. 자세한 따라하기는 [MANUAL](docs/MANUAL.md)에 있습니다.

```bash
OMP_NUM_THREADS=2 tools/check_all.sh
OMP_NUM_THREADS=2 node tools/edge_test.js
OMP_NUM_THREADS=2 tools/ui_test.sh
OMP_NUM_THREADS=2 python3 tools/duel_check.py
```

`ui_test.sh`는 지정된 화면 없는 크롬과 Node 22 내장 WebSocket을 사용하며 패키지를 설치하지 않습니다. 실패해도 결과를 `docs/UI_TEST.md`에 쓰고 종료 코드 1을 반환합니다. 이번 제한 환경에서는 크롬 프로세스 시작이 `Operation not permitted`로 막혀 화면 항목을 검증하지 못했습니다. Node/Python 대조 통과와 화면 시험 미실행을 구분해 [POLISH_RESULT](docs/POLISH_RESULT.md), [UI_TEST](docs/UI_TEST.md), [DUEL_CHECK](docs/DUEL_CHECK.md)에 기록했습니다.

## 이름, 반복, 내 블록으로 사목 편집하기

사목 버튼은 [examples/connect4_blocks.json](examples/connect4_blocks.json)의 52블록 작업공간을 엽니다. v6의 99블록을 라이브러리 정의와 부르기로 줄였습니다. 내부 규칙은 입력 묶음, 반복, 이름 공유와 내 블록으로 보존합니다. 회로 JSON을 불러올 때도 두 곳 이상에서 쓰는 부품에는 자동으로 이름을 붙여 같은 wire를 읽습니다. 편집기 한도는 10,000 그대로입니다.

`이름 x = 식`을 먼저 놓고 `x 꺼내기`를 여러 곳에 연결하세요. 반복은 양 끝을 포함하며 컴파일 때 펼쳐집니다. 이름의 번호 개수를 하나 또는 둘로 정하고 `r`, `c`, `r*7+c` 같은 정수 식을 넣으면 반복마다 다른 이름을 정할 수 있습니다. 내 블록은 매개를 쉼표로 적고 결과 식을 연결합니다. 여러 입력 그리고, 또는, 처음 참인 번호는 오른쪽 버튼으로 입력 수를 조절합니다. 번호 목록 블록은 반복되는 조건 목록을 짧게 적는 값 블록입니다.

사목 버튼을 누르고 첫 틱을 실행하면 이기는 열 3, 다음 틱은 막는 열 3입니다. `네 줄` 내 블록과 `이길 열` 반복을 열어 규칙을 따라가세요. `블록 작업공간 저장`으로 반복과 정의를 보존하며, 기존 회로 저장은 펼친 회로 JSON을 만듭니다. 불러오기는 두 형식을 받으며, 펼친 회로에는 편집기 한도가 적용됩니다. 사목을 계속 편집할 때는 블록 작업공간으로 저장하세요. 자세한 사용법은 [MANUAL](docs/MANUAL.md), 실제 대조와 한계는 [NAMES_LOOPS](docs/NAMES_LOOPS.md)에 있습니다.


## 라이브러리와 프리셋 (v18, 2026-12-05)

왼쪽 라이브러리 분류에서 검증된 내 블록을 끌어다 놓으면 정의도 한 번 들어옵니다. 논리와 비교 6, 셈 7, 상태와 기억 11, 판 놀이 10, 격투와 움직임 10, 모두 **44개** 부품이 있습니다(스크래치 대응 41개는 따로 아래 절). 미로 8x8과 사천성 4x5 회로 부품 2개는 따로 있습니다. v7의 14개에 v18에서 30개를 더했습니다. 전체 목록과 층·가중치·시험 쌍 수는 [LIBRARY.md](docs/LIBRARY.md) 에 있습니다. 상단의 프리셋은 판과 방향 입력 묶음, 듀얼 관측, 빈 시작 틀 8개를 만듭니다. 완성 예제 버튼은 별도로 유지합니다. 전체 목록과 층·가중치·시험 쌍 수는 [LIBRARY.md](docs/LIBRARY.md) 에 있고, 상태 부품 11개가 몇 틱 뒤에 값이 보이는지와 `항상 같은 조건` 경고가 걸리는 항은 [MANUAL.md](docs/MANUAL.md) "상태 부품 타이밍" 에 있습니다. 상단의 프리셋은 판과 방향 입력 묶음, 듀얼 관측, 빈 시작 틀 8개를 만듭니다. 완성 예제 버튼은 별도로 유지합니다.

포트는 참거짓, 정수 범위, 원핫, 번호, 실수 범위를 구별합니다. 정확한 변환만 자동으로 넣고 편집기 점선과 망 통계에 표시합니다. 자동 연결을 끌 수 있습니다. 범위 자르기가 기본이며 배율 변환은 목표 포트의 `map:true`로 명시합니다. 자르기가 들어가면 망 통계 `clippedConnections` 에 개수가 나오고 화면에 "주의: 범위 밖 값은 잘림" 이 뜹니다. 조용히 잘리는 것을 막으려면 `HWBlocks.strictRange = true` 로 두세요. 그러면 컴파일 오류가 납니다. 학습 연결은 없습니다.

**빠른 맞춤 연결(`fastAdapters`, 기본 꺼짐)**: 맞춤 연결을 더 얕고 작은 망으로 냅니다. 켜는 법은 `HWBlocks.fastAdapters = true`(또는 컴파일 옵션 `fastAdapters:true`), 터미널은 `node tools/hw.js check|run|convert ... --fast-adapters`. 값은 끈 쪽과 비트까지 같고, 망 통계 `adapters`(종류·원래·받는 쪽)와 `clippedConnections` 도 같습니다. 범위 자르기는 뉴런 12개·층 9개에서 5~6개·2층 안팎으로, 정수에서 참거짓은 5개·4층에서 3개·2층으로, 번호에서 원핫은 28개에서 5개 안팎으로 줄어듭니다. 숫자 표와 방법·버린 방법은 [docs/ADAPTER_FAST.md](docs/ADAPTER_FAST.md), 검사는 `node tools/check_fast_adapters.js`, 실측표는 `node tools/adapter_stats.js [--fast]`. 꺼 두면 기존 결과는 바이트 그대로입니다.

**압축 조립(`packedAssembly`, 기본 꺼짐)**: 조립할 때는 라이브러리 부품을 `{부품 id, 내용 해시}` 참조로만 두고(몸체 안 복사), 컴파일할 때 풀기 -> 해시 검사 -> 연결 -> 연결 뒤 검사를 거칩니다. 켜는 법은 편집기 상단 `압축 조립` 체크(코드는 `HWBlocks.packedAssembly = true`), 터미널은 `node tools/hw.js convert|check ... --packed`. 예제 `connect4_blocks.json` 저장 파일이 622,734 -> 30,691 바이트, 라이브러리 부품 85개를 놓은 작업판 합계가 9,178,015 -> 210,704 바이트로 줄고, 컴파일 회로는 통째 복사 판과 바이트까지 같습니다. 풀어낸 트리 해시, 저장 파일의 참조 해시, 목록(`library/index.json`)의 `hash` 가 하나라도 다르면 어느 부품이 어떻게 다른지 오류로 멈춥니다. 옛 통째 복사 파일은 그대로 열립니다. 설명·숫자는 [docs/PACK_LINK.md](docs/PACK_LINK.md), 검사는 `node tools/check_packed.js [--bench]`.

학습 연결(`learnedConnections`) 항목의 최소 형식은 `node tools/learned_schema.js 파일...` 로 검사하고(`hw.js review` 도 지적), 형식은 [MANUAL.md](docs/MANUAL.md) 학습 연결 절에 있습니다.

`내 블록을 라이브러리 파일로 내보내기`는 정의와 시험 파일 틀을 내려받습니다. 새 부품은 `library/<분류>/<id>.json`, `.test.json`과 독립된 기준 규칙이 필수입니다. 경계값을 포함한 20쌍 이상을 넣고 `library/index.json`에 목록 항목(`path`·`id`·`category`·`name`·`description`·`ports`·`network{layers,weights}`)을 등록한 뒤 `node tools/sync_catalogs.js`로 페이지 사본을 갱신합니다. 라이브러리 저장 방식: 블록 몸체(`definition`)와 전체 망 정보는 부품 파일 한 곳에만 두고, `library/index.json`은 몸체 없는 가벼운 목록(약 40KB)입니다. 100KB 넘는 부품 파일(스크래치 대응 큰 것 등 11개)은 같은 하위 트리를 한 번만 적고 `{"$ref":번호}`로 가리키는 한 줄 글 형식(`{"hwpack":1,"shared":[...],"root":...}`)으로 저장하며, 읽을 때 `web/libpack.js`(JS)·`py/hwblocks_libpack.py`(Python)의 `unpack`이 원래 트리로 풉니다. 도구는 `tools/lib_store.js`의 `item(id)`·`part(항목)`로 필요한 부품 파일만 읽습니다. 웹 페이지(`web/index.html`)는 `LIBRARY_DATA`(목록)와 `LIBRARY_BODIES`(압축한 몸체)를 박아 두고 블록을 놓을 때 풉니다. 저장 모양은 `node tools/library_repack.js`로 맞추고 `--check`로 확인합니다. `tools/check_all.sh`가 누락, 사본 차이, JS와 Python 어긋남을 검사합니다. 사용법과 파일 약속은 [MANUAL.md](docs/MANUAL.md), 결과는 [LIBRARY.md](docs/LIBRARY.md), v6 재현은 [REVIEW_v6_REPRO.md](docs/REVIEW_v6_REPRO.md)에 있습니다.

## 스크래치 블록 대응 (2026-12-10)

스크래치(MIT Scratch 3) 원본(`scratch-vm`, `scratch-blocks`)을 받아 실행 블록 **136개**를 전부 읽고 표로 만들었습니다([docs/SCRATCH_MAP.md](docs/SCRATCH_MAP.md)). 결과: **이미 있음 36 · 가져옴 60 · 해당 없음 40**(화면 그리기·소리·글자·현실 시계만 해당 없음), 코어(`H.compile`)를 바꿔야 하는 일반형은 3건(변수로 나누는 실수 나눗셈, 임의 실수 삼각함수·로그, 가변 길이 리스트)이고 제한형(작은 정수 범위·고정 크기)으로 가져왔습니다.

- **가져온 것은 라이브러리 부품 41개**(분류 `스크래치 연산·제어·변수와 리스트·이벤트·움직임·형태·감지`, id 는 `sc_`). 기존 블록(계산·비교·표·기억·여럿)으로만 펼치므로 코어와 기존 회로 출력은 바이트 그대로입니다. 편집기 왼쪽 라이브러리에 분류로 나오고 `.hwt` 에서는 `사용 sc_axis` 한 줄 뒤 `호출(sc_axis, ...)` 입니다(`node tools/hw.js lib 목록`).
- 스크래치와 달라지는 점: 초 대신 **틱**, 방향은 **0~7**(45도 단위, 0 이 위), 실수 대신 작은 정수 범위, 리스트는 **8칸 고정**, 무작위는 **결정적 수열**. 상태가 있는 부품은 신호(0/1)로 일을 시키고 이번 틱 처리 뒤의 값을 냅니다.
- 예제: `scratch/ball_bounce.hwt` = 스크래치 블록만으로 짠 공 튕기기(깃발 눌림 + go to + move + change x/y + if on edge bounce). `node tools/hw.js run scratch/ball_bounce.hwt --ticks 40 --표`. 검사 `node tools/check_scratch.js` 는 표가 원본 블록 136개를 빠짐없이 덮는지(`out/ref_scratch` 가 있을 때), 표의 부품이 라이브러리에 있는지, 예제 80틱이 따로 짠 시뮬레이션과 같은지 봅니다.
- 원본 라이선스: `scratch-vm` GNU AGPL-3.0, `scratch-blocks` Apache-2.0. 읽기만 했고 **코드는 복사하지 않았습니다**(블록 이름과 뜻만 옮기고 구현은 새로 만듦).

## 학습 연결

정확히 못 바꾸는 곳은 작은 연결망이 배워서 잇고, 시험 일치율을 보여 줍니다. 덩어리 본체는 고정하고 연결망만 학습합니다. 중간 입력 정답을 쓰는 방식과 끝 행동 정답만 쓰는 재정렬을 사목, 듀얼, 기억 있는 타이머로 실제 비교했습니다. 이번 끝 정답 재정렬은 안정적으로 성공하지 못했습니다. [실측 결과](docs/LEARNED_CONNECT.md)를 보세요.

`py/hwblocks_connect.py`는 CPU 학습과 기존 부품 회로 내보내기, `connections/ledger.jsonl`은 연결 패턴 창고의 측정 기록입니다. 저장한 `.circuit.json`을 편집기에 불러오면 보라색 점선과 학습 연결 수, 시험 성적을 표시합니다. `tools/check_all.sh`는 학습 없이 저장 가중치의 시험 일치율과 JS/Python 비트를 다시 검사합니다.

## 범용 학습 명령 `py/hwblocks_train.py` (2026-12-18, 갈래 c2-qwenfb-1217)

특징 표(판 x 칸)와 정답을 넣으면 작은 신경망을 **numpy 만으로**(torch 없음, CPU) 학습하고 `.hwt` 회로로 써서 `hw.js run` 결과까지 대조합니다. 새 도구라 기존 동작은 그대로입니다.

    python3 py/hwblocks_train.py --data 자료.npz --out 모델.hwt --hidden 16 --range 0,1 --classes a,b,c

| 옵션 | 뜻 |
|---|---|
| `--task cls`(기본) / `reg` | 분류(출력 `종류`·`확실`·`여유`·`점수k`, 손잡이 `최소차이`) / 값 맞히기(출력 `값k`, y 가 여러 열이면 여러 값) |
| `--hidden 16,8` | 은닉 층 칸 수 목록(여러 층), `0` = 선형 |
| `--history K` | 이전 K 틱 입력도 봄(기억 칸). 입력 `새판`=1 인 틱에 기억을 평균값으로 되돌림. 자료 `ep`(판 번호, 행은 시간 순) |
| `--outside clip`(기본) / `error` | 범위 밖 입력을 학습 범위로 잘라 받음 / 범위 밖이면 실행 오류 |
| `--range lo,hi` | 입력 범위(비우면 자료의 칸별 최소·최대) |

- 자료: `.npz`(X, y 필수 · tr/va/te 불리언 나눔 · classes · ep) 또는 `.csv`(마지막 열 = 정답). 나눔이 없으면 무작위 70/15/15.
- 표준화는 첫 층에, 회귀 정답 표준화는 끝 층에 흡수해 회로는 원래 값을 받고 냅니다. 가중치는 f32 로 정확히 되돌아오는 가장 짧은 글자로 씁니다. 학습연결 기록이 들어가 `learned_schema.js` 를 통과합니다.
- 회로 입력 `x0`, `x1` 등에는 원래 특징 값을 넣습니다. 분류 자료의 정답은 종류 번호입니다.
- 같이 나오는 것: `모델.metrics.json`(정확도 또는 오차, 학습 시간, 회로 대조), `모델.test_inputs.json`(시험 입력, `hw.js build --inputs-file` 에 그대로).
- 실측(12-18, 맥미니 에이전트의 스포츠스타 화면 자료 1476판 x 비전툴 cnn_lite 133칸, 6종, 같은 나눔. 그쪽 torch 은닉16 = 99.56%):

| 모델 | 변수 | 시험 정확도 | 학습 | 파일 | 회로 = numpy |
|---|---|---|---|---|---|
| 선형 | 804 | 98.68% | 0.35초 | - | 228/228 |
| 은닉 16 | 2,246 | 99.12% | 0.60초 | 55KB | 228/228 (build 5단계 통과, 맥에서도 같은 값) |
| 은닉 16,8 | 2,334 | 98.68% | 0.74초 | 57KB | 228/228 |
| 은닉 32,16 | 4,918 | 99.12% | 0.99초 | 101KB | 228/228 |

- 합성 시험(`python3 tools/check_train.py`, check_all 에 있음): 분류 선형·2층 · 값 맞히기 2출력(오차 0.10) · 범위 밖 입력 자르기/오류 · 기억 과제("지금이 직전보다 큰가": 기억 없이 71.7% -> `--history 1` 100%, 회로 400틱 같은 답).
- 처음 보는 자료의 정확도는 따로 재야 합니다. 파이썬 학습은 PC와 맥 CPU에서 확인했고 폰에서 잰 러스트 학습 결과는 아래에 있습니다.

### 분류기 첫 측정 기록

첫 버전(`97407e3`)은 선형 또는 은닉 한 층의 ReLU 분류기만 지원했고 범위를 넘으면 오류가 났습니다. 당시 합성 시험은 3종이었습니다. 위 표는 값 맞히기, 여러 층, 이전 틱 기억과 범위 자르기를 추가한 뒤 같은 자료로 다시 잰 결과입니다.

| 모델 | 변수 | 시험 정확도 | 학습 시간 | 회로 = numpy |
|---|---|---|---|---|
| 선형 | 804 | 98.68% | 0.35초 | 228/228 |
| 은닉 8 | 1,126 | 99.12% | 0.49초 | 228/228 |
| 은닉 16 | 2,246 | 99.12% | 0.59초 | 228/228 (build 5단계 통과, 맥에서도 같은 값) |
| 은닉 32 | 4,486 | 99.12% | 0.78초 | 228/228 |

### 폰·파이썬 없는 기기에서 학습: 러스트 `hwtrain` (2026-12-18)

같은 학습을 러스트로 옮긴 실행 파일입니다(의존성 없음, CPU 만). 자료는 PC 에서 `.hwtr` 로 바꿔 보냅니다.

    python3 py/hwblocks_train.py --data 자료.npz --out 자료.hwtr --export-bin        # PC: 자료 바꾸기
    cargo build --release --bin hwtrain --manifest-path rust/hwcore/Cargo.toml     # 폰용은 --target aarch64-linux-android (docs/RUST_CORE_STAGE3.md 의 NDK 링커)
    hwtrain 자료.hwtr 모델.hwt --hidden 16 --range 0,1 [--task reg] [--history K] [--outside error]

- 나오는 것: `모델.hwt`, `.metrics.json`, `.test_inputs.json`, `.ref.json`(러스트가 계산한 시험 점수, 회로 대조용).
- 실측(12-18, 스포츠스타 1476판 x 133칸 6종, 모바일 환경, 실행 파일 511KB):

| 모델 | 모바일 학습 | PC 학습(러스트) | 시험 정확도 | 회로 = 러스트 점수 |
|---|---|---|---|---|
| 선형 | 1.09초 | - | 98.68% | - |
| 은닉 16 | 2.36초 | 1.08초 | 99.12% | 228/228 (build 5단계 통과) |
| 은닉 16,8 | 2.61초 | - | 99.12% | 228/228 |
| 은닉 32,16 | 5.35초 | - | 99.12% | - |

- 폰에서 만든 회로는 PC 에서 만든 것과 제목·이름 줄만 다르고 가중치가 같습니다(같은 난수, 같은 계산).
- 난수 생성기가 numpy 판과 달라 파이썬 판과 가중치는 다릅니다(정확도는 같은 수준).

## 두 수 앞보기와 반사+추론 한 묶음 (2026-12-06)

`examples/think/`에 사목 두 수 앞보기 회로가 두 벌 있습니다. `think_flat.json`은 한 틱에 다 펼친 것(가중치 15,748), `think_ticks.json`은 기억 칸으로 한 틱에 열 하나씩 7틱에 나눠 보는 것(11,560)입니다. 판 70,504개에서 규칙과 어긋남 0입니다. 만들기 `node tools/make_think.js`, 대조 `node tools/think_eval.js`.

`think_pair.json`은 반사(한 수 규칙 `connect4.json`, 매 틱)와 추론(`think_ticks.json`, 7틱)을 한 그래프에 넣은 것입니다. 간섭을 막는 약속은 셋입니다.

| 약속 | 방법 |
|---|---|
| 기억 칸을 같이 쓰지 않는다 | 부품을 복사해 이름 앞에 `R_`(반사)·`T_`(추론)를 붙인다. 판 입력은 읽기만 하므로 한 벌을 같이 읽는다 |
| 지난 판 답을 쓰지 않는다 | 추론의 `준비됨`은 판이 바뀐 틱에 0 으로 돌아간다 |
| 행동은 한 곳에서만 낸다 | 추론은 `후보`만 낸다. `행동`은 이음 `J_`가 고른다(준비됨이고 후보가 있으면 후보, 아니면 반사 수) |

만들기 `node tools/make_pair.js`, 검사 `node tools/pair_check.js`(격리 위반 0, 심은 결함 3/3 잡음, 판 5,393개 27,085틱에서 따로 돌린 것과 비트 어긋남 0). 자세한 것은 [설명서](docs/MANUAL.md)의 같은 절.

`think_cycle.json`은 여기에 반사 -> 추론 방향을 더한 순환판입니다. 반사가 이기는 수나 막는 수를 찾았다는 신호(`R_port_urgent`)를 추론의 받은편지함 칸(`T_in_urgent`)이 한 틱 늦게 복사하고, 판이 그대로면 추론은 그 판 생각을 끝냅니다. 판 70,504개에서 규칙 어긋남 0, 22.6%(15,935판, 이기기·막기 판 전부)가 2틱에 끝나 평균 생각 틱 7 -> 5.87. 받은편지함을 닫으면 `think_pair`와 비트가 같습니다. 설계는 [DESIGN_cycle.md](docs/DESIGN_cycle.md).

### 반사와 추론 사이에 거리와 억제 요청 보내기

`node tools/hw.js run examples/think/reflex_reason.json --표`로 [한 칸 남기기 예제](examples/think/reflex_reason.json)를 실행합니다.
입력은 `[거리, 연동]`이며 연동은 기본 0입니다. 예제에서 두 번째 틱에 1로 켜면 거리가 추론에 전달되고 네 번째 틱에 억제 요청이 돌아와 전진을 멈춥니다.
포트 이름과 받은편지함의 범위, 지난 요청을 버리는 조건은 [반사와 추론 규약](docs/REFLEX_REASON_PROTOCOL.md)에 있습니다.

## 독립 회로의 동시 실행과 출력 중재

`hwrun --multi`를 쓸 때만 같은 틱에 여러 회로를 돌립니다. [이동 예제](examples/multi/move.json)에서 접근과 후퇴가 모두 `이동`을 제안하고, 접근만 내는 `조준`은 항상 남습니다.

    cargo build --offline -j 2 --release --bin hwrun --manifest-path rust/hwcore/Cargo.toml
    rust/hwcore/target/release/hwrun --multi examples/multi/move.json --arbiter score

`--arbiter`는 목록 앞쪽을 고르는 `order`(생략 시), 고정 우선순위가 큰 `priority`, 이번 틱 점수가 높은 `score` 중 하나입니다. 동점이면 앞쪽 회로가 이깁니다. [목록 작성법과 검사](docs/MANUAL.md#독립-회로의-동시-실행과-출력-중재)

## 반사+추론+심판 한 통 (2026-12-06)

`examples/think/think_trio.json` 은 반사(`R_`)·추론(`T_`)·심판(`S_`) 세 구역을 한 회로로 조립한 판입니다. 구역은 따로 만들고 이름 앞글자로 가르며, 구역 사이 신호는 받은편지함 칸(`X_in_*`)으로 상대가 밝힌 포트만 한 틱 늦게 읽습니다.

| 구역 | 하는 일 | 부품 |
|---|---|---|
| 추론 `T_` | 열마다 안전(두어도 상대가 바로 못 이김)·겹수 표시를 만들어 포트로 밝힘. 심판 요청(받은편지함 `T_in_request`)이 오면 새 선택지 `T_qnew` 를 만들어 밝힘 | 5,447 |
| 심판 `S_` | 표시를 받아 열마다 점수(안전·겹수·둔 뒤 판 평가)를 한 틱에 나란히 매겨 1등 열을 반사에 줌. 안전한 수가 없으면 `요청`(`S_request`, 추론이 받음)을 밝히고, 추론이 보낸 새 선택지(`S_in_new`)를 고름 | 1,426 |
| 반사 `R_` | 이기기·막기는 스스로, 아니면 판이 그대로일 때 심판 1등 열을 둠 | 2,784 |

판이 바뀌고 3틱째부터 행동이 나옵니다(요청이 울리면 5틱째, 심판 -> 추론 -> 심판 -> 반사로 한 틱씩 늦게 돌아옴). 새 선택지 = 합법 열 중 두면 상대가 바로 이기는 자리가 가장 적은 열. 요청 끄기 `buildTrio({request: false})`(옛 3틱 판, 부품 9,489). 기준 규칙 `tools/judge_rules.js` 와 판 5,393개에서 어긋남 0, 회로가 직접 둔 대국(한 수 규칙 상대 1000판 x 3)에서 95.07% 승(심판 없는 두 수 앞보기 48.3%). 만들기 `node tools/make_trio.js`, 검사 `node tools/trio_check.js`(격리 위반 0, 심은 결함 6/6, 요청 켬·끔 둘 다 규칙 어긋남 0), 규칙끼리 대국 `node tools/judge_play.js`. 자세한 것은 [설명서](docs/MANUAL.md)의 같은 절.


## 반사 메인 + 추론 보조 + 배우는 심판 (2026-12-08)

`examples/think/reflex_main.json` 은 `think_trio` 와 거꾸로 지은 판입니다. 반사(`R_`)가 메인이라 급한 수(이기기·막기)는 늘 바로 두고, 못 찾으면 '모름'(`R_port_ask`)만 추론(`T_`)에 보냅니다. 추론은 물었을 때만 두 수 앞보기(`think_ticks`)로 생각하고(묻지 않으면 접음, 생각 틱 수를 셈) 제안 열을 포트로 밝힙니다. 심판(`S_`)은 판 특징 7개의 가중합 > 0 으로 제안을 받을지 정하고, 가중치는 손으로 정하지 않고 `tools/judge_learn.js` 가 롤아웃(반사 수로 끝까지 vs 제안 수로 끝까지)으로 배운 로지스틱 회귀입니다. 판이 바뀌고 9틱째에 행동이 확정됩니다.

| 구성 (한 수 규칙 상대 1000판 x 3) | 승 | 무 | 패 | 물은 비율 | 생각 틱/수 | 심판이 받음 |
|---|---:|---:|---:|---:|---:|---:|
| (a) 반사 단독 | 49.83 | 2.97 | 47.20 | 80.76% | 0 | - |
| (b) 반사 + 추론 항상 받음 | 48.30 | 1.80 | 49.90 | 72.06% | 4.603 | 100% |
| (c) 반사 + 추론 + 배운 심판 | 62.90 | 3.27 | 33.83 | 79.52% | 4.976 | 14.13% |
| (d) 기존 think_trio | 95.07 | 0.03 | 4.90 | - | - | - |

심판 학습 자료 12,904개(시험 5,256개, 대국 씨앗 따로), 정확도 학습 65.02% · 시험 64.80%(찍기 55.5%). 격리 위반 0, 심은 결함 7/7 잡음, 회로 == 규칙 어긋남 0(판 7,442개). 만들기 `node tools/make_reflexmain.js`, 배우기 `node tools/judge_learn.js`, 검사 `node tools/reflexmain_check.js`. 자세한 것은 [설명서](docs/MANUAL.md)의 같은 절.

## 장르 템플릿

게임별 `games/<게임>/perceive.py`가 64×64 화면을 읽고, 장르별 `decide.py`가 공통 특징만 받아 0부터 14까지의 행동 중 하나를 고릅니다. 표의 장르 이름을 누르면 특징의 단위와 값이 없을 때의 처리 방법을 볼 수 있습니다.

| 장르 | 기본 게임 | 추가 게임 | 공통 판단 |
|---|---|---|---|
| [`shoot_dodge`](templates/shoot_dodge/feats.md) | starpilot | bossfight | 움직이는 표적을 앞질러 겨누고 탄과 장애물을 피합니다. |
| [`dodge_throw_arena`](templates/dodge_throw_arena/feats.md) | dodgeball | bigfish | 위험을 피해 목표로 접근합니다. bigfish에서는 던지기를 끕니다. |
| [`lane_timing_cross`](templates/lane_timing_cross/feats.md) | leaper | 없음 | 차 사이가 비는 때와 발판에 옮겨 탈 때를 고릅니다. |
| [`platform_jump`](templates/platform_jump/feats.md) | ninja | climber, coinrun | 발판과 위험한 칸을 보고 도약과 착지를 비교합니다. |

`PYTHONPATH=py`로 실행한 파이썬에서 `from hwblocks_template import load`를 한 뒤 `load("platform_jump", game="coinrun").make_policy(record=True)`로 시작합니다. `game`을 생략하면 기존처럼 기본 게임을 씁니다. [설명서의 장르 템플릿 절](docs/MANUAL.md#장르-템플릿)에서 게임별 점수와 학습 칸 연결 방법을 확인할 수 있습니다.

`python3 tools/check_templates.py`로 여덟 게임의 형식을 검사합니다. `procgen`이 있으면 게임별 개발 레벨 0~19를 실행하고 첫 판의 특징만으로 같은 행동을 재현하는지도 확인합니다.

## 기초 게임 사다리 (2026-12-09)

게임마다 같은 틀로 네 가지를 같은 조건에서 비교합니다: (a) 무작위 (b) 모든 상수 행동 중 가장 잘하는 것 (c) 사람이 짠 규칙을 회로로 옮긴 손계산 (d) 학습 반사 + 배운 심판(반사 메인 회로 방식: 반사가 고르고, 심판이 롤아웃 결과로 배운 가중치로 제안을 받을지 정함). 지표는 판당 보상 합의 평균과 95% 신뢰구간이고, **거름 측정**(판 x 시드 3개, 판 수는 게임별로 표에 적음)입니다. 회로와 독립 파이썬 기준 구현은 매 틱 어긋남 0 을 확인하고, 결함 하나를 심어 검사가 잡는지도 봅니다. 상수 행동이 손계산과 비슷하면 표에 "쉬움 의심" 을 적습니다. 표와 게임별 줄은 [docs/LADDER.md](docs/LADDER.md)(`tools/ladder_report.py` 가 만듦).

게임은 핑퐁(`pong`), 길 건너기(`road_cross`), 벽돌깨기(`bricks`), 슈팅(`shooter`), 떨어지는 블록 쌓기(`falling_blocks`), 보물 먹기(`asterix`) 순입니다(MinAtar 의 잠수함 게임은 아직 안 함). 환경은 핑퐁 = `py/ladder_pong_env.py`(원본 사본), 4종 = MinAtar(`minatar` 패키지), 블록 쌓기 = `py/ladder_tetris_env.py`(원본에서 필요한 조각만 옮기고 같은 시드 대조). 어댑터가 관측을 정수 입력 칸으로 줄이는 곳은 `py/ladder_games.py` 이고, 손계산 회로는 `examples/ladder/<게임>_rule.hwt`, 학습 회로는 `<게임>_learned.hwt`(가중치 `<게임>_weights.json`)입니다.

| 경로 | 내용 |
|---|---|
| `tools/ladder_lib.py` | 공통 틀: 측정, 반사 학습(교차엔트로피 방법), 롤아웃 심판 학습(로지스틱), 회로 글 만들기, 매 틱 대조, 결함 심기 |
| `tools/ladder_node.js` | 회로를 읽어 두고 한 줄씩 입력을 받아 출력을 내는 노드 서버 |
| `tools/ladder_<게임>_check.py` | 게임별 검사. `--light` 는 20판 x 시드 1(check_all 에 들어감), `--retrain` 은 가중치를 다시 배움 |
| `tools/ladder_run.sh <게임>` | 자원 상한 안에서 돌림(autobot.slice, CPU 400%, 메모리 8G, 스레드 1) |
| `tools/ladder_report.py` | `docs/ladder/*.json` 에서 `docs/LADDER.md` 를 만듦 |

MinAtar 가 있는 파이썬이 필요해 `check_all.sh` 는 `HW_BOARD_PYTHON` 이 있을 때만 가벼운 판을 돌리고, 없으면 "건너뜀" 이라고 적습니다. 실행 스크립트(`tools/ladder_run.sh`, `tools/mario_judge_mid_run.sh`)는 `HW_BOARD_PYTHON` 을 환경변수나 `~/.config/hwblocks/board_python`(첫 줄에 경로), 원본 폴더 `HW_RL_SERVER` 를 환경변수나 `~/.config/hwblocks/rl_server` 에서 찾고(`tools/hw_board_env.sh`), 없으면 안내하고 종료 코드 2 입니다. 저장소에는 기기 경로를 적지 않습니다.

## 심판 사다리 (2026-12-09)

기초 게임 사다리의 지금 심판은 제안을 받을지 가려내는 힘이 없었습니다. 그래서 같은 게임 6종 · 같은 시드 · 같은 반사 · 같은 추론에서 심판 갈래 17개를 같은 틀로 재어 "어느 능력을 올려야 하나" 를 비교합니다: 기준선(B0 반사만, B1 항상 받음, B2 무작위, B3 지금 심판, B4 진짜 앞날을 굴린 정답 심판) 과 J1 라벨 고치기, J2 값 매기기, J3 추리기(상위 k), J4 요청 시점(반사 확신), J5 입력 늘리기, J6 은닉층 크기(+ 조합 J56). 지표는 점수(거름 측정, 95% 신뢰구간), 심판 정확도와 다수 비율의 차(가려내는 힘), 추론을 부른 비율, 천장 대비 회수율 (J-B0)/(B4-B0) 입니다. 갈래마다 회로(`examples/judge_ladder/<게임>_<갈래>.hwt`)로 넣고 독립 파이썬 기준과 기록한 틱마다 대조, 결함 두 가지(심판 쪽, 반사 쪽)를 심어 잡히는지 봅니다. 표와 요약은 [docs/JUDGE_LADDER.md](docs/JUDGE_LADDER.md)(`tools/judge_ladder_report.py` 가 만듦).

| 경로 | 내용 |
|---|---|
| `tools/judge_ladder_lib.py` | 갈래 정의, 자료 모으기(짝 롤아웃), 학습(로지스틱, 은닉층, 값 회귀), 회로 글, 측정 작업, 회로 대조 |
| `tools/judge_ladder_check.py` | `collect`, `train`, `eval`, `report` 단계와 `--light`(가벼운 판, check_all 에 들어감) |
| `tools/judge_ladder_report.py` | `docs/judge_ladder/*.json` 에서 `docs/JUDGE_LADDER.md` 를 만듦 |

무거운 실행은 autobot.slice 안에서(`systemd-run --slice=autobot.slice ... -p CPUQuota=600% -p MemoryMax=8G`, 스레드 1개, 병렬 프로세스 6개). 가벼운 판은 `HW_BOARD_PYTHON` 이 있을 때만 `check_all.sh` 에서 돕니다.

## 마리오 세 축 팀 (2026-12-09)

핑퐁·벽돌은 반사 혼자 되므로 심판·추론이 필요 없는지 알 수 없습니다. 슈퍼마리오(1-1, 1-2, 1-3)에서 세 축이 한 팀으로 필요한지 잽니다. 화면 없이 게임 메모리에서 전부 읽는 환경(`py/mario_full_env.py`: 마리오 위치·속도·상태, 앞뒤 맵 타일 13줄 x 20열, 적 5칸, 물음표 블록 속 코인/성장 구분, 남은 시간)에 추론(손계산 작전안 + 기억 고리 버퍼) -> 심판 회로(검토·반려·쪼개기) -> 반사 회로(오더를 입력으로 받고 현장 재량)를 붙이고, 갈래 11개(무작위, 상수 4, 옛 규칙, 반사만, 오더 엄격, 오더+재량, +심판, +기억)를 같은 시작 무작위 수로 비교합니다. 결과와 죽음·막힘 진단(어느 축이 모자란가)은 [docs/MARIO_TEAM.md](docs/MARIO_TEAM.md).

| 경로 | 내용 |
|---|---|
| `py/mario_full_env.py` | 전부 보는 마리오 환경(구조 dict + 평평한 벡터 301칸) |
| `py/mario_team.py` | 추론(작전안·기억), 심판·반사 파이썬 기준 구현, 한 판 실행 |
| `examples/mario/mario_reflex.hwt`, `mario_judge.hwt` | 반사 회로, 심판 회로 |
| `tools/mario_team_run.py` | 갈래 x 시드 실행, `--report` 로 표 |
| `tools/mario_team_check.py` | 관측 원본 대조, 회로-기준 틱 대조, 심은 결함 4개, 실제 판 (`--light` 는 check_all 에 들어감) |

`gym_super_mario_bros` 가 있는 파이썬(`HW_BOARD_PYTHON`)이 있을 때만 돕니다.

### 마리오 중간 심판: 배운 앞보기 (2026-12-09)

심판을 추론과 반사 사이에 두고, 에뮬 저장/복구 앞보기(천장 기준선)를 **배운 작은 세계 모델**(지금 관측 + 점프 길이 -> 24틱 뒤 x 변화·죽음)로 바꿔 봤습니다. 크기 3가지(418 / 2.4만 / 21만 파라미터) x 앞보기 깊이 1·2, 남겨 둔 스테이지(1-1, 8-1)에서 시작 무작위 no-op 0~30틱 + 끈끈한 행동 25% 로 판 50 x 시드 3. 결과: 판단 1회 120~480 마이크로초(천장의 0.1% 이하)지만 반사만보다 평균 x 가 높은 것은 8-1 뿐이고 1-1 은 낮아 **성공 기준 미충족**, 세계 모델은 안 본 스테이지를 거의 못 맞힘(죽음 AUC 0.53~0.56). 작은 모델은 신경망툴 회로 `examples/mario/mario_wm_small.hwt` 로 옮겨 파이썬과 어긋남 0. 표·실패 사례·다음 할 일은 [docs/MARIO_JUDGE_MID.md](docs/MARIO_JUDGE_MID.md).

| 경로 | 내용 |
|---|---|
| `py/mario_wm.py` | 정답표 만들기, 세계 모델, 심판, 천장 |
| `tools/mario_judge_mid.py` | collect / cv / train / play / report |
| `tools/mario_wm_circuit.py` | 작은 모델 -> 회로 만들기·대조 |
| `tools/mario_judge_mid_check.py` | 검사 (`--light` 는 check_all 에 들어감) |

## 퀜4 사용 피드백 반영 (2026-12-09)

회차 036~047 의 단점·제안을 반영했습니다(표 `docs/FEEDBACK_1209.md`, 검사 `node tools/feedback_1209_check.js`). 새 기능은 모두 기본 꺼짐이거나 오류·경고 문구 개선이라 기존 출력은 그대로입니다. 자세한 규칙은 `docs/MANUAL.md` 의 "쓰다 보면 만나는 규칙과 함정".

- 비교 `<` `<=` `!=` 지원(`.hwt` `작다` `작거나같다` `다르다`, 블록 JSON `MODE`, 회로 JSON `relation`). 코어는 그대로, 앞단에서 바꿉니다.
- `review` 위치와 `run --trace-why` 사슬에 `.hwt` 정하기 이름과 줄:칸. `convert --keep-names`(기본 꺼짐)는 회로 JSON 에 `partNames`. `--names-path`(기본 꺼짐)를 같이 켜면 반복 번호·내 블록 호출 경로까지 붙어 반복으로 펼친 부품도 이름이 다릅니다.
- 범위 자르기 경고에 입력 틱 관측(잘린 적 없음 / 실제로 잘림), 기억 칸 선언 범위가 다음값보다 좁으면 알림, `같은 식 반복` 에서 컴파일러가 펼친 연산 분리.
- `--out-dir`(build, check_library, check_adapters, trio_check, pair_check), `trio_check`·`pair_check` 는 `require` 해도 안 돌고 `--isolation 회로.json`.
- `build` 시작에 hwrun 없음 안내와 요약의 **건너뜀** 표시, numpy/torch 없을 때 `HW_PYTHON` 안내.
- 문서: 기억 읽기 시점, 처음값 0 함정, 정하기 별칭, 정수->참거짓 문턱, MCP 경로 기준, `sudo systemd-run --uid`.

## 다른 프로그램에 붙이기 (2026-12-08)

JSON 없이 `.hwc` 를 읽어 고정 버퍼로 틱을 돌리는 Rust 예제 `rust/hwcore/examples/embed.rs` 와 틱당 지연 실측(counter 가운데 122ns, 사목 20us)은 `docs/EMBED.md`. C 묶개는 아직 없다. 회로를 작은 신경망으로 증류할 때의 한계(이슈 #1 외부 실험)는 `docs/DISTILL_NOTES_ISSUE1.md`.

### C에서 호출하기 (2026-12-18 추가)

12월 8일 기록 이후 C 호출 기능이 추가됐습니다. 기본은 꺼져 있습니다.
`cargo build --offline -j 2 --release --manifest-path rust/hwcore/Cargo.toml --features c-api --example hwcore_c`로 공유 라이브러리를 만듭니다.
[머리 파일](include/hwcore.h)과 [C 예제](rust/hwcore/examples/embed.c)를 참고하세요. `python3 tools/check_c_api.py`는 예제를 `cc`로 빌드하고 `hwrun`과 매 틱의 출력 비트를 대조합니다. [연결 방법과 소유권](docs/EMBED.md#c에서-호출하기)

## 기술 모음 (recipes)

에이전트가 반복해서 만든 회로 중 다시 쓸 만한 것 17가지를 최소로 줄여 `recipes/<이름>/` 에 모았습니다: seq_detect(연속 비트 찾기), rle_codec(런-길 압축), circuit_breaker(회로 차단기), crc8_serial(CRC-8 서명), ring_traffic(고리 도로 Rule 184), tick_machine(초소형 명령어 기계), gcd_chain(GCD 고정 단계 펼침), string_scan(문자열 스캐너), median3(3칸 중앙값 필터), lfsr8(8비트 LFSR), token_bucket(토큰 버킷 속도 제한), edge_pulse(가장자리 일발 펄스), fifo4(4칸 FIFO), hysteresis_alarm(이중 문턱 경보), mealy_pair(지연 0 연속 감지), table_vote(표읽기 과반 투표), window_sum(최근 8개 합 감시기). 폴더마다 `circuit.hwt`, 기준 구현 `ref.js`, 대조 검사 `check.js`, `README.md` 가 있고, 처음부터 만들지 말고 복사해서 고쳐 쓰는 것이 목적입니다.

- 목록과 키우기/줄이기 메모: `docs/RECIPES.md`, 기계가 읽는 목록: `recipes/index.json`
- 전부 검사: `node tools/check_recipes.js` (끝에 `기술 모음 검사 통과 N/N`), 하나만: `node recipes/<이름>/check.js`
- MCP 도구 `recipes_list`, `recipe_get` 으로 목록과 파일 내용을 읽을 수 있습니다.

## 메탈슬러그 회로 작업자 피드백 4건 (2026-12-12)

점프 회로 작업자(`jump1/FEEDBACK.md`)가 꼽은 불편 4가지를 고쳤습니다. 자세한 쓰는 법은 `docs/MANUAL.md` "메탈슬러그 회로 작업자 피드백 4건", 검사는 `node tools/check_msxfb.js`. 코어·블록 22종은 그대로이고 쓰지 않으면 기존 해시는 같습니다.

- 표를 컴파일 때 계산: `상수 이름 = 값/[목록]/반복 ...` 과 `표(번호, 반복 i = 0..46 -> 식)`. 121칸 높이표를 파이썬 생성기 없이 .hwt 한 파일에서 만들고(구간 최소·합·개수, 고르기, 비교·연산자 포함) 회로는 손으로 쓴 표와 같습니다. 예제 `examples/hwt/jump_table.hwt`(생성기판과 회로가 부품 하나까지 같음). 문법 `docs/HWT.md` 12절.
- `hw.js crosscheck <파일> <ref.py:함수> --n 10000`: 회로와 파이썬 기준판을 경계값을 섞은 무작위 입력으로 대조해 일치율을 냅니다(입력 이름 순서 맞추기·f32 변환·기억 상태 이어 부르기는 도구가 함). 점프 회로 1만 틱 일치, 상수 하나 바꾼 회로는 잡힘. 쓰는 법 `docs/HWT.md` 13절.
- 조건이 막아 주는 빼기 꼴(`고르기(크다(잠금, 0), 빼기(잠금, 1), ...)`)의 범위 자르기: `check` 가 증명된 자르기를 표시합니다(`stats.clippedProven`, `adapters[].proven`, `--표` 에 "증명됨, 경고 아님"). 같지 않다·`또는` 이 거짓인 쪽·위쪽 끝값 건너뜀 꼴도 증명에 더했고, 거짓 증명이 아님을 무작위 4000틱 실행으로 대조했습니다.
- `내림(a)`: 정수로 내림(floor, 음수 포함). 새 블록 없이 기존 블록 조합으로 펼치며 |a| < 2^23 에서 `Math.floor` 와 비트까지 같습니다.

## 메탈슬러그 aim 선수 피드백 반영 (2026-12-12, 갈래 c2-msxfb2-1212)

`~/msx246/explore_run/aim1/FEEDBACK.md` 의 불편 중 신경망툴 쪽을 고칩니다. 검사 `node tools/check_msxfb.js`(기존 20건 + 새 건), 코어·블록 22종은 그대로.

- `제곱근(a, 아래=0.0625, 위=4096)` · `나눗셈(a, b, 아래=, 위=)`: 거리·앞질러 쏘기용. 범위를 정하면 `Math.sqrt` 와 `/` 에 상대오차 5e-7 이내(실측 최악 2.0e-7·1.9e-7), 새 블록 없이 구간 나누기 + 뉴턴 3번. 숫자 상수로 나누면 역수 곱 한 블록. `나누기(a, 변수)` 는 나눗셈을 알려 주는 오류. `docs/MANUAL.md` "메탈슬러그 회로 작업자 피드백 4건" 5번(어느 걸 쓸지 표).
- `hw.js review` 소음 줄이기: `같은 식 반복` 은 서로 다른 줄에 쓴 같은 식만 세고 컴파일러·반복 펼침 몫은 `펼친 연산 겹침` 참고 한 줄로 따로(JSON `cse.userOps/expandedOps/internalOps`). `자르기(a, 아래=, 위=, 의도=참)` 은 일부러 입력 범위보다 좁게 자르는 것이라 "범위 좁힘" 참고에서 빠집니다(회로 그대로). 제곱근·나눗셈 함수는 무소음. `docs/MANUAL.md` 6번.
- `hw.js check <파일> --functions`(기본 꺼짐) 의 함수별 비용: `functions`(이름·줄:칸·부름 횟수·부품 수·한 번 부를 때 드는 몫), `--표`/`--table` 과 같이 쓰면 "함수별 부품 수" 표. `--table`·`--expand`·`--def` 는 한글 옵션의 영문 별칭. 노름을 7번 부르면 얼마나 느는지 바로 보입니다. `docs/MANUAL.md` 7번.

## 탐험 부품: 자기학습 + 호기심 + 흔들기 (2026-12-10)

손으로 짠 규칙 회로가 같은 행동만 되풀이하는 것(매크로처럼 경직)을 막는 라이브러리 부품 13개입니다(표·예제 비교·검사 결과 `docs/EXPLORE_1210.md`, 검사 `node tools/check_explore.js`, 쓰는 법 `docs/MANUAL.md` "탐험 부품"). 기술 K개 중 구간마다 하나 고르는 곳에 씁니다. 배움은 기억 칸에 쌓입니다(점수 칸[s][k] += (보상 - 칸)/8, 써 본 횟수 칸, 호기심 가산점 c x 1/sqrt(n+1) 표). 흔들기는 씨앗 있는 무작위로 (a) 확률 pn/8 로 고른 기술 바꾸기 (b) 값에 -j..j 더하기 (c) 시작을 0..d 틱 늦추기이고 0 이면 꺼짐입니다. 코어·블록은 그대로이고 기본 꺼짐(안 쓰면 기존 해시 그대로)입니다. 예제 `examples/explore/bandit_demo.hwt` + `node tools/explore_demo.js`: 확률이 중간에 바뀌면 매크로는 최선 0%, 평균+호기심+흔들기는 87.5% 까지 되찾음(누적 보상 1453 대 1202).

## 메탈슬러그 피드백 7가지: 생성기 없이 .hwt 만으로 (2026-12-10)

메탈슬러그 X 를 회로로 손수 짠 선수 셋(소넷·하이쿠·오퍼스)이 꼽은 불편 7가지를 반영했습니다(표·검사 결과 `docs/MSX_FEEDBACK_1210.md`, 검사 `node tools/check_msx_feedback.js`, 자세한 쓰는 법 `docs/MANUAL.md` "메탈슬러그 피드백 7가지"). 코어는 그대로이고 새 문법은 기존 연산으로 펼쳐지며, 새 블록 종류는 없습니다(22종 그대로). 쓰지 않으면 기존 출력·회로 해시는 바이트 단위로 같습니다(`check_options_default.js` 달라짐 0).

- 우선순위 `첫번째참(조건 -> 값, ..., 기본)` 과 `사이(x, 아래, 위)`: 괄호 10겹 `고르기` 대신 한 줄에 한 규칙. 같은 회로. (2차) `사이미만(x, 아래, 위)` = 아래 <= x < 위, `그리고(a, b, c, d)`·`또는(...)` 인자 여럿, 넓은 상태 부품 5개(`counter_reset_w` 등 값 -1024..1023·세기 0..1023), 조건이 막아 주는 1씩 늘리기 포화는 범위 자르기 경고 없음.
- 기억 칸 갈래별 갱신 `갱신(칸, 조건 -> 다음값, ..., [기본])`(또는 `기억(..., 조건=식, 다음=식)` 줄 여러 개): 먼저 쓴 조건이 우선, 안 맞으면 값 유지.
- 표준 상태 부품 5개(`counter_reset` `prev_value` `increased` `decreased` `every_n`), 이미 있던 토글·상승·하강·바뀜·카운터·쿨다운은 그대로.
- `run --trace 파일.jsonl [--trace-names a,b]`(기본 꺼짐): 이름 붙은 중간값을 틱마다 한 줄 JSON 으로. `run --clip-warn`(기본 꺼짐): 범위 자르기가 값을 처음 자르는 틱에 경고 한 번.
- 실수를 `그리고`/`또는` 에 쓰면 오류에 해결 한 줄(`정수=참` 또는 `크다(x, 0)`). 내 함수·`사용` 한 부품을 `이름(값, ...)` 으로 바로 부름.
- 예제 `examples/msx_style.hwt`: 우선순위 7줄 + 기억 칸 7개를 이 문법만으로 손으로 쓴 규칙(옛 방식 대비 줄 수·괄호 깊이는 결과 문서).

## 서브 옵션 (기본 꺼짐) (2026-12-09)

아래 4가지는 쓰는 자리에서만 동작합니다. `기억묶음`·번호식 `-` `%` 는 `.hwt` 에 쓰면 바로 동작하고(안 쓰면 아무 영향 없음), 입력 되풀이(`--hold-last`)와 결정 근거 추적(`--trace-why`)만 실행 플래그입니다. 쓰지 않으면 기존 출력·회로·해시가 바이트 단위로 같습니다(`tools/check_options_default.js` 가 기존 예제·기술 모음 22개 파일 x 3종, 66건 해시를 옵션 넣기 전 값과 대조하고, 그 뒤에 생긴 새 예제 128개는 옵션을 모두 끈 출력으로 `tools/fixtures/options_baseline_new.json` 에 따로 등록해 모두 150개 파일 450건을 대조 - 등록 목록은 [UPGRADE_1210.md](docs/UPGRADE_1210.md)). 예제는 `examples/options/`, 검사는 `tools/check_options_*.js`(모두 `check_all.sh` 에 들어 있고 독립 기준 구현과 매 틱 대조한 뒤, 일부러 틀린 판이 어긋나는지도 확인합니다).

| 옵션 | 켜는 법 | 하는 일 | 예 |
|---|---|---|---|
| 기억 칸 묶음 | `.hwt` 에 `기억묶음(이름, 개수=N, 최소, 최대, 처음, 정수, 리셋=식, 리셋값=수 또는 [칸별 수, ...])` 와 `묶음다음(이름, 다음값0, 다음값1, ...)` | 기억 칸 N 개를 `이름[0]..이름[N-1]` 한 묶음으로 선언(읽기는 `이름[i]`). `리셋=식` 이 1 인 틱에는 묶음 전체의 다음값이 리셋값(기본은 처음값)이 됩니다. 칸마다 읽기·다음값·리셋을 따로 쓰던 것을 한 번씩만 씁니다. 파일 맨 바깥 문장만 됩니다. | `examples/options/memgroup.hwt` |
| 입력 되풀이 | `run`·`build`·`export`·`verify` 에 `--hold-last`, MCP 는 `hold_last: true` | `--ticks` 가 입력 틱 수보다 크면 마지막 입력을 되풀이합니다(`.hwt` 의 `틱 [...] * N` 과 같은 효과). 끄면 예전처럼 "입력 틱은 N개뿐" 오류입니다. | `node tools/hw.js run examples/options/hold_last.hwt --ticks 8 --hold-last` |
| 결정 근거 추적 | `run` 에 `--trace-why`(`--표` 면 표도 나옴), MCP 는 `trace_why: true` | 틱마다 출력 칸마다 `ticks[].why.<출력>` = `{value, ends, source, chain}`. `chain` 은 출력에서 입력 칸 쪽으로 값을 가장 크게 정한 부품(가중합·곱렐루 본행은 계수x값 크기가 가장 큰 항, 같으면 앞 항, 표읽기는 뽑힌 후보)을 따라간 사슬이고, `ends` 는 끝난 이유(입력 칸·기억 칸·문 닫힘·상수·편향만·기여 0)입니다. 편향과 곱렐루 문은 사슬에 넣지 않습니다. 계산은 바꾸지 않고 같은 입력으로 실행기를 한 번 더 돌려 읽기만 합니다. | `node tools/hw.js run examples/options/trace.hwt --trace-why --표` |
| 번호 식 빼기·나머지 | 번호 식(`[ ]`, `칸읽기`, `정수식`, `반복`, `접기`)에 `-` 와 `%` | `+ - * %` 와 괄호. `*` `%` 가 `+` `-` 보다 먼저, 같은 단계는 왼쪽부터. `%` 는 항상 0 이상(`-1 % 6` 은 5)이고 뒤 수는 1 이상이어야 합니다. 0 이하로 나누거나 계산한 번호가 칸·이름 범위 밖이면 컴파일 오류입니다(줄:칸 표시). | `examples/options/indexexpr.hwt` |

### 기본 동작 검사 기준 갱신 (2026-12-18)

- #5 기본 동작 불변 검사 21건: 값이 바뀐 것이 아니라 12-11 에 생긴 알고리즘 예제 7개가 기준에 등록되지 않았던 것. 기존 141개 해시는 그대로 두고 빠진 예제만 등록했습니다. 이제 등록 안 된 예제는 `기준 없음`, 등록된 값이 바뀐 것은 `달라짐` 으로 따로 나오고, `--make-new` 는 기존 해시를 덮지 않고 빠진 파일만 보탭니다.
- 입력묶음 예제도 함께 등록해 이제 기존 22개와 새 예제 149개, 총 171개 파일의 513건을 검사합니다.

## 에이전트에 붙이기(MCP) (2026-12-08)

터미널 도구 `tools/hw.js` 를 MCP 서버로도 쓸 수 있습니다(`tools/hw_mcp.js`, 의존성 0, stdio, 줄 단위 JSON-RPC 2.0).

- 띄우기: `node tools/hw_mcp.js` (보통 에이전트가 알아서 띄웁니다)
- Claude Code 에 등록: `claude mcp add hwblocks -- node /절대경로/tools/hw_mcp.js`
- 시험: `node tools/hw_mcp_check.js` (실제 stdio 로 대화, 끝에 `hw_mcp_check 통과 N/N`)

| 도구 | 하는 일 | 인자 |
|---|---|---|
| hw_lib | 라이브러리 부품 목록 | 없음 |
| hw_lib_show | 부품 하나 자세히 | id, definition |
| hw_adapters | 맞춤 연결 시험 목록 | 없음 |
| hw_presets | 프리셋 목록 | 없음 |
| hw_check | 컴파일 오류 · 망 통계 · 경고 | path 또는 source |
| hw_review | 정적 리뷰 | path 또는 source |
| hw_run | 틱별 출력과 기억 칸 | path 또는 source, inputs, ticks, hold_last, trace_why |
| hw_build | check, review, run, verify, export 한 번에 | path 또는 source, inputs, ticks, hold_last, opt, out |
| hw_export | .hwc 내보내기 | path 또는 source, inputs, ticks, hold_last, opt, out |
| hw_convert | .hwt, 블록 JSON, 회로 JSON 변환 | path 또는 source, to, out, expand, width |
| hw_verify | JS 와 hwrun 비트 대조 | path 또는 source, inputs, ticks, hold_last |
| recipes_list | 기술 모음 목록(이름, 설명, 입출력, 부품 수, 층 수, 기억 칸, 검사 명령) | 없음 |
| recipe_get | 기술 하나의 README, 회로, 기준 구현, 검사 내용 | name |

회로를 받는 도구는 `path`(파일 경로) 나 `source`(.hwt 글 내용 그대로) 중 하나를 받습니다. `source` 는 임시 폴더에 써서 처리하고 끝나면 지웁니다. `out` 을 생략하면 결과 파일은 임시 폴더에 만들고 지웁니다(hw_convert 는 변환한 글을 `text` 로 돌려줍니다).

관대한 인자 받기: 작은 로컬 모델이 배열·객체·수·불을 JSON 글자열로 주는 경우(`"[[1,0]]"`, `"3"`, `"true"`)를 한 번 풀어서 받습니다. 모르는 인자 이름은 무시하지 않고 `모르는 인자 X, 받는 인자는 a,b,c` 로 알리고, 빠진 필수 인자는 칸 이름을 적어 알립니다. 실패는 `isError: true` 와 hw.js 오류 문구로 돌려줍니다.

## 알고리즘 카드 -> 회로 자동 변환 (2026-12-11)

모델이 손으로 못 채우는 상자 고르기 알고리즘을 알고리즘툴 카드(파이썬 priority 함수)에서 `tools/algo2hwt.py` 가 .hwt 로 자동 변환해 `library/algo/` 에 올립니다(6장: first_fit·best_fit·funsearch_or 정확 1000/1000, funsearch_weibull·eoh_paper 근사 1000/1000, eoh_code 근사 855/1000). 골라쓰기(select) 섞기 부품과 상자 수 대조까지 `docs/ALGO2HWT.md`, 예제 `examples/algo/`.

## 메탈슬러그 시험 8번 피드백 1~5 (2026-12-15, 갈래 c2-feedback-1215)

전부 기본 꺼진 옵션이거나 새 도구입니다(쓰지 않으면 기존 출력 해시 그대로). 쓰는 법은 `docs/MANUAL.md` "메탈슬러그 시험 8번 피드백 반영".

- 손잡이(2번): `.hwt` 에 `손잡이 이름 = 기본값 [최소..최대]` 를 선언하고 식·표 계산식에서 이름으로 씁니다. `--knob 이름=값` 으로 바꾸고, `hw.js knobs 파일` 이 목록을 JSON 으로 내며, `crosscheck` 는 파이썬 판에 `knobs` 인자로 같은 값을 넘깁니다. 검사 `node tools/check_knobs.js`, 문법 `docs/HWT.md` 14절, 예제 `examples/knobs/`.- 흔들림 먼저 재기(4번): `python3 tools/noise_aa.py aa --bundle ...` 가 같은 회로 K 묶음의 묶음 사이 흔들림(이항 대비 비)·가짜 경보율·가르는 데 필요한 판/묶음 수를 내고, `cmp` 가 짝 비교(부호검정·윌콕슨)와 짝 없는 비교(피셔 정확검정·순열검정)를 합니다. scipy 없이 `py/hwblocks_stats.py`. 검사 `python3 tools/check_noise_aa.py`.
- 화면 숫자 읽기(3번): `py/hwblocks_hud.py`(`HudReader` 표 만들기·읽기·평가, `ModeFilter` N틱 최빈값)와 `tools/hud_digits.py train|eval|read`. 라벨 표본으로 숫자 그림 표를 만들고 고정 위치 숫자를 읽습니다. 메탈슬러그 폭탄 칸 실제 자료에서 손으로 만든 표와 같은 표·같은 읽기. 검사 `python3 tools/check_hud_digits.py`.
- 판 수 고정(1번)·기록 표준 옵션(5번): `py/hwblocks_runkit.py` 를 실행기에 붙이면 `--episodes N`(정확히 N 판, `--seconds` 는 안전 상한), `--log-confusion`(신호-RAM 라벨 혼동표), `--log-objects`(물체 목록), `--log-buttons`(버튼 이탈률)가 생깁니다(전부 기본 꺼짐). 최소 예제 `examples/runkit/demo_runner.py`, `tools/mario_judge_mid.py collect --episodes N` 에 먼저 붙임. 검사 `python3 tools/check_runkit.py`.

## 메탈슬러그 시험 9번 피드백 6~11 (2026-12-15, 갈래 c2-feedback2-1215)

기본 꺼진 옵션·새 부품·새 도구입니다. 쓰는 법 `docs/MANUAL.md` "메탈슬러그 시험 9번 피드백 6~11".

- 신호 거르기(6번): 라이브러리 부품 `signal_gate`(켜기 N틱 연속 · 끄기 M틱 빔 · 켜진 뒤 약한 신호로 유지)와 파이썬 판 `py/hwblocks_signal.py`. 회로와 파이썬 판이 `hw.js crosscheck` 로 일치. 검사 `node tools/check_signal_gate.js`. 부품 수 115개.
- 보정층(7번): `py/hwblocks_residual.py` `ResidualLayer` - 회로 버튼 선택 위에 작은 망이 점수를 얹음. 마지막 층 0 시작(보정 0 이면 회로와 비트 일치), 버튼 종류마다 점수 따로, 탐험(점수·온도)과 최종 선택 분리, 이탈 상한 투영·하한(학습률), Adam 워밍업, 저장·이어 학습. 검사 `python3 tools/check_residual.py`.
- 범용 심판(8번): `python3 tools/judge_hill.py calibrate|run|status|apply` - 손잡이 선언(`hw.js knobs`) + 점수 명령 + 받는 문턱으로 챔피언/후보 번갈아 두는 언덕 오르기. `calibrate` 가 A/A 흔들림에서 문턱과 블록 판 수를 정하고, 시간 상한에 끊기면 부분 자료는 안 받고 미결로 이어 채웁니다. 검사 `python3 tools/check_judge_hill.py`.
- 짝 비교 보강(9번): `noise_aa.py cmp` 에 `--pair-agg mean`(같은 시드 판 여럿은 평균으로 짝), `--pair-by-order`(키 없이 순서로 짝), 짝 안 맞는 키 세기, 짝 차이 평균의 부트스트랩 구간. 나머지(부호검정·윌콕슨·피셔·순열)는 4번에 이미 있음.
- 판 시작 흔들기(10번, 기본 꺼짐): runkit 에 `--start-noop N`(시작 무동작), `--sticky-p P`(끈적 버튼, Machado 2018), `--seed-pool 4000-4199`(`--seed-seq`), `--shake-seed S`. 같은 환경 시드 + 같은 shake-seed 면 앞선 판·시계와 상관없이 같은 흔들기. 검사 `python3 tools/check_runkit.py`.
- 색 막대그래프(11번): `py/hwblocks_colorbars.py`(색 양자화는 int32 라 uint8 넘침 없음, 영역 히스토그램·상위 막대·두 그림 거리·바뀐 픽셀 비율·색 상자 세기)와 `tools/color_bars.py hist|diff|count`. 검사 `python3 tools/check_color_bars.py`.
- 덩어리·추적(12번, 새 파일): `py/hwblocks_blobs.py` 의 `Blobs`(마스크 -> 칸 격자 덩어리: 최소 질량·합치기 거리·상자·중심·질량)와 `Tracker`(번호 붙이기: 가까운 중심 또는 IoU, 최대 이동 거리, N 번 놓치면 삭제, 속도 추정). 번호마다 문을 들던 `GateBank`(`py/hwblocks_signal.py`, N 번 안 보이면 자동 삭제, 기존 `SignalGate` 불변). runkit `--ep-start N`(첫 판 번호)·`--seed-group G`(시드 = G*100000+판 번호), `algo_feedback convert` 는 번호 없는 상자 수 경고와 같은 판 번호 겹침 오류. 전부 기본 꺼짐. 검사 `python3 tools/check_blobs.py`(손코딩 대조 포함). 자세히 docs/MANUAL.md 12번.


## 알고리즘툴 연결 (2026-12-16, 갈래 c2-algobridge-1216)

알고리즘툴(algo-fusion) 카드를 신경망툴 부품에서 바로 고를 수 있습니다. 알고리즘툴 저장소는 읽기만 합니다(위치 = 환경변수 `AF_ROOT`, 없으면 신경망툴 옆 `algo-fusion`, 그다음 `~/algo-fusion`). 알고리즘툴이 없으면 "알고리즘툴 없음" 오류 한 줄로 멈추고 조용히 넘어가지 않습니다.
- 다리: `py/hwblocks_algo.py` `AlgoLib` - `find(shape=, tag=, category=, query=)` · `get(키)`(부를 수 있는 카드, 한 번 0.05초 넘으면 경고를 세고 NaN 이면 오류) · `best(shape)`(카드 점수 가장 높은 것) · `info(키)`. 카드 목록은 `algo_fusion/library/export_hwblocks.json`, 없으면 `registry.load_all()`.
- 부품마다 기본 꺼진 `algo` 옵션(안 주면 출력이 한 비트도 안 바뀜): 화면 숫자 `HudReader(algo="digit_read 카드")` · 신호 거르기 `SignalGate(algo="persist 카드")` · 심판 `judge_hill.py run --algo noisy_opt카드 [--algo-budget B --algo-n N]`(카드가 찾은 값은 기존 문턱 규칙으로 검증해야 받음) · 보정층 `ResidualLayer(init_from="residual_fit 카드")` + `fit_init(X, B, A)`.
- 되돌려 보내기: `python3 tools/algo_feedback.py convert --objects 물체기록.jsonl --shape persist|track_life --out 문제.jsonl [--match kind=fireball]`(runkit `--log-objects` 기록 + 라벨 칸 -> 알고리즘툴 문제 꼴) 와 `python3 tools/algo_feedback.py rank --shape persist --data 문제.jsonl`(그 실제 기록 위에서 persist 카드들을 F1 로 줄 세움, 기준선 2개 포함). `rank --shape motion_filter`(convert 도 같은 모양, 물체 칸 sx,sy = 플레이어 이동 px 필요)는 알고리즘툴 움직임 거르기 카드를 F1 로 줄 세움(기준선: 전부 움직임, 보정 없는 화면 차분). `rank --shape track_life` 는 추적 카드(번호 이어 붙이기)를 IDF1(번호 일치)·번호 바뀜·조각수로 줄 세움(기준선: 틱마다 새 번호, 가까운 중심).
- 검사 `python3 tools/check_algo.py`(가짜 알고리즘툴로 읽기·기본 꺼짐 불변·옵션 켬·오류, 진짜 알고리즘툴이 있으면 그 게임 카드로도). 자세한 쓰는 법은 [docs/MANUAL.md](docs/MANUAL.md) "알고리즘툴 연결".

## 퀜4 피드백 3건 (2026-12-17, 갈래 c2-qwenfb-1217)

세 가지 모두 기본 꺼짐(안 쓰면 기존 출력 비트 그대로)입니다. 자세한 것은 [docs/MANUAL.md](docs/MANUAL.md) "퀜4 피드백 3건", [docs/HWT.md](docs/HWT.md) 15절.
- `hwrun --stream 회로.json`: 한 번 컴파일하고 표준입력 한 줄 = 한 틱(JSON 목록 또는 `{"칸":값}`), 한 줄씩 결과 출력, 기억 칸 유지, `"reset"` 줄 지원, 틀린 줄은 `{"error":..}` 뒤 이어서. 배치·JS `runner.step` 과 f32 비트 대조 `node tools/check_stream.js`. cargo 없는 기기는 다른 곳에서 만든 `hwrun` 을 복사해 `HW_HWRUN=경로` (기존 방식).
- 입력 센티널: `입력(dx, 최소=0, 최대=100, 정수=참, 없음=-1, 대신=100)` 이면 -1 이 들어올 때 100 으로 받습니다(새 블록 없음, 범위 밖 오류에 이 옵션과 문서 위치 안내). 예제 `examples/qwenfb/sentinel_*.hwt`.
- 작성 함정 3종 `review` 경고: 입력묶음 정수=참 기본값, 입력묶음 기본 범위 -1..1, 입력 칸 순서(방향 묶음이 맨 앞·묶음 펼침). 재현·고친 예제 `examples/qwenfb/trap_*.hwt`. 검사 `node tools/check_qwenfb.js`.

- #4 입력묶음 센티널: `입력묶음(..., 없음=값, 대신=값)` 기본 꺼짐. 설명은 [docs/HWT.md](docs/HWT.md) 15절, 예제 `examples/qwenfb/sentinel_group.hwt`.
  - 칸마다 다른 값을 받으려면 `입력묶음(거리, 2, 2, 최소=0, 최대=100, 없음=-1, 대신=[0, 25, 50, 100])`처럼 한 행씩 왼쪽부터 적습니다.
  - `거리[1,0]`에 -1이 들어오면 `칸읽기(거리, 1, 0)`은 50을 돌려줍니다. `대신=100`처럼 숫자 하나를 쓰면 모든 칸에 100을 씁니다.

- 블록 JSON으로 바꿀 때 `convert --keep-input-keys`를 붙이면 입력 선언 위치와 입력묶음에 쓴 키를 남겨 같은 경고를 볼 수 있습니다.

## 맥 메탈(mps)·cuda 묶음 실행 (2026-12-18, 갈래 c2-qwenfb-1217)

파이썬 토치 실행기가 맥 그래픽 칩(메탈, torch 의 `mps`)에서도 돕니다. 기본은 그대로 `cpu` 이고, 켜야만 바뀝니다.

- 켜기: `토치실행기(프로그램, 방식, 밀집, 장치="mps")`, 같은 인자가 `평가기`·`평가기만들기`·`틱기계`에도 있습니다. `장치="auto"`면 cuda -> mps -> cpu 순으로 고릅니다(`장치고르기`).
- 대조·속도: `python3 tools/check_metal.py --device mps --bench 1,1024,16384` (장치가 cpu 뿐이면 cpu 끼리 대조만).
- 실측(torch 2.8, 예시 회로 14개 x 512판, 12-18):

| 방식 | 기준 평가기와 비교 | think_trio(16,633 wire) 16384판 | 1판 |
|---|---|---|---|
| 순차 cpu | 비트까지 같음 | 20,833 판/초 | 436 판/초 |
| 순차 mps | 비트까지 같음 · 단 아주 작은 수(1.2e-38 미만)는 0 (1곳) | **48,946 판/초 (2.3배)** | 97 판/초 |
| 행렬 cpu | 근사 | 56,631 판/초 | 742 판/초 |
| 행렬 mps | 근사 · 큰 수가 상쇄되는 회로는 cpu 와 크게 다를 수 있음(think_ticks 437 wire) | 70,391 판/초 (1.2배) | 167 판/초 |

- 쓰는 법: **판을 수천 개 넘게 한꺼번에 돌릴 때만 mps.** 한 판씩이면 cpu 가 4~5배 빠릅니다. 정확해야 하면 순차 방식.
- 맥 메탈에는 희소 행렬이 없어 행렬 방식은 자동으로 밀집(`밀집=True`)으로 돕니다. 입력에 무한대가 있으면 안 됩니다.
- 러스트 실행기(`hwrun`, .hwc)와 브라우저 실행기는 맥 CPU 에서 원래 돕니다. 메탈은 파이썬 묶음 실행에만 붙었습니다.

## 라이선스 및 제3자 에셋 안내

- 본 프로젝트(`hwblocks`)의 코드와 문서는 [MIT License](LICENSE)를 따릅니다.
- 참고한 Handwired의 원저작물 라이선스 전문은 [LICENSE-HANDWIRED](LICENSE-HANDWIRED)에 보존되어 있습니다.
- 게임 벤치마크 예제(`examples/mario/` 등)에는 게임 ROM, 이미지, 사운드 등 제3자 게임 에셋이 일체 포함되지 않습니다. 실행 시 필요한 환경은 사용자가 별도로 준비해야 합니다.
