# Rust core stage 2 - raw results (2026-10-30)

Scope: port of `lower`, `compile` and `statistics` of `web/hwcore.js` to Rust (same crate `rust/hwcore`), plus a runner for the
compiled program and the binary mode `hwrun --circuit`. Branch `rust-core`. Not touched: `web/hwcore.js`, `web/blocks.js`,
`scopelib`, `examples/`, `library/`, `out/*.node.json`, `out/*.hwc`.

## Files
- `rust/hwcore/src/jsnum.rs` JS number helpers (fround, Math.min/max with NaN and -0, 2**n, truthiness, String(value) for messages)
- `rust/hwcore/src/lower.rs` `lower` (min/max/abs/clamp/divide/and/or/not, `__lower<n>` ids, blockId on errors)
- `rust/hwcore/src/compile.rs` `compile` (facts/forms, emit with flattening and constant folding, three compare forms, memory
  rejection + recompile, layers/CSR), `network_json` (= `network()` of tools/run_node.js), `statistics_json`
- `rust/hwcore/src/prun.rs` `ProgramRunner`: tick runner on wire numbers, a literal port of `createRunner().advance` (same checks, same messages)
- `rust/hwcore/src/bin/hwrun.rs` new modes `--circuit <circuit.json> [--noinputs]`, `--compile-bench N <circuit.json>`
- `rust/hwcore/tests/compile.rs` (cargo test: examples vs `out/*.node.json`, bad circuits are errors)
- `rust/hwcore/Cargo.toml`: only dependency still `serde_json`; feature `unbounded_depth` added (the block-workspace JSON nests deeper than 128)
- tools: `rust_compile_check.sh` (+ `.py` driver), `rust_compile_js.js`, `rust_compile_prep.js`, `rust_compile_cases.js`,
  `rust_compile_fuzz.js`, `rust_compile_coverage.js`, `rust_compile_bench.sh` (+ `.js`), `tools/fixtures/rust_neg_zero_literal.circuit.json`

`#![forbid(unsafe_code)]` is still on the library; no new dependency; `cargo build --offline --release` works.

## Commands
```
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
taskset -c 8-23 cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml
tools/rust_compile_check.sh          # everything below (about 40 s); exit 1 on any difference. Output in out/rust_compile/
tools/rust_compile_check.py --dirs connections connections/closed connections/frozen --noinputs --only connections,closed,frozen   # extended corpus (about 9 min)
tools/rust_compile_bench.sh          # compile time, cpu 8
tools/rust_check.sh                  # stage 1 check, unchanged, still passes
(cd rust/hwcore && cargo test --offline --release)
```
Per circuit the driver runs `node tools/run_node.js`'s `run()` (all in one node process, `tools/rust_compile_js.js`) and
`hwrun --circuit`. Both succeed: `network` (ops kind/terms hex/bias hex/gate/gateBias/candidates, next, outputs),
`statistics` (deep equal, JSON) and every tick bit (cells, nextCells, outputs) must be identical. Both fail: message text
and `blockId` must be identical. Anything else is FAIL.

