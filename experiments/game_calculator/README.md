# 게임 정수 계산기

판단 부품 앞에 연결해 현재 관측을 횟수와 행동 신호로 바꾼다. 게임 상태를 바꾸는 동작은 호출하는 쪽이 담당한다. 학습 없이 쓸 수 있다.

## 바로 실행

이 폴더에서 표준 파이썬으로 실행한다. 한 줄에 현재 관측 하나를 넣으면 결과 한 줄을 돌려준다.

```bash
python3 -B calculator.py < examples.jsonl
python3 -B -m unittest -v test_calculator
```

```python
from calculator import calculate, hits_left, items_left, cooldown_left

state = calculate(hp=101, damage=25, loaded=3, capacity=6, reserve=12,
                  current=35, target=100, gain=20, now=120, ready_at=128)
assert state["hits"] == 5 and state["reload_now"] == 1
assert state["items"] == 4 and state["cooldown"] == 8
assert hits_left(100, 25) == 4
assert items_left(35, 100, 20) == 4
assert cooldown_left(128, 128) == 0
```

## 회로 연결

신경망 도구 저장소 최상위에서 다음 명령을 실행한다. 폴더 안의 game_calculator.hwt를 그대로 불러와도 된다. 입력 배열은 아래 표의 순서대로 구성한다. 판이나 틱 사이에 별도 기억을 두지 않는다. 매 틱 열 개의 값을 전부 전달한다.

```bash
d=experiments/game_calculator
node tools/hw.js check "$d/game_calculator.hwt" --표
node tools/hw.js run "$d/game_calculator.hwt" --inputs '[[101,25,3,12,6,35,100,20,120,128]]' --표
out=$(mktemp -d)
node tools/hw.js convert "$d/game_calculator.hwt" -o "$out/game_calc.json" --to circuit
cargo build --offline --locked --release -j1 --bin hwrun --manifest-path rust/hwcore/Cargo.toml
python3 -B "$d/verify_stream.py" "$out/game_calc.json"
```

|입력 순서|관측|뜻|
|---|---|---|
|1, 2|hp, damage|현재 남은 적 체력과 방어 적용 후 한 번에 줄어드는 체력|
|3, 4, 5|loaded, reserve, capacity|현재 장전량, 별도 예비탄, 탄창 용량|
|6, 7, 8|current, target, gain|이미 모은 양, 목표량, 아이템 하나의 증가량|
|9, 10|now, ready_at|현재 틱, 다시 쓸 수 있는 첫 틱. 마지막 사용 틱에 쿨다운 길이를 더해 계산할 수 있다.|

|출력|해석|
|---|---|
|valid|회로에서 장전량이 용량을 넘으면 0으로 출력한다. 그 틱의 다른 출력은 버린다. 파이썬에서는 입력 오류가 난다.|
|hits|필요 타격 수. 체력이 0이면 0, 살아 있는데 피해가 0이면 -1이다.|
|can_finish, missing_ammo|현재 총탄으로 체력을 모두 줄일 수 있는지와 추가로 필요한 탄수. 피해가 0인 상태는 탄을 더 모아도 해결할 수 없으므로 살아 있는 대상이면 둘 다 0이다.|
|needs_reload, reload_now|현재 장전량만으로 부족한지와 지금 실제로 보충할 수 있는지. 탄창이 가득 차면 지금 재장전하지 않는다.|
|load_amount, reloads|지금 채울 탄수와 현재 탄약으로 실행할 재장전 총횟수. 이미 장전한 탄은 보존한다.|
|items|남은 목표량을 채우기 위해 더 필요한 아이템 개수|
|cooldown, ready|남은 대기 틱과 대기 종료 여부. 사용 가능 틱과 같아진 순간부터 준비 완료다.|
|fire_now|대상이 살아 있고 피해를 줄 수 있으며 탄이 있고 쿨다운이 끝났고 즉시 재장전이 필요하지 않은 경우 1이다.|

## 계산 기준과 한계

- 한 발이 한 번 맞고 피해가 일정하다고 가정한다. 빗나가거나 피해가 변하면 다음 관측에서 다시 계산한다. 예비탄은 장전량과 따로 센다. 장전량으로 부족하면 먼저 보충하고, 이후는 탄창을 다 쓴 다음 채운다. 쿨다운은 발사 기준이며 장전 시간은 포함하지 않는다.
- 현재 아이템 개수만 알고 싶으면 gain에 1을 넣는다. 체력, 피해, 목표량에 소수가 있으면 같은 단위의 정수로 바꿔 넣는다.
- 회로 입력은 정수다. 앞 여덟 값은 0~4095이고 capacity와 gain은 1 이상이다. 두 틱은 0~16777215까지다. 입력 범위 밖은 호출 전에 거부한다. 파이썬은 더 큰 정수도 받는다.
- 양수에서 올림 나눗셈은 분자에서 1을 뺀 뒤 내림 나눗셈을 하고 1을 더한다. 회로는 12번의 비교와 빼기로 각 몫을 구하므로 나누어떨어지는 경계에서 근삿값을 올리지 않는다. generate.py가 같은 회로를 표준 출력으로 생성한다.
- 연결할 때 valid를 먼저 검사한다. 재장전과 사격은 동시에 선택되지 않는다. 이동, 엄폐, 회피 등 다른 행동과의 우선순위는 게임별 정책에서 결정한다.
