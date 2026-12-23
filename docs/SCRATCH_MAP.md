# 스크래치 블록 대응표 (MIT Scratch 3 -> 신경망툴)

스크래치 블록 가운데 이 도구로 옮긴 부품은 라이브러리 분류 `스크래치 *`(id 가 `sc_` 로 시작) 입니다.

## 요약

| 분류 | 스크래치 블록 수 | 이미 있음 | 가져옴 | 해당 없음 | 코어 변경 필요(일반형) |
|---|---:|---:|---:|---:|---:|
| 움직임 (motion) | 18 | 0 | 17 | 1 | 0 |
| 형태 (looks) | 21 | 2 | 10 | 9 | 0 |
| 소리 (sound) | 12 | 0 | 0 | 12 | 0 |
| 이벤트 (events) | 10 | 6 | 4 | 0 | 0 |
| 제어 (control) | 17 | 6 | 10 | 1 | 0 |
| 감지 (sensing) | 19 | 8 | 3 | 8 | 0 |
| 연산 (operators) | 18 | 9 | 5 | 4 | 2 |
| 변수와 리스트 (data) | 17 | 1 | 11 | 5 | 1 |
| 내 블록 (procedures) | 4 | 4 | 0 | 0 | 0 |
| **합계** | **136** | **36** | **60** | **40** | **3** |

- 블록 수는 원본 `scratch-vm` 의 실행 블록(primitive + hat) 136개입니다. `operator_mathop` 는 한 블록이고 함수 14종은 아래에 줄을 나눠 적었습니다(합계에는 한 번만 셈).
- "코어 변경 필요(일반형)" 는 가져온 부품이 제한형(작은 정수 범위·고정 크기)이고, 스크래치와 똑같이 하려면 코어(`H.compile`) 변경이 필요한 블록입니다. 코어는 바꾸지 않았습니다. 가져옴 칸에도 함께 셉니다.
- 기준: 틱 단위 정수 회로로 뜻이 서고 게임 반사·심판·추론 회로에 쓸모가 있으면 가져옵니다. 화면 그리기·소리·글자·현실 시계처럼 회로에 뜻이 없는 것만 "해당 없음" 입니다.

## 원본과 라이선스

| 저장소 | 쓴 것 | 커밋 | 라이선스 |
|---|---|---|---|
| `scratchfoundation/scratch-vm` | 블록 opcode 전체 목록과 동작(읽기만) | `b3266a0cfe51` (2025-07-02) | GNU AGPL-3.0 |
| `scratchfoundation/scratch-blocks` | 블록 모양·메뉴 확인(읽기만) | `c650b1830016` | Apache-2.0 |

받은 코드는 `out/ref_scratch/`(git 무시)에 얕게 받아 읽기만 했고 실행하지 않았습니다. **코드는 복사하지 않았습니다.** 블록 이름과 의미(무엇을 하는 블록인가)만 옮겼고 구현은 처음부터 이 저장소의 블록으로 새로 짰습니다. scratch-vm 이 AGPL 이므로 그 소스를 가져오지 않는 것이 이 방식의 전제입니다. "Scratch" 는 MIT 미디어랩/스크래치 재단의 이름이고 이 저장소는 스크래치와 무관한 별개 도구입니다.

## 스크래치와 달라지는 점 (읽기 전에)

| 스크래치 | 신경망툴 |
|---|---|
| 초(시간) | **틱**. 한 틱 = 회로 한 바퀴. `wait 1 secs` 는 `몇 틱 기다리기` |
| 실수 | 작은 정수 범위 또는 f32 실수 (부품마다 입력 범위가 있고 범위 밖은 자르기 경고) |
| 방향 0~359도 | 방향 **0~7** (45도 단위, 0 이 위, 시계 방향). y 는 스크래치처럼 위로 커짐 |
| 스크립트 한 줄씩 실행 | 모든 부품이 매 틱 동시에 계산 (상태는 기억 칸, 되먹임은 한 틱 늦게) |
| 리스트 무제한 | **8칸 고정**, 칸 값 -8~8 |
| 변수 | 상태 부품은 호출마다 따로(같은 부품을 두 번 부르면 변수 두 개) |