## Result (tools/rust_compile_check.sh, rc=0)
| group | circuits | identical (ran) | identical rejection | FAIL |
|---|---:|---:|---:|---:|
| example (examples/*.json) | 9 | 8 | 1 | 0 |
| out (out/*.circuit.json = connect4_blocks) | 1 | 1 | 0 | 0 |
| library (14 block parts + maze + sichuan, with their test pairs as inputs) | 16 | 16 | 0 | 0 |
| edge (fixtures written by tools/edge_test.js) | 35 | 35 | 0 | 0 |
| reject (hand written cases, see below) | 208 | 65 | 143 | 0 |
| fixture (literal `-0` JSON) | 1 | 1 | 0 | 0 |
| long (examples shuffled, 1200 ticks) | 9 | 9 | 0 | 0 |
| fuzz1..5 (random circuits, 3000 each) | 15000 | 9405 | 5595 | 0 |
| total | 15279 | 9540 | 5739 | 0 |

Notes
- `examples/connect4_blocks.json` is a block workspace, not a circuit: JS and Rust both reject it with the same message
  (the circuit made from it is `out/connect4_blocks.circuit.json`, row `out`).
- Table rows of every circuit: `out/rust_compile/final.md` (set `RUST_CHECK_ALL_ROWS=1` to print reject/edge/fuzz rows too).
- Library rows (network ops / ticks, all `same`, 0 bit mismatches): argmax 40/32, bottom_empty 67/32, connect4_move 15599/32,
  cooldown 39/64, count_equal 29/32, counter 12/64, direction_index 1/32, distance 47/32, first_true 17/32, in_range 9/32,
  index_direction 28/32, maze 42153/41, rising 2/64, sichuan 9256/56, toggle 8/64, window_three 81/32.
- Examples: connect4 3955 ops, counter 23, counter_full 117, duel 52, duel_approx 24, duel_env 38, table 9, toggle 4 (40 ticks each);
  connect4_blocks 15599 ops (40 ticks).
- Library circuits are built like `tools/check_library.js` does (`B.compileState(workspace(item))`), into `out/rust_compile/library/`
  (not into `out/library`). The `.test.json` expected values are checked by `tools/check_library.js` against JS; here JS and Rust are
  compared with each other on the same inputs.

### Long runs
Each example (and connect4_blocks) with its input rows shuffled (python `random.Random(20261030)`, whole shuffled copies appended
until >= 1200 ticks): 1200 ticks x (cells + nextCells + outputs) each, 0 mismatches for all 9 circuits.
The stage-1 `.hwc` runner is unchanged (`tools/rust_check.sh` still 9/9 PASS).

### Rejection cases (143 identical rejections in `reject`, plus 1085..1154 per fuzz seed)
Sources: `tools/edge_test.js` (bad divisors 0,-2,3,10,2^-149, non 0/1 input to and/or/not, bad epsilons 0,-1,2^-149,
onehot runtime failures), `tools/reject_test.py` (divisors, real inputs to and/or/not, reversed clamp, onehot 0/0, 1/1, .5/.5),
plus about 190 cases written by `tools/rust_compile_cases.js` that reach every `need(...)`/`throw` of `lower` and `compile`:
duplicate/empty/non-string part ids, null/number/string/array parts, unknown ref, cycle (self and two part), unknown/missing op,
unregistered source, term shape errors, f32 overflow in coefficient/bias/constant/cell range/input, cell policy/name/id/min/max/
initial/grid errors (grid 3, 0, -1, null, string, 2^-150, 2^128, initial not on grid), onehot errors, output errors, memory cell
errors (no next, unknown next, runtime out of range), compare relation/epsilon errors, index candidates errors, select with
non-0/1 condition at run time, top-level shape errors, input tick errors (length, unknown name, null, string, out of range,
grid, f32 overflow), blockId propagation (outer part, inner part first, falsy `0`, object value, lower errors).
Messages and blockId are identical, including V8's own TypeError texts that JS produces for some malformed JSON
(`p.bitInputs.every is not a function`, `(json.onehot || []).map is not a function`,
`Cannot read properties of null (reading 'id')`).
`tools/block_edge_test.js` and `tools/library_edge_test.js` test the block-to-circuit step (`web/blocks.js`), which is not part of
this port; the circuits they produce on success are covered by the library group. `tools/fixtures/` holds block workspaces only.

### Fuzz and coverage
`tools/rust_compile_fuzz.js <dir> <seed> <count>`: random circuits (all ops incl. min/max/abs/clamp/divide/and/or/not, bit/int/
real/half/quarter/wide/unbounded cells, grids, memory cells whose next is sometimes unprovable, forward references by shuffling part
order, random blockIds, epsilons, -0 constants, out of range ticks 0.2%). 5 seeds x 3000. Compiler paths reached (counted with the
JS compiler by `tools/rust_compile_coverage.js`, fuzz only): 11420 compiled circuits, 1451 with memory rejection + recompile,
46982 short compares, 31948 long (`positive` sign chain) compares, 1072 approximate (epsilon) compares, 62942 index ops,
588215 reglu, 616824 affine, 37343 boolean ops; largest circuit 1541 ops. The other groups add 42153-op maze, 15599-op connect4.

### Does the check bite? (mutation test, scratch copy of the crate, not committed)
One edit at a time in `compile.rs`, then `rust_compile_check.py --fuzz 2 1500`; FAIL count > 0 means caught.
| edit | FAIL |
|---|---:|
| drop the +0 test of the bias in affine flattening (`Object.is(bias,0)`) | 60 |
| two-term inner row allowed in flattening (`terms.length > 1` -> `> 2`) | 271 |
| index sharing off | 4 |
| select narrowing: `>` true branch without `k+step` | 1 (targeted case `select_mem_gt_yes`) |
| select narrowing: `>=` false branch without `k-step` | 4 |
| select narrowing: `>` false branch `k` -> `k+1` | 1 (`select_mem_gt_no_zero`) |
| select narrowing: `==` true branch only lower bound | 1 |
| short-compare size test `<=` -> `<` | 8 |
| `positive`: 24 -> 23 | 1708 |
| `positive`: ceil -> floor of log2 | 2214 |
| reglu constant: `max(0,g)` -> `g` | 344 |
| boolean constant without bit rounding | 61 |
| boolean grid `1` -> null | 134 |
| rangeOperation max/min mixed up | 535 |
| form `size` uses min instead of max | 107 |
| index min uses max | 1286 |
| depth capped | 3675 |
| bit test `grid >= 1` -> `> 1` | 4215 |
| lowPower starts one binade lower | 3365 |
Not caught (all judged equivalent): `!inner.finite` in flattening (the compare difference row always has two terms, so the
earlier `terms.length > 1` break fires first - the flag is dead code in JS too); lowPower starting one binade higher (the loop
halves to the same value); `gain` without f32 rounding (coefficients are rounded again by `number()`). Removing the finite test of
the constant fold made the Rust binary loop forever on non-finite input (JS would too); a guard now ends that loop.

### Extended corpus (not part of the default run)
`connections/*.circuit.json`, `connections/closed`, `connections/frozen`: 245 circuits (up to 6.4 MB, 48390 ops, they carry
`learnedConnections` and have no `inputs`, run with `--noinputs` = compile only): network and statistics identical for all 245
(`out/rust_compile/extended.md`, about 9 min, mostly python JSON comparison).

## Bench (tools/rust_compile_bench.sh, connect4_blocks.circuit.json, 15599 ops, pinned to cpu 8, parse excluded)
`first` = first compile in the process (JS cold, no warm-up), `mean` = mean of 20 further compiles.
| run | Rust first ms | Rust mean ms | JS first ms | JS mean ms |
|---:|---:|---:|---:|---:|
| 1 | 25.6 | 16.3 | 174.7 | 53.7 |
| 2 | 25.4 | 16.7 | 185.3 | 59.6 |
| 3 | 25.4 | 16.2 | 171.9 | 52.1 |
Rust is about 7x faster cold and 3.3x faster warm. Rust time includes building the same `network` data structures, not printing.
Whole `hwrun --circuit` on this circuit also parses a 6 MB JSON and prints the network.

## Differences kept on purpose, and what is not covered
- JS quirks reproduced, not fixed: user-supplied `rangeOperation`/`bitInputs` survive on abs/divide/and/or/not parts (the
  default branch strips them only for other ops); `blockId` of an error comes from the loop part that started the failing
  recursion, `||=` semantics (a falsy blockId such as 0 is overwritten); `bias` `-0` blocks affine flattening; clamp's inner max
  has no blockId; `Math.log2`-based integer test for a cell `grid` is done with Rust `f64::log2` (identical for powers of two;
  an exotic non power of two double within 1e-16 of a power could differ).
- Divide check uses an exact power-of-two bit test instead of `Number.isInteger(Math.log2(d))` (same result once `f(d)===d`).
- `lowPower`/`positive` use exponent bits / `f64::log2`: results equal for all f32 inputs; not proven for arbitrary doubles.
- (2b) Number literals such as `1e999` now behave like JS, see 2b.
- Malformed JSON text, a root that is not an object, a `learnedConnections` that is not an array/string, and `adapters` that
  are not objects are only handled approximately (error, but message may differ).
- (2b) NaN/Infinity bit patterns are now compared and match, see 2b.
- (2b) `get` is now an explicit stack machine; no big thread stack. Where JS runs out of stack Rust still succeeds, see 2b.
- `Program::disabled` (the recompile set) is not part of the compared output (JS `run_node` does not print it); it is exercised
  through the network differences it causes (cases `mem_*`, `select_mem_*`, fuzz).
- The block editor step (`web/blocks.js`) and the Python builder (`py/`) are not ported. wasm, Android, PyO3 are stage 3.
- (2b) `.hwc` export from Rust exists now, see 2b. The two runners are still separate code (`runner.rs` on packed layers, `prun.rs` on wires).

## 관리자 감리 (10-30)
- 지킬 파일(web·scopelib·examples·library·py, out 정답)은 바뀌지 않았다. `forbid(unsafe_code)` 그대로다.
- `tools/rust_compile_check.sh` 를 다시 돌렸다: 15,279건, 다름 0, rc=0, 38초.
- 소넷 도구를 쓰지 않은 관리자 따로 대조(망·통계·틱 비트):
  - 1단계 감리 때 섞어 만든 긴 입력 5개(1500틱, 사목 300틱): 다름 0.
  - connections 회로 표본 60개: 다름 0.
  - v15 망가진 블록판 30개와 프리셋 9개를 blocks.js 로 회로로 만든 39개: 다름 0.
- 컴파일 속도를 다시 쟀다(사목, 15,599연산): 러스트는 처음 25.6~27.2ms, 평균 18.4~19.7ms. JS 는 처음 186~211ms, 평균 59.2~59.8ms.

# 2b - closing the gaps (2026-10-30)

New in 2b: `.hwc` export from Rust, NaN/Infinity bit patterns, JSON number literals like JS, no dependence on a big stack.
Same rules: `web/hwcore.js`, `web/blocks.js`, `scopelib`, `examples/`, `library/`, `out/*.node.json`, `out/*.hwc` untouched
(Python files for the comparison are written to `out/rust_s2b/py/`).

## What changed
- `rust/hwcore/src/export.rs`: `export_hwc(&Program)` writes the `.hwc` that `scopelib/handwired_core.py` `회로내보내기` writes.
  `hwrun --circuit X.json --export out.hwc` (written after a successful run, via `out.hwc.tmp` + rename, like Python).
  Only live operations are written (reachable from next values + outputs), layered by depth; sections 4 (cells) and 5 (outputs) when present;
  cell flag byte is 0 and index reads use flags 0 (circuits built from JSON never declare exact bits or zero-outside reads).
- `rust/hwcore/src/json.rs`: own JSON reader (no recursion, any nesting depth; JS number semantics: `1e999` = Infinity, `-0` = -0, `1e-46`
  parses to 1e-46 and `number()` rounds it to f32 +0). `serde_json` is built with `arbitrary_precision` (a feature of the same crate, no new
  crate) so a Number can hold the text `1e999`; `nf64()` reads a Number the way `JSON.parse` would. `String(number)` in messages follows JS
  `Number.prototype.toString` (for example `Infinity`, `1e-46`, `3.4028236e+38`).
- `rust/hwcore/src/compile.rs`: `get` is an explicit stack machine (`resolve`): each part has a plan (reference lookups and `number()`
  checks in the exact order of the JS code), a child that is not compiled yet is pushed as a frame, the same step then runs again and finds
  the wire; the post steps (`rangeOperation`, `bitInputs`) are further stages of the same frame. Visiting set, cycle check, row emission
  order, wire numbers and the first error are the same as the recursive original.
- `hwrun` no longer starts a 1 GiB thread (`ulimit -s 256` works, see below).
- NaN rule: `js_add`/`js_mul` in `jsnum.rs`, used by both runners (`prun.rs` and the stage-1 `runner.rs`).
- Tools: `tools/rust_export_check.sh` (+ `.py`), `tools/rust_compile_nan.js`, `tools/rust_compile_depth.js`; cases added to
  `tools/rust_compile_cases.js` (441 number-literal cases, 2 depth cases); `tools/rust_compile_check.py` runs the `nan` group by default.
- `rust/hwcore/Cargo.toml`: features of `serde_json` are now `float_roundtrip`, `unbounded_depth`, `arbitrary_precision`.

## 1. .hwc export: byte comparison with Python (`tools/rust_export_check.sh`, rc=0)
Per circuit: Python `py/hwblocks_load.py <circuit> <node.json> --check-network --export out/rust_s2b/py/<name>.hwc` (node.json = JS answer),
Rust `hwrun --circuit <circuit> --export out/rust_s2b/rs/<name>.hwc`, `cmp` of the two files, then stage-1 `hwrun <rs.hwc> <circuit>` and
its tick bits against the JS answer.
| group | circuits | identical bytes + stage-1 bits | Python did not export (Rust .hwc ran in stage 1, bits equal) | FAIL | bytes compared |
|---|---:|---:|---:|---:|---:|
| example (8 circuits; connect4_blocks.json is a block workspace) | 8 | 8 | 0 | 0 | 182,632 |
| out/connect4_blocks.circuit.json | 1 | 1 | 0 | 0 | 443,212 |
| library (14 parts + maze + sichuan) | 16 | 16 | 0 | 0 | 2,403,340 |
| edge fixtures | 35 | 35 | 0 | 0 | 392,232 |
| connections (60, evenly spaced by size, compile only, `inputs: []`) | 60 | 60 | 0 | 0 | 12,578,216 |
| fuzz (300 of seed 1) | 171 | 136 | 35 | 0 | 296,728 |
| NaN/Infinity circuits | 8 | 0 | 8 | 0 | 0 |
| total | 299 | 256 | 43 | 0 | 16,296,360 |
- In addition the Rust files of the 9 `.hwc` that exist in `out/` (8 examples + connect4_blocks, written by Python in `tools/check_all.sh`) are
  byte-identical (`cmp`), and `cargo test` repeats that.
- The 43 "Python did not export" circuits: Python refuses itself (not Rust): 34 give `index read needs an index range declared strictly inside
  +-2^24` (Python's `표읽기` limit, JS has none), 9 are circuits where Python's own tick check disagrees with JS (for example Python gives -0
  where JS gives +0, or Python cannot represent NaN/Infinity outputs). For them only the stage-1 run of the Rust `.hwc` was checked: bits equal JS.
- Python needs about 12 s for a 42k-op circuit (maze); the whole Rust process for the 6 MB connect4_blocks circuit takes 0.10 s.

## 2. NaN / Infinity (JS allows them: only cells, compare differences, select conditions and next cells are checked at run time)
`tools/rust_compile_nan.js` writes 14 circuits (group `nan`, in the default check). Values at x = 10 (the interesting tick):
| circuit | output bits JS = Rust |
|---|---|
| nan_plain | big 0x7f800000, nbig 0xff800000, nan (inf + -inf) 0xffc00000 |
| nan_reglu_gate | reglu with NaN gate, NaN row, inf row: 0xffc00000 x3 |
| nan_boolean | NaN 0xffc00000, inf 0x7f800000 |
| nan_index_row | index by NaN row 0x7fc00000 (the literal NaN), by +inf last candidate 0x41200000, by -inf first candidate 0x3f800000 |
| nan_multiply | inf*-inf NaN 0xffc00000, x*big inf 0x7f800000, big*x NaN 0xffc00000 (inf*0 inside the sign split) |
| nan_zero_times_inf | 0*inf NaN 0xffc00000 (x3) |
| nan_min_max_abs | abs(inf) 0x7f800000, abs(NaN) 0xffc00000 |
| nan_mix_order | two different NaNs meet (computed 0xffc00000 and the index read's literal 0x7fc00000): m1 0xffc00000, m2 0x7fc00000, m3 0xffc00000, m4 0x7fc00000, m5 0xffc00000, m6 0x7fc00000, m7 0xffc00000, m8 0x7fc00000 |
| rejected the same way by both (6) | compare difference not finite, select with NaN condition (3 circuits), next cell NaN, clamp of NaN (its compare) |
- Finding: when both operands are NaN, V8 returns the SECOND operand of `v + f(w*x)` and of `v * gate` (checked after 60000 warm-up ticks:
  same). Plain Rust f32 gave the first one (40 differing values in `nan_mix_order`). `js_add`/`js_mul` reproduce JS (result = second operand when
  both are NaN; otherwise hardware, which already agrees: NaN + number gives that NaN, inf - inf gives 0xffc00000 on x86-64).
  NaN payloads are not defined by ECMAScript; this matches node 22 on this machine and is documented as such.
- Compile path and `.hwc` path: both compared. The `.hwc` path runs the Rust-written file with the stage-1 runner (also using `js_add`/`js_mul`);
  all 8 NaN circuits that JS accepts give bits equal to JS (table above, group `nan` of the export check). Python cannot export them.
- Fuzz: the generator now uses coefficients 3e38 / -3e38; among 10,579 accepted fuzz circuits 60 have NaN and 215 have infinity in their bits; all identical.

## 3. Number literals (441 cases: 21 templates x 21 literals, group `reject`, all identical to JS)
Literals: `1e999`, `-1e999`, `1E+400`, 30-digit integer, `3.4028236e38`, `1e-46`, `-1e-46`, `5e-324`, `-5e-324`, `1.4e-45`, `1e-40`, `1e-400`,
`-0`, `-0.0`, `-0e5`, `0.0`, `1.0`, `1e0`, `0.1`, `3.4028234663852886e38`, `3.4028235e38`.
Places: term coefficient, bias, constant value, cell min/max/initial/grid, divisor, epsilon, clamp low, version, policy, input value, a whole
tick, a part reference (message prints `Infinity`, `1e-46`, `3.4028236e+38` like JS), part id, blockId (Infinity is kept as a value), output value,
onehot member, index candidate, memory `next`.
Results: Infinity is rejected by `number()` with the same message; `-0` stays negative zero (`0x80000000` in the network); `1e-46`, `5e-324`
become f32 +0 and `-1e-46` becomes f32 -0 exactly as in JS; `3.4028235e38` rounds to f32 max and is accepted; `3.4028236e38` rounds to Infinity and
is rejected. Also the earlier plain-serde problem is fixed: `-0` written as an integer literal was read as +0 (caught by `fx_neg_zero_literal`).
Not matched: lone UTF-16 surrogate escapes in strings (`"\ud800"`: JS keeps them, Rust uses U+FFFD) and the text of JSON syntax errors.

## 4. Stack depth
`tools/rust_compile_depth.js` (node v22 default stack, this machine): a chain of N affine parts declared in reverse order compiles up to
N = 1198 and fails with RangeError at 1199; select chains 1900 / 1901 (the limit moves with JIT state: a fresh driver process failed at 1800);
an index with more than 125,362 candidates fails (`Math.min(...candidates)` spreads the list into call arguments).
Decision: Rust does not copy these limits (they depend on frame sizes and JIT state, not on the circuit); it never fails because of depth.
Evidence (`ulimit -s 256`, i.e. 256 KiB stack, main thread):
| input | JS | Rust |
|---|---|---|
| chain of 1,000,000 affine parts (64 MB JSON) | RangeError (above 1198) | ok, 1,000,000 layers, about 9 s (includes piping the output) |
| 1,000,000-deep nested array inside a circuit JSON | parses | parses (own iterative reader) |
| `cargo test`: 200,000-deep chain and 200,000-deep JSON, default 2 MiB test thread | - | ok |
| chains up to 1000 (cases `depth_affine_1000`, `depth_select_1000`) | ok | identical network and bits |
Circuits that JS cannot compile because of stack depth are therefore accepted by Rust; this is the only intended difference in acceptance.

## 5. Re-run of everything
| command | result |
|---|---|
| `tools/rust_check.sh` (stage 1, .hwc runner, now with `js_add`/`js_mul`) | 9 of 9 PASS, 0 mismatches |
| `tools/rust_bad_check.sh` | bad=57 ok=2 fail=0 |
| `tools/rust_compile_check.sh` | rc=0, 15,738 circuits: 8,840 identical runs, 6,898 identical rejections, 0 FAIL (groups: example 9, out 1, library 16, edge 35, reject 653, fixture 1, nan 14, long 9, fuzz 5 x 3000) |
| `tools/rust_export_check.sh` | rc=0, 299 circuits, 256 byte-identical + stage-1 bits, 43 Python-did-not-export (stage-1 bits equal), 0 FAIL |
| extended corpus, `tools/rust_compile_check.py --dirs connections connections/closed connections/frozen --noinputs --only connections,closed,frozen` | 245 of 245 identical (network + statistics), 0 FAIL |
| `cargo test --release` | 8 tests pass (5 compile tests incl. export bytes, number literals, deep chain/JSON; 3 stage-1 tests) |
Bench (`tools/rust_compile_bench.sh`, connect4_blocks, cpu 8, compile only): Rust first 25.1-26.1 ms / mean 19.2-22.4 ms (was 25.4 / 16.4:
number text parsing and the explicit stack cost about 25 percent warm); JS first 189-215 ms / mean 58-62 ms. Whole process on this circuit
(read 6 MB JSON, compile, run 40 ticks, print, export .hwc): Rust 0.10 s and 100 MB, `node tools/run_node.js` 0.37 s and 173 MB.

## Still not covered after 2b
- JS-specific: lone surrogates in strings, text of JSON syntax errors, circuits that exceed JS stack limits (accepted by Rust).
- Python limits: the `.hwc` of circuits Python refuses (index range beyond +-2^24, NaN/Infinity outputs) cannot be byte-compared; they were run through stage 1 only.
- The 60 connections circuits were compared as compile + export only (they have no ticks); stage-1 run of their `.hwc` has 0 ticks.
- `web/blocks.js` and the Python builder are not ported; wasm / Android / PyO3 (stage 3) not started.

## 2b 관리자 감리 (10-30)
- 지킬 파일은 바뀌지 않았다. rust_check 9/9 와 rust_compile_check 15,738건 다름 0 을 다시 돌려 확인했다.
- 관리자 따로 대조(긴 입력 5개, 망가진 블록판과 프리셋 39개) 44개 다름 0.
- 러스트로 내보낸 .hwc 9개가 기존 파이썬 .hwc 와 바이트까지 같다.
