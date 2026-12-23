# Rust core stage 1 - raw results (2026-10-30)

Scope: `.hwc` reader + tick runner + `hwrun` + checks. Branch `rust-core`. Answer files (`out/*.node.json`, `out/*.hwc`, `web/hwcore.js`, `scopelib`) were not touched.

## Files
- `rust/hwcore/Cargo.toml`, `Cargo.lock` (only dependency: serde_json 1.0.150 with `float_roundtrip`)
- `rust/hwcore/src/lib.rs` (error type, hex), `src/format.rs` (.hwc reader, all index/length checks), `src/runner.rs` (tick runner), `src/bin/hwrun.rs`
- `rust/hwcore/tests/malformed.rs` (cargo test)
- `tools/rust_check.sh` + `tools/rust_compare.py` (bit comparison against node.json)
- `tools/make_rust_bad.py` + `tools/rust_bad_check.sh` (malformed files -> out/rust_bad/, git-ignored with out/)
- `tools/rust_bench.sh` (speed, Rust vs JS)

## Commands
```
export OMP_NUM_THREADS=1 CARGO_BUILD_JOBS=4
taskset -c 8-23 cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml
tools/rust_check.sh            # bit comparison, all out/*.hwc that have a node.json
tools/rust_bad_check.sh        # malformed files through the hwrun binary
(cd rust/hwcore && taskset -c 8-23 cargo test --offline)   # also --release
tools/rust_bench.sh            # bench, pinned to core 8
```
Input source per file: `out/X.circuit.json` if it exists (connect4_blocks), else `examples/X.json` (mirrors tools/check_all.sh).

## Bit comparison (tools/rust_check.sh)
```
    Finished `release` profile [optimized] target(s) in 0.00s
| name | ticks | mismatches | result |
|---|---:|---:|---|
| connect4_blocks | 40 | 0 | PASS |
| connect4 | 40 | 0 | PASS |
| counter_full | 40 | 0 | PASS |
| counter | 40 | 0 | PASS |
| duel_approx | 40 | 0 | PASS |
| duel_env | 40 | 0 | PASS |
| duel | 40 | 0 | PASS |
| table | 40 | 0 | PASS |
| toggle | 40 | 0 | PASS |
exit=0
```

The comparator was checked to detect a single flipped bit (one output of counter_full tick 7 changed to 0x3f800001 gives 1 mismatch).

