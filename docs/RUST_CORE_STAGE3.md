# Rust core stage 3 - raw results (2026-10-30)

Scope: the Rust core on the phone (aarch64-linux-android) and in WebAssembly (node and a headless browser).
Branch `rust-core`. Not touched: `web/hwcore.js`, `web/blocks.js`, `scopelib`, `examples/`, `library/`, `py/`, `out/*.node.json`, `out/*.hwc`, the index pages.

## Files
- `rust/hwcore/src/prun.rs` (only change in the core): `ProgramRunner<P: Borrow<Program>>` (borrowed `&Program` as before, or owned `Rc<Program>`
  for wasm), `advance_f64(&[f64])` (list of numbers, same checks and messages), `reset()`, `input_count()`, `output_count()`.
  `advance(&Value)` and `advance_f64` share one `step`. `#![forbid(unsafe_code)]` is still on the library; no new dependency.
- `rust/hwcore_wasm/` new crate (`cdylib`, deps: `hwcore`, `serde_json`; no wasm-bindgen). Hand written exports over linear memory.
- `web/hwcore_wasm.js` loader (UMD: node `require`, browser `<script>` -> `HWCoreWasm`), `web/hwcore.wasm` (332052 bytes, committed; the build is deterministic).
- `tools/rust_stage3_check.sh` (everything), `tools/rust_phone_check.py`, `tools/rust_phone_bench.sh`, `tools/rust_wasm_check.js`,
  `tools/rust_wasm_bench.js` + `.sh`, `tools/rust_wasm_browser.html`, `tools/rust_static_server.js` (serves the repo to the browser check).

## Toolchains and commands
```
# android (rustup toolchain; NDK clang only in the build command's environment)
CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android28-clang \
  ~/.cargo/bin/cargo build --offline --release --target aarch64-linux-android --manifest-path rust/hwcore/Cargo.toml   # hwrun 1006776 bytes
~/.cargo/bin/cargo build --offline --release --target wasm32-unknown-unknown --manifest-path rust/hwcore_wasm/Cargo.toml  # 332052 bytes
tools/rust_stage3_check.sh                      # builds, phone check, wasm check, browser check; exit 1 on any difference
RUST_STAGE3_FULL=1 tools/rust_stage3_check.sh   # also reruns the stage 1 and stage 2 checks (the shared runner changed)
tools/rust_phone_bench.sh ; tools/rust_wasm_bench.sh
```
All PC runs: `taskset -c 8-23`, `OMP_NUM_THREADS=1`, `CARGO_BUILD_JOBS=4`; benches pinned to cpu 8. On the phone only `/data/local/tmp/hwcore/` is used
(`hwrun`, `in/`, `hwc/`, `res/`, `run.sh`); every phone command runs alone under `timeout 60`.

## unsafe
- `hwcore` (the core): none, `#![forbid(unsafe_code)]`.
- `hwcore_wasm`: there is not one `unsafe` block. Since Rust 1.82 the `unsafe_code` lint also fires on the `#[no_mangle]` attribute of an exported
  function, so the crate is `#![deny(unsafe_code)]` and only `mod abi` (the 15 thin exported functions) has `#[allow(unsafe_code)]`.
  Memory protocol: the module owns four buffers (text in, f64 in, text out, u32 out) and hands JS their addresses (`Vec::as_ptr`, never dereferenced
  in Rust); JS fills/reads them through `memory.buffer`. Programs and runners live in id tables.
- Exports: `hw_text_in hw_num_in hw_text_out_ptr hw_text_out_len hw_bits_out_ptr hw_bits_out_len hw_compile hw_describe hw_program_free
  hw_runner_new hw_runner_free hw_runner_reset hw_advance_json hw_advance_f64 hw_collect`. The module imports nothing.
- Deeply nested JSON is dropped without recursion (`drop_flat`), so the 1 MB default wasm stack is enough; a trap (panic = abort, out of memory)
  makes the loader mark the instance dead (`core.dead`).

## 1. Phone (mobile build) vs JS
`tools/rust_phone_check.py` (pushes the 26 main circuits, 35 edge fixtures, 200 random circuits and 9 `.hwc`; JS answers from `tools/rust_compile_js.js`).
A = `hwrun --circuit` vs `web/hwcore.js` (network, statistics, every tick bit, or same rejection message and blockId).
B = `hwrun <file.hwc> <source>` vs `out/<name>.node.json`.

