# 검사 도구 공통 환경 (셸). 사용: source "$(dirname "$0")/hw_env.sh"
#
# HW_PYTHON  파이썬 실행 파일. 정하는 순서 = 환경변수 HW_PYTHON > ~/.config/hwblocks/python 에 적은 경로
#            (실제로 실행되면) > PATH 의 python3 > python.
# HW_PIN_CMD 계산을 코어에 묶는 앞붙이 명령. 정하는 순서 = 환경변수 HW_PIN_CMD(빈값 또는 none 이면 안 붙임)
#            > 리눅스이고 taskset -c 8-23 이 실제로 되면 그것 > 안 붙임.
# 결과: $HW_PYTHON, $HW_PIN(단어 나눔으로 쓰는 앞붙이, 없으면 빈 문자열)을 내보낸다.
#       자식 프로세스(node, python)도 같은 값을 보도록 HW_PYTHON, HW_PIN_CMD 로 내보낸다.
HW_DEFAULT_PYTHON=$(cat "$HOME/.config/hwblocks/python" 2>/dev/null)
if [ -z "${HW_PYTHON:-}" ]; then
  if [ -n "$HW_DEFAULT_PYTHON" ] && [ -x "$HW_DEFAULT_PYTHON" ]; then HW_PYTHON=$HW_DEFAULT_PYTHON
  elif command -v python3 >/dev/null 2>&1; then HW_PYTHON=$(command -v python3)
  elif command -v python >/dev/null 2>&1; then HW_PYTHON=$(command -v python)
  else HW_PYTHON=python3; fi
fi
if [ -n "${HW_PIN_CMD+x}" ]; then
  HW_PIN=$HW_PIN_CMD
  [ "$HW_PIN" = none ] && HW_PIN=
elif [ "$(uname -s)" = Linux ] && command -v taskset >/dev/null 2>&1 && taskset -c 8-23 true >/dev/null 2>&1; then
  HW_PIN='taskset -c 8-23'
else
  HW_PIN=
fi
HW_PIN_CMD=$HW_PIN
export HW_PYTHON HW_PIN HW_PIN_CMD
# 한 코어에만 묶을 때: hw_pin_core 8 -> "taskset -c 8" (HW_PIN 이 taskset 형태일 때), 아니면 HW_PIN 그대로.
hw_pin_core() { case "$HW_PIN" in "taskset -c "*) echo "taskset -c $1";; *) echo "$HW_PIN";; esac; }
