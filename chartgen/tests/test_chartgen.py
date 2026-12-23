import copy
import hashlib
from io import BytesIO
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import soundfile as sf

from chartgen import DIFFICULTIES, SAMPLE_RATE
from chartgen.__main__ import generate
from chartgen.beats import build_grid, track_beats
from chartgen.decode import decode
from chartgen.pack import make_manifest, read_pack
from chartgen.sections import section_bounds
from chartgen.sync import make_sync
from chartgen.validate import validate_chart


def synthesize(path, bpm):
    synthesize_pulses(path, np.arange(0.500, 60, 60 / bpm), 60)


def synthesize_pulses(path, times, duration):
    sr = SAMPLE_RATE
    rng = np.random.default_rng(20261220)
    mono = rng.normal(0, 0.001, sr * duration).astype("float32")
    tone = 0.35 * np.sin(2 * np.pi * 100 * np.arange(round(sr * 0.040)) / sr)
    fade = len(tone) // 5
    window = np.hanning(2 * fade)
    tone[:fade] *= window[:fade]
    tone[-fade:] *= window[fade:]
    for i, t in enumerate(times):
        start = round(t * sr)
        n = min(len(tone), len(mono) - start)
        mono[start:start + n] += tone[:n] * (2 if i % 4 == 0 else 1)
    sf.write(path, mono, sr, subtype="PCM_16")


def synthesize_delayed_attack(path):
    sr = SAMPLE_RATE
    mono = np.zeros(200 * sr, dtype="float32")
    beats = np.arange(0.322, 200, 0.600)

    def add_tones(times, frequency, duration, amplitude, attack, release):
        tone = amplitude * np.sin(2 * np.pi * frequency * np.arange(round(sr * duration)) / sr)
        a, b = round(sr * attack), round(sr * release)
        tone[:a] *= np.linspace(0, 1, a)
        tone[-b:] *= np.linspace(1, 0, b)
        for t in times:
            start = round(t * sr)
            mono[start:start + len(tone)] += tone

    add_tones(beats, 80, 0.040, 0.05, 0.002, 0.005)
    add_tones(np.arange(0.322, 200, 0.300), 6000, 0.010, 0.02, 0.002, 0.005)
    add_tones(beats + 0.050, 440, 0.200, 0.90, 0.030, 0.030)
    sf.write(path, mono, sr, subtype="PCM_16")


def path_samples(note):
    if "path" not in note:
        return []
    path = np.array(note["path"])
    lengths = np.linalg.norm(np.diff(path, axis=0), axis=1)
    arc = np.r_[0, lengths.cumsum()]
    distances = np.r_[np.arange(0, arc[-1], 40), arc]
    return np.column_stack([np.interp(distances, arc, axis) for axis in path.T])


def audio_entry(path):
    with path.open("rb") as stream:
        stream.seek(12)
        size = int.from_bytes(stream.read(4), "little")
        return json.loads(stream.read(size))["entries"][1]["name"]


class GenerationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cache = Path(__file__).resolve().parents[2] / ".cache"
        cache.mkdir(exist_ok=True)
        temporary = TemporaryDirectory(dir=cache)
        cls.addClassCleanup(temporary.cleanup)
        cls.root = Path(temporary.name)
        cls.source = cls.root / "120.wav"
        synthesize(cls.source, 120)
        cls.wav, mono = decode(cls.source)
        cls.rhythm = track_beats(mono)
        cls.grid = build_grid(mono, cls.rhythm)
        cls.output = cls.root / "first.luoyin"
        cls.manifest, cls.charts, cls.mode = generate(
            cls.source, "测试曲", "合成", cls.output, debug_dir=cls.root / "mp3_debug",
        )
        cls.wav_output = cls.root / "sections.luoyin"
        subprocess.run(
            [sys.executable, "-m", "chartgen", str(cls.source), "--title", "测试曲",
             "--artist", "合成", "--out", str(cls.wav_output), "--audio", "wav",
             "--debug-dir", str(cls.root / "wav_debug"), "--section-bars", "4",
             "--section-start", "0"],
            capture_output=True, text=True, check=True,
        )
        cls.wav_packet = read_pack(cls.wav_output)

    def test_120_bpm_and_downbeat(self):
        rhythm = self.rhythm
        self.assertAlmostEqual(rhythm.bpm, 120, delta=0.05)
        self.assertLessEqual(abs(math.remainder(rhythm.beats[0] - 0.500, 0.500)), 0.005)
        self.assertEqual(rhythm.mode, "constant")
        self.assertAlmostEqual(rhythm.beats[rhythm.downbeat], 0.500, delta=0.005)

    def test_fractional_tempo(self):
        source = self.root / "93.7.wav"
        synthesize(source, 93.7)
        _, mono = decode(source)
        self.assertAlmostEqual(track_beats(mono).bpm, 93.7, delta=0.05)

    def test_delayed_attack_constant_tempo(self):
        source = self.root / "delayed_attack.wav"
        synthesize_delayed_attack(source)
        _, mono = decode(source)
        rhythm = track_beats(mono)
        self.assertAlmostEqual(rhythm.bpm, 100.00, delta=0.005)
        self.assertEqual(rhythm.mode, "constant")
        self.assertLessEqual(abs(rhythm.beats[0] % 0.600 - 0.322), 0.004)

    def _tempo_change(self, second_bpm):
        source = self.root / f"tempo_change_{second_bpm}.wav"
        times = np.r_[np.arange(0, 100, 60 / 120), np.arange(100, 200, 60 / second_bpm)]
        synthesize_pulses(source, times, 200)
        _, mono = decode(source)
        rhythm = track_beats(mono)
        errors = np.min(abs(rhythm.beats[:, None] - times), axis=1)
        return rhythm, errors

    def test_continuous_tempo_change(self):
        # 后半段每 16 拍漂移约 33 ms，在逐窗搜索半径内。
        rhythm, errors = self._tempo_change(120.5)
        self.assertEqual(rhythm.mode, "piecewise")
        self.assertGreaterEqual(np.mean(errors <= 0.015), 0.90)

    def test_tempo_change_beyond_window_radius(self):
        # 121 BPM 段每 16 拍漂移约 65 ms，超过 60 ms，端点峰不能参与拟合。
        rhythm, errors = self._tempo_change(121)
        self.assertEqual(rhythm.mode, "piecewise")
        self.assertLess(rhythm.reliable_windows, rhythm.total_windows)
        self.assertGreaterEqual(np.mean(errors[rhythm.beats < 100] <= 0.015), 0.90)

    def test_charts_on_grid(self):
        counts = []
        approach = {"easy": 900, "normal": 800, "hard": 700}
        for d in DIFFICULTIES:
            # WAV 保留合成信号的原始时间零点。
            chart = self.wav_packet["charts"][d]
            notes = chart["notes"]
            with self.subTest(difficulty=d):
                self.assertEqual(validate_chart(chart), [])
                self.assertEqual(chart["approachMs"], approach[d])
                density = len(notes) / (notes[-1]["t"] - notes[0]["t"])
                self.assertEqual(chart["level"], round(min(10, max(1, density * 3))))
                self.assertLessEqual(max(n["label"] for n in notes), 99)
                for note in notes:
                    # 独立使用合成信号的真实拍长和首拍，单位为毫秒。
                    ms = round(note["t"] * 1000)
                    self.assertLessEqual(abs(math.remainder(ms - 500, 125)), 2)
                    self.assertLessEqual(note.get("end", note["t"]), 59)
            counts.append(len(notes))
        self.assertLessEqual(counts[0], counts[1])
        self.assertLessEqual(counts[1], counts[2])

    def test_determinism(self):
        second = self.root / "second.luoyin"
        result = subprocess.run(
            [sys.executable, "-m", "chartgen", str(self.source), "--title", "测试曲",
             "--artist", "合成", "--out", str(second), "--seed", "20261220"],
            capture_output=True, text=True, check=True,
        )
        self.assertEqual(len(result.stdout.splitlines()), 1)
        self.assertEqual(json.loads(result.stdout), {
            "out": str(second), "bpm": self.manifest["bpm"],
            "firstBeatSec": self.manifest["firstBeatSec"], "beatMode": self.mode,
            "notes": {d: len(self.charts[d]["notes"]) for d in DIFFICULTIES},
        })
        self.assertEqual(self.output.read_bytes(), second.read_bytes())

    def test_invalid_options(self):
        out = self.root / "invalid.luoyin"
        for option, value in (("--section-bars", "0"), ("--section-bars", "65"),
                              ("--audio-quality", "10"), ("--audio", "ogg")):
            with self.subTest(option=option, value=value):
                result = subprocess.run(
                    [sys.executable, "-m", "chartgen", str(self.source), "--title", "测试曲",
                     "--artist", "合成", "--out", str(out), option, value],
                    capture_output=True, text=True,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(option, result.stderr)
                self.assertFalse(out.exists())

    def test_section_options_and_report(self):
        report = json.loads((self.root / "wav_debug" / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["audio"], "wav")
        self.assertEqual(report["audioBytes"], len(self.wav))
        self.assertNotIn("syncStartSec", report)
        self.assertEqual(report["sectionBars"], 4)
        bars = self.grid.times[::16]
        phase = int(np.argmin(abs(bars))) % 4
        self.assertEqual(report["sectionPhase"], phase)
        active = np.flatnonzero(self.grid.intensity >= 0)
        bounds = section_bounds(int(active[0]), int(active[-1]) + 1, 4, phase)
        self.assertEqual(report["sectionStarts"],
                         [round(max(0.0, float(bars[b])), 3) for b in bounds[:-1]])
        for d, chart in self.wav_packet["charts"].items():
            stats = report["charts"][d]
            self.assertEqual(stats["groups"], max(n["group"] for n in chart["notes"]))
            self.assertEqual(stats["maxLabel"], max(n["label"] for n in chart["notes"]))

    def test_mp3_pack_round_trip(self):
        packet = read_pack(self.output)
        self.assertEqual(audio_entry(self.output), "audio.mp3")
        self.assertEqual(packet["manifest"], self.manifest)
        self.assertEqual(packet["charts"], self.charts)
        for d in DIFFICULTIES:
            self.assertEqual(validate_chart(packet["charts"][d]), [])
        manifest = packet["manifest"]
        audio = packet["audio"]
        self.assertEqual(manifest["formatVersion"], 2)
        self.assertEqual(manifest["audio"]["entry"], "audio.mp3")
        self.assertEqual(manifest["audio"]["codec"], "mp3")
        self.assertEqual(manifest["songId"], hashlib.sha1(audio).hexdigest()[:16])
        fields = list(manifest)
        i = fields.index("audio")
        self.assertEqual(fields[i - 1:i + 2], ["channels", "audio", "generator"])
        decoded = subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-i", "pipe:0", "-ar", "44100",
             "-ac", "2", "-f", "s16le", "pipe:1"],
            input=audio, capture_output=True, check=True,
        )
        samples = np.frombuffer(decoded.stdout, dtype="<i2").reshape(-1, 2)
        self.assertLess(abs(len(samples) / SAMPLE_RATE - manifest["durationSec"]), 0.001)
        mono = samples.astype(np.float32).mean(axis=1) / 32768
        self.assertEqual(manifest["audio"]["sync"], make_sync(mono))
        report = json.loads((self.root / "mp3_debug" / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(report["audio"], "mp3")
        self.assertEqual(report["audioBytes"], len(audio))
        self.assertEqual(report["syncStartSec"], manifest["audio"]["sync"]["startSec"])
        self.assertTrue(all(start >= 0 for start in report["sectionStarts"]))

    def test_wav_pack_round_trip(self):
        packet = self.wav_packet
        self.assertEqual(audio_entry(self.wav_output), "audio.wav")
        self.assertEqual(packet["manifest"]["formatVersion"], 1)
        self.assertNotIn("audio", packet["manifest"])
        self.assertEqual(packet["audio"], self.wav)
        self.assertEqual(packet["manifest"]["songId"], hashlib.sha1(self.wav).hexdigest()[:16])
        info = sf.info(BytesIO(packet["audio"]))
        self.assertEqual((info.format, info.subtype, info.samplerate, info.channels),
                         ("WAV", "PCM_16", 44100, 2))

    def test_manifest_category(self):
        args = (self.wav, "测试曲", "合成", 60, 120, 0.5, "20261220", self.wav_packet["charts"])
        name = "名" * 20
        self.assertEqual(make_manifest(*args, category=f"  {name}  ")["category"], name)
        for category in ("  ", " all ", "名" * 21, 1):
            with self.subTest(category=category), self.assertRaisesRegex(ValueError, "--category"):
                make_manifest(*args, category=category)

    def test_visible_notes_do_not_overlap(self):
        for d in DIFFICULTIES:
            chart = self.charts[d]
            notes = chart["notes"]
            paths = [path_samples(note) for note in notes]
            for i, a in enumerate(notes):
                until = round(a.get("end", a["t"]) * 1000) + 150
                for j in range(i + 1, len(notes)):
                    b = notes[j]
                    if round(b["t"] * 1000) - chart["approachMs"] > until:
                        break
                    with self.subTest(difficulty=d, pair=(a["id"], b["id"])):
                        p, q = (a["x"], a["y"]), (b["x"], b["y"])
                        self.assertGreaterEqual(math.dist(p, q), 170)
                        for center, path in ((p, paths[j]), (q, paths[i])):
                            for point in path:
                                self.assertGreaterEqual(math.dist(center, point), 120)


class ValidationTests(unittest.TestCase):
    def test_all_thirteen_rules(self):
        valid = {
            "formatVersion": 1, "difficulty": "normal", "level": 5, "approachMs": 900,
            "notes": [
                {"id": 1, "type": "hold", "t": 1.0, "x": 400, "y": 400, "dir": 0,
                 "group": 1, "label": 1, "end": 2.0, "ticks": [1.35, 1.5],
                 "path": [[400, 400], [500, 400]]},
                {"id": 2, "type": "tap", "t": 2.15, "x": 700, "y": 210, "dir": 180,
                 "group": 1, "label": 2},
            ],
        }
        self.assertEqual(validate_chart(valid), [])
        cases = [
            (1, None, "formatVersion", 2), (1, None, "difficulty", "unknown"),
            (1, None, "level", True), (2, None, "approachMs", 499),
            (3, None, "notes", []), (3, 1, "id", 3), (3, 0, "t", 2.5),
            (4, 0, "t", 0.999), (4, 0, "t", 1.0001), (5, 1, "t", 1.119),
            (6, 1, "x", 1071), (6, 1, "y", 210.5),
            (7, 1, "dir", 270), (7, 1, "dir", 360),
            (8, 1, "group", 3), (8, 1, "label", 1),
            (9, 1, "end", 3), (9, 1, "ticks", []), (9, 1, "path", []),
            (10, 0, "end", 1.299), (10, 0, "ticks", []), (10, 0, "ticks", [1.5, 1.649]),
            (10, 0, "ticks", [2]), (10, 0, "path", [[400, 400], [401, 401]]),
            (10, 0, "path", [[401, 400], [550, 400]]),
            (10, 0, "path", [[400, 400], [600, 800]]),
            (11, 1, "t", 2.149), (12, 0, "path", [[400, 400], [490, 400]]),
            (12, 0, "type", "slide"), (13, 0, "type", "unknown"),
        ]
        for rule, index, key, value in cases:
            with self.subTest(rule=rule, key=key, value=value):
                chart = copy.deepcopy(valid)
                obj = chart if index is None else chart["notes"][index]
                obj[key] = value
                errors = validate_chart(chart)
                self.assertTrue(any(e.startswith(f"规则{rule}：") for e in errors), errors)
