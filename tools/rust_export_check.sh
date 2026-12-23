#!/usr/bin/env bash
# Stage 2b: .hwc written by Rust (hwrun --circuit X --export) vs .hwc written by Python (py/hwblocks_load.py --export): bytes must
# be identical; the Rust-written file is then run by the stage-1 hwrun and its bits compared with the JS answer.
# Needs out/rust_compile/ (run tools/rust_compile_check.sh first). Output in out/rust_s2b/. Exit 1 on any difference.
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
$HW_PIN cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -1
exec python3 tools/rust_export_check.py "$@"
