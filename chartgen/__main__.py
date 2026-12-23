"""python -m chartgen 的命令行入口及调试输出。"""

import argparse
import math
from pathlib import Path
import sys

import numpy as np
from scipy import signal
import soundfile as sf

from . import APPROACH_MS, DIFFICULTIES, SAMPLE_RATE
from .beats import BEAT_MODES, TEMPO_SCALES, build_grid, track_beats, validate_beat_options
from .decode import decode
from .layout import layout
from .pack import json_bytes, make_manifest, normalize_category, write_pack
from .sections import bar_features, section_bounds, section_length, section_phase
from .select import select_notes
from .sync import make_sync
from .validate import validate_chart


def _density(notes):
    return len(notes) / (notes[-1]["t"] - notes[0]["t"])


def _statistics(notes, heads, peaks):
    times = np.array([round(n["t"] * 1000) for n in notes])
    index = np.searchsorted(peaks, times)
    before = peaks[np.maximum(0, index - 1)]
    after = peaks[np.minimum(index, len(peaks) - 1)]
    errors = np.minimum(abs(times - before), abs(after - times))
    return {
        "noteCount": len(notes),
        "groups": notes[-1]["group"],
        "maxLabel": max(n["label"] for n in notes),
        "tap": sum(n["type"] == "tap" for n in notes),
        "hold": sum(n["type"] == "hold" for n in notes),
        "slide": sum(n["type"] == "slide" for n in notes),
        "density": _density(notes),
        "odd16Ratio": sum(h.slot % 2 for h in heads) / len(notes),
        "medianOnsetErrorMs": float(np.median(errors)),
        "p90OnsetErrorMs": float(np.percentile(errors, 90)),
    }


def _debug(directory, mono, rhythm, charts, heads, details):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    peaks, _ = signal.find_peaks(rhythm.fine)
    report = {
        "bpm": round(rhythm.bpm, 2),
        "firstBeatSec": round(rhythm.first_beat, 3),
        "beatMode": rhythm.mode,
        "halfBeatRatio": (round(rhythm.half_beat_ratio, 3)
                          if rhythm.half_beat_ratio is not None else None),
        "beatShift": rhythm.beat_shift,
        **details,
        "reliableWindows": rhythm.reliable_windows,
        "totalWindows": rhythm.total_windows,
        "residualMedianMs": rhythm.residual_median_ms,
        "residualP90Ms": rhythm.residual_p90_ms,
        "charts": {
            d: _statistics(charts[d]["notes"], heads[d], peaks) for d in DIFFICULTIES
        },
    }
    (directory / "report.json").write_bytes(json_bytes(report))
    np.savetxt(directory / "beats.csv", rhythm.beats, fmt="%.6f", header="timeSec", comments="")
    rate = 22050
    gain = 10 ** (-6 / 20)
    music = signal.resample_poly(mono, 1, 2) * gain
    click = (1 - gain) * np.sin(2 * np.pi * 1500 * np.arange(round(rate * 0.020)) / rate)
    for d in DIFFICULTIES:
        mix = music.copy()
        for note in charts[d]["notes"]:
            start = round(note["t"] * rate)
            mix[start:start + len(click)] += click
        sf.write(directory / f"click_{d}.wav", mix, rate, subtype="PCM_16")


