"""节拍、十六分格点显著度和小节强度。"""

from dataclasses import dataclass
import math

import librosa
import numpy as np
from scipy import signal

from . import SAMPLE_RATE

HOP = 256


@dataclass
class Rhythm:
    bpm: float
    beats: np.ndarray
    mode: str
    downbeat: int  # beats 中第一个小节首拍的下标
    onset: np.ndarray
    fine: np.ndarray

    @property
    def period(self):
        return 60 / self.bpm


@dataclass
class Grid:
    # 从小节边界开始，首尾不完整小节补齐；times 额外包括末小节的右边界。
    times: np.ndarray
    salience: np.ndarray
    intensity: np.ndarray  # 每小节 -1 静音，0 低，1 中，2 高


def mean_energy(mono, start, end):
    a = max(0, round(start * SAMPLE_RATE))
    b = min(len(mono), round(end * SAMPLE_RATE))
    if b <= a:
        return 0.0
    return float(np.square(mono[a:b], dtype=np.float64).mean())


def _tempo(onset):
    acf = signal.correlate(onset, onset, mode="full", method="fft")[len(onset) - 1:]
    bpms = np.arange(7000, 18000) / 100
    lag = 60 * SAMPLE_RATE / (HOP * bpms)
    scores = np.zeros_like(bpms)
    frames = np.arange(len(acf))
    for k in (1, 2, 4, 8, 16):
        scores += np.interp(k * lag, frames, acf, right=0)
    return float(bpms[scores.argmax()])


def _fine_onsets(mono):
    # 1 ms 对应 44.1 个采样，每个窗心独立取整，避免整曲累计误差。
    centers = np.rint(np.arange(math.ceil(len(mono) * 1000 / SAMPLE_RATE))
                      * SAMPLE_RATE / 1000).astype(int)
    window = np.hanning(round(0.010 * SAMPLE_RATE))
    window /= window.sum()
    fine = np.zeros(len(centers))
    for kind, edge in (("lowpass", 200), ("bandpass", (200, 2000)), ("highpass", 2000)):
        sos = signal.butter(2, edge, btype=kind, fs=SAMPLE_RATE, output="sos")
        band = signal.sosfilt(sos, mono)
        energy = np.convolve(np.square(band, out=band), window, mode="same")[centers]
        log_energy = np.log(1e-6 + energy)
        strength = np.maximum(0, np.diff(log_energy, prepend=log_energy[0]))
        if kind == "lowpass":
            low = strength
        fine += strength
    return fine, low


def _fold(curve, rate, beats, offsets):
    """在每个候选偏移上对拍点求和，保留非整数帧位置。"""
    positions = (beats[:, None] + offsets[None, :]) * rate
    return np.interp(positions, np.arange(len(curve)), curve, left=0, right=0).sum(axis=0)


def _phase(onset, fine, duration, period):
    base = np.arange(0, duration, period)
    phases = np.arange(0, period, 0.001)
    coarse = phases[_fold(onset, SAMPLE_RATE / HOP, base, phases).argmax()]
    # 在周期边界两侧也按同一相位折叠。
    offsets = coarse + np.arange(-40, 41) / 1000
    sums = _fold(fine, 1000, np.r_[-period, base, base[-1] + period], offsets)
    peak = int(sums.argmax())
    shift = 0
    if 0 < peak < len(sums) - 1:
        left, center, right = sums[peak - 1:peak + 2]
        if left + right < 2 * center:
            shift = 0.5 * (left - right) / (left - 2 * center + right)
    return float((offsets[peak] + shift / 1000) % period)


def _check_drift(mono, fine, phase, period):
    duration = len(mono) / SAMPLE_RATE
    base = np.arange(phase, duration, period)
    offsets = np.arange(-60, 61) / 1000
    centers, best, energies = [], [], []
    for i in range(0, len(base), 16):
        beats = base[i:i + 16]
        centers.append((beats[0] + beats[-1]) / 2)
        energies.append(mean_energy(mono, beats[0], beats[-1] + period))
        best.append(offsets[_fold(fine, 1000, beats, offsets).argmax()])
    valid = np.asarray(energies) > 0.1 * np.median(energies)
    shifts = np.asarray(best)[valid]
    if not len(shifts) or (np.median(abs(shifts)) <= 0.012 and max(abs(shifts)) <= 0.030):
        return base, "constant"
    extended = np.r_[phase - period, base, base[-1] + period]
    corrected = extended + np.interp(extended, np.asarray(centers)[valid], shifts)
    return corrected[(corrected >= 0) & (corrected < duration)], "piecewise"


def track_beats(mono) -> Rhythm:
    duration = len(mono) / SAMPLE_RATE
    if duration <= 2:
        raise ValueError("音频太短，首尾各需留出 1 秒")
    onset = librosa.onset.onset_strength(y=mono, sr=SAMPLE_RATE, hop_length=HOP).astype(float)
    if not onset.any():
        raise ValueError("音频中没有检测到起音")
    bpm = _tempo(onset)
    period = 60 / bpm
    fine, low = _fine_onsets(mono)
    phase = _phase(onset, fine, duration, period)
    beats, mode = _check_drift(mono, fine, phase, period)
    bass = np.interp(beats * 1000, np.arange(len(low)), low)
    downbeat = int(np.argmax([bass[i::4].sum() for i in range(4)]))
    return Rhythm(bpm, beats, mode, downbeat, onset, fine)


def _salience(onset, times, duration):
    scores = np.zeros(len(times))
    frames = np.arange(len(onset)) * HOP / SAMPLE_RATE
    for i, t in enumerate(times):
        if not 0 <= t < duration:
            continue
        a, b = frames.searchsorted(t - 0.030), frames.searchsorted(t + 0.030, side="right")
        peak = onset[a:b].max(initial=0)
        if peak > 0:
            lo, hi = frames.searchsorted(t - 8), frames.searchsorted(t + 8, side="right")
            norm = np.percentile(onset[lo:hi], 95)
            scores[i] = min(1.0, peak / norm) if norm > 0 else 1.0
    return scores


def build_grid(mono, rhythm) -> Grid:
    duration = len(mono) / SAMPLE_RATE
    first = -((-rhythm.downbeat) % 4)
    count = math.ceil((len(rhythm.beats) - first) / 4)
    indices = np.arange(first, first + 4 * count + 1)
    # 在相邻的实际拍点间四等分，只在两端按标称拍长外推。
    beats = np.interp(indices, np.arange(len(rhythm.beats)), rhythm.beats)
    beats += (np.minimum(indices, 0) + np.maximum(indices - len(rhythm.beats) + 1, 0)) * rhythm.period
    times = np.interp(np.arange(16 * count + 1) / 4, np.arange(len(beats)), beats)
    salience = _salience(rhythm.onset, times[:-1], duration)
    active = salience.reshape(-1, 16).max(axis=1) >= 0.15
    if not active.any():
        raise ValueError("音频中没有非静音小节")
    bounds = times[::16]
    rms = [math.sqrt(mean_energy(mono, a, b)) for a, b in zip(bounds, bounds[1:])]
    smoothed = np.array([np.mean(rms[max(0, i - 2):i + 2]) for i in range(count)])
    low, high = np.percentile(smoothed[active], [30, 70])
    intensity = np.where(smoothed < low, 0, np.where(smoothed > high, 2, 1))
    intensity[~active] = -1
    return Grid(times, salience, intensity)