| part | circuits | identical (ran) | identical rejection | FAIL |
|---|---:|---:|---:|---:|
| A main (9 examples, connect4_blocks, 16 library) | 26 | 25 | 1 | 0 |
| A edge | 35 | 35 | 0 | 0 |
| A random (fuzz seed 1, first 200) | 200 | 114 | 86 | 0 |
| B `.hwc` | 9 | 9 | 0 | 0 |

NaN note (the one thing that is not bit-identical across CPUs): 15 NaN values in 2 random circuits differ from the PC answer only in the sign bit
(phone `0x7fc00000`, JS on x86 `0xffc00000`). IEEE leaves the sign of a NaN made by an invalid operation to the hardware (ARM makes the positive one,
x86 the negative one). The phone check treats "NaN with the same payload, other sign" as equal and counts them; every other bit is strictly compared.
No example, library circuit or `.hwc` file contains a NaN, so there the phone is bit-identical without any exception.
Mutation test of the gate: with `Kind::Boolean`'s magic constant changed by one the phone check reports 7 differences (5 edge, 2 fuzz) while the
examples alone still pass (so edge and random circuits are needed); the original source reports 0.

Per circuit rows (main group):
```
A. hwrun --circuit on the phone vs web/hwcore.js
| circuit | ops | ticks | bit mismatches | result |
|---|---:|---:|---:|---|
| ex_connect4 | 3955 | 40 | 0 | PASS |
| ex_connect4_blocks | - | - | - | PASS(reject) |
| ex_counter | 23 | 40 | 0 | PASS |
| ex_counter_full | 117 | 40 | 0 | PASS |
| ex_duel | 52 | 40 | 0 | PASS |
| ex_duel_approx | 24 | 40 | 0 | PASS |
| ex_duel_env | 38 | 40 | 0 | PASS |
| ex_table | 9 | 40 | 0 | PASS |
| ex_toggle | 4 | 40 | 0 | PASS |
| out_connect4_blocks | 15599 | 40 | 0 | PASS |
| lib_argmax | 40 | 32 | 0 | PASS |
| lib_bottom_empty | 67 | 32 | 0 | PASS |
| lib_connect4_move | 15599 | 32 | 0 | PASS |
| lib_cooldown | 39 | 64 | 0 | PASS |
| lib_count_equal | 29 | 32 | 0 | PASS |
| lib_counter | 12 | 64 | 0 | PASS |
| lib_direction_index | 1 | 32 | 0 | PASS |
| lib_distance | 47 | 32 | 0 | PASS |
| lib_first_true | 17 | 32 | 0 | PASS |
| lib_in_range | 9 | 32 | 0 | PASS |
| lib_index_direction | 28 | 32 | 0 | PASS |
| lib_maze | 42153 | 41 | 0 | PASS |
| lib_rising | 2 | 64 | 0 | PASS |
| lib_sichuan | 9256 | 56 | 0 | PASS |
| lib_toggle | 8 | 64 | 0 | PASS |
| lib_window_three | 81 | 32 | 0 | PASS |

```

B (9 files, 40 ticks each, 0 mismatches):
```
| name | ticks | mismatches | result |
|---|---:|---:|---|
| connect4 | 40 | 0 | PASS |
| connect4_blocks | 40 | 0 | PASS |
| counter | 40 | 0 | PASS |
| counter_full | 40 | 0 | PASS |
| duel | 40 | 0 | PASS |
| duel_approx | 40 | 0 | PASS |
| duel_env | 40 | 0 | PASS |
| table | 40 | 0 | PASS |
| toggle | 40 | 0 | PASS |
```

## 2. Wasm (node) vs web/hwcore.js
`tools/rust_wasm_check.js`: one node process, both sides do what `tools/run_node.js run()` does. Compared: network, statistics, all tick bits
(wasm side from the raw f32 bits `runner.bits()` and again from `runner.step()` values through `hex`), or both reject with the same message and blockId.
The wasm side gets the file text, so `-0` and `1e999` reach the module unchanged. Library parts are the 16 circuits with their test pairs.

| group | circuits | identical (ran) | identical rejection | FAIL |
|---|---:|---:|---:|---:|
| example (9; connect4_blocks.json is a block workspace: both reject alike) | 9 | 8 | 1 | 0 |
| out (connect4_blocks.circuit.json) | 1 | 1 | 0 | 0 |
| library (14 block parts + maze + sichuan) | 16 | 16 | 0 | 0 |
| edge | 35 | 35 | 0 | 0 |
| reject (hand written cases) | 651 | 200 | 451 | 0 |
| fixture (`-0`) | 1 | 1 | 0 | 0 |
| nan | 14 | 8 | 6 | 0 |
| long (examples shuffled, 1200 ticks) | 9 | 9 | 0 | 0 |
| fuzz (seed 1, 1500) | 1500 | 853 | 647 | 0 |
| total | 2236 | 1131 | 1105 | 0 |