def generate(source, title, artist, out, seed="20261220", debug_dir=None, *,
             section_bars=None, section_start=None, audio="mp3", audio_quality=4,
             category=None, tempo_scale=1, beat_shift=None, beat_mode="grid"):
    if section_bars is not None and (type(section_bars) is not int or not 1 <= section_bars <= 64):
        raise ValueError("--section-bars 必须为 1 到 64 的整数")
    if section_start is not None and (not math.isfinite(section_start) or section_start < 0):
        raise ValueError("--section-start 必须为非负实数")
    if Path(source).resolve() == Path(out).resolve():
        raise ValueError("歌曲包路径不能与输入音频相同")
    audio_bytes, mono = decode(source, audio=audio, audio_quality=audio_quality)
    rhythm = track_beats(mono, tempo_scale=tempo_scale, beat_shift=beat_shift, beat_mode=beat_mode)
    grid = build_grid(mono, rhythm)
    bars = grid.times[::16]
    active = np.flatnonzero(grid.intensity >= 0)
    first, last = int(active[0]), int(active[-1]) + 1
    if section_bars is None:
        section_bars = section_length(rhythm.bpm)
    if section_start is None:
        phase = section_phase(bar_features(mono, bars), first, last, section_bars)
    else:
        # 相邻小节线的中点归左边，恰好等距时取较小下标。
        midpoints = (bars[:-1] + bars[1:]) / 2
        phase = int(np.searchsorted(midpoints, section_start, side="left")) % section_bars
    bounds = section_bounds(first, last, section_bars, phase)

    charts, heads = {}, {}
    for d in DIFFICULTIES:
        heads[d] = select_notes(mono, grid, rhythm.period, d, bounds)
        notes = layout(heads[d], d, seed)
        charts[d] = {
            "formatVersion": 1,
            "difficulty": d,
            "level": round(min(10, max(1, _density(notes) * 3))),
            "approachMs": APPROACH_MS[d],
            "notes": notes,
        }
        errors = validate_chart(charts[d])
        if errors:
            raise ValueError(f"{d} 谱面自检失败，" + "；".join(errors))
    sync = make_sync(mono) if audio == "mp3" else None
    manifest = make_manifest(audio_bytes, title, artist, len(mono) / SAMPLE_RATE,
                             round(rhythm.bpm, 2), rhythm.first_beat, seed, charts,
                             sync=sync, category=category)
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    write_pack(out, manifest, audio_bytes, charts)
    if debug_dir is not None:
        details = {
            "category": manifest.get("category"),
            "tempoScale": tempo_scale,
            "audio": audio,
            "audioBytes": len(audio_bytes),
            "sectionBars": section_bars,
            "sectionPhase": phase,
            "sectionStarts": [round(max(0.0, float(bars[i])), 3) for i in bounds[:-1]],
        }
        if sync is not None:
            details["syncStartSec"] = sync["startSec"]
        _debug(debug_dir, mono, rhythm, charts, heads, details)
    return manifest, charts, rhythm.mode


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, f"命令行参数错误，请检查输入音频、歌名、作者和输出路径。{message}\n")


def main():
    parser = _Parser(prog="python -m chartgen", description="生成落音歌曲包", allow_abbrev=False)
    parser.add_argument("source", metavar="INPUT_AUDIO")
    parser.add_argument("--title", required=True, metavar="歌名")
    parser.add_argument("--artist", required=True, metavar="作者")
    parser.add_argument("--out", required=True, metavar="输出.luoyin")
    parser.add_argument("--seed", default="20261220")
    parser.add_argument("--debug-dir", metavar="目录")
    parser.add_argument("--section-bars", type=int, metavar="小节数")
    parser.add_argument("--section-start", type=float, metavar="秒")
    parser.add_argument("--audio", choices=("mp3", "wav"), default="mp3")
    parser.add_argument("--audio-quality", type=int, choices=range(10), default=4, metavar="N")
    parser.add_argument("--category", metavar="分类")
    parser.add_argument("--tempo-scale", type=float, choices=TEMPO_SCALES, default=1)
    parser.add_argument("--beat-shift", type=float, metavar="拍数")
    parser.add_argument("--beat-mode", choices=BEAT_MODES, default="grid")
    args = parser.parse_args()
    try:
        if args.category is not None:
            args.category = normalize_category(args.category)
        validate_beat_options(args.tempo_scale, args.beat_shift, args.beat_mode)
    except ValueError as exc:
        parser.error(str(exc))
    try:
        manifest, charts, mode = generate(**vars(args))
    except Exception as exc:
        print(f"歌曲包生成失败，{exc}", file=sys.stderr)
        return 1
    summary = {
        "out": args.out,
        "bpm": manifest["bpm"],
        "firstBeatSec": manifest["firstBeatSec"],
        "beatMode": mode,
        "notes": {d: len(charts[d]["notes"]) for d in DIFFICULTIES},
    }
    print(json_bytes(summary).decode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
