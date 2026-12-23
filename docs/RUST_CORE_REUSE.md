# Rust core: computation reuse (2026-10-30)

Idea (user): the tool is "small blocks prepared in advance + fine wiring between blocks", so running a circuit should reuse block work
instead of repeating it. Four opt-in passes, each off by default (the default compile output and every existing check stay as they were):
`--opt cse` (merge identical operations), `--opt incr` (recompute only what changed), `--opt table` (pattern tables learned from a stream).
Rules: worktree `<작업 사본>`, branch `rust-core`, `taskset -c 8-23`, `OMP_NUM_THREADS=1`, benches on cpu 8 (E core), median of 3.
Correctness is always bit identity: tick bits of cells, nextCells and outputs, and the same errors (message and blockId), against the plain Rust run
and against `web/hwcore.js`.

## 1. Realistic streams and the probe

### Streams (`tools/rust_reuse_streams.py`, writes `out/rust_reuse/*.json`, not committed)
- Connect four: the rules of the original env (`<내부 저장소>/oss_games/connect_four_env.py`, read only: `_get_valid_cols`, `_drop_piece`,
  `_check_win`; same board encoding as `tools/connect4_check.py`: piece 1 = 1, piece 2 = -1, 6 x 7, row 5 is the bottom). Players: random legal play and a
  greedy player (win in one, else block in one, else random; 10 percent random). Four pairings in turn: random-random, greedy-random,
  random-greedy, greedy-greedy. One tick = the board after every move, a game starts from the empty board.
  `c4_train` = seed 101, 5000 boards (244 games); `c4_eval` = seed 202, 5000 boards (236 games). 95 percent of the ticks differ from the previous board in exactly one cell.
- Duel: the original `DuelEnv` (`<내부 저장소>/duel_env.py`) with the rule policy `duel_oracle` mixed with random actions; one tick = one observation (8 numbers).
  `duel_train` = seed 303, `duel_eval` = seed 404, 5000 ticks each.
- Train and eval use different seeds. The circuits take the stream through `hwrun --inputs stream.json` (also for `--bench-run`).

