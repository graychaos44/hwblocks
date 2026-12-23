# 게임 관측에 따라 켜지는 반자동 보조망

**demo.html을 열어 보세요.** 게임처럼 행동을 선택하면 관측값이 바뀌고, 필요한 계산과 제안이 자동으로 갱신됩니다. 재장전을 보류하거나 보조를 끌 수도 있습니다. 자동 시간 진행은 쿨다운과 이미 시작한 재장전만 진행합니다. 예제는 내장된 회로를 사용해 오프라인에서 실행됩니다.

## 연결하는 곳

게임에서 매 틱 공개 관측을 받은 직후, 판단망이 행동을 고르기 전에 호출합니다. 플레이어나 게임별로 Advisor를 하나씩 사용합니다. 반환값은 전달할 신호이며 실제 행동을 실행하지 않습니다.

```python
from assist import Advisor

helper = Advisor()

def on_frame(public_observation, enabled=True, hold=False):
    report = helper.update(public_observation, enabled=enabled, hold_reload=hold)
    return report["signals"], report["entered"], report["cleared"]

def on_episode_start():
    helper.reset()
```

- 현재 관측 한 건마다 계산합니다. 신호가 계속 켜져 있어도 entered에는 처음 한 번만 나타납니다. 꺼진 신호는 cleared에 들어갑니다. 예를 들어 쿨다운이 8에서 7로 바뀌면 숫자만 바뀌고 알림은 되풀이하지 않습니다.
- `can_fire`와 `suggest_reload`는 동시에 참일 수 있습니다. 한 발을 쏠 수 있어도 남은 체력에 비해 탄이 적으면 재장전을 제안합니다. 보류 중에는 이 제안만 끄고 사격 가능성은 남깁니다. 예비탄이 없으면 장전을 권하지 않습니다.
- 행동 제안, 생략, 우선순위는 게임 정책의 몫입니다. 보조를 끄면 개수는 -1, 신호는 0입니다. 예시 판단망은 이때 대기하며 사용자는 직접 조작할 수 있습니다.
- 표적이 사라지면 그 틱부터 타격과 탄약 판단을 멈추고 보이는 아이템과 시간만 계산합니다. 불명확한 수치를 직전 관측에서 가져오지 않습니다. 숨겨진 정답과 미래 자료는 사용하지 마세요.

## 공개 관측 규격

필요한 값이 있는 기능만 활성화됩니다. 한 줄씩 보내는 표준 입력 예제는 assist_examples.jsonl입니다. 같은 값에 서로 다른 이름으로 모순되는 수치를 주면 해당 값을 알 수 없음으로 처리합니다.

|기능|인식하는 공개 값의 예|보조 신호|
|---|---|---|
|타격|enemy.hp, weapon.damage 또는 적체력, 타격당피해|hits|
|장전과 예비탄|weapon.loaded, weapon.capacity, weapon.reserve|missing_ammo, load_amount, suggest_reload, seek_ammo|
|수집|objective.current, objective.target, objective.gain|items, collect|
|쿨다운|tick과 ready_at, 또는 tick과 last_used_tick 및 cooldown_ticks, 또는 cooldown_remaining|cooldown, ready|
|사격 가능|표적, 장전량과 용량, 남은 쿨다운, 현재 장전 여부|can_fire|
|개입|assist, target_visible, reloading, hold_reload, aimed|보조 전환, 표적 숨김, 장전 중, 장전 제안 보류, 조준 여부|

적 체력은 enemy_hp나 target.hp도 인식합니다. hp만 있으면 플레이어와 적을 구분할 수 없어 타격 판단을 보류합니다. 실제 별칭은 assist.py의 ROLES와 FLAGS에 있습니다. 모든 양은 0~4095의 정수이고 시간은 0~16777215틱입니다. 수집 한 개의 증가량과 탄창 용량은 양수여야 합니다. 상태가 없거나 판정 불가인 개수는 -1입니다. 피해가 없고 적이 살아 있어도 필요 타격 수를 -1로 둡니다. 한 발당 한 번 명중하고 장전할 때 기존 탄이 남는 게임을 가정합니다.

## 실행과 생성

패키지에서 파이썬만으로 실행할 수 있습니다.

```bash
python3 -B assist.py <assist_examples.jsonl
python3 -B -m unittest -v test_assist test_calculator
```

## 예제 판단망을 직접 만들고 대조하기

이 폴더의 `demo_policy.hwt`는 제안 신호와 조준 여부를 받아 대기, 사격, 재장전 중 하나를 고르는 작은 규칙 회로입니다. 실행기는 [검사 순서](../../docs/QUICK_CHECK.md)에 따라 먼저 빌드합니다. 아래 절차는 새 임시 폴더를 사용합니다.

```bash
set -eu
RUNNER="$(cd ../.. && pwd)/rust/hwcore/target/debug/hwrun"
W=$(mktemp -d)
node ../../tools/hw.js convert demo_policy.hwt -o "$W/policy.json" --to circuit
"$RUNNER" --circuit "$W/policy.json" --noinputs --export "$W/policy.hwc"
python3 -B build_assist.py "$W/demo" --policy "$W/policy.json" --hwrun "$RUNNER"
python3 -B make_demo.py "$W/demo"
python3 -B verify_assist.py "$W/demo" "$W/policy.hwc" --hwrun "$RUNNER"
```

`$W/demo/demo.html`을 열어 봅니다. 13,000틱 대조에서는 계산 신호 10개와 판단 출력의 일치를 검사합니다. 새 모델을 연결하려면 `assist_suggest_reload`와 `assist_can_fire`처럼 의미를 명시한 입력 이름을 사용합니다. 관측에 없는 값과 실제 0을 구분합니다. 예시 규칙의 성능을 별도 게임이나 학습 모델의 성능으로 해석할 수 없습니다.
