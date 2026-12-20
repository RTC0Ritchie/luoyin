import unittest

import numpy as np

from chartgen.beats import Grid
from chartgen.select import _pick_heads


def pick(salience, intensity, difficulty="hard"):
    # 每拍 0.6 秒，normal 和 hard 均可选择十六分格点。
    times = 1 + np.arange(len(salience) + 1) * 0.15
    grid = Grid(times, salience, np.array(intensity))
    return _pick_heads(grid, 0.6, times[-1] + 1, difficulty)


class SelectionTests(unittest.TestCase):
    def test_sixteenth_run_skips_candidate_without_spending_quota(self):
        salience = np.zeros(16)
        salience[[0, 2, 4, 6]] = 1
        salience[[1, 3, 8, 10]] = [0.9, 0.8, 0.5, 0.4]
        # 格点 3 会接通 0、1、2 和 4，跳过后仍应选满七个。
        self.assertEqual(pick(salience, [1]), {0, 1, 2, 4, 6, 8, 10})

    def test_sixteenth_run_across_bars(self):
        salience = np.zeros(32)
        salience[[12, 14, 16, 18, 20, 22, 24, 26]] = 1
        salience[[13, 15]] = 0.8
        self.assertEqual(pick(salience, [0, 0]), {12, 13, 14, 15, 18, 20, 22, 24, 26})

    def test_eighth_run_across_bars(self):
        salience = np.zeros(32)
        salience[::2] = 1
        self.assertEqual(pick(salience, [2, 2]), set(range(0, 32, 2)) - {16})
        self.assertEqual(pick(salience[:16], [2], "normal"), {0, 2, 4, 8, 10, 12, 14})

    def test_odd_salience_and_step(self):
        salience = np.zeros(16)
        salience[[0, 2, 4, 8, 10, 12]] = 1
        salience[[1, 9, 13]] = [0.5, 0.35, 0.349]
        self.assertEqual(pick(salience, [2], "easy"), {0, 4, 8, 12})
        self.assertEqual(pick(salience, [2], "normal"), {0, 1, 2, 4, 8, 10, 12})
        self.assertEqual(pick(salience, [2]), {0, 1, 2, 4, 8, 9, 10, 12})

    def test_global_odd_limit(self):
        salience = np.tile([1.0, 0.6, 0, 0], 20)
        for difficulty, expected in (("normal", 3), ("hard", 10)):
            with self.subTest(difficulty=difficulty):
                selected = pick(salience, [2] * 5, difficulty)
                self.assertEqual(selected, set(range(0, 80, 4)) | set(range(1, 4 * expected, 4)))
