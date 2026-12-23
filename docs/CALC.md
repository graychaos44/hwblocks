# 게임 수치 계산기 (py/hwblocks_calc.py, 임시)

게임 오토가 진행에 필요한 숫자를 계산하는 순수 계산 모듈입니다. 게임·화면 접근은 하지 않습니다.

## 함수

| 함수 | 하는 일 |
|---|---|
| `remaining_hits(hp, damage)` | 상대 체력을 `damage`로 처치할 남은 타격 수(올림). 이미 죽었으면 0 |
| `ammo_needed(hits, ammo_per_hit=1)` | 필요 타격 수를 탄으로 바꿈(올림) |
| `ammo_shortfall(ammo, hits, ammo_per_hit=1, mag_size=1)` | 모자란 탄 수와 필요한 재장전 횟수 |
| `items_to_eat(hp, max_hp, heal, incoming_damage, min_hp=1)` | 앞으로 받을 피해를 버티고 `min_hp`(기본 1) 이상 남기려고 먹어야 할 아이템 수 |
| `attacks_before(tick, extra_ticks, every)` | `tick` 이후 `extra_ticks` 동안 `every` 간격 공격이 몇 번 오는지 |
| `attack_plan(enemies, ammo, ...)` | 남은 적 체력·탄으로 최소 틱에 처치하는 사격/강타/재장전 순서를 DP로 계산. 반환 `(총 틱, 행동 목록)` |

## 검사

```bash
python3 tools/check_calc.py          # 공식과 다익스트라 대조
python3 tools/calc_playtime.py       # 합성 보급품 던전에서 계산기 전후 플레이 타임 비교
```

`tools/check_all.sh`에 `check_calc.py`가 등록돼 있습니다.

## 플레이 타임 비교 (합성 게임, `tools/calc_playtime.py`)

- 게임: 체력 12, 포션 4, 적 공격 3틱마다 2 피해, 회복 5, 탄 10, 샷 10피해/1탄/1틱, 강타 30피해/3탄/2틱, 재장전 2틱.
- 계산기 없음: 체력 4 이하면 먹기, 탄 3개 이상이면 무조건 강타, 남으면 사격, 없으면 재장전.
- 계산기 있음: `attack_plan` 최소 틱 계획 + `attacks_before`·`items_to_eat`로 먹을 때와 수량 결정.
- 결과(6개 배치 합계): **없음 172틱(6/6 승, 포션 14개 소비) → 있음 119틱(6/6 승, 포션 5개 소비)**.
  플레이 타임 30.8% 절감, 포션 소비 64% 절감.
- 포션 2개 제한에서는 없음 4/6 승, 있음 6/6 승.

## 남은 연결

- 화면 숫자(`HudReader`)·게임 상태에서 적 체력·탄·아이템·타이머를 입력으로 넣는 어댑터
- 계산기를 `.hwt` 회로 부품으로 만들고 `hwrun`으로 비트 대조
- 정책(반사 회로·학습 학생·멀티 중재)과 연결해 홀드아웃 승률로 회귀 검사
