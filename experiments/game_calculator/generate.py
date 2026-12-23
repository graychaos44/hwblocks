"""기존 정수 입력, 가중합, 비교, 고르기 블록으로 계산기 회로를 출력한다."""
BITS = 12
LIMIT = 2**BITS - 1
CLOCK = 2**24 - 1
INPUTS = {
    "hp": (0, LIMIT, 0), "damage": (0, LIMIT, 1),
    "loaded": (0, LIMIT, 0), "reserve": (0, LIMIT, 0), "capacity": (1, LIMIT, 1),
    "current": (0, LIMIT, 0), "target": (0, LIMIT, 0), "gain": (1, LIMIT, 1),
    "now": (0, CLOCK, 0), "ready_at": (0, CLOCK, 0),
}


def quotient(lines, result, amount, unit):
    """양수인 amount에서는 floor((amount-1)/unit)+1을 비교와 빼기로 구한다."""
    prefix = result + "나눔"
    rem = prefix + str(BITS)
    lines.append(f"정하기 {rem} = 최대(0, 빼기({amount}, 1))")
    terms = []
    for i in reversed(range(BITS)):
        scaled, take, rest = (prefix + k + str(i) for k in ("배수", "선택", "나머지"))
        lines.extend([
            f"정하기 {scaled} = 가중합({1<<i}*{unit})",
            f"정하기 {take} = 크거나같다({rem}, {scaled})",
        ])
        if i:
            lines.append(f"정하기 {rest} = 고르기({take}, 빼기({rem}, {scaled}), {rem})")
        terms.append(f"{1<<i}*{take}")
        rem = rest
    lines.append(f"정하기 {result} = 고르기(크다({amount}, 0), 가중합({', '.join(terms)}, 편향=1), 0)")


def generate():
    lines = ['제목 "게임 정수 계산기"', '# generate.py 로 생성합니다. valid가 0인 틱은 사용하지 않습니다.']
    for name, (lo, hi, init) in INPUTS.items():
        lines.append(f"정하기 {name} = 입력({name}, 최소={lo}, 최대={hi}, 처음={init}, 정수=참)")
    lines += ["정하기 정상 = 크거나같다(capacity, loaded)", "정하기 단위 = 최대(1, damage)",
              "정하기 무효타격 = 그리고(크다(hp, 0), 같다(damage, 0))"]
    quotient(lines, "타격", "hp", "단위")
    lines += ["정하기 횟수 = 고르기(무효타격, -1, 타격)",
              "정하기 가진탄 = 가중합(loaded, reserve)",
              "정하기 부족 = 최대(0, 빼기(횟수, 가진탄))",
              "정하기 보충 = 크다(횟수, loaded)",
              "정하기 장전량 = 고르기(보충, 최소(reserve, 최대(0, 빼기(capacity, loaded))), 0)",
              "정하기 지금장전 = 크다(장전량, 0)",
              "정하기 다음탄 = 최대(0, 빼기(최소(횟수, 가진탄), capacity))",
              "정하기 남은양 = 최대(0, 빼기(target, current))"]
    quotient(lines, "추가장전", "다음탄", "capacity")
    quotient(lines, "줍기", "남은양", "gain")
    lines += ["정하기 대기틱 = 최대(0, 빼기(ready_at, now))",
              "정하기 준비 = 같다(대기틱, 0)",
              "정하기 발사 = 그리고(그리고(크다(횟수, 0), 크다(loaded, 0)), 그리고(준비, 아니다(지금장전)))"]
    fields = dict(hits="횟수", can_finish="그리고(아니다(무효타격), 같다(부족, 0))",
                  missing_ammo="부족", needs_reload="보충", reload_now="지금장전",
                  load_amount="장전량", reloads="가중합(지금장전, 추가장전)",
                  items="줍기", cooldown="대기틱", ready="준비", fire_now="발사")
    lines.append("출력 valid = 정상")
    for name, value in fields.items():
        lines.append(f"출력 {name} = 고르기(정상, {value}, 0)")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    print(generate(), end="")
