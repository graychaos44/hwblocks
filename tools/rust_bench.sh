#!/usr/bin/env bash
# Speed: Rust hwrun --bench vs JS createRunner().advance, same example, one E core, 3 runs each.
# usage: tools/rust_bench.sh [core]   (default core 8)
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
CORE=${1:-8}
$HW_PIN cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -1
BIN=rust/hwcore/target/release/hwrun
$HW_PIN cargo build --offline --release --target wasm32-unknown-unknown --manifest-path rust/hwcore_wasm/Cargo.toml 2>&1 | tail -1
WASM=rust/hwcore_wasm/target/wasm32-unknown-unknown/release/hwcore_wasm.wasm
cat > "${TMPDIR:-/tmp}/hw_js_bench.js" <<'JS'
const H = require(process.argv[2] + '/web/hwcore.js');
const fs = require('fs');
const circuit = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const N = Number(process.argv[4]);
const r = H.createRunner(H.compile(circuit));
const ticks = circuit.inputs;
for (const t of ticks) r.advance(t);
r.reset();
const t0 = process.hrtime.bigint();
let i = 0;
for (let n = 0; n < N; n++) { r.advance(ticks[i]); if (++i === ticks.length) { i = 0; r.reset(); } }
const dt = Number(process.hrtime.bigint() - t0) / 1e9;
console.log(JSON.stringify({ticks: N, seconds: +dt.toFixed(6), ns_per_tick: +(dt * 1e9 / N).toFixed(1)}));
JS
for spec in "counter_full examples/counter_full.json out/counter_full.hwc 2000000" "connect4_blocks out/connect4_blocks.circuit.json out/connect4_blocks.hwc 20000"; do
  set -- $spec
  for run in 1 2 3; do
    echo "rust $1 run$run $($(hw_pin_core $CORE) $BIN --bench $4 $3 $2)"
  done
  for run in 1 2 3; do
    echo "wasm $1 run$run $($(hw_pin_core $CORE) node tools/rust_wasm_run.js --wasm $WASM --bench $4 $3 $2)"
  done
  for run in 1 2 3; do
    echo "js   $1 run$run $($(hw_pin_core $CORE) node "${TMPDIR:-/tmp}/hw_js_bench.js" "$(pwd)" $2 $4)"
  done
done
