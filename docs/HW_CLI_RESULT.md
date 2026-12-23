# 터미널 도구(hw.js) 시험 결과

실행 날짜: 2026-12-18 06:01:49 UTC · Node v22.22.1 · hwrun: /tmp/opencode/hwb_gate/rust/hwcore/target/release/hwrun

명령: `node tools/hw_cli_check.js` (tools/check_all.sh 에 한 항목으로 들어 있음)

**결과: 어긋남 0** (왕복 어긋남 0, 손 예제 비트 어긋남 0, 틀린 .hwt 거부 12/12, 결함 review 7/7(6종+덤 1), 정상 review 오류 0)

## 1. 왕복: 블록 JSON -> .hwt -> 블록 JSON

library 115개 정의(`make_library.js` 의 `workspace`)와 `examples/connect4_blocks.json` 을 두 가지 글 모양으로 돌렸습니다. 풀어쓰기는 정의를 줄이지 않고 모두 글로 쓴 것이고, 줄임은 라이브러리 정의와 똑같은 함수를 `사용 id` 한 줄로 쓴 것입니다.

각 줄은 (a) compileState 가 낸 회로 JSON 이 글자 그대로 같은가, (b) hwcore 통계가 같은가, (c) 입력 틱으로 run 한 f32 비트(H.hex)의 틀린 개수를 셉니다. library 는 `library/*.test.json` 의 입력 쌍(32~64틱), connect4_blocks 는 파일의 40틱을 썼습니다.