Mutation test: with the same one-constant change in the wasm build the check reports 23 differences (5 edge, 1 reject, 17 fuzz) and exits 1.
In node the sign of a NaN is the same as in JS (both x86), so no exception is needed here.

Browser: `tools/rust_wasm_browser.html` served by `tools/rust_static_server.js` (`.wasm` as `application/wasm`, so `instantiateStreaming` is used),
HeadlessChrome 153 (`~/.cache/ms-playwright/.../chrome-headless-shell`): 8 examples + connect4_blocks, 40 ticks each, raw bits vs `hwcore.js`:
0 mismatches, statistics same, `"ok":true`. The check skips with a message when no headless chrome is found.

## 3. Speed
Same machine, cpu 8 (E core) for PC runs, 3 runs each. advance = `hwrun --bench` (Rust, `.hwc` runner of stage 1) / `createRunner().advance`
(JS) / wasm `runner.advance(list)` through `hwcore_wasm.js` (list of numbers into a Float64Array, one export call per tick, new `Vec<f64>` inside).
Phone: `taskset f0` = the 4 big cores (cpu4-7, 2.7 GHz), "any" = not pinned. Median of 3, ns per tick:

| advance ns/tick | PC JS | PC Rust | PC wasm | phone big | phone any |
|---|---:|---:|---:|---:|---:|
| counter_full (117 ops, 2,000,000 ticks) | 1494.1 | 600.8 | 945.0 | 1601.5 | 1719.3 |
| connect4_blocks (15599 ops, 20,000 ticks) | 161253.7 | 62578.3 | 111159.8 | 190456.9 | 190772.8 |

Compile of connect4_blocks.circuit.json, ms, median of 3 runs. "mean" = mean of 20 compiles in one process, "first" = first compile in the process:

| compile ms | PC JS | PC Rust | PC wasm | phone big | phone any |
|---|---:|---:|---:|---:|---:|
| mean of 20 | 62.9 | 17.6 | 54.9 | 73.2 | 72.9 |
| first | 181.9 | 23.9 | 187.5 | 72.0 | 73.7 |
Parse is excluded for JS and native Rust (JSON already parsed); the wasm figure includes UTF-8 encoding of the text and the JSON parse inside the module
(JS parse + compile: 58.8 - 65.7 ms mean, so parse is a small part of the JS number). Wasm "first" is as slow as JS "first": the wasm code runs in the
baseline tier until the engine optimises it.

Raw lines:
```
(node, tools/rust_wasm_bench.sh, taskset -c 8)
advance counter_full js run1..3   1601.6 1494.1 1490.8        wasm 945.6 945 943
advance connect4_blocks js        160240.1 161253.7 162013.9  wasm 109361.3 111159.8 111724.8
compile connect4_blocks js  first 187.039 180.82 181.887  mean 63.333 62.874 62.383  (parse+compile mean 62.094 65.662 58.845)
compile connect4_blocks wasm first 185.447 188.098 187.51 mean 54.492 54.878 55.44
(native rust, tools/rust_bench.sh and rust_compile_bench.sh, cpu 8)
advance counter_full rust         600.6 600.8 601.2         connect4_blocks 62169.9 62578.3 62872.7
compile connect4_blocks rust      first 24.731 23.876 23.780  mean 17.643 17.918 17.503
(phone, tools/rust_phone_bench.sh)
big: counter_full 1601.5 1581.1 1698.3; connect4_blocks 187162.6 190498.8 190456.9; compile first 72.018 70.769 72.297 mean 73.464 72.688 73.244
any: counter_full 1712.1 1741.5 1719.3; connect4_blocks 191793.7 190772.8 189219.1; compile first 73.674 74.637 71.552 mean 72.868 72.456 76.594
```

## 4. Other checks after the `prun.rs` change
`RUST_STAGE3_FULL=1 tools/rust_stage3_check.sh` (rc 0, 1 min 11 s): stage 1 `tools/rust_check.sh` 9/9 PASS; stage 2 `tools/rust_compile_check.sh` total 15738,
FAIL 0; `cargo test --offline --release` in `rust/hwcore`: all pass. Whole-run log: `out/stage3_run.txt` (git-ignored).

