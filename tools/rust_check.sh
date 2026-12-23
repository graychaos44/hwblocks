#!/usr/bin/env bash
# Stage 1 check: hwrun (Rust) vs out/<name>.node.json (JS answer). Exit non-zero on any mismatch or uncomparable file.
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
PY=$HW_PYTHON
$HW_PIN cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -2
BIN=rust/hwcore/target/release/hwrun
# wasm build of the same core, run through node's built-in WebAssembly (tools/rust_wasm_run.js)
$HW_PIN nice -n 10 cargo build --offline --release --target wasm32-unknown-unknown --manifest-path rust/hwcore_wasm/Cargo.toml 2>&1 | tail -1
WASM=rust/hwcore_wasm/target/wasm32-unknown-unknown/release/hwcore_wasm.wasm
[ -f "$WASM" ] || { echo "wasm build failed"; exit 1; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
printf '| name | ticks | native mismatches | wasm mismatches | result |\n|---|---:|---:|---:|---|\n'
bad=0; n=0
for hwc in out/*.hwc; do
  name=$(basename "$hwc" .hwc)
  node="out/$name.node.json"
  [ -f "$node" ] || continue
  n=$((n+1))
  # connect4_blocks is generated from out/connect4_blocks.circuit.json (tools/check_all.sh), the others from examples/
  if [ -f "out/$name.circuit.json" ]; then src="out/$name.circuit.json"; elif [ -f "examples/$name.json" ]; then src="examples/$name.json"; else src=""; fi
  if [ -z "$src" ]; then printf '| %s | - | - | NO INPUT SOURCE |\n' "$name"; bad=1; continue; fi
  if ! $HW_PIN "$BIN" "$hwc" "$src" > "$tmp/$name.json" 2> "$tmp/$name.err"; then
    printf '| %s | - | - | RUN FAILED: %s |\n' "$name" "$(head -c 120 "$tmp/$name.err")"; bad=1; continue
  fi
  if ! res=$($PY tools/rust_compare.py "$tmp/$name.json" "$node" 2> "$tmp/$name.diff"); then
    printf '| %s | - | - | COMPARE FAILED |\n' "$name"; bad=1; continue
  fi
  set -- $res
  nt=$1; nm=$2
  if ! $HW_PIN nice -n 10 node tools/rust_wasm_run.js --wasm "$WASM" "$hwc" "$src" > "$tmp/$name.w.json" 2> "$tmp/$name.werr"; then
    printf '| %s | %s | %s | - | WASM RUN FAILED: %s |\n' "$name" "$nt" "$nm" "$(head -c 120 "$tmp/$name.werr")"; bad=1; continue
  fi
  if ! wres=$($PY tools/rust_compare.py "$tmp/$name.w.json" "$node" 2> "$tmp/$name.wdiff"); then
    printf '| %s | %s | %s | - | WASM COMPARE FAILED |\n' "$name" "$nt" "$nm"; bad=1; continue
  fi
  set -- $wres
  wm=$2
  if [ "$nm" = 0 ] && [ "$wm" = 0 ] && [ "$1" = "$nt" ]; then r=PASS; else r=FAIL; bad=1; fi
  printf '| %s | %s | %s | %s | %s |\n' "$name" "$nt" "$nm" "$wm" "$r"
  [ -s "$tmp/$name.diff" ] && sed 's/^/    /' "$tmp/$name.diff"
  [ -s "$tmp/$name.wdiff" ] && sed 's/^/    wasm: /' "$tmp/$name.wdiff"
done
[ "$n" -gt 0 ] || { echo "no files compared"; exit 1; }
exit $bad