| 부품 | 모양 | 글 줄 수 | 가중치 | 층 | 틱 | 회로 JSON 같음 | 통계 같음 | 비트 어긋남 |
|---|---|---:|---:|---:|---:|---|---|---:|
| in_range | 풀어쓰기 | 9 | 14 | 4 | 32 | 같음 | 같음 | 0 |
| in_range | 줄임(사용) | 7 | 14 | 4 | 32 | 같음 | 같음 | 0 |
| count_equal | 풀어쓰기 | 11 | 47 | 6 | 32 | 같음 | 같음 | 0 |
| count_equal | 줄임(사용) | 9 | 47 | 6 | 32 | 같음 | 같음 | 0 |
| first_true | 풀어쓰기 | 4 | 24 | 9 | 32 | 같음 | 같음 | 0 |
| first_true | 줄임(사용) | 2 | 24 | 9 | 32 | 같음 | 같음 | 0 |
| argmax | 풀어쓰기 | 15 | 57 | 13 | 32 | 같음 | 같음 | 0 |
| argmax | 줄임(사용) | 8 | 57 | 13 | 32 | 같음 | 같음 | 0 |
| toggle | 풀어쓰기 | 15 | 14 | 3 | 64 | 같음 | 같음 | 0 |
| toggle | 줄임(사용) | 2 | 14 | 3 | 64 | 같음 | 같음 | 0 |
| counter | 풀어쓰기 | 7 | 18 | 5 | 64 | 같음 | 같음 | 0 |
| counter | 줄임(사용) | 2 | 18 | 5 | 64 | 같음 | 같음 | 0 |
| cooldown | 풀어쓰기 | 30 | 50 | 15 | 64 | 같음 | 같음 | 0 |
| cooldown | 줄임(사용) | 2 | 50 | 15 | 64 | 같음 | 같음 | 0 |
| rising | 풀어쓰기 | 4 | 3 | 2 | 64 | 같음 | 같음 | 0 |
| rising | 줄임(사용) | 2 | 3 | 2 | 64 | 같음 | 같음 | 0 |
| bottom_empty | 풀어쓰기 | 32 | 96 | 16 | 32 | 같음 | 같음 | 0 |
| bottom_empty | 줄임(사용) | 10 | 96 | 16 | 32 | 같음 | 같음 | 0 |
| window_three | 풀어쓰기 | 13 | 116 | 11 | 32 | 같음 | 같음 | 0 |
| window_three | 줄임(사용) | 8 | 116 | 11 | 32 | 같음 | 같음 | 0 |
| connect4_move | 풀어쓰기 | 343 | 20802 | 58 | 32 | 같음 | 같음 | 0 |
| connect4_move | 줄임(사용) | 46 | 20802 | 58 | 32 | 같음 | 같음 | 0 |
| distance | 풀어쓰기 | 4 | 64 | 22 | 32 | 같음 | 같음 | 0 |
| distance | 줄임(사용) | 2 | 64 | 22 | 32 | 같음 | 같음 | 0 |
| direction_index | 풀어쓰기 | 4 | 4 | 1 | 32 | 같음 | 같음 | 0 |
| direction_index | 줄임(사용) | 2 | 4 | 1 | 32 | 같음 | 같음 | 0 |
| index_direction | 풀어쓰기 | 4 | 40 | 4 | 32 | 같음 | 같음 | 0 |
| index_direction | 줄임(사용) | 2 | 40 | 4 | 32 | 같음 | 같음 | 0 |
| abs | 풀어쓰기 | 4 | 18 | 10 | 32 | 같음 | 같음 | 0 |
| abs | 줄임(사용) | 2 | 18 | 10 | 32 | 같음 | 같음 | 0 |
| sign | 풀어쓰기 | 4 | 24 | 8 | 32 | 같음 | 같음 | 0 |
| sign | 줄임(사용) | 2 | 24 | 8 | 32 | 같음 | 같음 | 0 |
| bucket | 풀어쓰기 | 4 | 23 | 6 | 32 | 같음 | 같음 | 0 |
| bucket | 줄임(사용) | 2 | 23 | 6 | 32 | 같음 | 같음 | 0 |
| near | 풀어쓰기 | 4 | 12 | 6 | 32 | 같음 | 같음 | 0 |
| near | 줄임(사용) | 2 | 12 | 6 | 32 | 같음 | 같음 | 0 |
| mean4 | 풀어쓰기 | 10 | 8 | 4 | 32 | 같음 | 같음 | 0 |
| mean4 | 줄임(사용) | 8 | 8 | 4 | 32 | 같음 | 같음 | 0 |
| step_toward | 풀어쓰기 | 9 | 33 | 18 | 32 | 같음 | 같음 | 0 |
| step_toward | 줄임(사용) | 7 | 33 | 18 | 32 | 같음 | 같음 | 0 |
| falling | 풀어쓰기 | 4 | 3 | 2 | 64 | 같음 | 같음 | 0 |
| falling | 줄임(사용) | 2 | 3 | 2 | 64 | 같음 | 같음 | 0 |
| changed | 풀어쓰기 | 4 | 11 | 4 | 64 | 같음 | 같음 | 0 |
| changed | 줄임(사용) | 2 | 11 | 4 | 64 | 같음 | 같음 | 0 |
| latch | 풀어쓰기 | 20 | 24 | 5 | 64 | 같음 | 같음 | 0 |
| latch | 줄임(사용) | 2 | 24 | 5 | 64 | 같음 | 같음 | 0 |
| hold_timer | 풀어쓰기 | 27 | 38 | 12 | 64 | 같음 | 같음 | 0 |
| hold_timer | 줄임(사용) | 2 | 38 | 12 | 64 | 같음 | 같음 | 0 |
| peak | 풀어쓰기 | 18 | 26 | 6 | 64 | 같음 | 같음 | 0 |
| peak | 줄임(사용) | 2 | 26 | 6 | 64 | 같음 | 같음 | 0 |
| delay2 | 풀어쓰기 | 4 | 0 | 0 | 64 | 같음 | 같음 | 0 |
| delay2 | 줄임(사용) | 2 | 0 | 0 | 64 | 같음 | 같음 | 0 |
| recent_count | 풀어쓰기 | 7 | 5 | 2 | 64 | 같음 | 같음 | 0 |
| recent_count | 줄임(사용) | 2 | 5 | 2 | 64 | 같음 | 같음 | 0 |
| argmin | 풀어쓰기 | 15 | 57 | 13 | 32 | 같음 | 같음 | 0 |
| argmin | 줄임(사용) | 8 | 57 | 13 | 32 | 같음 | 같음 | 0 |
| count_at_least | 풀어쓰기 | 14 | 31 | 6 | 32 | 같음 | 같음 | 0 |
| count_at_least | 줄임(사용) | 9 | 31 | 6 | 32 | 같음 | 같음 | 0 |
| neighbors8 | 풀어쓰기 | 26 | 95 | 11 | 32 | 같음 | 같음 | 0 |
| neighbors8 | 줄임(사용) | 12 | 95 | 11 | 32 | 같음 | 같음 | 0 |
| row_full | 풀어쓰기 | 12 | 10 | 3 | 32 | 같음 | 같음 | 0 |
| row_full | 줄임(사용) | 10 | 10 | 3 | 32 | 같음 | 같음 | 0 |
| holes | 풀어쓰기 | 28 | 113 | 21 | 32 | 같음 | 같음 | 0 |
| holes | 줄임(사용) | 10 | 113 | 21 | 32 | 같음 | 같음 | 0 |
| column_height | 풀어쓰기 | 27 | 36 | 13 | 32 | 같음 | 같음 | 0 |
| column_height | 줄임(사용) | 10 | 36 | 13 | 32 | 같음 | 같음 | 0 |
| overlap | 풀어쓰기 | 14 | 30 | 5 | 32 | 같음 | 같음 | 0 |
| overlap | 줄임(사용) | 12 | 30 | 5 | 32 | 같음 | 같음 | 0 |
| toward | 풀어쓰기 | 14 | 72 | 10 | 32 | 같음 | 같음 | 0 |
| toward | 줄임(사용) | 2 | 72 | 10 | 32 | 같음 | 같음 | 0 |
| away | 풀어쓰기 | 14 | 78 | 10 | 32 | 같음 | 같음 | 0 |
| away | 줄임(사용) | 2 | 78 | 10 | 32 | 같음 | 같음 | 0 |
| manhattan | 풀어쓰기 | 4 | 24 | 11 | 32 | 같음 | 같음 | 0 |
| manhattan | 줄임(사용) | 2 | 24 | 11 | 32 | 같음 | 같음 | 0 |
| chebyshev | 풀어쓰기 | 4 | 29 | 14 | 32 | 같음 | 같음 | 0 |
| chebyshev | 줄임(사용) | 2 | 29 | 14 | 32 | 같음 | 같음 | 0 |
| predict2 | 풀어쓰기 | 4 | 4 | 2 | 32 | 같음 | 같음 | 0 |
| predict2 | 줄임(사용) | 2 | 4 | 2 | 32 | 같음 | 같음 | 0 |
| bounce | 풀어쓰기 | 4 | 3 | 3 | 32 | 같음 | 같음 | 0 |
| bounce | 줄임(사용) | 2 | 3 | 3 | 32 | 같음 | 같음 | 0 |
| argmax_wide | 풀어쓰기 | 15 | 57 | 13 | 32 | 같음 | 같음 | 0 |
| argmax_wide | 줄임(사용) | 8 | 57 | 13 | 32 | 같음 | 같음 | 0 |
| fallback | 풀어쓰기 | 4 | 3 | 3 | 32 | 같음 | 같음 | 0 |
| fallback | 줄임(사용) | 2 | 3 | 3 | 32 | 같음 | 같음 | 0 |
| steer | 풀어쓰기 | 4 | 30 | 8 | 32 | 같음 | 같음 | 0 |
| steer | 줄임(사용) | 2 | 30 | 8 | 32 | 같음 | 같음 | 0 |
| absdiff | 풀어쓰기 | 4 | 5 | 3 | 32 | 같음 | 같음 | 0 |
| absdiff | 줄임(사용) | 2 | 5 | 3 | 32 | 같음 | 같음 | 0 |
| sc_mod | 풀어쓰기 | 294 | 27 | 4 | 69 | 같음 | 같음 | 0 |
| sc_mod | 줄임(사용) | 2 | 27 | 4 | 69 | 같음 | 같음 | 0 |
| sc_divide_floor | 풀어쓰기 | 294 | 27 | 4 | 69 | 같음 | 같음 | 0 |
| sc_divide_floor | 줄임(사용) | 2 | 27 | 4 | 69 | 같음 | 같음 | 0 |
| sc_floor | 풀어쓰기 | 16 | 447 | 23 | 43 | 같음 | 같음 | 0 |
| sc_floor | 줄임(사용) | 2 | 447 | 23 | 43 | 같음 | 같음 | 0 |
| sc_ceiling | 풀어쓰기 | 16 | 431 | 22 | 43 | 같음 | 같음 | 0 |
| sc_ceiling | 줄임(사용) | 2 | 431 | 22 | 43 | 같음 | 같음 | 0 |
| sc_round | 풀어쓰기 | 28 | 447 | 23 | 43 | 같음 | 같음 | 0 |
| sc_round | 줄임(사용) | 2 | 447 | 23 | 43 | 같음 | 같음 | 0 |
| sc_sqrt | 풀어쓰기 | 7 | 62 | 7 | 65 | 같음 | 같음 | 0 |
| sc_sqrt | 줄임(사용) | 2 | 62 | 7 | 65 | 같음 | 같음 | 0 |
| sc_sin | 풀어쓰기 | 218 | 95 | 14 | 32 | 같음 | 같음 | 0 |
| sc_sin | 줄임(사용) | 2 | 95 | 14 | 32 | 같음 | 같음 | 0 |
| sc_tan | 풀어쓰기 | 218 | 114 | 14 | 32 | 같음 | 같음 | 0 |
| sc_tan | 줄임(사용) | 2 | 114 | 14 | 32 | 같음 | 같음 | 0 |
| sc_cos | 풀어쓰기 | 322 | 395 | 20 | 32 | 같음 | 같음 | 0 |
| sc_cos | 줄임(사용) | 2 | 395 | 20 | 32 | 같음 | 같음 | 0 |
| sc_asin | 풀어쓰기 | 403 | 5128 | 26 | 44 | 같음 | 같음 | 0 |
| sc_asin | 줄임(사용) | 2 | 5128 | 26 | 44 | 같음 | 같음 | 0 |
| sc_acos | 풀어쓰기 | 409 | 5129 | 27 | 44 | 같음 | 같음 | 0 |
| sc_acos | 줄임(사용) | 2 | 5129 | 27 | 44 | 같음 | 같음 | 0 |
| sc_atan | 풀어쓰기 | 373 | 4786 | 26 | 68 | 같음 | 같음 | 0 |
| sc_atan | 줄임(사용) | 2 | 4786 | 26 | 68 | 같음 | 같음 | 0 |
| sc_ln | 풀어쓰기 | 22 | 3 | 3 | 24 | 같음 | 같음 | 0 |
| sc_ln | 줄임(사용) | 2 | 3 | 3 | 24 | 같음 | 같음 | 0 |
| sc_log | 풀어쓰기 | 22 | 3 | 3 | 24 | 같음 | 같음 | 0 |
| sc_log | 줄임(사용) | 2 | 3 | 3 | 24 | 같음 | 같음 | 0 |
| sc_exp | 풀어쓰기 | 15 | 1 | 2 | 21 | 같음 | 같음 | 0 |
| sc_exp | 줄임(사용) | 2 | 1 | 2 | 21 | 같음 | 같음 | 0 |
| sc_pow10 | 풀어쓰기 | 4 | 1 | 2 | 22 | 같음 | 같음 | 0 |
| sc_pow10 | 줄임(사용) | 2 | 1 | 2 | 22 | 같음 | 같음 | 0 |
| sc_random | 풀어쓰기 | 2262 | 123 | 25 | 48 | 같음 | 같음 | 0 |
| sc_random | 줄임(사용) | 2 | 123 | 25 | 48 | 같음 | 같음 | 0 |
| sc_for_each | 풀어쓰기 | 55 | 104 | 15 | 48 | 같음 | 같음 | 0 |
| sc_for_each | 줄임(사용) | 2 | 104 | 15 | 48 | 같음 | 같음 | 0 |
| sc_repeat | 풀어쓰기 | 58 | 110 | 18 | 48 | 같음 | 같음 | 0 |
| sc_repeat | 줄임(사용) | 2 | 110 | 18 | 48 | 같음 | 같음 | 0 |
| sc_run_until | 풀어쓰기 | 7 | 16 | 3 | 40 | 같음 | 같음 | 0 |
| sc_run_until | 줄임(사용) | 2 | 16 | 3 | 40 | 같음 | 같음 | 0 |
| sc_wait_ticks | 풀어쓰기 | 28 | 77 | 14 | 48 | 같음 | 같음 | 0 |
| sc_wait_ticks | 줄임(사용) | 2 | 77 | 14 | 48 | 같음 | 같음 | 0 |
| sc_wait_until | 풀어쓰기 | 10 | 15 | 3 | 40 | 같음 | 같음 | 0 |
| sc_wait_until | 줄임(사용) | 2 | 15 | 3 | 40 | 같음 | 같음 | 0 |
| sc_counter | 풀어쓰기 | 21 | 30 | 7 | 48 | 같음 | 같음 | 0 |
| sc_counter | 줄임(사용) | 2 | 30 | 7 | 48 | 같음 | 같음 | 0 |
| sc_variable | 풀어쓰기 | 26 | 44 | 11 | 48 | 같음 | 같음 | 0 |
| sc_variable | 줄임(사용) | 2 | 44 | 11 | 48 | 같음 | 같음 | 0 |
| sc_size | 풀어쓰기 | 27 | 44 | 11 | 48 | 같음 | 같음 | 0 |
| sc_size | 줄임(사용) | 2 | 44 | 11 | 48 | 같음 | 같음 | 0 |
| sc_list_length | 풀어쓰기 | 57 | 198 | 22 | 37 | 같음 | 같음 | 0 |
| sc_list_length | 줄임(사용) | 2 | 198 | 22 | 37 | 같음 | 같음 | 0 |
| sc_list_item | 풀어쓰기 | 762 | 1877 | 27 | 37 | 같음 | 같음 | 0 |
| sc_list_item | 줄임(사용) | 8 | 1877 | 27 | 37 | 같음 | 같음 | 0 |
| sc_list_contains | 풀어쓰기 | 923 | 2328 | 32 | 37 | 같음 | 같음 | 0 |
| sc_list_contains | 줄임(사용) | 8 | 2328 | 32 | 37 | 같음 | 같음 | 0 |
| sc_list_item_number | 풀어쓰기 | 966 | 2343 | 43 | 37 | 같음 | 같음 | 0 |
| sc_list_item_number | 줄임(사용) | 8 | 2343 | 43 | 37 | 같음 | 같음 | 0 |
| sc_flag | 풀어쓰기 | 4 | 1 | 1 | 24 | 같음 | 같음 | 0 |
| sc_flag | 줄임(사용) | 2 | 1 | 1 | 24 | 같음 | 같음 | 0 |
| sc_broadcast | 풀어쓰기 | 9 | 12 | 4 | 48 | 같음 | 같음 | 0 |
| sc_broadcast | 줄임(사용) | 7 | 12 | 4 | 48 | 같음 | 같음 | 0 |
| sc_heading | 풀어쓰기 | 49 | 112 | 17 | 48 | 같음 | 같음 | 0 |
| sc_heading | 줄임(사용) | 7 | 112 | 17 | 48 | 같음 | 같음 | 0 |
| sc_axis | 풀어쓰기 | 27 | 44 | 11 | 48 | 같음 | 같음 | 0 |
| sc_axis | 줄임(사용) | 7 | 44 | 11 | 48 | 같음 | 같음 | 0 |
| sc_move_dx | 풀어쓰기 | 46 | 4 | 2 | 40 | 같음 | 같음 | 0 |
| sc_move_dx | 줄임(사용) | 2 | 4 | 2 | 40 | 같음 | 같음 | 0 |
| sc_move_dy | 풀어쓰기 | 46 | 4 | 2 | 40 | 같음 | 같음 | 0 |
| sc_move_dy | 줄임(사용) | 2 | 4 | 2 | 40 | 같음 | 같음 | 0 |
| sc_toward | 풀어쓰기 | 87 | 8 | 4 | 81 | 같음 | 같음 | 0 |
| sc_toward | 줄임(사용) | 2 | 8 | 4 | 81 | 같음 | 같음 | 0 |
| sc_edge_bounce | 풀어쓰기 | 49 | 98 | 13 | 150 | 같음 | 같음 | 0 |
| sc_edge_bounce | 줄임(사용) | 8 | 98 | 13 | 150 | 같음 | 같음 | 0 |
| sc_glide | 풀어쓰기 | 869 | 584 | 22 | 48 | 같음 | 같음 | 0 |
| sc_glide | 줄임(사용) | 7 | 584 | 22 | 48 | 같음 | 같음 | 0 |
| sc_costume | 풀어쓰기 | 53 | 104 | 17 | 48 | 같음 | 같음 | 0 |
| sc_costume | 줄임(사용) | 8 | 104 | 17 | 48 | 같음 | 같음 | 0 |
| sc_timer | 풀어쓰기 | 21 | 30 | 8 | 48 | 같음 | 같음 | 0 |
| sc_timer | 줄임(사용) | 2 | 30 | 8 | 48 | 같음 | 같음 | 0 |
| sc_distance | 풀어쓰기 | 23 | 54 | 4 | 96 | 같음 | 같음 | 0 |
| sc_distance | 줄임(사용) | 2 | 54 | 4 | 96 | 같음 | 같음 | 0 |
| counter_reset | 풀어쓰기 | 21 | 30 | 7 | 80 | 같음 | 같음 | 0 |
| counter_reset | 줄임(사용) | 2 | 30 | 7 | 80 | 같음 | 같음 | 0 |
| prev_value | 풀어쓰기 | 4 | 0 | 0 | 48 | 같음 | 같음 | 0 |
| prev_value | 줄임(사용) | 2 | 0 | 0 | 48 | 같음 | 같음 | 0 |
| increased | 풀어쓰기 | 4 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| increased | 줄임(사용) | 2 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| decreased | 풀어쓰기 | 4 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| decreased | 줄임(사용) | 2 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| every_n | 풀어쓰기 | 24 | 42 | 10 | 64 | 같음 | 같음 | 0 |
| every_n | 줄임(사용) | 2 | 42 | 10 | 64 | 같음 | 같음 | 0 |
| counter_reset_w | 풀어쓰기 | 21 | 30 | 7 | 80 | 같음 | 같음 | 0 |
| counter_reset_w | 줄임(사용) | 2 | 30 | 7 | 80 | 같음 | 같음 | 0 |
| prev_value_w | 풀어쓰기 | 4 | 0 | 0 | 48 | 같음 | 같음 | 0 |
| prev_value_w | 줄임(사용) | 2 | 0 | 0 | 48 | 같음 | 같음 | 0 |
| increased_w | 풀어쓰기 | 4 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| increased_w | 줄임(사용) | 2 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| decreased_w | 풀어쓰기 | 4 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| decreased_w | 줄임(사용) | 2 | 6 | 3 | 48 | 같음 | 같음 | 0 |
| every_n_w | 풀어쓰기 | 24 | 42 | 10 | 96 | 같음 | 같음 | 0 |
| every_n_w | 줄임(사용) | 2 | 42 | 10 | 96 | 같음 | 같음 | 0 |
| explore_score_4x4 | 풀어쓰기 | 202 | 549 | 8 | 96 | 같음 | 같음 | 0 |
| explore_score_4x4 | 줄임(사용) | 10 | 549 | 8 | 96 | 같음 | 같음 | 0 |
| explore_count_4x4 | 풀어쓰기 | 217 | 629 | 8 | 96 | 같음 | 같음 | 0 |
| explore_count_4x4 | 줄임(사용) | 9 | 629 | 8 | 96 | 같음 | 같음 | 0 |
| explore_pick_4 | 풀어쓰기 | 24 | 189 | 53 | 48 | 같음 | 같음 | 0 |
| explore_pick_4 | 줄임(사용) | 12 | 189 | 53 | 48 | 같음 | 같음 | 0 |
| explore_agent_4x4 | 풀어쓰기 | 19771 | 13234 | 83 | 128 | 같음 | 같음 | 0 |
| explore_agent_4x4 | 줄임(사용) | 12 | 13234 | 83 | 128 | 같음 | 같음 | 0 |
| explore_shake_pick_4 | 풀어쓰기 | 1049 | 178 | 24 | 128 | 같음 | 같음 | 0 |
| explore_shake_pick_4 | 줄임(사용) | 7 | 178 | 24 | 128 | 같음 | 같음 | 0 |
| explore_score_8x8 | 풀어쓰기 | 742 | 2185 | 8 | 96 | 같음 | 같음 | 0 |
| explore_score_8x8 | 줄임(사용) | 10 | 2185 | 8 | 96 | 같음 | 같음 | 0 |
| explore_count_8x8 | 풀어쓰기 | 805 | 2505 | 8 | 96 | 같음 | 같음 | 0 |
| explore_count_8x8 | 줄임(사용) | 9 | 2505 | 8 | 96 | 같음 | 같음 | 0 |
| explore_pick_8 | 풀어쓰기 | 82 | 833 | 121 | 48 | 같음 | 같음 | 0 |
| explore_pick_8 | 줄임(사용) | 20 | 833 | 121 | 48 | 같음 | 같음 | 0 |
| explore_agent_8x8 | 풀어쓰기 | 95851 | 51458 | 151 | 128 | 같음 | 같음 | 0 |
| explore_agent_8x8 | 줄임(사용) | 12 | 51458 | 151 | 128 | 같음 | 같음 | 0 |
| explore_shake_pick_8 | 풀어쓰기 | 1049 | 178 | 24 | 128 | 같음 | 같음 | 0 |
| explore_shake_pick_8 | 줄임(사용) | 7 | 178 | 24 | 128 | 같음 | 같음 | 0 |
| explore_bonus | 풀어쓰기 | 102 | 309 | 13 | 60 | 같음 | 같음 | 0 |
| explore_bonus | 줄임(사용) | 2 | 309 | 13 | 60 | 같음 | 같음 | 0 |
| explore_shake_jitter | 풀어쓰기 | 1993 | 239 | 18 | 96 | 같음 | 같음 | 0 |
| explore_shake_jitter | 줄임(사용) | 7 | 239 | 18 | 96 | 같음 | 같음 | 0 |
| explore_shake_delay | 풀어쓰기 | 3787 | 501 | 21 | 96 | 같음 | 같음 | 0 |
| explore_shake_delay | 줄임(사용) | 2 | 501 | 21 | 96 | 같음 | 같음 | 0 |
| first_fit | 풀어쓰기 | 77 | 242 | 28 | 300 | 같음 | 같음 | 0 |
| first_fit | 줄임(사용) | 13 | 242 | 28 | 300 | 같음 | 같음 | 0 |
| best_fit | 풀어쓰기 | 77 | 379 | 60 | 300 | 같음 | 같음 | 0 |
| best_fit | 줄임(사용) | 13 | 379 | 60 | 300 | 같음 | 같음 | 0 |
| funsearch_or | 풀어쓰기 | 1293 | 379 | 60 | 300 | 같음 | 같음 | 0 |
| funsearch_or | 줄임(사용) | 13 | 379 | 60 | 300 | 같음 | 같음 | 0 |
| funsearch_weibull | 풀어쓰기 | 5496 | 913 | 95 | 300 | 같음 | 같음 | 0 |
| funsearch_weibull | 줄임(사용) | 13 | 913 | 95 | 300 | 같음 | 같음 | 0 |
| eoh_paper | 풀어쓰기 | 3814 | 708 | 68 | 300 | 같음 | 같음 | 0 |
| eoh_paper | 줄임(사용) | 13 | 708 | 68 | 300 | 같음 | 같음 | 0 |
| eoh_code | 풀어쓰기 | 17275 | 2390 | 132 | 300 | 같음 | 같음 | 0 |
| eoh_code | 줄임(사용) | 13 | 2390 | 132 | 300 | 같음 | 같음 | 0 |
| signal_gate | 풀어쓰기 | 109 | 227 | 19 | 160 | 같음 | 같음 | 0 |
| signal_gate | 줄임(사용) | 9 | 227 | 19 | 160 | 같음 | 같음 | 0 |
| examples/connect4_blocks | 풀어쓰기 | 385 | 20802 | 58 | 40 | 같음 | 같음 | 0 |
| examples/connect4_blocks | 줄임(사용) | 88 | 20802 | 58 | 40 | 같음 | 같음 | 0 |