## Limits and what is left
- Objects given to `core.compile()` go through `JSON.stringify` (-0, Infinity, lone surrogates change); give the JSON text to keep them (the checks do).
- The loader's `step()`/`bits()` copy per tick; `advance()` does not (the speed figures are `advance`).
- The wasm module has one memory; after a trap `core.dead` is true and `load()` must be called again. No panic was seen in any corpus (stage 2 fuzz + this stage).
- Not done: pinning the NaN sign to JS on ARM (not possible to make the same for all hardware), `disabled` cells option of `compile` (not in the export list),
  wiring `web/index.html` to the wasm core (index pages were not to be changed), a `.hwc` writer/reader export in the wasm API.
- The phone figures are for the tested mobile environment; wasm speed on the phone's browser was not measured.

## 속도 회귀 고침 (speed regression fix)
Cause: the NaN rule of 2b (`js_add`/`js_mul`: "both operands NaN -> second operand") was applied to every term of every row sum, a select in the
add chain of every row (longer dependency chain, extra NaN tests per term). Counter_full went 408 -> 600 ns/tick, connect4_blocks 46.5 -> 63.7 us
(bisect by the team lead on cpu 8: 2abfd1b 406-410, b6c272d 407-408, e54c1c5 600-601, f8cf053 600).

Fix (`rust/hwcore/src/jsnum.rs`, used by `runner.rs` and `prun.rs`), no output bit changes:
- `layer_sums`: the hot path is the plain f32 multiply-add of stage 1 (`v += w * x`, over slices, no per-term test). After each row one OR of
  `v.is_nan()` into a flag. NaN is sticky (NaN + anything is NaN), so a layer without a NaN row sum cannot have had a NaN on the way. Only a layer
  that has a NaN row is summed again by the `#[cold] #[inline(never)]` function `layer_sums_nan`, which applies the node rule per add (both NaN: the
  second operand; the product `w*x` cannot be NaN twice because the coefficient is finite).
- `mul_gate` (reglu `v * gate`): plain multiply, the rule is applied only when the product is NaN.
- Generated code: the inner loop is the same multiply-add as before 2b; per row one `ucomiss` + `or`, per reglu row one compare after the multiply.
  The slice form removes the per-term index arithmetic of the old loop, so the result is also faster than the 2abfd1b numbers.

Before / after, cpu 8, median of 3 (PC Rust = stage-1 `.hwc` runner `hwrun --bench`, wasm and phone = `prun` runner):
| advance ns/tick | before (f8cf053) | 2abfd1b (original) | after fix |
|---|---:|---:|---:|
| PC Rust counter_full | 600.8 | 410 | 350.3 (347.5 353.7) |
| PC Rust connect4_blocks | 62578 | 46800 | 31780 (31623 31797) |
| PC wasm counter_full | 945.0 | - | 785.5 (792.8 784.4) |
| PC wasm connect4_blocks | 111160 | - | 87696 (87379 88914) |
| phone big cores counter_full | 1601.5 | - | 951.8 (898.2 966.7) |
| phone big cores connect4_blocks | 190457 | - | 97380 (96955 98761) |
| phone any core counter_full | 1719.3 | - | 971.3 (970.2 1007.9) |
| phone any core connect4_blocks | 190772 | - | 97457 (97435 97466) |
PC JS for reference: 1492-1555 ns and 159-162 us (unchanged). Compile of connect4_blocks (not touched by the fix): Rust mean 22.7 ms, first 26-28 ms
(machine was busy with the phone transfers; the 2b run measured 19-22 ms), wasm mean 54.3 ms, phone 72-76 ms.
The old tree (2abfd1b) was rebuilt in a scratch directory and measured in the same session: 409.6 410.7 412.6 ns and 46809 46716 ns.

Checks after the fix (all rc 0):
| check | result |
|---|---|
| `tools/rust_check.sh` | 9 of 9 PASS, 0 mismatches |
| `tools/rust_compile_check.sh` | 15,738 circuits, 8,840 identical runs, 6,898 identical rejections, 0 FAIL (NaN group 14: 8 + 6, same bits as before) |
| `tools/rust_export_check.sh` | 299 circuits: 256 byte-identical to Python with stage-1 bits equal, 43 Python-did-not-export (stage-1 bits equal), 0 FAIL |
| `RUST_STAGE3_FULL=1 tools/rust_stage3_check.sh` | rc 0: android binary rebuilt and run on the phone (261 circuit runs + 9 .hwc runs, all identical; 15 NaN values differ from x86 JS only in the sign bit, as before), wasm rebuilt (331,928 bytes, `web/hwcore.wasm` re-committed) and identical in node (2,236 circuits, 0 FAIL) and in headless Chrome (9 files, 0 mismatches) |
| `cargo test --release` | 8 tests pass |
