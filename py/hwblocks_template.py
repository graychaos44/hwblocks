"""장르 템플릿을 불러 손규칙과 학습 칸을 한 화면씩 섞는다.

template = load("lane_timing_cross")
policy = template.make_policy(macro_share=0.75, learner=student, record=True)
policy.reset()
action = policy.act(rgb)
samples = policy.take_records()
"""

from __future__ import annotations

import json
import random
import sys
from dataclasses import dataclass
from importlib import import_module
from numbers import Integral, Real
from pathlib import Path
from typing import Protocol

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "templates"


class Learner(Protocol):
    """학생은 현재 화면과 그때까지 화면에서 읽은 특징으로 행동 하나를 고른다."""

    def act(self, rgb, feats: dict) -> int: ...


def _share(value):
    if isinstance(value, bool) or not isinstance(value, Real) or not 0 <= value <= 1:
        raise ValueError("매크로 몫은 0부터 1 사이의 수여야 합니다")
    return float(value)


def _cards():
    """기존 알고리즘툴 위치 규칙을 따른다. 없으면 장르별 기본 계산을 쓴다."""
    from hwblocks_algo import find_root

    sys.path.insert(0, find_root())
    try:
        return import_module("algo_fusion.library.robotics")
    except ModuleNotFoundError as exc:
        if exc.name != "algo_fusion":
            raise
        return None
    finally:
        sys.path.pop(0)


@dataclass
class Template:
    meta: dict

    def make_policy(
        self, macro_share=None, learner: Learner | None = None, *, seed=None, record=False
    ):
        """몫을 생략하면 템플릿의 값을 쓴다. 정책마다 추적 상태와 난수를 따로 둔다."""
        share = self.meta["macro_share"] if macro_share is None else macro_share
        if learner is not None and not callable(getattr(learner, "act", None)):
            raise TypeError("학습 칸에 act(rgb, feats) 메서드가 필요합니다")
        # 다른 장르의 같은 이름 파일과 섞이지 않도록 장르별 꾸러미로 불러온다.
        sys.path.insert(0, str(ROOT))
        try:
            module = import_module("templates." + self.meta["genre"] + ".macro")
        finally:
            sys.path.pop(0)
        macro = module.Policy(game=self.meta["game"], cards=_cards())
        return Policy(macro, share, learner, seed, record, self.meta["learner"].get("extra", ()))


def load(genre, game=None):
    """장르 이름으로 설명과 기본값을 읽는다. 게임 설치 없이도 목록을 검사할 수 있다."""
    if not isinstance(genre, str) or not genre.isidentifier():
        raise ValueError("장르 이름이 잘못됐습니다")
    folder = TEMPLATES / genre
    meta = json.loads((folder / "template.json").read_text(encoding="utf-8"))
    if meta["genre"] != genre:
        raise ValueError(f"{genre} 폴더와 장르 이름이 다릅니다")
    if meta["input"] != {
        "shape": [64, 64, 3],
        "channels": "RGB",
        "dtype": "uint8",
        "screen_only": True,
    }:
        raise ValueError(f"{genre} 입력은 64 곱하기 64 크기의 세 채널 바이트 화면이어야 합니다")
    if meta["action_count"] != 15:
        raise ValueError(f"{genre} 행동 수는 15여야 합니다")
    _share(meta["macro_share"])
    if game is not None and game != meta["game"]:
        if not isinstance(game, str) or not game.isidentifier() or game not in meta["games"]:
            raise ValueError(f"{genre} 장르에 등록하지 않은 게임입니다. {game}")
        meta["game"] = game
        meta["learner"].pop("extra", None)
        meta["source"] = {"directory": f"games/{game}", "files": ["perceive.py"]}
        score = meta["score"]
        meta["score"] = {k: score[k] for k in ("shake", "mode", "max_steps", "seed")}
        meta["score"].update(meta["games"][game])
    meta["learner"]["features"].extend(meta["learner"].get("extra", []))
    return Template(meta)


class Policy:
    """손규칙으로 고른 화면만 흉내 학습용으로 모은다. 기본값은 기록 끔이다."""

    def __init__(self, macro, macro_share, learner, seed, record, extra=()):
        self.extra = extra
        self.macro = macro
        self.macro_share = macro_share
        self.learner = learner
        self.rng = random.Random(seed)
        self.record = record
        self._records = []

    @property
    def macro_share(self):
        return self._macro_share

    @macro_share.setter
    def macro_share(self, value):
        self._macro_share = _share(value)

    def reset(self):
        """새 판을 시작한다. 섞기 난수와 꺼내지 않은 기록은 유지한다."""
        self.macro.reset()
        reset = getattr(self.learner, "reset", None)
        if callable(reset):
            reset()

    def act(self, rgb):
        if getattr(rgb, "shape", None) != (64, 64, 3) or getattr(rgb, "dtype", None) != "uint8":
            raise ValueError("입력은 모양이 (64, 64, 3)이고 자료형이 uint8인 화면이어야 합니다")
        share = self.macro_share
        use_macro = self.learner is None or share == 1 or (share > 0 and self.rng.random() < share)
        feats = self.macro.read(rgb)
        if use_macro:
            action = self.macro.choose(feats)
        else:
            observe = getattr(self.macro.decision, "observe", None)
            if observe is not None:
                observe(feats)
        # 이전 학습 칸에서 쓰던 분류 배열은 판단에 전달하지 않는다.
        if self.extra and (not use_macro or self.record):
            feats = dict(feats, **{key: getattr(self.macro.reader, key) for key in self.extra})
        if not use_macro:
            action = self.learner.act(rgb, feats)
        if isinstance(action, bool) or not isinstance(action, Integral) or not 0 <= action < 15:
            raise ValueError(f"행동은 0부터 14 사이의 정수여야 합니다. 받은 값은 {action!r}입니다")
        action = int(action)
        self.macro.update(feats, action)
        if use_macro and self.record:
            # 환경은 화면 배열을 재사용한다. 특징은 화면마다 만든 독립된 값이다.
            self._records.append({"rgb": rgb.copy(), "feats": feats, "action": action})
        return action

    def take_records(self):
        """지금까지 모은 화면, 특징, 손규칙 행동 목록을 돌려주고 보관함을 비운다."""
        records, self._records = self._records, []
        return records