합계: 232건(45 부품 x 2 모양) 어긋남 **0**. 참고로 블록 JSON 구조(x, y 와 languageVersion 제외, 숫자·문자 표기 같게 본 비교)까지 같은 것은 220/232건입니다. 입력 칸 순서를 정하는 입력 키 순서는 `순서="A,B,C"` 꼬리표로 보존합니다.

## 2. 손으로 쓴 .hwt 예제 3개

| 예제 | 대응하는 기존 회로 | 틱 | 파일 안 틱 = 대응 회로 틱 | 가중치(글/기존) | run 비트 어긋남 |
|---|---|---:|---|---|---:|
| examples/hwt/toggle.hwt (토글) | examples/toggle.json | 40 | 같음 | 7 / 7 | 0 |
| examples/hwt/counter.hwt (카운터 상한) | examples/counter.json | 40 | 같음 | 36 / 36 | 0 |
| examples/hwt/connect4_move.hwt (사목 한 수(라이브러리 부품 호출)) | examples/connect4_blocks.json | 40 | 같음 | 20802 / 20802 | 0 |

비트 대조는 칸 이름·출력 이름 목록이 같은지와 매 틱 현재 칸·다음 칸·출력의 f32 비트를 모두 봅니다.

## 3. 일부러 틀린 .hwt