### Probe (`tools/rust_reuse_probe.js` = the team lead's `reuse_probe.js` with an optional stream argument; web/hwcore.js program)
| circuit / stream | ticks | ops | weights | identical ops merged (A) | weights saved (A) | ops with an input changed vs previous tick (B) | op value changed (B) | op input pattern seen before (C') | ops with <= 16 patterns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| connect4_blocks, own 40 ticks (team lead) | 40 | 15599 | 20802 | 68.0% | 50.0% | 14.1% | 5.6% | 94.7% | 99.2% |
| connect4_blocks, c4_train | 5000 | 15599 | 20802 | 68.0% | 50.0% | 3.0% | 0.9% | 99.3% | 99.2% |
| connect4_blocks, c4_eval | 5000 | 15599 | 20802 | 68.0% | 50.0% | 3.0% | 0.9% | 99.3% | 99.2% |
| connect4 (examples, not block built), c4_eval | 5000 | 3955 | 8282 | 13.7% | 13.0% | 3.0% | 1.1% | 99.9% | 100% |
| duel, own 40 ticks | 40 | 52 | 72 | 1.9% | 0% | 47.1% | 45.2% | 94.8% | 100% |
| duel, duel_eval | 5000 | 52 | 72 | 1.9% | 0% | 19.6% | 18.1% | 99.3% | 92.3% |
| counter_full, own 40 ticks | 40 | 117 | 174 | 44.4% | 44.8% | 47.0% | 32.0% | 83.5% | 96.6% |
Whole-board repeat (C, a tick cache): 15.3 percent of the connect four eval boards occurred before, 64 percent of the duel ticks.
Reading: merging (A) does not depend on the stream; on real games only 3 percent of the ops see a changed input (the team lead's 14 percent came from 40
unrelated example boards), so incremental evaluation has far more to win than the short example suggested. Raw lines: `out/rust_reuse/probe.txt`.

## 2. Pass `cse`: merge identical operations (`hwrun --opt cse`)
Code: `rust/hwcore/src/opt.rs` (`cse(&Program) -> (Program, CseStats)`), `build_layers` shared with `compile`, `Program::optimized`.
- Identity of an operation = kind, terms (wire, coefficient bits), bias bits, gate terms, gate bias bits, candidates, all after aliasing the inputs to their
  canonical wire, plus the two run-time checks (`finite` flag, select bit condition wire). Operations are visited in wire order, so every input is already
  canonical: one pass is the fixpoint. `-0` and `+0` stay different (different bits). Summation order is part of the identity (no commuting).
- Checks: two identical operations merge only if their checks are equal; a pair that differs only in checks is not merged (counted as "blocked").
  So every error of the original program still happens, with the same message and in the same layer/operation order.
- The rewritten program keeps wire numbers and `width`; a merged-away wire is never computed; outputs, next cells and later inputs are aliased.
  It is for running only (`.hwc` export asserts, `network_json` and `ops[wire - cells]` indexing are not valid for it). Dead (unused) operations are NOT removed:
  their checks (finite, select condition) must still fire.
- The default output of `hwrun --circuit` does not change; with `--opt cse` it adds a key `opt.cse` with the sizes and runs the ticks on the rewritten program.

Correctness (`tools/rust_compile_check.sh --opt cse`, the whole stage 2 corpus: tick bits and errors against JS):
| group | circuits | identical runs | identical rejections | FAIL |
|---|---:|---:|---:|---:|
| total (example 9, out 1, library 16, edge 35, reject 655, fixture 1, nan 14, long 9, fuzz 5 x 3000) | 15,740 | 8,840 | 6,900 | 0 |
plus `tools/rust_reuse_check.py` on the long streams (5000 ticks each), against JS: connect4_blocks, connect4, duel, counter_full all 0 mismatches;
`cargo test` (cse_keeps_bits), wasm (`tools/rust_reuse_wasm_check.js`, 5000 ticks, 0 mismatches), phone (`tools/rust_reuse_phone_check.sh`, 5000 ticks, 0 mismatches vs host).
Mutation test: dropping the bias bits from the identity is caught (780 FAIL in a 3,738 circuit run).

Size change on the stage 2 corpus (circuits that run; sums):
| group | circuits | ops before | ops after | weights before | weights after | merges blocked by checks |
|---|---:|---:|---:|---:|---:|---:|
| example (8 circuits) | 8 | 4,222 | 3,618 | 8,663 | 7,497 | 0 |
| out/connect4_blocks | 1 | 15,599 | 5,007 (-67.9%) | 20,802 | 10,408 (-50.0%) | 8 |
| library (16) | 16 | 67,388 | 56,742 | 122,587 | 112,148 | 9 |
| edge fixtures | 35 | 8,934 | 7,541 | 18,024 | 15,426 | 0 |
| fuzz seed 1 (random circuits) | 1,726 | 169,029 | 166,179 | 248,766 | 246,323 | 113 |
Individual: counter_full 117 -> 65 ops (-44.4%), weights 174 -> 96; connect4 (examples, not block built) 3955 -> 3412 ops; duel 52 -> 51.
Layers of connect4_blocks: see `opt.cse` of the output. Rewrite time on connect4_blocks: 3.3 ms on the PC, 12 ms on the phone (once per program).

Speed (`tools/rust_reuse_check.py`, prun runner, ns/tick, median of 3 runs of 20,000 ticks cycling the eval stream, cpu 8; counter_full: its own 40 ticks):
| circuit | plain | cse | change |
|---|---:|---:|---:|
| connect4_blocks, c4_eval | 64,590 | 25,451 | 2.54x faster |
| connect4 (examples), c4_eval | 19,584 | 17,285 | 1.13x |
| duel, duel_eval | 271 | 264 | 1.02x |
| counter_full | 491 | 303 | 1.62x |
Phone (connect4_blocks on c4_eval, `tools/rust_reuse_bench_ext.sh`) and wasm (node, same file), median of 3:
| connect4_blocks, ns/tick | plain | cse | change |
|---|---:|---:|---:|
| phone | 247,763 | 91,054 | 2.72x |
| wasm | 88,964 | 36,029 | 2.47x |
The default stage-1 runner is untouched (counter_full 358-361 ns, connect4_blocks 30.9 us with `hwrun --bench`, as after the speed-regression fix).

## 3. Pass `incr`: incremental evaluation (`hwrun --opt incr`, also with `cse`)
Code: `rust/hwcore/src/incr.rs`, hooks in `prun.rs` (`enable_incr`), `jsnum::row_sum_one`.
- First tick (and the tick after any error) is the normal full evaluation. After it the values of all wires are kept. In the next tick the loaded cell values are
  compared with the previous ones (bits); a changed cell wakes the operations that read it (CSR table wire -> readers: terms, gate terms and candidates). Layer
  by layer only the woken operations are recomputed; a result with the same bits as before does not wake its readers (dirty propagation at wire level).
- Same bits and the same errors: an operation that is not recomputed has the same inputs as in the tick where its checks passed. Woken operations of a layer
  run in operation order (sorted), so if several checks fail in one tick the first reported error is the same as in full evaluation (case `errorder_*`;
  a mutation that reverses the order is caught). After an error the next tick is a full one. Cell range/grid, one-hot and next-cell checks run every tick.
- Cost model: per recomputed operation about 15 ns (row sum over a slice, check, compare bits, wake readers), plus loading the cells.

Correctness: `tools/rust_compile_check.sh --opt incr` and `--opt cse,incr` over the stage 2 corpus (including 5 x 3000 fuzz circuits, 9 long shuffled 1200-tick
runs, the error-order cases): 15,740 circuits, 8,840 identical runs, 6,900 identical rejections, 0 FAIL, both variants. `tools/rust_reuse_check.py` on the streams
(table below): 0 bit mismatches vs JS. `cargo test` (reuse_passes_keep_bits), wasm 5000 ticks 0 mismatches (cse+incr too), phone 5000 ticks 0 mismatches vs host.
Mutation tests: not waking readers after a changed value is caught (1224 FAIL of 3738), a reversed visiting order is caught only by the error-order cases (2 FAIL).

Speed, prun runner, ns/tick, median of 3 (20,000 ticks cycling the eval stream, cpu 8; counter_full its own 40 ticks):
| circuit | ops | plain | cse | incr | cse + incr | incr speed-up | ops recomputed per tick (incr) |
|---|---:|---:|---:|---:|---:|---:|---:|
| connect4_blocks, c4_eval | 15,599 | 56,891 | 22,303 | 7,204 | 3,860 | 7.9x (14.7x with cse) | 465 (3.0%) |
| connect4 (examples), c4_eval | 3,955 | 16,811 | 14,640 | 2,250 | 1,968 | 7.5x | 120 (3.0%) |
| duel, duel_eval | 52 | 250 | 248 | 163 | 162 | 1.5x | 10.2 (20%) |
| counter_full | 117 | 439 | 283 | 498 | 315 | 0.88x (slower) | 54.6 (47%) |
Verdict: on game streams where consecutive inputs differ little (connect four: one stone per tick) incremental evaluation is clearly worth it. On a tiny circuit
whose inputs change every tick (counter_full: 47 percent of the operations change) the bookkeeping costs more than it saves, so the pass stays opt-in and is not
turned on by default; a caller can decide per circuit (ops recomputed per tick is in `--bench-run` output under `accel`).

Phone (big cores) and wasm (node), connect4_blocks on c4_eval, median of 3 (`tools/rust_reuse_bench_ext.sh`):
| ns/tick | plain | cse | incr | cse + incr |
|---|---:|---:|---:|---:|
| phone | 279,332 | 98,053 | 25,874 | 11,878 |
| wasm | 89,171 | 36,169 | 8,757 | 4,753 |

## 4. Pass `table`: pattern tables (`hwrun --opt table --train stream.json`, usually `cse,table` or `cse,incr,table`)
Code: `rust/hwcore/src/table.rs` (`plan`, `build`), `Kind::Table`, `Program::tables`, `TableUnit` (open-addressing table, exact key compare).
- Region = exclusive cone (maximal fanout-free cone) of a root operation: every operation of the cone is read only inside the cone and is not an output or next
  value. Operations with a run-time check (compare difference finite, select condition 0/1) are never inside a region (a region runs at the position of its
  root, so a check inside it could report its error later than the plain program; case `errorder_compare_first` catches this; mutation "checks allowed" is caught).
- Key = the non-constant frontier wires of the region (at most 8 wires; the values read from outside the cone), compared as f32 bit patterns. The first version
  keyed on the source cells that the root depends on (`--table-cells`, K = 3..8): only 315-714 of 5007 operations qualify (8,687 of the 15,599 operations of
  connect4_blocks depend on all 42 cells), it was slower than plain `cse` (24.5 us with K = 4, 23.7 us with K = 6, against 22.3 us), so the frontier key is the default.
- Training: the plain (cse) program runs the training stream; for every region the key patterns and the root value they gave are counted, ranked by frequency
  and the first 4096 kept per region. Train and eval streams have different seeds (c4_train seed 101, c4_eval seed 202; duel 303 / 404).
- Run time: the region is one `Table` operation at the place of the root. Hit: the stored value is written. Miss (pattern never seen): the original operations of
  the region run, so the result is always the bits of the plain program. With `incr` a changed frontier wakes the table operation like any operation; a miss returns
  the root value without storing it first (a bug found by the stream check: storing it hid the change from `incr`, 2837 mismatches, fixed, covered by `cargo test`).
- Defaults: K = 8 key wires, regions of at least 3 operations, 4096 patterns per region. Cost: building the tables for connect4_blocks takes 0.37 s on the PC (5000 training ticks).

Correctness (always 0 differences):
| check | result |
|---|---|
| stage 2 corpus, `--opt table` (tables trained on the circuit's own ticks) | 15,740 circuits, 8,840 identical runs, 6,900 identical rejections, 0 FAIL |
| `--opt table --extra "--train-first 3"` (trained on 3 ticks, misses run the fallback), also `1`, with `cse`, `incr`, `cse,incr` | all 0 FAIL |
| long streams, JS vs every variant (`tools/rust_reuse_check.py`) | 0 mismatches (5000 ticks each; random boards 2000; table trained on 500 ticks only) |
| `cargo test` tables_keep_bits_with_hits_and_misses | pass (tables trained on half of the ticks, forward and reverse, with and without incr) |
| wasm (`tools/rust_reuse_wasm_check.js`, table, cse+incr+table), phone (`tools/rust_reuse_phone_check.sh`) | 0 mismatches |
Mutation tests: key compares only the first word (137 FAIL of 3,740), wrong fallback value (1,204), checks allowed inside regions (caught by the error-order case, 1).

Size and hit rate (trained on the train stream, evaluated on the eval stream; `table` after `cse`):
| circuit | stream | ops after cse | regions | ops replaced | ops after table | patterns stored | hit rate on eval |
|---|---|---:|---:|---:|---:|---:|---:|
| connect4_blocks | c4_eval (trained on c4_train, 5000 ticks) | 5,007 | 520 | 3,243 | 2,284 | 6,464 | 99.81% |
| connect4_blocks | c4_eval, trained on only 500 ticks | 5,007 | 520 | 3,243 | 2,284 | 3,508 | 97.73% |
| connect4_blocks | c4_random (random cells, impossible boards) | 5,007 | 520 | 3,243 | 2,284 | 6,464 | 95.84% |
| connect4 (examples) | c4_eval | 3,412 | 343 | 2,311 | 1,444 | 5,333 | 99.62% |
| duel | duel_eval (continuous distance, trained on duel_train) | 51 | 1 | 47 | 5 | 981 | 65.16% |
| counter_full | its own 40 ticks (train = eval, not an independent test) | 65 | 4 | 57 | 12 | 69 | 100% |
Without `cse` the ops go 15,599 -> 6,861 (connect4_blocks) and 3,955 -> 1,369 (connect4).

Speed, prun runner, ns/tick, median of 3, cpu 8 (`tools/rust_reuse_check.py`; this run's plain is the baseline of its own row):
| circuit / stream | plain | cse | table | cse+table | incr | cse+incr | incr+table | cse+incr+table |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| connect4_blocks, c4_eval | 55,382 | 22,461 | 39,282 | 17,858 | 7,403 | 4,047 | 6,708 | 3,592 |
| connect4_blocks, trained on 500 ticks | 55,702 | 22,467 | 42,084 | 18,340 | 7,428 | 4,042 | 7,277 | 3,706 |
| connect4_blocks, random boards | 56,104 | 22,641 | 53,676 | 20,867 | 81,624 | 41,932 | 58,256 | 33,879 |
| connect4 (examples), c4_eval | 17,323 | 14,672 | 12,344 | 11,777 | 2,331 | 2,027 | 2,337 | 2,060 |
| duel, duel_eval | 279 | 269 | 141 | 139 | 167 | 170 | 126 | 124 |
| counter_full | 480 | 309 | 81 | 83 | 501 | 309 | 124 | 103 |
Phone and wasm (node), connect4_blocks on c4_eval, median of 3 (`tools/rust_reuse_bench_ext.sh`):
| ns/tick | plain | cse | incr | cse+incr | table | cse+table | cse+incr+table |
|---|---:|---:|---:|---:|---:|---:|---:|
| phone | 238,656 | 108,029 | 24,128 | 11,344 | 136,995 | 56,644 | 10,368 |
| wasm | 101,378 | 40,207 | 8,781 | 4,738 | 60,606 | 29,080 | 4,534 |

Reading the numbers
- `table` alone helps because it also removes work: 2.0x on connect4_blocks together with `cse` against `cse` alone (17.9 vs 22.5 us), 1.25x on connect4,
  2x on duel (but only 65 percent hits: the distance is continuous), 4-5x on counter_full (train = eval there).
- On top of `incr` the gain is small: 4,047 -> 3,592 ns (11 percent) on connect4_blocks, nothing on connect4 (2,027 -> 2,060), and `incr+table` is slower than `incr`
  on counter_full-like tiny circuits where every tick changes everything. After `cse,incr` only about 230 operations per tick are recomputed; replacing some of them by a
  lookup (about 20 ns each) saves little. So `table` is worth turning on mainly without `incr`, or for circuits that are expensive per changed operation.
- The key point: tables do not need to be trained on the data they run on. Trained on 500 ticks the hit rate is still 97.7 percent; on impossible random boards 95.8 percent.
- Honest limits: regions are small (largest 48 operations), because the operations that mix all columns of the board depend on all 42 cells and have too many distinct
  input patterns to table. Per-operation caching (the probe's 99 percent repeat rate) is real but an operation costs about 2 ns, less than a lookup.

## Summary table (connect4_blocks, c4_eval, PC, ns/tick; ops; correctness)
| pass | commit | correctness | ops (15,599 plain) | weights (20,802) | ns/tick | vs plain |
|---|---|---|---:|---:|---:|---:|
| plain | - | JS identical | 15,599 | 20,802 | 55,382 | 1.0x |
| cse | 85836b0 | 0 diffs / 15,740 corpus + streams, wasm, phone | 5,007 | 10,408 | 22,461 | 2.5x |
| incr | ce2a0be | same | 15,599 | 20,802 | 7,403 | 7.5x |
| cse+incr | ce2a0be | same | 5,007 | 10,408 | 4,047 | 13.7x |
| table | this commit | same | 6,861 | 2,696 | 39,282 | 1.4x |
| cse+table | this commit | same | 2,284 | 3,852 | 17,858 | 3.1x |
| cse+incr+table | this commit | same | 2,284 | 3,852 | 3,592 | 15.4x |
Default (no `--opt`): unchanged output, stage-1 runner 349 ns (counter_full) / 31 us (connect4_blocks) with the release profile `lto = "fat"`, `codegen-units = 1`
(added in this commit: with the default profile the added code moved inlining and `hwrun --bench` on counter_full read 374 ns instead of 350).

## 관리자 감리 (10-30 오후)
- 지킬 파일은 바뀌지 않았다.
- 옵션 6가지 조합(cse, incr, table, cse+incr, cse+table, 셋 다)마다 관리자 대조 44개를 JS 와 비교했고 모두 다름 0 이었다.
- 표를 c4_train 으로 만들고 다른 씨앗인 c4_eval 3000틱에서 JS 와 비교했다(없음, cse+table, 셋 다): 다름 0.
- 같은 3000틱에서 cpu 8 하나로 잰 틱당 시간(각 3번):
  - 옵션 없음 54.9~55.7us
  - cse 22.5us
  - cse+table 17.6~18.5us(꼴 표 맞음 99.81%)
  - cse+incr 4.05us
  - 셋 다 3.56~3.70us