상태가 있는 부품은 "신호"(0/1) 입력으로 일을 시키고 이번 틱 처리 뒤의 값을 냅니다. 같은 틱에 여러 신호가 오면 부품 설명에 순서가 적혀 있습니다.

## 움직임 (motion)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `motion_movesteps` | move () steps | 가져옴 | `sc_move_dx` `sc_move_dy` | 방향 8가지(45도 단위)와 걸음 수 0~4 로 가로·세로 변화를 냅니다. 좌표에 더하는 것은 `sc_axis`. |
| `motion_gotoxy` | go to x: () y: () | 가져옴 | `sc_axis` | 정하기 신호 + 값. 가로·세로 축마다 하나씩 씁니다. |
| `motion_goto` | go to () | 가져옴 | `sc_axis` `sc_random` | 무작위 위치는 무작위 수를 값으로 넣습니다. 마우스·다른 스프라이트 위치는 입력 칸/이름 읽기로 받습니다. |
| `motion_turnright` | turn right () degrees | 가져옴 | `sc_heading` | 방향은 0~7(45도 단위). 오른쪽 +. |
| `motion_turnleft` | turn left () degrees | 가져옴 | `sc_heading` | 돌리기 값을 음수로. |
| `motion_pointindirection` | point in direction () | 가져옴 | `sc_heading` | 정하기 신호 + 값. |
| `motion_pointtowards` | point towards () | 가져옴 | `sc_toward` | 차이 dx, dy(-4~4) 쪽 방향 번호. |
| `motion_glidesecstoxy` | glide () secs to x: () y: () | 가져옴 | `sc_glide` | 초 대신 틱 수. 축마다 하나씩. |
| `motion_glideto` | glide () secs to () | 가져옴 | `sc_glide` | 위와 같음. |
| `motion_ifonedgebounce` | if on edge, bounce | 가져옴 | `sc_edge_bounce` | 닿은 쪽 방향 성분만 뒤집은 새 방향. |
| `motion_setrotationstyle` | set rotation style () | 해당 없음 |  | 모양을 어떻게 돌려 그리는지(그리기). |
| `motion_changexby` | change x by () | 가져옴 | `sc_axis` |  |
| `motion_setx` | set x to () | 가져옴 | `sc_axis` |  |
| `motion_changeyby` | change y by () | 가져옴 | `sc_axis` |  |
| `motion_sety` | set y to () | 가져옴 | `sc_axis` |  |
| `motion_xposition` | x position | 가져옴 | `sc_axis` | 출력이 곧 읽기 값. |
| `motion_yposition` | y position | 가져옴 | `sc_axis` | 출력이 곧 읽기 값. |
| `motion_direction` | direction | 가져옴 | `sc_heading` | 출력이 곧 읽기 값. |

