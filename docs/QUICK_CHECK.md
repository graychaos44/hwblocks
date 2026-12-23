# 로컬에서 검사하기

브라우저로 [편집기](../web/index.html)를 열 수 있습니다. 회로 규칙은 [규격](SPEC.md)을 참고하세요. [계산기 데모](../experiments/game_calculator/demo.html)는 오프라인으로 열 수 있습니다. 데모에 외부 게임 파일은 필요하지 않습니다.

## 기본 모듈

Node.js와 Python 3, Rust 및 Cargo가 설치된 환경에서 새로 받은 사본의 최상위 폴더를 사용합니다. Cargo는 첫 빌드에서 잠금 파일에 지정된 의존성을 내려받을 수 있습니다. 아래 과정은 생성된 검사 파일을 `out/`에 씁니다.

```bash
set -eu
cargo build --locked --manifest-path rust/hwcore/Cargo.toml --bin hwrun
mkdir -p out
for c in toggle counter table counter_full duel duel_env duel_approx connect4
do
  node tools/run_node.js "examples/$c.json" > "out/$c.node.json"
  rust/hwcore/target/debug/hwrun --circuit "examples/$c.json" --export "out/$c.hwc" > /dev/null
done
python3 -B tools/make_rust_bad.py
cargo test --locked --manifest-path rust/hwcore/Cargo.toml --all-features
cargo test --locked --manifest-path rust/hwroute/Cargo.toml
python3 -B tools/check_calc.py
(cd experiments/game_calculator && python3 -B -m unittest test_calculator test_assist)
```

판단망과 계산기를 함께 검증하는 과정은 [반자동 계산기](../experiments/game_calculator/ASSIST.md)를 참고하세요. 별도 학습 자료를 사용하는 확장 실험은 이 검사에서 제외됩니다.
