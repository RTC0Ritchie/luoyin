import base64
import unittest

import numpy as np

from chartgen import SAMPLE_RATE
from chartgen.sync import make_sync


class SyncTests(unittest.TestCase):
    def test_loud_window_and_quantization(self):
        rng = np.random.default_rng(20261220)
        mono = rng.uniform(-1, 1, 30 * SAMPLE_RATE)
        p0 = round(12.5 * SAMPLE_RATE)
        end = round(13.3 * SAMPLE_RATE)
        mono[:p0] *= 0.01
        mono[p0:end] *= 0.5
        mono[end:] *= 0.01
        sync = make_sync(mono)
        self.assertEqual(sync["startSec"], 12.5)
        self.assertEqual(sync["rate"], 5512.5)
        self.assertEqual(sync["count"], 4096)
        data = base64.b64decode(sync["data"], validate=True)
        self.assertEqual(len(data), 8192)
        samples = np.frombuffer(data, dtype="<i2")
        self.assertEqual(np.max(np.abs(samples)), 32767)
        ref = np.array([mono[p:p + 8].mean() for p in range(p0, p0 + 4096 * 8, 8)])
        expected = np.rint(ref * (32767 / np.max(np.abs(ref)))).astype("<i2")
        np.testing.assert_array_equal(samples, expected)

    def test_no_candidates(self):
        for length in (3 * SAMPLE_RATE, 11):
            with self.subTest(length=length):
                sync = make_sync(np.ones(length))
                self.assertIsInstance(sync["startSec"], float)
                self.assertEqual(sync["startSec"], 0.0)
                self.assertEqual(sync["count"], 4096)
                samples = np.frombuffer(base64.b64decode(sync["data"]), dtype="<i2")
                expected = np.full(4096, 32767)
                if length == 11:
                    expected[1] = round(32767 * 3 / 8)
                    expected[2:] = 0
                np.testing.assert_array_equal(samples, expected)

    def test_silence_uses_first_candidate(self):
        sync = make_sync(np.zeros(30 * SAMPLE_RATE))
        self.assertEqual(sync["startSec"], 5.0)
        self.assertEqual(base64.b64decode(sync["data"]), bytes(8192))