## 형태 (looks)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `looks_say` | say () | 해당 없음 |  | 말풍선(그리기). |
| `looks_sayforsecs` | say () for () seconds | 해당 없음 |  | 말풍선(그리기). 시간 부분은 `sc_wait_ticks`. |
| `looks_think` | think () | 해당 없음 |  | 말풍선(그리기). |
| `looks_thinkforsecs` | think () for () seconds | 해당 없음 |  | 말풍선(그리기). |
| `looks_show` | show | 이미 있음 | `latch` | 보임/숨김 칸은 켜고 끄기 기억 부품으로 만듭니다. |
| `looks_hide` | hide | 이미 있음 | `latch` | 위와 같음. |
| `looks_switchcostumeto` | switch costume to () | 가져옴 | `sc_costume` | 모양 번호 1~8. |
| `looks_switchbackdropto` | switch backdrop to () | 가져옴 | `sc_costume` | 배경 번호도 같은 부품. |
| `looks_switchbackdroptoandwait` | switch backdrop to () and wait | 가져옴 | `sc_costume` `sc_wait_until` | 바꾼 뒤 기다리기는 기다리기 부품. |
| `looks_nextcostume` | next costume | 가져옴 | `sc_costume` | 다음 신호. |
| `looks_nextbackdrop` | next backdrop | 가져옴 | `sc_costume` | 다음 신호. |
| `looks_changeeffectby` | change () effect by () | 해당 없음 |  | 그래픽 효과(색·어안 등). |
| `looks_seteffectto` | set () effect to () | 해당 없음 |  | 그래픽 효과. |
| `looks_cleargraphiceffects` | clear graphic effects | 해당 없음 |  | 그래픽 효과. |
| `looks_changesizeby` | change size by () | 가져옴 | `sc_size` | 단위 12.5%. |
| `looks_setsizeto` | set size to () % | 가져옴 | `sc_size` |  |
| `looks_gotofrontback` | go to front/back layer | 해당 없음 |  | 그리는 순서(충돌과 무관). |
| `looks_goforwardbackwardlayers` | go forward/backward () layers | 해당 없음 |  | 그리는 순서. |
| `looks_size` | size | 가져옴 | `sc_size` | 출력이 곧 읽기 값. |
| `looks_costumenumbername` | costume number/name | 가져옴 | `sc_costume` | 번호만(이름은 글자라 해당 없음). |
| `looks_backdropnumbername` | backdrop number/name | 가져옴 | `sc_costume` | 번호만. |

## 소리 (sound)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `sound_play` | start sound () | 해당 없음 |  | 소리. |
| `sound_playuntildone` | play sound () until done | 해당 없음 |  | 소리. |
| `sound_stopallsounds` | stop all sounds | 해당 없음 |  | 소리. |
| `sound_seteffectto` | set () effect to () | 해당 없음 |  | 소리. |
| `sound_changeeffectby` | change () effect by () | 해당 없음 |  | 소리. |
| `sound_cleareffects` | clear sound effects | 해당 없음 |  | 소리. |
| `sound_sounds_menu` | (소리 고르는 메뉴) | 해당 없음 |  | 메뉴 칸일 뿐 동작이 없음. |
| `sound_beats_menu` | (박자 메뉴) | 해당 없음 |  | 메뉴 칸. |
| `sound_effects_menu` | (소리 효과 메뉴) | 해당 없음 |  | 메뉴 칸. |
| `sound_setvolumeto` | set volume to () % | 해당 없음 |  | 소리. |
| `sound_changevolumeby` | change volume by () | 해당 없음 |  | 소리. |
| `sound_volume` | volume | 해당 없음 |  | 소리. |

## 이벤트 (events)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `event_whenflagclicked` | when green flag clicked | 가져옴 | `sc_flag` | 회로를 처음 돌린 첫 틱에만 1(리셋 뒤에도 첫 틱). |
| `event_whenkeypressed` | when () key pressed | 이미 있음 | `rising` | 키 입력 칸 + 상승 순간 잡기(누른 틱에만 1). |
| `event_whenthisspriteclicked` | when this sprite clicked | 이미 있음 | `rising` | 클릭 입력 칸 + 상승 순간 잡기. |
| `event_whenstageclicked` | when stage clicked | 이미 있음 | `rising` | 위와 같음. |
| `event_whenbackdropswitchesto` | when backdrop switches to () | 이미 있음 | `changed` `sc_costume` | 배경 번호가 바뀐 순간 + 같다 비교. |
| `event_whengreaterthan` | when () > () | 이미 있음 | `rising` | 크다 비교(`hw_decision`) + 상승 순간 잡기. |
| `event_whentouchingobject` | when touching () | 이미 있음 | `overlap` `rising` | 네모 겹침 + 상승 순간 잡기. |
| `event_whenbroadcastreceived` | when I receive () | 가져옴 | `sc_broadcast` | 보낸 번호와 듣는 번호가 같으면 한 틱 늦게 1. |
| `event_broadcast` | broadcast () | 가져옴 | `sc_broadcast` | 구역 사이 메시지(한 틱 늦게). |
| `event_broadcastandwait` | broadcast () and wait | 가져옴 | `sc_broadcast` `sc_wait_until` | 받는 쪽이 끝났다는 신호를 기다리는 조건으로. |