## Malformed-file test (tools/rust_bad_check.sh)
`bad_*` must exit 1 with a message (101 = panic = fail), `ok_*` must still run.
```
59 files in <작업 사본>/tools/../out/rust_bad
    Finished `release` profile [optimized] target(s) in 0.00s
bad_candidate_count_huge                 REJECTED   format error: count 4294967295 is larger than the remaining data
bad_candidate_count_zero                 REJECTED   format error: layer 1: a read has no candidates
bad_candidate_negative                   REJECTED   format error: layer 1: candidate is not an earlier value
bad_candidate_out_of_range               REJECTED   format error: layer 1: candidate is not an earlier value
bad_cell_count_plus1                     REJECTED   format error: section 4 length does not match cell count
bad_cell_flags_unknown                   REJECTED   format error: cell 0: unknown flags
bad_cell_name_length_overflow            REJECTED   format error: name range is outside the name section
bad_cell_name_range                      REJECTED   format error: name range is outside the name section
bad_cell_next_wire_out_of_range          REJECTED   format error: cell 0: next wire 219 is not a computed wire
bad_cell_policy_unknown                  REJECTED   format error: cell 0: unknown policy 7
bad_cells_section_missing                REJECTED   format error: section 4 (cells) is missing
bad_column_max                           REJECTED   format error: layer 0: column 4294967295 is outside the input list
bad_column_out_of_range                  REJECTED   format error: layer 0: column 2 is outside the input list
bad_csr_first_offset                     REJECTED   format error: layer 0: row offsets are not a valid CSR
bad_csr_last_offset                      REJECTED   format error: layer 0: row offsets are not a valid CSR
bad_csr_not_monotonic                    REJECTED   format error: layer 0: row offsets are not a valid CSR
bad_empty                                REJECTED   format error: file is shorter than the 64 byte header
bad_header_size_huge                     REJECTED   format error: bad header size 2147483632
bad_header_size_small                    REJECTED   format error: bad header size 32
bad_layer_count_header                   REJECTED   format error: layer count differs between header and section 3
bad_layer_count_section                  REJECTED   format error: layer count differs between header and section 3
bad_layer_input_not_earlier              REJECTED   format error: layer 1: input position is not an earlier value
bad_layer_input_position_far             REJECTED   format error: layer 1: input position is not an earlier value
bad_layer_inputs_huge                    REJECTED   format error: count 4294967295 is larger than the remaining data
bad_layer_outputs_huge                   REJECTED   format error: layer 1: rows != outputs + gates + reads
bad_layer_rows_plus1                     REJECTED   format error: layer 1: rows != outputs + gates + reads
bad_layer_terms_plus1                    REJECTED   format error: layer 1: row offsets are not a valid CSR
bad_magic                                REJECTED   format error: bad magic (not a handwired circuit file)
bad_name_not_utf8                        REJECTED   format error: name is not valid UTF-8
bad_names_section_missing                REJECTED   format error: section 6 (names) is missing
bad_order_sources_not_identity           REJECTED   format error: source wires must keep their own number
bad_order_wire_duplicate                 REJECTED   format error: a wire appears twice in the order section
bad_order_wire_negative                  REJECTED   format error: order entry 5 has wire -1 outside 0..119
bad_order_wire_out_of_range              REJECTED   format error: order entry 5 has wire 124 outside 0..119
bad_output_count_huge                    REJECTED   format error: section 5 length does not match output count
bad_output_name_range                    REJECTED   format error: name range is outside the name section
bad_output_wire_out_of_range             REJECTED   format error: output 0: wire 219 is not a computed wire
bad_read_count_plus1                     REJECTED   format error: layer 1: rows != outputs + gates + reads
bad_read_flags_unknown                   REJECTED   format error: layer 1: unknown read flags 4
bad_root_count_plus3                     REJECTED   format error: section 2 length does not match root count
bad_root_wire_out_of_range               REJECTED   format error: root wire 128 is not a computed wire
bad_row_kind_counts                      REJECTED   format error: layer 0: row kind counts differ from the header
bad_row_kind_unknown                     REJECTED   format error: layer 0: unknown row kind 9
bad_section1_missing                     REJECTED   format error: section 1 (order) is missing
bad_section_count_huge                   REJECTED   format error: section table is outside the file
bad_section_duplicate_id                 REJECTED   format error: section 1 appears twice
bad_section_len_huge                     REJECTED   format error: section 3 is outside the file
bad_section_start_near_end               REJECTED   format error: section 3 is outside the file
bad_source_count_gt_values               REJECTED   format error: source count is larger than value count
bad_truncated_half                       REJECTED   format error: section 3 is outside the file
bad_truncated_header                     REJECTED   format error: file is shorter than the 64 byte header
bad_truncated_last_byte                  REJECTED   format error: section 6 is outside the file
bad_value_count_plus1                    REJECTED   format error: value count is larger than wire width
bad_version_higher                       REJECTED   format error: file version 2 is newer than this reader (1)
bad_version_max                          REJECTED   format error: file version 4294967295 is newer than this reader (1)
bad_version_zero                         REJECTED   format error: file version 0 is invalid
bad_width_smaller_than_values            REJECTED   format error: value count is larger than wire width
ok_longer_header                         LOADS      
ok_unknown_section                       LOADS      
bad=57 ok=2 fail=0
exit=0
```

cargo test (debug, overflow checks on, and release): `bad_files_are_errors_and_ok_files_load`, `every_prefix_is_an_error_or_loads_without_panic` (every prefix of toggle/table/counter_full), `random_byte_mutations_never_panic` (80000 random byte mutations of toggle/table/counter_full/duel_env, loaded survivors are also run for 3 ticks):
```
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
test every_prefix_is_an_error_or_loads_without_panic ... ok
test bad_files_are_errors_and_ok_files_load ... ok
test random_byte_mutations_never_panic ... ok
test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.84s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
```

