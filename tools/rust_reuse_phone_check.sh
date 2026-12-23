#!/usr/bin/env bash
# The reuse passes on the phone give the same tick bits as the host plain run (connect4_blocks, eval stream, 5000 ticks).
# usage: tools/rust_reuse_phone_check.sh [opt ...]   (default: cse incr cse,incr)
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
OPTS=${*:-cse incr cse,incr}
ABIN=rust/hwcore/target/aarch64-linux-android/release/hwrun; PH=/data/local/tmp/hwcore
CIRC=out/rust_reuse/merged/connect4_blocks.circuit.json; tmp=$(mktemp -d)
adb devices | awk 'NR>1 && $2=="device"{f=1} END{exit !f}' || { echo "SKIPPED: no phone"; exit 3; }
adb shell "mkdir -p $PH/reuse" && adb push $ABIN $PH/hwrun >/dev/null && adb shell "chmod +x $PH/hwrun" && adb push $CIRC $PH/reuse/c4.json >/dev/null && adb push out/rust_reuse/c4_train.json $PH/reuse/train.json >/dev/null
$HW_PIN rust/hwcore/target/release/hwrun --circuit $CIRC > $tmp/host.json || exit 1
rc=0
for o in $OPTS; do
  extra=""; case $o in *table*) extra="--train reuse/train.json";; esac
  adb shell "cd $PH && ./hwrun --circuit reuse/c4.json --opt $o $extra > reuse/out.json; echo rc=\$?" | tr -d '\r' | grep -q rc=0 || { echo "$o: phone run failed"; rc=1; continue; }
  adb pull $PH/reuse/out.json $tmp/phone.json >/dev/null
  python3 - "$tmp/host.json" "$tmp/phone.json" "$o" <<'PY' || rc=1
import json, sys
a = json.load(open(sys.argv[1]))['ticks']; b = json.load(open(sys.argv[2]))['ticks']
mism = abs(len(a) - len(b)) + sum(1 for x, y in zip(a, b) for k in ('cells', 'nextCells', 'outputs') for n in x['bits'][k] if x['bits'][k][n] != y['bits'][k].get(n))
print('phone opt=%s ticks=%d bit mismatches vs host plain: %d' % (sys.argv[3], len(b), mism)); sys.exit(1 if mism else 0)
PY
done
rm -rf $tmp; exit $rc
