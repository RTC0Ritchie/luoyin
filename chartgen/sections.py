"""按小节的音色变化确定乐段，并在各段内重新编号。"""

from bisect import bisect_left
import math

import librosa
import numpy as np

from . import SAMPLE_RATE


def section_length(bpm: float) -> int:
    bar_seconds = 240 / bpm
    return min((4, 8, 16), key=lambda s: abs(math.log(s * bar_seconds / 18)))


def bar_features(mono, bars) -> np.ndarray:
    hop = 512
    mel = librosa.feature.melspectrogram(
        y=np.asarray(mono, dtype=np.float32), sr=SAMPLE_RATE, n_fft=2048,
        hop_length=hop, n_mels=12, fmax=11000,
    )
    db = librosa.power_to_db(mel + 1e-10)
    frames = np.rint(np.asarray(bars) * SAMPLE_RATE / hop).clip(0, db.shape[1]).astype(int)
    features = np.full((len(bars) - 1, 12), -100.0)
    for i, (start, stop) in enumerate(zip(frames, frames[1:])):
        if start < stop:
            features[i] = db[:, start:stop].mean(axis=1)
    return features


def section_phase(M, first: int, last: int, S: int) -> int:
    if last - first <= 1:
        return first % S
    features = np.asarray(M[first:last], dtype=float)
    changes = np.zeros(len(features) + 1)
    counts = np.zeros_like(changes)
    for w in (1, 2, 4):
        if len(features) < 2 * w:
            continue
        # 相隔 w 个起点的两个窗口恰好在同一条小节线左右。
        windows = np.lib.stride_tricks.sliding_window_view(features, w, axis=0)
        means = windows.mean(axis=-1)
        delta = np.abs(means[w:] - means[:-w]).mean(axis=1)
        changes[w:-w] += np.minimum(delta / (np.median(delta) or 1), 3.0)
        counts[w:-w] += 1

    scores = changes[1:-1] / counts[1:-1]
    phases = np.arange(first + 1, last) % S
    averages = {p: scores[phases == p].mean() for p in range(S) if p in phases}
    best = max(averages.values())
    return min(p for p, score in averages.items() if best - score < 1e-9)


def section_bounds(first: int, last: int, S: int, phase: int) -> list[int]:
    bounds = [first] + [b for b in range(first + 1, last) if b % S == phase] + [last]
    if len(bounds) > 2 and bounds[1] - first < S / 2:
        del bounds[1]
    if len(bounds) > 2 and last - bounds[-2] < S / 2:
        del bounds[-2]
    return bounds


def assign_groups(heads, bounds) -> None:
    """音符头已按格点排序，只在当前难度内拆分过长的乐段。"""
    bars = [head.slot // 16 for head in heads]
    group = 0

    def assign(start, stop):
        nonlocal group
        left = bisect_left(bars, start)
        right = bisect_left(bars, stop)
        if left == right:
            return
        if right - left > 99 and stop - start > 1:
            mid = (start + stop) // 2
            assign(start, mid)
            assign(mid, stop)
            return
        group += 1
        for label, head in enumerate(heads[left:right], 1):
            head.group, head.group_start, head.label = group, start * 16, label

    for start, stop in zip(bounds, bounds[1:]):
        assign(start, stop)
