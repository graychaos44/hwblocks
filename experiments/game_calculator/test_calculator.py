"""Run from this folder. Inputs describe an in-game snapshot."""
import itertools
from pathlib import Path
import unittest

from calculator import calculate, cooldown_left, hits_left, items_left, needed
from generate import generate


def simulate(hits, loaded, reserve, capacity):
    """Explicitly refill once if needed, then consume shots and reload on empty."""
    used = 0
    if hits > loaded and loaded < capacity and reserve:
        add = min(capacity - loaded, reserve)
        loaded += add
        reserve -= add
        used += 1
    while hits and (loaded or reserve):
        if not loaded:
            loaded = min(capacity, reserve)
            reserve -= loaded
            used += 1
        loaded -= 1
        hits -= 1
    return used, hits


class CalculatorTests(unittest.TestCase):
    def test_zero_exact_and_one_over(self):
        self.assertEqual([hits_left(n, 25) for n in (0, 1, 99, 100, 101)], [0, 1, 4, 4, 5])
        self.assertEqual(hits_left(0, 0), 0)
        self.assertEqual(hits_left(1, 0), -1)
        self.assertEqual(hits_left(10**60 + 1, 10), 10**59 + 1)
        self.assertEqual(calculate(hp=10, damage=0, loaded=1)["fire_now"], 0)

    def test_top_up(self):
        r = calculate(hp=101, damage=25, loaded=3, capacity=6, reserve=12,
                      current=35, target=100, gain=20, now=120, ready_at=128)
        self.assertEqual(r, dict(hits=5, can_finish=1, missing_ammo=0, needs_reload=1, reload_now=1,
                                 load_amount=3, reloads=1, items=4, cooldown=8, ready=0, fire_now=0))

    def test_ammo_exhausted_and_full_magazine(self):
        x = calculate(hp=7, loaded=0, reserve=0, capacity=4)
        self.assertEqual((x["can_finish"], x["missing_ammo"], x["reload_now"], x["fire_now"]), (0, 7, 0, 0))
        x = calculate(hp=7, loaded=4, reserve=3, capacity=4)
        self.assertEqual((x["needs_reload"], x["reload_now"], x["fire_now"], x["reloads"]), (1, 0, 1, 1))
        x = calculate(hp=4, loaded=4, reserve=3, capacity=4)
        self.assertEqual((x["needs_reload"], x["fire_now"]), (0, 1))

    def test_reload_sequence(self):
        for cap in range(1, 9):
            for hp, loaded, reserve in itertools.product(range(25), range(cap + 1), range(17)):
                r = calculate(hp=hp, loaded=loaded, reserve=reserve, capacity=cap)
                used, missing = simulate(hp, loaded, reserve, cap)
                self.assertEqual((r["reloads"], r["missing_ammo"]), (used, missing))
                self.assertFalse(r["reload_now"] and r["fire_now"])

    def test_pickups_and_cooldown(self):
        self.assertEqual(items_left(10, 9, 3), 0)
        self.assertEqual(items_left(0, 9, 3), 3)
        self.assertEqual(items_left(0, 10, 3), 4)
        self.assertEqual([cooldown_left(t, 5) for t in (0, 4, 5, 6)], [5, 1, 0, 0])
        for t in (4, 5, 6):
            r = calculate(hp=1, loaded=1, now=t, ready_at=5)
            self.assertEqual(r["fire_now"], int(t >= 5))

    def test_integer_bounds(self):
        for n in range(4096):
            for d in (1, 2, 3, 7, 15, 127, 256, 2048, 4095):
                q = needed(n, d)
                self.assertTrue((q - 1) * d < n <= q * d)
        for row in ({"loaded": 2}, {"reserve": -1}, {"hp": True}, {"hp": 1.1},
                    {"gain": 0}, {"damage": -1}, {"capacity": 0}, {"now": -1}):
            with self.assertRaises(ValueError):
                calculate(**row)

    def test_generated_file(self):
        self.assertEqual(Path(__file__).with_name("game_calculator.hwt").read_text(), generate())


if __name__ == "__main__":
    unittest.main()