`node tools/hw.js check <파일>` 이 종료 코드 1 과 줄:칸이 든 오류를 내는지, `--표` 에서도 줄:칸이 나오는지 봅니다. 12종.

| 파일 | rc | 줄:칸 | 종류 | 메시지 |
|---|---:|---|---|---|
| 01_괄호_안_닫힘.hwt | 1 | 2:12 | 문법 | 닫히지 않은 '(' 입니다. 짝이 되는 ')' 가 필요합니다 |
| 02_없는_부품.hwt | 1 | 2:4 | 문법 | 없는 라이브러리 부품 'no_such_part' 입니다 (목록: node tools/hw.js lib 목록) |
| 03_없는_칸.hwt | 1 | 2:16 | 컴파일 | 먼저 이름을 정해 주세요: 값없음 |
| 04_인자_수_틀림.hwt | 1 | 2:13 | 문법 | '크다' 인자 수가 맞지 않습니다: 2개 이상 필요한데 1개입니다. 꼴: 크다(a, b, 허용=e) |
| 05_처음값_범위_밖.hwt | 1 | 2:9 | 컴파일 | 칸 처음값이 범위 또는 정수 선언과 맞지 않습니다. |
| 06_모르는_식_이름.hwt | 1 | 2:9 | 문법 | 알 수 없는 식 이름 '더함' 입니다 (식 이름 목록: docs/HWT.md) |
| 07_모르는_키.hwt | 1 | 2:15 | 문법 | '입력' 에서 알 수 없는 키 '가장큰' 입니다. 꼴: 입력(이름, 최소=0, 최대=1, 처음=0, 정수=참, 격자=걸음, 없음=범위 밖 표시값, 대신=그때 받을 값) |
| 08_없는_함수_호출.hwt | 1 | 2:9 | 컴파일 | 내 블록을 먼저 정의해 주세요: 없는함수 |
| 09_끝_없음.hwt | 1 | 4:1 | 문법 | 여기서는 '출력' 을(를) 쓸 수 없습니다 (쓸 수 있는 것: 함수 정하기 반복 결과 또는 식); 위에 연 반복/함수의 '끝' 이 빠졌을 수 있습니다 (만난 것: '출력') |
| 10_기억_다음_없음.hwt | 1 | 2:9 | 컴파일 | 기억 칸 다음값을 연결하세요: m |
| 11_숫자_자리에_글자.hwt | 1 | 2:18 | 문법 | 숫자가 필요합니다 (만난 것: '열') |
| 12_틱_되풀이_0.hwt | 1 | 4:9 | 문법 | 틱 되풀이 '*' 뒤에는 1..100000 정수가 필요합니다 (만난 것: '0') |

