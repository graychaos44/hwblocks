#!/usr/bin/env bash
# Stage 3 check: (1) Android build of hwrun on the phone vs the JS answers, (2) wasm build vs web/hwcore.js in node,
# (3) wasm in a headless browser, if one is installed. Exit non-zero on any difference or build failure.
# A missing phone (or browser) is skipped with a message; set RUST_REQUIRE_PHONE=1 / RUST_REQUIRE_BROWSER=1 to make that a failure.
# RUST_STAGE3_FULL=1 also reruns the stage 1 and stage 2 checks (the shared runner code is used by all stages).
# Builds: ~/.cargo/bin/cargo (rustup, has the android and wasm targets); NDK clang is set for the android build command only.
cd "$(dirname "$0")/.." || exit 2
. tools/hw_env.sh
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
CARGO=${HW_CARGO:-$HOME/.cargo/bin/cargo}
NDK=${ANDROID_NDK:-$ANDROID_HOME/ndk/30.0.16248370}
ABIN=rust/hwcore/target/aarch64-linux-android/release/hwrun
rc=0
note() { printf '\n== %s ==\n' "$*"; }

note "build: android (aarch64-linux-android28)"
if [ -x "$CARGO" ] && [ -d "$NDK" ]; then
  CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android28-clang \
    $HW_PIN "$CARGO" build --offline --release --target aarch64-linux-android --manifest-path rust/hwcore/Cargo.toml 2>&1 | tail -2
  [ -x "$ABIN" ] || { echo "android build failed"; rc=1; }
else echo "no rustup cargo or no NDK: android build skipped"; ABIN=; fi

note "build: wasm (wasm32-unknown-unknown) -> web/hwcore.wasm"
if [ -x "$CARGO" ]; then
  $HW_PIN "$CARGO" build --offline --release --target wasm32-unknown-unknown --manifest-path rust/hwcore_wasm/Cargo.toml 2>&1 | tail -2
  W=rust/hwcore_wasm/target/wasm32-unknown-unknown/release/hwcore_wasm.wasm
  if [ -f "$W" ]; then
    cp "$W" web/hwcore.wasm; echo "web/hwcore.wasm $(wc -c < web/hwcore.wasm | tr -d " ") bytes"
    git diff --quiet -- web/hwcore.wasm 2>/dev/null || echo "note: web/hwcore.wasm differs from the committed one (rebuild, commit it)"
  else echo "wasm build failed"; rc=1; fi
else echo "no rustup cargo: wasm build skipped"; rc=1; fi

if [ "${RUST_STAGE3_FULL:-0}" = 1 ]; then
  note "stage 1 and 2 checks (host build)"
  log=$(mktemp)
  tools/rust_check.sh > "$log" 2>&1 || rc=1; tail -12 "$log"
  tools/rust_compile_check.sh > "$log" 2>&1 || rc=1; tail -14 "$log"
  rm -f "$log"
fi

note "phone: hwrun on the Android device vs JS"
if [ -n "$ABIN" ]; then
  python3 tools/rust_phone_check.py "$ABIN"; p=$?
  if [ $p = 3 ]; then [ "${RUST_REQUIRE_PHONE:-0}" = 1 ] && { echo "phone required but missing"; rc=1; } || echo "(skipped, not an error)"
  elif [ $p != 0 ]; then rc=1; fi
else echo "SKIPPED phone check: no android binary"; [ "${RUST_REQUIRE_PHONE:-0}" = 1 ] && rc=1; fi

note "wasm in node vs web/hwcore.js"
$HW_PIN node tools/rust_wasm_check.js "$@" || rc=1

note "wasm in a headless browser vs web/hwcore.js"
CH=$(ls -d "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell 2>/dev/null | head -1)
[ -n "$CH" ] || CH=$(command -v chromium chromium-browser google-chrome 2>/dev/null | head -1)
if [ -z "$CH" ]; then echo "SKIPPED browser check: no headless chrome found"; [ "${RUST_REQUIRE_BROWSER:-0}" = 1 ] && rc=1
else
  tmp=$(mktemp -d); node tools/rust_static_server.js . "$tmp/port" & srv=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$tmp/port" ] && break; sleep 0.3; done
  out=$(timeout 120 "$CH" --no-sandbox --disable-gpu --virtual-time-budget=30000 --dump-dom "http://127.0.0.1:$(cat "$tmp/port")/tools/rust_wasm_browser.html" 2>/dev/null | grep -o 'BROWSER_RESULT.*' | sed 's/<\/body>.*//')
  kill "$srv" 2>/dev/null; rm -rf "$tmp"
  echo "$out" | head -c 2500; echo
  case "$out" in *'"ok":true}') echo "browser check: all identical";; *) echo "browser check: FAIL"; rc=1;; esac
fi
echo; [ $rc = 0 ] && echo "stage 3 check: OK" || echo "stage 3 check: FAILED"
exit $rc
