"""장르별 손규칙이 함께 쓰는 화면 읽기와 행동 처리 순서."""

from importlib import import_module


class MacroPolicy:
    """한 판의 상태를 보관한다. 섞어 쓸 때는 실제로 보낸 행동으로 위치를 갱신한다."""

    def __init__(self, game=None, *, cards=None):
        self.cards = cards
        package = type(self).__module__.rsplit(".", 1)[0]
        self.reader_type = import_module(
            f"{package}.games.{game or self.default_game}.perceive"
        ).Reader
        self.reset()

    def reset(self):
        self.reader = self.reader_type(self.cards)
        self.decision = self.decision_type(self.cards)

    def read(self, rgb):
        return self.reader.read(rgb)

    def choose(self, feats):
        return self.decision.choose(feats)

    def update(self, feats, action):
        self.reader.update(feats, action)

    def act(self, rgb):
        feats = self.read(rgb)
        action = self.choose(feats)
        self.update(feats, action)
        return action


def sprite(name):
    """설치된 게임의 그림에서 색 대조표를 만든다. 형식 검사 때는 그림이 필요 없다."""
    from importlib.util import find_spec
    from pathlib import Path

    spec = find_spec("procgen")
    if spec is None:
        raise ModuleNotFoundError("색 대조표를 만들려면 procgen이 필요합니다")
    import numpy as np
    from PIL import Image

    assets = Path(spec.origin).parent / "data" / "assets" / "misc_assets"
    with Image.open(assets / (name + ".png")) as image:
        return np.asarray(image.convert("RGBA"))