## 제어 (control)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `control_wait` | wait () seconds | 가져옴 | `sc_wait_ticks` | 초 대신 틱 수. |
| `control_repeat` | repeat () | 가져옴 | `sc_repeat` | 시간 방향 반복(틱마다 한 바퀴). 컴파일 때 펼치는 반복은 `hw_loop`. |
| `control_forever` | forever | 이미 있음 |  | 회로는 매 틱 한 바퀴 돕니다. 모든 부품이 forever 안에 있는 셈. |
| `control_if` | if () then | 이미 있음 | `hw_decision` | 고르기. |
| `control_if_else` | if () then else | 이미 있음 | `hw_decision` | 고르기. |
| `control_wait_until` | wait until () | 가져옴 | `sc_wait_until` | 시작부터 기다리다 조건이 참인 틱에만 1. |
| `control_repeat_until` | repeat until () | 가져옴 | `sc_run_until` | 멈춤 신호에 조건을 넣습니다. |
| `control_while` | while () | 가져옴 | `sc_run_until` | 멈춤 신호에 조건의 반대를 넣습니다. |
| `control_for_each` | for each () in () | 가져옴 | `sc_for_each` | 번호 1부터 바퀴 수까지 한 틱에 하나. |
| `control_stop` | stop () | 가져옴 | `sc_run_until` | 멈춤 신호. 회로 전체 멈춤은 입력을 끊으면 됩니다. |
| `control_start_as_clone` | when I start as a clone | 이미 있음 | `hw_many` | 복제 = 같은 함수를 번호별로 여러 번 호출. 번호마다 상태가 따로입니다. |
| `control_create_clone_of` | create clone of () | 이미 있음 | `hw_many` `hw_loop` | 위와 같음. |
| `control_delete_this_clone` | delete this clone | 이미 있음 | `hw_many` `sc_run_until` | 그 번호의 켜짐 신호를 끕니다. |
| `control_get_counter` | counter | 가져옴 | `sc_counter` | 출력이 곧 읽기 값. |
| `control_incr_counter` | increment counter | 가져옴 | `sc_counter` |  |
| `control_clear_counter` | clear counter | 가져옴 | `sc_counter` |  |
| `control_all_at_once` | all at once | 해당 없음 |  | 회로는 한 틱이 통째로 한꺼번에 도는 것이라 따로 필요 없음. |

## 감지 (sensing)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `sensing_touchingobject` | touching ()? | 이미 있음 | `overlap` | 네모 겹침. |
| `sensing_touchingcolor` | touching color ()? | 이미 있음 | `hw_cell` `hw_decision` | 격자 칸 종류(색) 읽기 + 같다. |
| `sensing_coloristouchingcolor` | color () is touching ()? | 이미 있음 | `hw_cell` `hw_decision` | 위와 같음. |
| `sensing_distanceto` | distance to () | 가져옴 | `sc_distance` | 가로세로 차이로 직선 거리. 가로세로 합·큰 쪽은 `manhattan` `chebyshev`. |
| `sensing_askandwait` | ask () and wait | 해당 없음 |  | 글자 입력. |
| `sensing_answer` | answer | 해당 없음 |  | 글자 입력. |
| `sensing_keypressed` | key () pressed? | 이미 있음 | `hw_input` | 입력 칸. |
| `sensing_mousedown` | mouse down? | 이미 있음 | `hw_input` | 입력 칸. |
| `sensing_mousex` | mouse x | 이미 있음 | `hw_input` | 입력 칸. |
| `sensing_mousey` | mouse y | 이미 있음 | `hw_input` | 입력 칸. |
| `sensing_setdragmode` | set drag mode () | 해당 없음 |  | 마우스로 끌기(화면 조작). |
| `sensing_loudness` | loudness | 해당 없음 |  | 마이크. 필요하면 값을 입력 칸으로 받습니다. |
| `sensing_loud` | loud? | 해당 없음 |  | 마이크. 위와 같음. |
| `sensing_timer` | timer | 가져옴 | `sc_timer` | 초 대신 틱 수. |
| `sensing_resettimer` | reset timer | 가져옴 | `sc_timer` | 리셋 신호. |
| `sensing_of` | () of () | 이미 있음 | `hw_get` | 같은 회로 안 다른 부품의 값은 이름으로 읽습니다. |
| `sensing_current` | current () | 해당 없음 |  | 현실 시계는 회로 밖 값. 필요하면 입력 칸으로 받습니다. |
| `sensing_dayssince2000` | days since 2000 | 해당 없음 |  | 현실 시계. |
| `sensing_username` | username | 해당 없음 |  | 글자. |

