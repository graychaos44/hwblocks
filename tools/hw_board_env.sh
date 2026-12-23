# 기초 게임 사다리·마리오 실행 스크립트(ladder_run.sh, mario_judge_mid_run.sh)용 바깥 환경 찾기. check_all.sh 는 이 파일을 쓰지 않는다.
# 기기마다 다른 경로를 저장소에 적지 않는다. 정하는 순서 = 환경변수 > ~/.config/hwblocks/<이름> 파일의 첫 줄(실제로 있을 때만).
#   HW_BOARD_PYTHON  MinAtar·gym_super_mario_bros 가 있는 파이썬      설정 파일 board_python   (없으면 안내하고 끝: 종료 코드 2)
#   HW_RL_SERVER     원본 규칙·환경이 있는 바깥 폴더(사본 대조용)    설정 파일 rl_server       (없어도 됨, 대조만 건너뜀)
hw_cfg() { local v; v=$(head -n1 "$HOME/.config/hwblocks/$1" 2>/dev/null); if [ -n "$v" ] && [ -e "$v" ]; then printf '%s' "$v"; fi; }
[ -n "${HW_BOARD_PYTHON:-}" ] || HW_BOARD_PYTHON=$(hw_cfg board_python)
[ -n "${HW_RL_SERVER:-}" ] || HW_RL_SERVER=$(hw_cfg rl_server)
if [ -z "$HW_BOARD_PYTHON" ] || [ ! -x "$HW_BOARD_PYTHON" ]; then
  echo "HW_BOARD_PYTHON 이 없습니다. MinAtar·gym_super_mario_bros 가 있는 파이썬 경로를 환경변수 HW_BOARD_PYTHON 으로 주거나 ~/.config/hwblocks/board_python 첫 줄에 적으세요." >&2
  exit 2
fi
export HW_BOARD_PYTHON HW_RL_SERVER
