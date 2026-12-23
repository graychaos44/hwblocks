# 원본 규칙 사본

신경망툴 검사가 정답으로 쓰는 원본 규칙의 사본이다. 바깥 폴더(`<내부 저장소>`) 없이 새 클론·맥에서도 검사가 돌게 하려고 옮겼다(2026-12-06).

| 파일 | 원본 | 쓰는 곳 |
|---|---|---|
| `connect_four_env.py` | `<내부 저장소>/oss_games/connect_four_env.py` (바이트 그대로) | `tools/connect4_check.py`, `tools/rust_reuse_streams.py` |
| `duel_env.py`, `duel_oracle.py` | `<내부 저장소>/duel_env.py`, `<내부 저장소>/duel_oracle.py` (바이트 그대로) | `tools/duel_check.py`, `tools/rust_reuse_streams.py` |
| `duel_net.py` | `<내부 저장소>/scopelib/handwired_lab.py` 의 `듀얼망만들기` 만 | `tools/duel_check.py` |

원본이 있는 기기에서는 `tools/core_copy_check.py` 가 바이트(앞 셋)와 가중치(`duel_net`)를 대조해 다르면 경고하고(`py/handwired_core.py` 는 문서 글·주석만 다르면 코드가 같다고 표시), `tools/outside_copy_equiv.py` 가 사본과 원본을 따로 띄워 같은 씨앗·같은 행동으로 판을 돌린 관측·보상·끝·승패 해시를 비교한다(사목 60판, 듀얼 6판; 2026-12-10 `HW_RL_SERVER` 로 같음 확인). 원본 폴더는 환경변수 `HW_RL_SERVER` 로만 알려 주며 저장소에는 경로를 적지 않는다. 2026-12-10 에 `duel_oracle.py` 의 쓰이지 않던 `sys.path` 줄(`HW_RL_SERVER` 폴더 끼우기)을 뺐다(대조는 그 줄을 무시하므로 원본과 같음 유지).
