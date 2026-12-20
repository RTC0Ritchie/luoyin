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
    first_beat: float  # 修正后恒定网格的相位，分段模式下可与 beats[0] 不同
    beats: np.ndarray
    mode: str
    downbeat: int  # beats 中第一个小节首拍的下标
    onset: np.ndarray
    fine: np.ndarray
    reliable_windows: int
    total_windows: int
    residual_median_ms: float | None
    residual_p90_ms: float | None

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
    # 441 点对称窗的 same 卷积以采样点为窗心。每毫秒独立取整，避免累计误差。
    centers = np.rint(np.arange(math.ceil(len(mono) * 1000 / SAMPLE_RATE))
                      * SAMPLE_RATE / 1000).astype(int)
    np.clip(centers, 0, len(mono) - 1, out=centers)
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


def _peak_position(values, peak):
    """用峰顶和两侧半高处的采样点做抛物线插值，兼顾变速时展宽的峰。"""
    if peak == 0 or peak == len(values) - 1:
        return peak
    height = values[peak]
    left, right = peak - 1, peak + 1
    while left > 0 and values[left] > height / 2:
        left -= 1
    while right < len(values) - 1 and values[right] > height / 2:
        right += 1
    # 两侧采样点到峰顶的距离不一定相等。
    u, v = peak - left, right - peak
    rise = (height - values[left]) / u
    fall = (height - values[right]) / v
    if rise + fall == 0:
        return peak
    return peak + (v * rise - u * fall) / (2 * (rise + fall))


def _fine_peak(fine, phase, period, radius):
    """相位相对片段起点，返回峰的偏移（秒）、显著度及是否位于搜索范围内部。"""
    size = round(period * 1000)
    offsets = np.arange(size) - size // 2
    beats = np.arange(phase % period - period, len(fine) / 1000 + period, period)
    folded = _fold(fine, 1000, beats, offsets / 1000)
    smoothed = np.convolve(np.pad(folded, 2, mode="wrap"), np.ones(5) / 5, mode="valid")
    radius = int(radius * 1000)
    search = smoothed[size // 2 - radius:size // 2 + radius + 1]
    peak = int(search.argmax())
    if search[peak] == 0:
        return 0.0, 0.0, False
    shift = (_peak_position(search, peak) - radius) / 1000
    return shift, search[peak] / smoothed.mean(), 0 < peak < len(search) - 1


def _phase(onset, fine, duration, period):
    base = np.arange(0, duration, period)
    phases = np.arange(0, period, 0.001)
    coarse = phases[_fold(onset, SAMPLE_RATE / HOP, base, phases).argmax()]
    shift, _, _ = _fine_peak(fine, coarse, period, period / 4)
    return float((coarse + shift) % period)


def _measure_windows(fine, duration, phase, period):
    # 相邻两组拍点的中点为分界。先切片，确保每个窗心只参与一次测量。
    grid = np.arange(phase, duration, period)
    edges = np.r_[0, grid[16::16] - period / 2, duration]
    indices = np.ceil(edges * 1000).astype(int)
    centers, shifts = [], []
    delta = 0.0
    radius = min(period / 4, 0.060)
    for i, (start, stop) in enumerate(zip(indices, indices[1:])):
        # 以上个可靠窗口为中心，端点上的峰不能用于累计偏移或拟合。
        shift, rho, interior = _fine_peak(fine[start:stop], phase + delta - start / 1000,
                                          period, radius)
        if rho >= 2.0 and interior:
            delta += shift
            centers.append((edges[i] + edges[i + 1]) / 2)
            shifts.append(delta)
    return np.asarray(centers), np.asarray(shifts), len(edges) - 1


def _correct_grid(phase, period, centers, shifts):
    if len(centers) < 4:
        return phase, period, shifts
    i, j = np.triu_indices(len(centers), 1)
    slope = np.median((shifts[j] - shifts[i]) / (centers[j] - centers[i]))
    intercept = np.median(shifts - slope * centers)
    residuals = shifts - (intercept + slope * centers)
    period = float(period * (1 + slope))
    phase = float((phase * (1 + slope) + intercept) % period)
    return phase, period, residuals


def track_beats(mono) -> Rhythm:
    duration = len(mono) / SAMPLE_RATE
    if duration <= 2:
        raise ValueError("音频太短，首尾各需留出 1 秒")
    onset = librosa.onset.onset_strength(y=mono, sr=SAMPLE_RATE, hop_length=HOP).astype(float)
    if not onset.any():
        raise ValueError("音频中没有检测到起音")
    period = 60 / _tempo(onset)
    fine, low = _fine_onsets(mono)
    phase = _phase(onset, fine, duration, period)
    centers, shifts, total = _measure_windows(fine, duration, phase, period)
    phase, period, residuals = _correct_grid(phase, period, centers, shifts)
    median_ms = p90_ms = None
    if len(residuals):
        median_ms, p90_ms = np.percentile(abs(residuals) * 1000, [50, 90])
    if len(centers) < 4 or (median_ms <= 8 and p90_ms <= 20):
        mode = "constant"
        beats = np.arange(phase, duration, period)
    else:
        mode = "piecewise"
        # 首尾多取足够的拍点，插值后再按实际时刻裁剪。
        extra = math.ceil(max(abs(residuals)) / period)
        count = math.ceil((duration - phase) / period)
        base = phase + np.arange(-extra, count + extra) * period
        beats = base + np.interp(base, centers, residuals)
        beats = beats[(beats >= 0) & (beats < duration)]
    bass = np.interp(beats * 1000, np.arange(len(low)), low)
    downbeat = int(np.argmax([bass[i::4].sum() for i in range(4)]))
    return Rhythm(60 / period, phase, beats, mode, downbeat, onset, fine,
                  len(centers), total, median_ms, p90_ms)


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
