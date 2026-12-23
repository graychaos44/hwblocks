#!/usr/bin/env bash
# Malformed .hwc test: out/rust_bad/bad_*.hwc must end with exit 1 and an error message (exit 101 = panic = fail);
# out/rust_bad/ok_*.hwc must still run (unknown section / longer header are allowed by the format).
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
$HW_PYTHON tools/make_rust_bad.py || exit 2
$HW_PIN cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -1
BIN=rust/hwcore/target/release/hwrun
$HW_PIN nice -n 10 cargo build --offline --release --target wasm32-unknown-unknown --manifest-path rust/hwcore_wasm/Cargo.toml 2>&1 | tail -1
WASM=rust/hwcore_wasm/target/wasm32-unknown-unknown/release/hwcore_wasm.wasm
fail=0; nbad=0; nok=0
for f in out/rust_bad/*.hwc; do
  name=$(basename "$f" .hwc)
  err=$($HW_PIN "$BIN" "$f" examples/counter_full.json 2>&1 >/dev/null); code=$?
  case "$name" in
    bad_*) nbad=$((nbad+1))
      if [ "$code" = 1 ] && [ -n "$err" ] && ! grep -q panicked <<<"$err"; then r=REJECTED; else r="WRONG(exit=$code)"; fail=1; fi ;;
    ok_*) nok=$((nok+1))
      if [ "$code" = 0 ]; then r=LOADS; else r="WRONG(exit=$code)"; fail=1; fi ;;
  esac
  werr=$($HW_PIN nice -n 10 node tools/rust_wasm_run.js --wasm "$WASM" "$f" examples/counter_full.json 2>&1 >/dev/null); wcode=$?
  case "$name" in
    bad_*) if [ "$wcode" = 1 ] && [ -n "$werr" ] && ! grep -qi 'trap\|unreachable\|panick' <<<"$werr"; then wr=REJECTED; else wr="WRONG(exit=$wcode)"; fail=1; fi ;;
    ok_*) if [ "$wcode" = 0 ]; then wr=LOADS; else wr="WRONG(exit=$wcode)"; fail=1; fi ;;
  esac
  printf '%-40s native=%-9s wasm=%-9s %s\n' "$name" "$r" "$wr" "$(head -c 90 <<<"$err")"
done
echo "bad=$nbad ok=$nok fail=$fail"
exit $fail