## 4. 결함을 심은 .hwt 6종(+ 덤 1종)과 review

| 파일 | 심은 결함 | review rc | 심각도 | 위치 | 메시지 | 고치는 법 |
|---|---|---:|---|---|---|---|
| 01_안쓰는_칸.hwt | 안 쓰이는 칸 | 0 | 경고 | 3:10 (정하기 안씀) | 입력 칸 'b' 은(는) 출력과 기억 다음값 어디에도 닿지 않습니다 | 칸을 읽는 식을 연결하거나 선언을 지우세요 (입력 칸이면 관측 목록에서 빼도 됩니다) |
| 02_범위_자르기.hwt | 범위 자르기 | 0 | 경고 | 3:9 (출력 결과) | 값 범위 정수 0..10 이(가) 받는 쪽 정수 0..3 보다 넓어 범위 밖 값이 조용히 잘립니다 (배율 변환 아님) [관측: 입력 1틱 동안 잘린 적 없음, 지금 입력에서는 무해해 보이나 증명은 아님] | 받는 쪽 범위를 넓히거나, 배율로 줄이려면 포트규격(값, {"kind":"int","min":..,"max":..,"map":true}) 을 쓰세요. 일부러 자르는 것이면 자르기(값, 아래=, 위=) 로 드러내 쓰세요 |
| 03_같은_식_반복.hwt | 같은 식 반복 | 0 | 참고 | (위치 없음) | 서로 다른 줄에 쓴 같은 연산이 1개 겹칩니다 (연산 5 중 20.0%, 추정치) | 같은 식은 정하기 이름 = 식 으로 한 번만 만들고 이름으로 읽으세요. 또는 export --opt cse |
| 04_처음값_범위_밖.hwt | 처음값 범위 밖 | 1 | 오류 | 2:9 (정하기 m) | 기억 칸 'm' 의 처음값 9 이 범위 0..3 밖입니다 | 처음=값 을 최소~최대 안으로 맞추거나 최소/최대를 넓히세요 |
| 05_상수_조건.hwt | 항상 같은 조건 | 0 | 경고 | 4:9 (출력 결과) | 고르기 조건이 항상 1 이라 아니면 쪽은 쓰이지 않습니다 | 고르기를 지우고 쓰이는 쪽 식만 남기세요 (상수 접힘) |
| 06_다음_없는_기억.hwt | 다음값 없는 기억 칸 | 1 | 오류 | 2:9 (출력 결과) | 기억 칸 'm' 에 다음값 연결이 없습니다 | 기억(이름, ..., 다음=식) 처럼 다음 틱 값을 연결하세요 (읽기만 하는 곳이 아니라 선언 한 곳에는 필요) |
| 07_라이브러리_중복.hwt | 라이브러리와 같은 일 | 0 | 경고 | 2:1 (함수 내절댓값) | 함수 '내절댓값' 은(는) 라이브러리 '절댓값'(abs) 과 같은 일을 합니다 (시험 32쌍 모두 같음, 통계 같음) | 직접 짠 함수를 지우고 '사용 abs' 와 호출(abs, ...) 로 바꾸세요 |

