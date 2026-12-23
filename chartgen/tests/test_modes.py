import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import soundfile as sf

from chartgen import SAMPLE_RATE
from chartgen.beats import _clean_tracked_beats, _half_beat, track_beats
from chartgen.pack import read_pack


def pulses(times, duration):
    mono = np.zeros(SAMPLE_RATE * duration, dtype=np.float32)
    rng = np.random.default_rng(20261220)
    t = np.arange(round(0.025 * SAMPLE_RATE)) / SAMPLE_RATE
    pulse = rng.uniform(-0.85, 0.85, len(t)) * np.exp(-t / 0.005)
    for beat in times:
        start = round(beat * SAMPLE_RATE)
        mono[start:start + len(pulse)] = pulse
    return mono


class BeatModeTests(unittest.TestCase):
    def test_tempo_scale(self):
        mono = pulses(np.arange(0.2, 30, 0.5), 30)
        self.assertAlmostEqual(track_beats(mono).bpm, 120, delta=0.5)
        self.assertAlmostEqual(track_beats(mono, tempo_scale=0.5).bpm, 60, delta=0.5)
        self.assertAlmostEqual(track_beats(mono, tempo_scale=2).bpm, 240, delta=0.5)

    def test_half_beat(self):
        curve = np.zeros(600)
        curve[100] = 1.0
        for height, expected, shift in ((1.3, 0.4, 0.5), (1.2, 0.1, 0), (1.25, 0.4, 0.5)):
            with self.subTest(height=height):
                curve[400] = height
                phase, ratio, applied = _half_beat(curve, 0.1, 0.6)
                self.assertAlmostEqual(phase, expected)
                self.assertEqual(ratio, height)
                self.assertEqual(applied, shift)
        # 显式指定 0 也要覆盖自动判断，并保留未偏移时的比值。
        self.assertEqual(_half_beat(curve, 0.1, 0.6, 0), (0.1, 1.25, 0))

    def test_half_beat_wrap(self):
        curve = np.zeros(600)
        # 反拍中心在 594 ms，跨过零点的 19 ms 恰好在窗口内，20 ms 在窗口外。
        curve[[294, 19, 20]] = [1, 1.3, 2]
        phase, ratio, shift = _half_beat(curve, 0.294, 0.6)
        self.assertAlmostEqual(phase, 0.019)
        self.assertEqual((ratio, shift), (1.3, 0.5))
        # 原相位的窗口也要绕回。
        curve[[19, 20]] = [1, 0]
        self.assertEqual(_half_beat(curve, 0.594, 0.6), (0.594, 1, 0))

    def test_tracked(self):
        times = 0.2 + np.r_[0, np.cumsum(0.50 + 0.06 * np.arange(1, 113) / 113)]
        rhythm = track_beats(pulses(times, 60), beat_mode="tracked")
        self.assertEqual(rhythm.mode, "tracked")
        self.assertIsNone(rhythm.residual_median_ms)
        self.assertIsNone(rhythm.residual_p90_ms)
        self.assertIsNone(rhythm.half_beat_ratio)
        self.assertIsNone(rhythm.beat_shift)
        beats = rhythm.beats
        self.assertEqual(rhythm.total_windows, len(beats))
        self.assertEqual(rhythm.first_beat, beats[0])
        self.assertAlmostEqual(rhythm.bpm, 60 / np.median(np.diff(beats)))
        targets = np.r_[times, (times[:-1] + times[1:]) / 2]
        errors = np.min(abs(beats[:, None] - targets), axis=1)
        self.assertGreaterEqual(np.mean(errors <= 0.015), 0.90)
        errors = np.min(abs(times[:, None] - beats), axis=1)
        self.assertGreaterEqual(np.mean(errors <= 0.015), 0.80)

    def test_tracked_tempo_prior(self):
        rng = np.random.default_rng(20261220)
        t = np.arange(round(0.005 * SAMPLE_RATE)) / SAMPLE_RATE
        pulse = rng.uniform(-1, 1, len(t)) * np.exp(-t / 0.001)
        mono = np.zeros(60 * SAMPLE_RATE, dtype=np.float32)
        for i, beat in enumerate(np.arange(0.2, 60, 30 / 90)):
            start = round(beat * SAMPLE_RATE)
            mono[start:start + len(pulse)] = pulse * (0.4 if i % 2 else 1)

        # 低幅度时全局估计为 90；较响时全局估计为倍速，按规格用缩放校正。
        for gain, scale in ((0.0001, 1), (0.85, 0.5)):
            with self.subTest(gain=gain, tempo_scale=scale):
                rhythm = track_beats(mono * gain, beat_mode="tracked", tempo_scale=scale)
                self.assertAlmostEqual(rhythm.bpm, 90, delta=3)
                self.assertAlmostEqual(np.median(np.diff(rhythm.beats)), 0.6667, delta=0.02)

    def test_clean_tracked_beats(self):
        beats = [1.0, 1.5, 1.55, 2.0, 3.5, 4.0]
        np.testing.assert_array_equal(_clean_tracked_beats(beats, 0.5, 5),
                                      [1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0])
        # 裁剪前先按时间排序、补拍，保留零点但排除右端点。
        np.testing.assert_array_equal(_clean_tracked_beats([1.5, -0.5, 0.5], 0.5, 1.5),
                                      [0.0, 0.5, 1.0])
        # 0.5 与上一个保留的拍比较；2.5 拍的间隔按 round 分为两份。
        np.testing.assert_array_equal(_clean_tracked_beats([0, 0.25, 0.5, 1.75], 0.5, 2),
                                      [0, 0.5, 1.125, 1.75])


class CommandTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cache = Path(__file__).resolve().parents[2] / ".cache"
        cache.mkdir(exist_ok=True)
        temporary = TemporaryDirectory(dir=cache)
        cls.addClassCleanup(temporary.cleanup)
        root = Path(temporary.name)
        source = root / "pulses.wav"
        sf.write(source, pulses(np.arange(0.2, 30, 0.5), 30), SAMPLE_RATE, subtype="PCM_16")
        cls.out = root / "pulses.luoyin"
        cls.report = root / "report.json"
        cls.command = [sys.executable, "-m", "chartgen", str(source), "--title", "测试曲",
                       "--artist", "合成", "--audio", "wav", "--out", str(cls.out),
                       "--debug-dir", str(root)]
        cls.original, cls.defaults = cls.generate()

    @classmethod
    def generate(cls, *options):
        subprocess.run([*cls.command, *options], capture_output=True, text=True, check=True)
        return read_pack(cls.out)["manifest"], json.loads(cls.report.read_text(encoding="utf-8"))

    def test_category(self):
        self.assertNotIn("category", self.original)
        self.assertIsNone(self.defaults["category"])
        for category, expected in (("跳舞的线", "跳舞的线"), ("  jk  ", "jk")):
            with self.subTest(category=category):
                manifest, report = self.generate("--category", category)
                self.assertEqual(manifest["category"], expected)
                self.assertEqual(manifest["songId"], self.original["songId"])
                self.assertEqual(report["category"], expected)

    def test_tracked_tempo_scale(self):
        manifest, report = self.generate("--beat-mode", "tracked", "--tempo-scale", "2")
        self.assertEqual(report["beatMode"], "tracked")
        self.assertEqual(report["tempoScale"], 2)
        self.assertAlmostEqual(manifest["bpm"], 240, delta=3)

    def test_beat_shift(self):
        manifest, report = self.generate("--beat-shift", "0.5")
        period = 60 / self.original["bpm"]
        difference = (manifest["firstBeatSec"] - self.original["firstBeatSec"]) % period
        self.assertAlmostEqual(difference, period / 2, delta=0.002)
        self.assertEqual(self.defaults["tempoScale"], 1)
        self.assertEqual(self.defaults["beatShift"], 0)
        self.assertEqual(report["beatShift"], 0.5)
        self.assertIsNotNone(report["halfBeatRatio"])
        self.assertEqual(report["halfBeatRatio"], self.defaults["halfBeatRatio"])

    def test_invalid_options(self):
        for options in (("--beat-shift", "1"), ("--beat-shift", "-1"),
                        ("--beat-mode", "tracked", "--beat-shift", "0.5"),
                        ("--category", "all"), ("--category", ""), ("--category", "名" * 21)):
            with self.subTest(options=options):
                result = subprocess.run([*self.command, *options], capture_output=True, text=True)
                self.assertEqual(result.returncode, 2)
                self.assertIn(options[-2], result.stderr)
