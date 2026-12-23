"""기본 게임과 같은 장르의 다른 화면 읽기를 공통 판단에 연결한다."""

from .. import MacroPolicy
from .decide import Decision


class Policy(MacroPolicy):
    default_game = "starpilot"
    decision_type = Decision
