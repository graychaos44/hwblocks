#!/usr/bin/env bash
# Reuse passes on the phone (Android build of hwrun --bench-run) and in wasm (node), connect4_blocks on the eval stream, 3 runs each.
# Needs out/rust_reuse/merged/connect4_blocks.circuit.json (run tools/rust_reuse_check.py first) and the stream files.
# usage: tools/rust_reuse_bench_ext.sh [variant ...]   variants: plain cse incr cse+incr table cse+table cse+incr+table  (default: plain cse incr cse+incr)
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
CARGO=${HW_CARGO:-$HOME/.cargo/bin/cargo}
NDK=${ANDROID_NDK:-$ANDROID_HOME/ndk/30.0.16248370}
VARIANTS=${*:-plain cse incr cse+incr}
CIRC=out/rust_reuse/merged/connect4_blocks.circuit.json; EVAL=out/rust_reuse/c4_eval.json; TRAIN=out/rust_reuse/c4_train.json
CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android28-clang \
  $HW_PIN "$CARGO" build --offline --release --target aarch64-linux-android --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -1
$HW_PIN "$CARGO" build --offline --release --target wasm32-unknown-unknown --manifest-path rust/hwcore_wasm/Cargo.toml 2>&1 | tail -1
cp rust/hwcore_wasm/target/wasm32-unknown-unknown/release/hwcore_wasm.wasm web/hwcore.wasm
ABIN=rust/hwcore/target/aarch64-linux-android/release/hwrun
PH=/data/local/tmp/hwcore
have_phone=0
if adb devices 2>/dev/null | awk 'NR>1 && $2=="device"{f=1} END{exit !f}'; then
  have_phone=1
  adb shell "mkdir -p $PH/reuse" && adb push "$ABIN" $PH/hwrun >/dev/null && adb shell "chmod +x $PH/hwrun" && adb push $CIRC $PH/reuse/c4.json >/dev/null && adb push $EVAL $PH/reuse/eval.json >/dev/null && adb push $TRAIN $PH/reuse/train.json >/dev/null
fi
for v in $VARIANTS; do
  opt=${v//+/,}; flag=""; [ "$v" != plain ] && flag="--opt $opt"
  tr=""; tw=""; case $v in *table*) tr="--train $TRAIN"; tw=$TRAIN; ptr="--train reuse/train.json";; *) ptr="";; esac
  for run in 1 2 3; do echo "wasm  $v run$run $($(hw_pin_core 8) node tools/rust_wasm_bench.js wasm advance $CIRC 20000 "$opt" $EVAL ${tw} 2>&1 | tail -1)"; done
  if [ $have_phone = 1 ]; then
    for run in 1 2 3; do echo "phone $v run$run $(adb shell "cd $PH && taskset f0 timeout 120 ./hwrun --bench-run 20000 reuse/c4.json --inputs reuse/eval.json $flag $ptr" | tr -d '\r')"; done
  else echo "phone $v SKIPPED: no device"; fi
done
