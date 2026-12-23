#!/usr/bin/env bash
# Speed of the Android build of hwrun on the phone (adb), 3 runs each, one process at a time, only /data/local/tmp/hwcore/.
# "big" = pinned to the 4 big cores (cpu4-7, taskset f0), "any" = no pinning. Exits 3 when no device.
# usage: tools/rust_phone_bench.sh [android-hwrun-binary]
cd "$(dirname "$0")/.." || exit 2
BIN=${1:-rust/hwcore/target/aarch64-linux-android/release/hwrun}
adb devices 2>/dev/null | awk 'NR>1 && $2=="device"{f=1} END{exit !f}' || { echo "SKIPPED phone bench: no device in adb devices"; exit 3; }
PH=/data/local/tmp/hwcore
adb shell "mkdir -p $PH/in $PH/hwc" && adb push "$BIN" $PH/hwrun >/dev/null && adb shell "chmod +x $PH/hwrun" || exit 1
adb push out/connect4_blocks.hwc $PH/hwc/ >/dev/null; adb push out/counter_full.hwc $PH/hwc/ >/dev/null
adb push out/connect4_blocks.circuit.json $PH/in/out_connect4_blocks.json >/dev/null; adb push examples/counter_full.json $PH/in/ex_counter_full.json >/dev/null
adb shell "uname -m; getprop ro.product.model" | tr '\n' ' '; echo
for pin in "f0 big" "ff any"; do
  set -- $pin
  for run in 1 2 3; do echo "phone($2) counter_full advance run$run $(adb shell "cd $PH && taskset $1 timeout 60 ./hwrun --bench 2000000 hwc/counter_full.hwc in/ex_counter_full.json")"; done
  for run in 1 2 3; do echo "phone($2) connect4_blocks advance run$run $(adb shell "cd $PH && taskset $1 timeout 60 ./hwrun --bench 20000 hwc/connect4_blocks.hwc in/out_connect4_blocks.json")"; done
  for run in 1 2 3; do echo "phone($2) connect4_blocks compile run$run $(adb shell "cd $PH && taskset $1 timeout 60 ./hwrun --compile-bench 20 in/out_connect4_blocks.json")"; done
done
