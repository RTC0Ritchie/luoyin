import unittest
from unittest.mock import patch

import numpy as np

from chartgen import SAMPLE_RATE
from chartgen.sections import (assign_groups, bar_features, section_bounds,
                               section_length, section_phase)
from chartgen.select import Head


class SectionTests(unittest.TestCase):
    def test_section_length(self):
        for bpm, expected in ((100, 8), (156, 16), (180, 16), (70, 4), (120, 8)):
            with self.subTest(bpm=bpm):
                self.assertEqual(section_length(bpm), expected)

    def test_bar_features_frame_ranges(self):
        # 各频带依次为 0、10、20、30 dB，首尾小节在音频之外。
        mel = np.tile([1.0, 10.0, 100.0, 1000.0], (12, 1))
        bars = np.array([-2, -1, 1.4, 2.6, 5, 6]) * 512 / SAMPLE_RATE
        with patch("librosa.feature.melspectrogram", return_value=mel):
            features = bar_features(np.zeros(2048), bars)
        expected = np.tile([-100, 0, 15, 30, -100], (12, 1)).T
        np.testing.assert_allclose(features, expected, atol=1e-6)

    def test_section_phase_changes(self):
        for jumps, expected in (((3, 11, 19, 27), 3), ((6, 14, 22, 30), 6)):
            with self.subTest(jumps=jumps):
                steps = np.searchsorted(jumps, np.arange(32), side="right")
                features = np.repeat(10 * steps[:, None], 12, axis=1)
                self.assertEqual(section_phase(features, 0, 32, 8), expected)

    def test_section_phase_no_changes(self):
        features = np.zeros((32, 12))
        self.assertEqual(section_phase(features, 0, 32, 8), 0)
        self.assertEqual(section_phase(features, 5, 6, 8), 5)
        self.assertEqual(section_phase(features, 5, 7, 8), 6)

    def test_section_bounds(self):
        cases = [
            ((0, 32, 8, 3), [0, 11, 19, 27, 32]),
            ((0, 110, 8, 3), [0, 11, 19, 27, 35, 43, 51, 59, 67, 75, 83, 91, 99, 110]),
            ((2, 30, 8, 2), [2, 10, 18, 26, 30]),
            ((0, 3, 8, 5), [0, 3]),
            ((0, 8, 8, 0), [0, 8]),
        ]
        for args, expected in cases:
            with self.subTest(args=args):
                self.assertEqual(section_bounds(*args), expected)

    def test_assign_groups(self):
        heads = [Head(s, s * 0.15) for s in (0, 16, 130, 131, 250)]
        assign_groups(heads, [0, 8, 16])
        self.assertEqual([h.group for h in heads], [1, 1, 2, 2, 2])
        self.assertEqual([h.label for h in heads], [1, 2, 1, 2, 3])
        self.assertEqual([h.group_start for h in heads], [0, 0, 128, 128, 128])

    def test_assign_groups_skips_empty_section(self):
        heads = [Head(s, s * 0.15) for s in (144, 145, 146)]
        assign_groups(heads, [0, 8, 16])
        self.assertEqual([h.group for h in heads], [1, 1, 1])
        self.assertEqual([h.label for h in heads], [1, 2, 3])
        self.assertEqual([h.group_start for h in heads], [128, 128, 128])

    def test_assign_groups_splits_recursively(self):
        heads = [Head(i * 16 // 25, i * 0.15) for i in range(200)]
        assign_groups(heads, [0, 8])
        self.assertEqual([h.group for h in heads], [i // 50 + 1 for i in range(200)])
        self.assertEqual([h.group_start for h in heads], [i // 50 * 32 for i in range(200)])
        self.assertEqual([h.label for h in heads], list(range(1, 51)) * 4)
