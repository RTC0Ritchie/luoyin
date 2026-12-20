import unittest

import numpy as np

from chartgen.beats import _fine_onsets, _measure_windows


class BeatTests(unittest.TestCase):
    def test_strong_sixteenths_do_not_shift_windows(self):
        fine = np.zeros(64000)
        triangle = 1 - np.abs(np.arange(-2, 3)) / 2.5
        for beat in range(100, 64000, 500):
            fine[beat - 2:beat + 3] = triangle
            if 20000 <= beat < 40000:
                fine[beat + 125 - 2:beat + 125 + 3] = 3 * triangle
        _, shifts, total = _measure_windows(fine, 64, 0.1, 0.5)
        self.assertEqual(len(shifts), total)
        self.assertEqual(total, 8)
        self.assertTrue(np.all(np.abs(shifts) < 0.010), shifts)

    def test_search_endpoints_are_unreliable(self):
        fine = np.zeros(32000)
        for i, beat in enumerate(range(100, 32000, 500)):
            peak = beat + (0, 60, -60, 0)[i // 16]
            fine[peak - 2:peak + 3] = [1, 2, 3, 2, 1]
        centers, shifts, total = _measure_windows(fine, 32, 0.1, 0.5)
        self.assertEqual(total, 4)
        self.assertEqual(len(centers), 2)
        np.testing.assert_allclose(shifts, [0, 0], atol=1e-6)

    def test_fine_onsets_rounded_last_center(self):
        mono = np.zeros(3957799, dtype=np.float32)
        mono[::441000] = 1
        fine, low = _fine_onsets(mono)
        self.assertEqual(len(fine), len(low))
