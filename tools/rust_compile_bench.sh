#!/usr/bin/env bash
# Compile time, Rust vs JS, on one E-core (cpu 8). Parse time excluded; "first" = first compile in the process
# (JS is still cold: no JIT warm-up), "mean" = mean of N further compiles. 3 runs each.
# Usage: tools/rust_compile_bench.sh [circuit.json] [N]
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
f=${1:-out/connect4_blocks.circuit.json}; n=${2:-20}
$HW_PIN cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -1
echo "circuit: $f  N=$n  pinned to cpu 8"
for i in 1 2 3; do echo "rust run $i: $($(hw_pin_core 8) rust/hwcore/target/release/hwrun --compile-bench "$n" "$f")"; done
for i in 1 2 3; do echo "js   run $i: $($(hw_pin_core 8) node tools/rust_compile_bench.js "$f" "$n")"; done
