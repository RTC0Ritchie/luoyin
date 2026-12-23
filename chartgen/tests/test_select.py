import unittest

import numpy as np

from chartgen.beats import Grid
from chartgen.select import Head, _long_note, _pick_heads


def pick(salience, intensity, difficulty="hard"):
    # 每拍 0.6 秒，normal 和 hard 均可选择十六分格点。
    times = 1 + np.arange(len(salience) + 1) * 0.15
    grid = Grid(times, salience, np.array(intensity))
    return _pick_heads(grid, 0.6, times[-1] + 1, difficulty)


class SelectionTests(unittest.TestCase):
    def test_head_spacing_on_short_beats(self):
        steps = np.full(16, 0.15)
        steps[4:12] = 0.07
        times = 1 + np.r_[0, steps.cumsum()]
        salience = np.zeros(16)
        salience[4:12] = 0.9
        salience[[0, 4, 5, 7, 8, 12]] = 1
        salience[2] = 0.5
        grid = Grid(times, salience, np.array([2]))
        selected = _pick_heads(grid, 0.6, times[-1] + 1, "hard")
        # 5 离左侧的 4 太近，7 离右侧的 8 太近，跳过后仍能选到 2。
        self.assertEqual(selected, {0, 2, 4, 6, 8, 10, 12})
        ms = [round(times[s] * 1000) for s in sorted(selected)]
        self.assertTrue(all(b - a >= 120 for a, b in zip(ms, ms[1:])))
        self.assertEqual(pick(salience, [2]), {0, 2, 4, 5, 7, 8, 9, 10, 12})

    def test_head_spacing_across_bars_after_rounding(self):
        salience = np.zeros(32)
        salience[[14, 16, 18]] = 1
        for step, expected in ((0.0595, {14, 18}), (0.0599, {14, 16, 18})):
            with self.subTest(step=step):
                steps = np.full(32, 0.15)
                steps[12:16] = step  # 14 到 16 取整后分别为 119、120 毫秒。
                times = 1 + np.r_[0, steps.cumsum()]
                grid = Grid(times, salience, np.array([2, 2]))
                self.assertEqual(_pick_heads(grid, 0.6, times[-1] + 1, "hard"), expected)

    def test_long_note_ticks_on_uneven_grid(self):
        steps = np.full(16, 0.125)
        steps[4:8] = 0.060
        steps[8:12] = 0.0749  # 半拍 0.1498 秒，时刻取三位小数后间隔为 0.150 秒。
        times = 1 + np.r_[0, steps.cumsum()]
        grid = Grid(times, np.ones(16), np.array([1]))
        head = Head(0, 1.0)
        _long_note(head, None, "hold", grid, 0.5, times[-1] + 1)

        self.assertGreaterEqual(len(head.ticks), 1)
        self.assertTrue(all(head.t < tick < head.end for tick in head.ticks))
        self.assertTrue(all(b - a >= 0.150 - 1e-9 for a, b in zip(head.ticks, head.ticks[1:])))
        self.assertEqual(head.ticks, [1.25, 1.5, 1.74, 1.89])

    def test_long_note_ticks_unchanged_on_uniform_grid(self):
        times = 1 + np.arange(17) * 0.125
        grid = Grid(times, np.ones(16), np.array([1]))
        head = Head(0, 1.0)
        _long_note(head, None, "hold", grid, 0.5, times[-1] + 1)
        self.assertEqual(head.ticks, [1.25, 1.5, 1.75, 2.0, 2.25])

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
