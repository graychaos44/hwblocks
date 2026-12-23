#!/usr/bin/env bash
# Stage 2 check: Rust compiler (hwrun --circuit) vs web/hwcore.js, network + statistics + tick bits, plus rejection cases
# and long shuffled runs. Output below out/rust_compile/. Exit non-zero on any difference or uncomparable circuit.
# Extra arguments go to tools/rust_compile_check.py (e.g. --dirs connections/closed --noinputs). Default: 5 fuzz seeds x 3000.
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
$HW_PIN cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -2
exec python3 tools/rust_compile_check.py --fuzz 5 3000 "$@"