오류가 나와야 하는 두 종(처음값 범위 밖, 다음값 없는 기억 칸)은 rc 1, 나머지 넷은 경고로 잡고 rc 0 입니다. 07 은 요구한 6종 밖의 덤으로, 라이브러리 abs 를 손으로 다시 짠 함수를 시험 쌍 대조로 잡습니다.

## 5. 정상 예제 3개 + library 115개 + connect4_blocks 의 review

오류 합계 **0** · 경고 합계 21건 · 참고 합계 189건 (같은 자리 같은 종류는 한 건으로 묶은 개수).

| 대상 | 오류 | 경고 | 참고 | 경고 종류 |
|---|---:|---:|---:|---|
| examples/hwt/toggle.hwt | 0 | 0 | 0 |  |
| examples/hwt/counter.hwt | 0 | 0 | 3 |  |
| examples/hwt/connect4_move.hwt | 0 | 2 | 2 | 안 쓰이는 부품, 항상 같은 조건 |
| library/logic/in_range.json | 0 | 0 | 0 |  |
| library/logic/count_equal.json | 0 | 0 | 0 |  |
| library/logic/first_true.json | 0 | 0 | 0 |  |
| library/logic/argmax.json | 0 | 0 | 2 |  |
| library/state/toggle.json | 0 | 0 | 2 |  |
| library/state/counter.json | 0 | 0 | 2 |  |
| library/state/cooldown.json | 0 | 0 | 3 |  |
| library/state/rising.json | 0 | 0 | 0 |  |
| library/board/bottom_empty.json | 0 | 0 | 2 |  |
| library/board/window_three.json | 0 | 0 | 2 |  |
| library/board/connect4_move.json | 0 | 2 | 3 | 안 쓰이는 부품, 항상 같은 조건 |
| library/motion/distance.json | 0 | 0 | 0 |  |
| library/motion/direction_index.json | 0 | 0 | 0 |  |
| library/motion/index_direction.json | 0 | 0 | 0 |  |
| library/math/abs.json | 0 | 0 | 1 |  |
| library/math/sign.json | 0 | 0 | 2 |  |
| library/math/bucket.json | 0 | 0 | 0 |  |
| library/math/near.json | 0 | 0 | 0 |  |
| library/math/mean4.json | 0 | 0 | 0 |  |
| library/math/step_toward.json | 0 | 0 | 1 |  |
| library/state/falling.json | 0 | 0 | 0 |  |
| library/state/changed.json | 0 | 0 | 0 |  |
| library/state/latch.json | 0 | 0 | 2 |  |
| library/state/hold_timer.json | 0 | 0 | 2 |  |
| library/state/peak.json | 0 | 0 | 2 |  |
| library/state/delay2.json | 0 | 0 | 0 |  |
| library/state/recent_count.json | 0 | 0 | 0 |  |
| library/board/argmin.json | 0 | 0 | 2 |  |
| library/board/count_at_least.json | 0 | 0 | 0 |  |
| library/board/neighbors8.json | 0 | 0 | 2 |  |
| library/board/row_full.json | 0 | 0 | 0 |  |
| library/board/holes.json | 0 | 1 | 3 | 항상 같은 조건 |
| library/board/column_height.json | 0 | 0 | 0 |  |
| library/board/overlap.json | 0 | 0 | 0 |  |
| library/motion/toward.json | 0 | 0 | 2 |  |
| library/motion/away.json | 0 | 0 | 2 |  |
| library/motion/manhattan.json | 0 | 0 | 1 |  |
| library/motion/chebyshev.json | 0 | 0 | 1 |  |
| library/motion/predict2.json | 0 | 0 | 0 |  |
| library/motion/bounce.json | 0 | 0 | 2 |  |
| library/logic/argmax_wide.json | 0 | 0 | 2 |  |
| library/logic/fallback.json | 0 | 0 | 2 |  |
| library/motion/steer.json | 0 | 0 | 1 |  |
| library/math/absdiff.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_mod.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_divide_floor.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_floor.json | 0 | 0 | 0 |  |
| library/sc_operators/sc_ceiling.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_round.json | 0 | 0 | 0 |  |
| library/sc_operators/sc_sqrt.json | 0 | 0 | 0 |  |
| library/sc_operators/sc_sin.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_tan.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_cos.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_asin.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_acos.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_atan.json | 0 | 1 | 2 | 항상 같은 조건 |
| library/sc_operators/sc_ln.json | 0 | 0 | 0 |  |
| library/sc_operators/sc_log.json | 0 | 0 | 2 |  |
| library/sc_operators/sc_exp.json | 0 | 0 | 0 |  |
| library/sc_operators/sc_pow10.json | 0 | 0 | 0 |  |
| library/sc_operators/sc_random.json | 0 | 0 | 3 |  |
| library/sc_control/sc_for_each.json | 0 | 0 | 3 |  |
| library/sc_control/sc_repeat.json | 0 | 0 | 3 |  |
| library/sc_control/sc_run_until.json | 0 | 0 | 2 |  |
| library/sc_control/sc_wait_ticks.json | 0 | 0 | 3 |  |
| library/sc_control/sc_wait_until.json | 0 | 0 | 2 |  |
| library/sc_control/sc_counter.json | 0 | 0 | 2 |  |
| library/sc_data/sc_variable.json | 0 | 0 | 3 |  |
| library/sc_looks/sc_size.json | 0 | 0 | 3 |  |
| library/sc_data/sc_list_length.json | 0 | 2 | 3 | 안 쓰이는 부품, 항상 같은 조건 |
| library/sc_data/sc_list_item.json | 0 | 1 | 3 | 항상 같은 조건 |
| library/sc_data/sc_list_contains.json | 0 | 1 | 3 | 항상 같은 조건 |
| library/sc_data/sc_list_item_number.json | 0 | 1 | 3 | 항상 같은 조건 |
| library/sc_events/sc_flag.json | 0 | 0 | 0 |  |
| library/sc_events/sc_broadcast.json | 0 | 0 | 0 |  |
| library/sc_motion/sc_heading.json | 0 | 0 | 3 |  |
| library/sc_motion/sc_axis.json | 0 | 0 | 3 |  |
| library/sc_motion/sc_move_dx.json | 0 | 0 | 2 |  |
| library/sc_motion/sc_move_dy.json | 0 | 0 | 2 |  |
| library/sc_motion/sc_toward.json | 0 | 0 | 2 |  |
| library/sc_motion/sc_edge_bounce.json | 0 | 0 | 2 |  |
| library/sc_motion/sc_glide.json | 0 | 0 | 3 |  |
| library/sc_looks/sc_costume.json | 0 | 0 | 3 |  |
| library/sc_sensing/sc_timer.json | 0 | 0 | 2 |  |
| library/sc_sensing/sc_distance.json | 0 | 0 | 2 |  |
| library/state/counter_reset.json | 0 | 0 | 2 |  |
| library/state/prev_value.json | 0 | 0 | 0 |  |
| library/state/increased.json | 0 | 0 | 0 |  |
| library/state/decreased.json | 0 | 0 | 0 |  |
| library/state/every_n.json | 0 | 0 | 2 |  |
| library/state/counter_reset_w.json | 0 | 0 | 2 |  |
| library/state/prev_value_w.json | 0 | 0 | 0 |  |
| library/state/increased_w.json | 0 | 0 | 0 |  |
| library/state/decreased_w.json | 0 | 0 | 0 |  |
| library/state/every_n_w.json | 0 | 0 | 2 |  |
| library/state/explore_score_4x4.json | 0 | 0 | 2 |  |
| library/state/explore_count_4x4.json | 0 | 0 | 2 |  |
| library/state/explore_pick_4.json | 0 | 0 | 2 |  |
| library/state/explore_agent_4x4.json | 0 | 0 | 3 |  |
| library/state/explore_shake_pick_4.json | 0 | 0 | 3 |  |
| library/state/explore_score_8x8.json | 0 | 0 | 2 |  |
| library/state/explore_count_8x8.json | 0 | 0 | 2 |  |
| library/state/explore_pick_8.json | 0 | 0 | 2 |  |
| library/state/explore_agent_8x8.json | 0 | 0 | 3 |  |
| library/state/explore_shake_pick_8.json | 0 | 0 | 3 |  |
| library/state/explore_bonus.json | 0 | 0 | 2 |  |
| library/state/explore_shake_jitter.json | 0 | 0 | 3 |  |
| library/state/explore_shake_delay.json | 0 | 0 | 2 |  |
| library/algo/first_fit.json | 0 | 2 | 2 | 안 쓰이는 칸, 안 쓰이는 부품 |
| library/algo/best_fit.json | 0 | 1 | 2 | 안 쓰이는 부품 |
| library/algo/funsearch_or.json | 0 | 1 | 2 | 안 쓰이는 부품 |
| library/algo/funsearch_weibull.json | 0 | 2 | 2 | 안 쓰이는 부품, 항상 같은 조건 |
| library/algo/eoh_paper.json | 0 | 1 | 2 | 안 쓰이는 부품 |
| library/algo/eoh_code.json | 0 | 1 | 2 | 안 쓰이는 부품 |
| library/state/signal_gate.json | 0 | 0 | 2 |  |
| examples/connect4_blocks.json | 0 | 2 | 3 | 안 쓰이는 부품, 항상 같은 조건 |

