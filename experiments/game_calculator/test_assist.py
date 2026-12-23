import copy
import json
from pathlib import Path
import unittest

from assist import Advisor, events, model_input, observe, reference, SIGNALS
from build_assist import bindings

SHOT = dict(enemy_hp=101, damage=25, loaded=3, reserve=12, capacity=6,
            aimed=True, now=65, ready_at=65)
GOAL = dict(objective={"current": 35, "target": 100, "gain": 20})


def evaluate(obs):
    return reference(observe(obs))


class TestAssist(unittest.TestCase):
    def test_reload_is_a_choice(self):
        normal = evaluate(SHOT)
        self.assertEqual((normal["hits"], normal["suggest_reload"], normal["can_fire"]), (5, 1, 1))
        hold = evaluate(dict(SHOT, hold_reload=True))
        self.assertEqual((hold["suggest_reload"], hold["can_fire"]), (0, 1))
        busy = evaluate(dict(SHOT, reloading=True))
        self.assertEqual((busy["suggest_reload"], busy["can_fire"]), (0, 0))

    def test_independent_channels(self):
        s = evaluate(GOAL)
        self.assertEqual((s["items"], s["collect"], s["hits"], s["cooldown"]), (4, 1, -1, -1))
        self.assertEqual(evaluate({"적체력": 50, "타격당피해": 10})["hits"], 5)
        self.assertEqual(evaluate({"보유량": 50, "목표량": 50, "개당획득량": 2})["collect"], 0)
        self.assertEqual(evaluate({"hp": 70, "damage": 10})["hits"], -1)
        self.assertEqual(evaluate({"hidden": SHOT, "future": GOAL}), evaluate({}))

    def test_visibility_and_no_stale_frame(self):
        a = Advisor()
        self.assertIn("suggest_reload", a.update(SHOT)["entered"])
        self.assertEqual(a.update(SHOT)["entered"], [])
        self.assertIn("suggest_reload", a.update({})["cleared"])
        s = a.update(dict(SHOT, target_visible=False, **GOAL))["signals"]
        self.assertEqual((s["hits"], s["can_fire"], s["items"]), (-1, 0, 4))
        self.assertFalse(evaluate(dict(SHOT, enemy_hp=0))["suggest_reload"])

    def test_clock_inputs(self):
        self.assertEqual(evaluate({"tick":30,"last_used_tick":25,"cooldown_ticks":10})["cooldown"], 5)
        self.assertEqual(evaluate({"tick":31,"ready_at":30})["ready"], 1)
        self.assertEqual(evaluate({"cooldown_remaining":0})["ready"], 1)
        self.assertEqual(evaluate(dict(SHOT,cooldown_remaining=5))["cooldown"], -1)
        self.assertEqual(evaluate(dict(SHOT,last_used_tick=70,cooldown_ticks=1))["can_fire"], 0)

    def test_missing_conflicting_and_out_of_range(self):
        self.assertEqual(evaluate(dict(SHOT, damage=True))["hits"], -1)
        self.assertEqual(evaluate(dict(SHOT, damage=0))["hits"], -1)
        self.assertEqual(evaluate(dict(SHOT, damage=5000))["hits"], -1)
        self.assertEqual(evaluate(dict(SHOT, enemy={"hp":100}))["hits"], -1)
        self.assertEqual(evaluate(dict(SHOT, capacity=1))["can_fire"], 0)
        self.assertEqual(evaluate(dict(SHOT, loaded=0, reserve=0))["seek_ammo"], 1)
        self.assertEqual(evaluate(dict(SHOT, loaded=0, reserve=0))["suggest_reload"], 0)
        s = evaluate(dict(SHOT, loaded=6, enemy_hp=200))
        self.assertEqual((s["suggest_reload"], s["can_fire"]), (0, 1))

    def test_toggle_reset_and_repeated_frames(self):
        records = list(events([SHOT, SHOT, dict(SHOT, assist=False), SHOT, "reset", SHOT]))
        self.assertEqual(records[1]["entered"], [])
        self.assertEqual(records[2]["signals"]["hits"], -1)
        self.assertEqual(records[0], records[3])
        self.assertEqual(records[0], records[5])
        self.assertEqual(records[4], {"reset": True})

    def test_auto_binding_does_not_guess_or_change_input(self):
        policy = {"cells":[{"name":"assist_items","policy":1},{"name":"assist_hits","policy":1}]}
        self.assertEqual(bindings(policy,""), {"assist_items":"items", "assist_hits":"hits"})
        for key in ("x1", "assist_unknown"):
            with self.assertRaises(ValueError):
                bindings({"cells":[{"name":key,"policy":1}]}, "")
        x = copy.deepcopy(SHOT)
        values = model_input(x)
        self.assertEqual(x, SHOT)
        self.assertNotIn("calc_hits", values)
        self.assertEqual(values["x0"], 1)
        self.assertEqual(set(evaluate(x)), set(SIGNALS))
        self.assertNotIn("action", evaluate(x))
        self.assertEqual(model_input(dict(x, assist=False))["calc_enabled"], 0)

    def test_examples(self):
        data = [json.loads(s) for s in Path(__file__).with_name("assist_examples.jsonl").read_text().splitlines()]
        y = list(events(data))
        self.assertEqual(y[0]["signals"]["cooldown"], 8)
        self.assertEqual(y[1]["signals"]["cooldown"], 7)
        self.assertEqual(y[1]["entered"], [])
        self.assertEqual(y[2]["signals"]["suggest_reload"], 0)
        self.assertEqual(y[3]["signals"]["missing_ammo"], 2)
        self.assertEqual(y[4]["signals"]["items"], 4)
        self.assertEqual(y[5]["signals"]["collect"], 0)
