#!/usr/bin/env python3
"""장르 템플릿 형식과 섞기를 검사하고 게임이 있으면 개발 구간 첫 20판을 대조한다."""

import ast
import math
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from importlib.util import find_spec
from multiprocessing import get_context
from pathlib import Path

sys.dont_write_bytecode = True
os.environ.setdefault("OMP_NUM_THREADS", "1")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "py"))
import hwblocks_template as T

GAMES = {
    "shoot_dodge": ("starpilot", "mean_reward", 77.45, 1.59),
    "dodge_throw_arena": ("dodgeball", "win_rate_pct", 88.6, 24.0),
    "lane_timing_cross": ("leaper", "win_rate_pct", 96.2, 24.2),
    "platform_jump": ("ninja", "win_rate_pct", 99.4, 23.2),
}
ADDITIONS = {
    "shoot_dodge": {"bossfight": 1.5},
    "dodge_throw_arena": {"bigfish": 45.0},
    "lane_timing_cross": {},
    "platform_jump": {"climber": 38.0, "coinrun": 27.0},
}
EPISODES = 20


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_format(genre):
    template = T.load(genre)
    meta = template.meta
    game, metric, macro, baseline = GAMES[genre]
    require(meta["game"] == game and meta["macro_share"] == 1.0, "게임 또는 기본 몫")
    score = meta["score"]
    expected = {
        "metric": metric,
        "macro": macro,
        "random": baseline,
        "levels": [100000, 100499],
        "shake": [0, 10],
        "mode": "easy",
        "episodes": 500,
        "max_steps": 1000,
        "seed": "level",
    }
    for key, value in expected.items():
        require(score[key] == value, f"판정 조건 또는 점수 오류 {key}")
    source = meta["source"]
    require(
        source["directory"].endswith("/" + game)
        and source["measurement"]
        and source["harness"]
        and "rule_policy.py" in source["files"],
        "출처 누락",
    )
    slot = meta["learner"]
    require(
        slot["method"] == "act(rgb, feats)"
        and slot["output"] == "0~14 정수"
        and "player" in slot["features"],
        "학습 칸 형식",
    )

    # 게임을 설치하지 않은 기기에서도 조각 목록과 함수 이름을 대조한다.
    folder = T.TEMPLATES / genre
    for name in ("perceive", "new_cards"):
        path = folder / (name + ".py")
        tree = ast.parse(path.read_text(encoding="utf-8"), str(path))
        functions = [
            n.name
            for n in tree.body
            if isinstance(n, ast.FunctionDef) and not n.name.startswith("_")
        ]
        require(
            functions and sorted(functions) == sorted(meta["pieces"][name]), f"{name} 조각 목록"
        )
    require(meta["games"].keys() == ADDITIONS[genre].keys(), "추가 게임 목록")
    require(T.load(genre, game=game).meta == meta, "기본 게임 호환")
    for invalid in ("../", "unknown", 1):
        try:
            T.load(genre, game=invalid)
        except ValueError:
            continue
        raise ValueError("등록하지 않은 게임을 받아들였습니다")

    contract = (folder / "feats.md").read_text(encoding="utf-8")
    fields = set(slot["features"]) - set(slot.get("extra", ()))
    require(all(f"`{key}`" in contract for key in fields), "특징 설명 누락")
    tree = ast.parse((folder / "decide.py").read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            imports = [alias.name for alias in node.names]
            if isinstance(node, ast.ImportFrom):
                imports.append(node.module or "")
            for name in imports:
                require(
                    not set(name.split(".")) & {"games", "perceive", "sprite", "procgen"},
                    "판단에서 게임별 화면 읽기를 불러왔습니다",
                )
        if isinstance(node, ast.Name):
            require(node.id not in {"rgb", "perceive", "sprite", "labels"}, "판단에 화면 입력")
    methods = _methods(tree, "Decision")
    require(methods.get("choose") == ["self", "feats"], "판단은 특징만 받아야 합니다")

    templates = [template]
    for name, baseline in ADDITIONS[genre].items():
        other = T.load(genre, game=name)
        info = other.meta["score"]
        require(other.meta["game"] == name and info["random"] == baseline, "게임별 기준")
        require(info["levels"] == [100000, 100199] and info["episodes"] == 200, "판정 구간")
        require(info["metric"] == "win_rate_pct" and 0 <= info["macro"] <= 100, "판정값 형식")
        require(set(other.meta["learner"]["features"]) == fields, "공통 특징 불일치")
        templates.append(other)
    for item in templates:
        path = folder / "games" / item.meta["game"] / "perceive.py"
        methods = _methods(ast.parse(path.read_text(encoding="utf-8"), str(path)), "Reader")
        require(methods.get("read") == ["self", "rgb"], "화면 읽기 형식")
        require(methods.get("update") == ["self", "feats", "action"], "추적 갱신 형식")
    return templates


def _methods(tree, name):
    return {
        n.name: [arg.arg for arg in n.args.args]
        for cls in tree.body
        if isinstance(cls, ast.ClassDef) and cls.name == name
        for n in cls.body
        if isinstance(n, ast.FunctionDef)
    }


def check_policy(template, has_game):
    import numpy as np

    alone = template.make_policy(macro_share=0)
    game = template.meta["game"]
    base = T.load(template.meta["genre"]).make_policy()
    require(type(alone.macro.decision) is type(base.macro.decision), "공통 판단 연결")
    if game in template.meta["games"]:
        require(type(alone.macro.reader) is not type(base.macro.reader), "게임별 화면 읽기 연결")
    if not has_game and template.meta["genre"] in ("shoot_dodge", "dodge_throw_arena"):
        # 두 장르는 색 대조표가 필요하므로 정책 생성까지만 본다.
        return
    rgb = np.zeros((64, 64, 3), dtype=np.uint8)
    expected = set(template.meta["learner"]["features"])

    class Student:
        def reset(self):
            self.calls = 0

        def act(self, frame, feats):
            require(frame is rgb and set(feats) == expected, "학습 칸 입력")
            self.calls += 1
            return np.int64(14)

    student = Student()
    policy = template.make_policy(learner=student, record=True, seed=31)
    policy.reset()
    teacher = policy.act(rgb)
    require(student.calls == 0 and teacher != 14, "매크로 몫 1")
    policy.macro_share = 0
    require(policy.act(rgb) == 14 and student.calls == 1, "매크로 몫 0")
    rgb.fill(1)
    policy.reset()
    samples = policy.take_records()
    require(
        len(samples) == 1
        and samples[0]["action"] == teacher
        and not samples[0]["rgb"].any()
        and set(samples[0]["feats"]) == expected
        and not policy.take_records(),
        "행동 기록",
    )
    rgb.fill(0)
    policy.macro_share = 0.5
    actions = [policy.act(rgb) for _ in range(16)]
    require(
        0 < student.calls < 16
        and actions.count(14) == student.calls
        and len(policy.take_records()) == 16 - student.calls,
        "반매크로 섞기",
    )
    require(alone.act(rgb) == teacher and not alone.take_records(), "학생 없음 또는 기록 끔")
    for invalid in (-0.1, 1.1, float("nan")):
        try:
            policy.macro_share = invalid
        except ValueError:
            continue
        raise ValueError("잘못된 매크로 몫을 받아들였습니다")


def run_level(env_type, policy, meta, level):
    import numpy as np

    score = meta["score"]
    env = env_type(
        num=1,
        env_name=meta["game"],
        start_level=level,
        num_levels=1,
        distribution_mode=score["mode"],
        rand_seed=level,
    )
    try:
        policy.reset()
        rng = np.random.default_rng(level)
        low, high = score["shake"]
        shake = int(rng.integers(low, high + 1))
        total = 0.0
        _, obs, _ = env.observe()
        for step in range(score["max_steps"]):
            if step < shake:
                action = int(rng.integers(0, meta["action_count"]))
            else:
                action = policy.act(obs["rgb"][0])
            env.act(np.array([action]))
            reward, obs, first = env.observe()
            total += float(reward[0])
            if first[0]:
                break
        return total
    finally:
        env.close()


def _run_episode(args):
    genre, game, level = args
    from procgen import ProcgenGym3Env

    template = T.load(genre, game)
    return run_level(ProcgenGym3Env, template.make_policy(), template.meta, level)


def check_score(template):
    from procgen import ProcgenGym3Env

    meta = template.meta
    score = meta["score"]
    policy = template.make_policy()
    # 첫 판의 특징만 새 판단에 순서대로 넣어 같은 행동이 나오는지 확인한다.
    policy.record = True
    rewards = [run_level(ProcgenGym3Env, policy, meta, 0)]
    policy.record = False
    replay = type(policy.macro.decision)(policy.macro.cards)
    slot = meta["learner"]
    for step in policy.take_records():
        feats = step["feats"]
        require(set(feats) == set(slot["features"]), "게임 실행 중 특징 불일치")
        for key in slot.get("extra", ()):
            del feats[key]
        require(replay.choose(feats) == step["action"], "특징만으로 행동 재현 실패")
        if feats.get("throw") is False:
            require(step["action"] < 9, "던지기가 꺼졌는데 투구를 골랐습니다")
    # 나머지 19판을 프로세스 4개로 병렬 실행 (워커마다 정책 새로 만듦)
    with ProcessPoolExecutor(max_workers=4, mp_context=get_context("fork")) as pool:
        rewards.extend(pool.map(_run_episode, [(meta["genre"], meta["game"], i) for i in range(1, EPISODES)]))
    if meta["game"] in meta["games"]:
        actual = 100 * sum(r > 0 for r in rewards) / len(rewards)
        passed = all(map(math.isfinite, rewards)) and actual > score["random"]
        print(
            f"{meta['game']} 개발 {EPISODES}판 이김 {actual:.1f}% / 무작위 판정 {score['random']:.1f}% "
            f"{'통과' if passed else '실패'}",
            flush=True,
        )
        return passed
    target = score["macro"]
    if score["metric"] == "mean_reward":
        actual = sum(rewards) / len(rewards)
        tolerance = 0.25 * target
        detail = f"평균 보상 {actual:.2f} / {target:.2f}"
    else:
        actual = 100 * sum(r > 0 for r in rewards) / len(rewards)
        tolerance = 20.0
        detail = f"이김 {actual:.1f}% / {target:.1f}%"
    passed = all(map(math.isfinite, rewards)) and abs(actual - target) <= tolerance
    result = "통과" if passed else "실패"
    print(f"{meta['game']} 개발 {EPISODES}판 / 판정값 {detail} {result}", flush=True)
    return passed


def main():
    templates = []
    has_game = find_spec("procgen") is not None
    has_numpy = find_spec("numpy") is not None
    for genre in GAMES:
        try:
            for template in check_format(genre):
                templates.append(template)
                if has_numpy:
                    check_policy(template, has_game)
                print(f"{genre} / {template.meta['game']} 형식 검사 통과", flush=True)
        except (ValueError, KeyError, TypeError, OSError, SyntaxError, ImportError) as exc:
            print(f"{genre} 검사 실패 {exc}", file=sys.stderr)
            return 1
    if not has_game:
        print("procgen이 없어 게임별 20판 실행과 게임 그림이 필요한 검사는 건너뜀")
        if not has_numpy:
            print("넘파이가 없어 정책 실행 검사는 건너뜀")
        return 0
    passed = sum(check_score(template) for template in templates)
    print(
        f"장르 템플릿 형식 검사 {len(templates)}개 통과, 20판 점수 검사 {passed}/{len(templates)} 통과"
    )
    return int(passed != len(templates))


if __name__ == "__main__":
    sys.exit(main())