## 6. 셸에서 실제로 돌린 명령

| 명령 | rc | 기대 rc | 결과 | 비고 |
|---|---:|---:|---|---|
| `node tools/hw.js lib 목록` | 0 | 0 | 115개 부품 |  |
| `node tools/hw.js lib 보기 connect4_move` | 0 | 0 | 한 수 이기기 막기 열 |  |
| `node tools/hw.js adapters` | 0 | 0 | {"ok":true,"command":"adapters","count":5,"items":[{"file":"adapters/index_onehot.test.json","name":"index_onehot","from |  |
| `node tools/hw.js presets` | 0 | 0 | {"ok":true,"command":"presets","count":8,"items":[{"id":"board6x7","category":"입력 칸 묶음","name":"판 6x7 사목","blocks":1,"fi |  |
| `node tools/hw.js check examples/hwt/counter.hwt` | 0 | 0 | 통과 가중치 36 연산 25 층 6 자르기 0 |  |
| `node tools/hw.js run examples/hwt/toggle.hwt --ticks 6` | 0 | 0 | 6틱, 마지막 출력 {"현재 켜짐":0,"다음 켜짐":1} |  |
| `node tools/hw.js run examples/hwt/counter.hwt --inputs [[1],[2],[3]]` | 0 | 0 | 3틱, 마지막 출력 {"현재 횟수":3,"다음 횟수":0,">= 5":1,"== 5":0,"> 5":1,"횟수 곱 증가량":9} |  |
| `node tools/hw.js review examples/hwt/counter.hwt` | 0 | 0 | 오류 0 경고 0 참고 3 |  |
| `node tools/hw.js export examples/hwt/counter.hwt -o out/hw_cli/counter.hwc --opt cse,incr,table` | 0 | 0 | 내보냄 out/hw_cli/counter.hwc 1416바이트, 파이썬 어긋남 0, cse 연산 25->17 |  |
| `node tools/hw.js verify examples/hwt/connect4_move.hwt` | 0 | 0 | 40틱 hwrun 어긋남 0 |  |
| `node tools/hw.js verify examples/hwt/counter.hwt` | 0 | 0 | 40틱 hwrun 어긋남 0 | hwrun 있음 |
| `HW_HWRUN=/nonexistent/hwrun node tools/hw.js verify examples/hwt/counter.hwt` | 0 | 0 | 건너뜀 hwrun 실행 파일이 없습니다 (/nonexistent/hwrun). 만들려면: cargo build --offline --release --manifest-path rust/hwcore/Cargo.toml | hwrun 없을 때: 건너뜀 표시 |
| `node tools/hw.js convert examples/connect4_blocks.json -o out/hw_cli/c4.hwt` | 0 | 0 | 블록 JSON -> .hwt 글 6584바이트 |  |
| `node tools/hw.js convert out/hw_cli/c4.hwt -o out/hw_cli/c4.blocks.json` | 0 | 0 | .hwt 글 -> 블록 JSON 622734바이트 |  |
| `node tools/hw.js convert out/hw_cli/c4.blocks.json -o out/hw_cli/c4.circuit.json --to circuit` | 0 | 0 | 블록 JSON -> 회로 JSON 5971420바이트 |  |
| `node tools/hw.js build examples/hwt/counter.hwt -o out/hw_cli/build_counter.hwc` | 0 | 0 | 통과 5 실패 0 건너뜀 0: check=통과 review=통과 run=통과 verify=통과 export=통과 | 정상 |
| `node tools/hw.js build examples/hwt/defect/04_처음값_범위_밖.hwt -o out/hw_cli/build_bad.hwc` | 1 | 1 | 통과 0 실패 1 건너뜀 4: check=실패 review=건너뜀 run=건너뜀 verify=건너뜀 export=건너뜀 | 실패(앞 단계 실패면 뒤 단계 건너뜀) |
| `node tools/hw.js check examples/hwt/bad/01_괄호_안_닫힘.hwt` | 1 | 1 | 실패 2:12 닫히지 않은 '(' 입니다. 짝이 되는 ')' 가 필요합니다 | 문법 오류 |
| `node tools/hw.js frobnicate` | 2 | 2 | {"ok":false,"error":{"kind":"쓰는 법","message":"모르는 명령 'frobnicate' (help 로 목록을 보세요)"}} | 모르는 명령 |
| `node tools/hw.js run examples/hwt/counter.hwt --표 --ticks 4` | 0 | 0 | examples/hwt/counter.hwt: 4틱 (입력: 파일의 입력 틱 앞 4틱) / 틱 / 입력 / 출력                                                         / 기억(현재>다음) | --표 |

build 정상 단계: check=통과 review=통과 run=통과 verify=통과 export=통과

build 실패 단계: check=실패 review=건너뜀 run=건너뜀 verify=건너뜀 export=건너뜀

셸 convert 로 만든 회로 JSON 이 원본과 글자 그대로 같은가: 같음

## 7. 블록 22종을 모두 쓴 예제 (examples/hwt/all22.hwt)

블록 종류 22종 사용(빠진 것: 없음). .hwt -> 블록 JSON -> .hwt -> 블록 JSON 을 돌렸습니다.

| 시험 | 결과 |
|---|---|
| 회로 JSON 글자 그대로 같음 | 같음 |
| 글을 두 번 써도 같음(안정) | 같음 |
| 블록 JSON 구조 같음 | 같음 |
| run 3틱 x 출력 35개 비트 어긋남 | 0 |

## 7b. `lib 보기` 의 쓰는 법

library 115개 부품마다 `lib 보기` 가 보여 주는 `사용 id` + 입력 칸 + `호출` 글을 그대로 컴파일했습니다: 115/115 통과(자동 변환 끼어듦 없음).

## 8. 참고: 낮은 단계 회로 JSON -> .hwt -> 회로

`examples/*.json`(낮은 단계 회로)를 `fromCircuit` 으로 블록으로 펼쳐 .hwt 로 쓰고 다시 컴파일해, 입력 칸 이름으로 준 입력 틱의 출력 비트를 원본과 대조합니다. 요구 사항 밖의 참고 시험이며 어긋남 합계에 넣지 않습니다.

| 예제 | 틱 | 가중치(원본/글 거침) | 비트 어긋남 | 비고 |
|---|---:|---|---:|---|
| toggle | 40 | 7 / 59 | 0 | 같음 |
| counter | 40 | 36 / 36 | 0 | 같음 |
| counter_full | 40 | 174 / 174 | 0 | 같음 |
| table | 40 | 10 / 10 | 0 | 같음 |
| duel | 40 | 72 / 72 | 0 | 같음 |
| duel_env | 40 | 52 / 52 | 0 | 같음 |
| duel_approx | 40 | 30 / 30 | 0 | 같음 |
| connect4 | 40 | 8282 / 8282 | 0 | 같음 |

