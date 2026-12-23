#!/usr/bin/env bash
# Node speed, JS vs wasm, pinned to cpu 8 (inside the E cores 8-23), 3 runs each. Rust native for reference: tools/rust_bench.sh
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1
CORE=${1:-8}
for spec in "counter_full examples/counter_full.json 2000000" "connect4_blocks out/connect4_blocks.circuit.json 20000"; do
  set -- $spec
  for m in js wasm; do for run in 1 2 3; do echo "advance $1 $m run$run $($(hw_pin_core $CORE) node tools/rust_wasm_bench.js $m advance $2 $3)"; done; done
done
for m in js wasm; do for run in 1 2 3; do echo "compile connect4_blocks $m run$run $($(hw_pin_core $CORE) node tools/rust_wasm_bench.js $m compile out/connect4_blocks.circuit.json 20)"; done; done