## Speed (tools/rust_bench.sh)
Same example, single E core (core 8), N ticks of `advance` only (inputs converted beforehand; every pass over the example's 40 ticks calls `reset()` in both, so state stays valid). JS side passes the same input objects to `createRunner(...).advance`, so its per-tick input checks are included. Node `process.hrtime`, Rust `Instant`.
```
    Finished `release` profile [optimized] target(s) in 0.00s
rust counter_full run1 {"ticks":2000000,"seconds":0.798542,"ns_per_tick":399.3}
rust counter_full run2 {"ticks":2000000,"seconds":0.800029,"ns_per_tick":400.0}
rust counter_full run3 {"ticks":2000000,"seconds":0.802567,"ns_per_tick":401.3}
js   counter_full run1 {"ticks":2000000,"seconds":2.896025,"ns_per_tick":1448}
js   counter_full run2 {"ticks":2000000,"seconds":2.955146,"ns_per_tick":1477.6}
js   counter_full run3 {"ticks":2000000,"seconds":3.011323,"ns_per_tick":1505.7}
rust connect4_blocks run1 {"ticks":20000,"seconds":0.942352,"ns_per_tick":47117.6}
rust connect4_blocks run2 {"ticks":20000,"seconds":0.916908,"ns_per_tick":45845.4}
rust connect4_blocks run3 {"ticks":20000,"seconds":0.936288,"ns_per_tick":46814.4}
js   connect4_blocks run1 {"ticks":20000,"seconds":3.218686,"ns_per_tick":160934.3}
js   connect4_blocks run2 {"ticks":20000,"seconds":3.192758,"ns_per_tick":159637.9}
js   connect4_blocks run3 {"ticks":20000,"seconds":3.21635,"ns_per_tick":160817.5}
```

## Rules not in the .hwc format (not enforced by the Rust runner)
`hwcore.js` advance also checks: one-hot input groups, cell grid multiples, `finite` compare rows ("f32 range exceeded"), and `bitCondition` 0/1 for select rows. These are compile-time facts in the JS program and are not stored in `.hwc` (format only has policy, exact-bit flag, initial/min/max, next wire). Rust enforces cell min/max (inputs and next state), next-state finiteness, and the exact-bit flag (value must be exactly 0 or 1). Index read flags (below/above -> +0) are implemented per the .hwc comment; hwcore.js has no flags, and no fixture uses them (not exercised by the 9 comparisons).
Cells map to source wires by index (cell i = wire i); a file with more cells than source wires is rejected, sources beyond the cell table stay 0.
NaN bit patterns from arithmetic are not normalized (no fixture produces NaN).

## 관리자 감리 (10-30)
- 정답 파일(out/*.hwc, out/*.node.json)이 main 과 바이트가 같음을 확인했고, web·scopelib 는 바뀌지 않았다. `#![forbid(unsafe_code)]` 이다.
- `tools/rust_check.sh` 를 다시 돌려 9개 예제 x 40틱에서 어긋남 0 을 확인했다.
- 긴 입력: 예제 입력을 섞어 다시 뽑아(씨앗 11) counter_full·duel·duel_env·table 은 각 1500틱, connect4_blocks 는 300틱을 돌렸고 어긋남 0 이었다. 비트 1개를 일부러 뒤집으면 어긋남 1 이 잡혔다.
- 속도를 다시 쟀다: connect4_blocks 에서 러스트는 틱당 46.4~46.6us, JS 는 159.8~165.7us 로 3.4배 빨랐다.
- 남은 일: .hwc 에 들어 있지 않은 검사 4종(방향 입력, 격자, 비교 유한, 고르기 0/1)과 표읽기 플래그·NaN 경로는 시험하지 못했다. 2단계(컴파일러)를 옮길 때 회로 JSON 에서 직접 시험한다.