## 연산 (operators)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `operator_add` | () + () | 이미 있음 | `hw_arithmetic` | 더하기. |
| `operator_subtract` | () - () | 이미 있음 | `hw_arithmetic` | 빼기. |
| `operator_multiply` | () * () | 이미 있음 | `hw_arithmetic` | 곱하기 두 값(곱렐루). |
| `operator_divide` | () / () | 가져옴 | `sc_divide_floor` | 정수 몫(나누는 수 1~8). 2의 거듭제곱 나누기는 계산 블록의 나누기 상수가 이미 있음. 변수로 나누는 일반 실수 나눗셈은 코어 변경 필요(코어에 나눗셈 연산이 없음). |
| `operator_lt` | () < () | 이미 있음 | `hw_decision` | 작다. |
| `operator_equals` | () = () | 이미 있음 | `hw_decision` | 같다. |
| `operator_gt` | () > () | 이미 있음 | `hw_decision` | 크다. |
| `operator_and` | () and () | 이미 있음 | `hw_decision` | 그리고. |
| `operator_or` | () or () | 이미 있음 | `hw_decision` | 또는. |
| `operator_not` | not () | 이미 있음 | `hw_decision` | 아니다. |
| `operator_random` | pick random () to () | 가져옴 | `sc_random` | 결정적 수열(같은 입력이면 항상 같은 순서). 폭 16 이하. |
| `operator_join` | join () () | 해당 없음 |  | 글자. |
| `operator_letter_of` | letter () of () | 해당 없음 |  | 글자. 칸 읽기는 `sc_list_item`. |
| `operator_length` | length of () | 해당 없음 |  | 글자. 리스트 길이는 `sc_list_length`. |
| `operator_contains` | () contains ()? | 해당 없음 |  | 글자. 리스트는 `sc_list_contains`. |
| `operator_mod` | () mod () | 가져옴 | `sc_mod` | 나누는 수 1~8, 음수 a 도 스크래치처럼 0 이상. |
| `operator_round` | round () | 가져옴 | `sc_round` | .5 는 위로(스크래치와 같음). |
| `operator_mathop` | () of () | 가져옴 | 아래 14줄 | 함수 종류마다 부품이 따로입니다. 임의 실수 입력의 삼각함수·로그는 코어 변경 필요(정수 도·정수 값 표로 근사). |
| `operator_mathop_abs` | (abs) of () | 이미 있음 | `abs` `hw_arithmetic` | 라이브러리 절댓값 부품, 또는 계산 블록의 절댓값. |
| `operator_mathop_floor` | (floor) of () | 가져옴 | `sc_floor` | 실수 -8~8 을 내림. |
| `operator_mathop_ceiling` | (ceiling) of () | 가져옴 | `sc_ceiling` | 실수 -8~8 을 올림. |
| `operator_mathop_sqrt` | (sqrt) of () | 가져옴 | `sc_sqrt` | 0~64 정수의 제곱근 내림. |
| `operator_mathop_sin` | (sin) of () | 가져옴 | `sc_sin` | 각도 0~359 정수(도). 소수 넷째 자리까지. |
| `operator_mathop_cos` | (cos) of () | 가져옴 | `sc_cos` | 같음. |
| `operator_mathop_tan` | (tan) of () | 가져옴 | `sc_tan` | 90도 근처는 64 로 막음. |
| `operator_mathop_asin` | (asin) of () | 가져옴 | `sc_asin` | -1~1 실수 -> 정수 도. |
| `operator_mathop_acos` | (acos) of () | 가져옴 | `sc_acos` | 같음. |
| `operator_mathop_atan` | (atan) of () | 가져옴 | `sc_atan` | -8~8 실수 -> 정수 도. |
| `operator_mathop_ln` | (ln) of () | 가져옴 | `sc_ln` | 1~16 정수. |
| `operator_mathop_log` | (log) of () | 가져옴 | `sc_log` | 1~16 정수. |
| `operator_mathop_epow` | (e ^) of () | 가져옴 | `sc_exp` | 0~8 정수. |
| `operator_mathop_10pow` | (10 ^) of () | 가져옴 | `sc_pow10` | 0~6 정수. |

