"""판정 도구에서 게임 이름으로 장르와 화면 읽기를 찾아 실행한다."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "py"))
from hwblocks_template import TEMPLATES, load


class Policy:
    def __init__(self, game):
        for path in TEMPLATES.glob("*/template.json"):
            meta = json.loads(path.read_text(encoding="utf-8"))
            if game == meta["game"] or game in meta["games"]:
                self.policy = load(meta["genre"], game=game).make_policy()
                break
        else:
            raise ValueError(f"등록하지 않은 게임입니다. {game}")

    def reset(self):
        self.policy.reset()

    def act(self, rgb):
        return self.policy.act(rgb)