## 변수와 리스트 (data)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `data_variable` | (변수) | 이미 있음 | `hw_get` `sc_variable` | 이름 읽기 또는 변수 부품의 출력. |
| `data_setvariableto` | set () to () | 가져옴 | `sc_variable` | 정하기 신호 + 값. |
| `data_changevariableby` | change () by () | 가져옴 | `sc_variable` | 같은 틱에 정하기와 바꾸기가 함께 오면 정하기 뒤에 더합니다. |
| `data_showvariable` | show variable () | 해당 없음 |  | 화면 모니터. |
| `data_hidevariable` | hide variable () | 해당 없음 |  | 화면 모니터. |
| `data_listcontents` | (리스트 전체) | 해당 없음 |  | 글자로 이은 전체 보기. 칸 하나씩은 `sc_list_item`. |
| `data_addtolist` | add () to () | 가져옴 | `sc_list_length` `sc_list_item` `sc_list_contains` `sc_list_item_number` | 명령 1. 8칸 고정 크기, 가득 차면 무시. 가변 길이 리스트는 코어 변경 필요. |
| `data_deleteoflist` | delete () of () | 가져옴 | `sc_list_length` `sc_list_item` | 명령 2. |
| `data_deletealloflist` | delete all of () | 가져옴 | `sc_list_length` `sc_list_item` | 명령 3. |
| `data_insertatlist` | insert () at () of () | 가져옴 | `sc_list_length` `sc_list_item` | 명령 4. |
| `data_replaceitemoflist` | replace item () of () with () | 가져옴 | `sc_list_item` | 명령 5. |
| `data_itemoflist` | item () of () | 가져옴 | `sc_list_item` | 길이 밖이면 0. |
| `data_itemnumoflist` | item # of () in () | 가져옴 | `sc_list_item_number` | 없으면 0. |
| `data_lengthoflist` | length of () | 가져옴 | `sc_list_length` |  |
| `data_listcontainsitem` | () contains ()? | 가져옴 | `sc_list_contains` |  |
| `data_showlist` | show list () | 해당 없음 |  | 화면 모니터. |
| `data_hidelist` | hide list () | 해당 없음 |  | 화면 모니터. |

## 내 블록 (procedures)

| opcode | 스크래치 블록 | 상태 | 대응 | 메모 |
|---|---|---|---|---|
| `procedures_definition` | define () | 이미 있음 | `hw_function` | 내 블록 정의. |
| `procedures_call` | (내 블록 부르기) | 이미 있음 | `hw_call` | 호출. 상태도 호출마다 따로입니다. |
| `argument_reporter_string_number` | (매개 값) | 이미 있음 | `hw_arg` |  |
| `argument_reporter_boolean` | (매개 참거짓) | 이미 있음 | `hw_arg` |  |

## 가져온 부품 목록 (41개)

목록은 `docs/LIBRARY.md` 의 표와 같은 방식으로 `library/index.json` 이 정본입니다. 쓰는 법: `node tools/hw.js lib 보기 sc_axis --표`, .hwt 에서는 `사용 sc_axis` 한 줄 뒤 `호출(sc_axis, ...)`.
