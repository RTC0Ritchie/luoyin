"""节拍、十六分格点显著度和小节强度。"""

from dataclasses import dataclass
import math

import librosa
import numpy as np
from scipy import signal, stats

from . import SAMPLE_RATE

HOP = 256
TEMPO_SCALES = (0.5, 1, 2)
BEAT_MODES = ("grid", "tracked")


@dataclass
class Rhythm:
    bpm: float
    first_beat: float  # 网格模式为修正后的相位，跟随模式为 beats[0]
    beats: np.ndarray
    mode: str
    downbeat: int  # beats 中第一个小节首拍的下标
    onset: np.ndarray
    fine: np.ndarray
    reliable_windows: int
    total_windows: int
    residual_median_ms: float | None
    residual_p90_ms: float | None
    half_beat_ratio: float | None = None
    beat_shift: float | None = None

    @property
    def period(self):
        return 60 / self.bpm


@dataclass
class Grid:
    # 从小节边界开始，首尾不完整小节补齐；times 额外包括末小节的右边界。
    times: np.ndarray
    salience: np.ndarray
    intensity: np.ndarray  # 每小节 -1 静音，0 低，1 中，2 高


def validate_beat_options(tempo_scale, beat_shift, beat_mode):
    if tempo_scale not in TEMPO_SCALES:
        raise ValueError("--tempo-scale 必须为 0.5、1 或 2")
    if beat_shift is not None and not -1 < beat_shift < 1:
        raise ValueError("--beat-shift 必须大于 -1 且小于 1")
    if beat_mode not in BEAT_MODES:
        raise ValueError("--beat-mode 必须为 grid 或 tracked")
    if beat_mode == "tracked" and beat_shift is not None:
        raise ValueError("--beat-mode tracked 不能与 --beat-shift 同时使用")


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


def _smooth_fold(fine, phase, period):
    """将相位放在中间一格，按一拍折叠并做环形平滑。"""
    size = round(period * 1000)
    offsets = np.arange(size) - size // 2
    beats = np.arange(phase % period - period, len(fine) / 1000 + period, period)
    folded = _fold(fine, 1000, beats, offsets / 1000)
    return np.convolve(np.pad(folded, 2, mode="wrap"), np.ones(5) / 5, mode="valid")


def _fine_peak(smoothed, radius):
    """返回峰相对中心的偏移（秒）、显著度及是否位于搜索范围内部。"""
    size = len(smoothed)
    radius = int(radius * 1000)
    search = smoothed[size // 2 - radius:size // 2 + radius + 1]
    peak = int(search.argmax())
    if search[peak] == 0:
        return 0.0, 0.0, False
    shift = (_peak_position(search, peak) - radius) / 1000
    return shift, search[peak] / smoothed.mean(), 0 < peak < len(search) - 1


def _half_beat(smoothed, phase, period, beat_shift=None, *, origin=0.0):
    """origin 是折叠曲线第 0 格的时刻。即使指定了偏移，也测量原相位的峰值比。"""
    times = origin + np.arange(len(smoothed)) / 1000
    # 环上的最短距离在原相位为 0，在反拍为 P/2，两处的窗口均可跨过首尾。
    distance = abs((times - phase + period / 2) % period - period / 2)
    radius = 0.025 + 1e-12  # 包含恰好相距 25 ms 的格点
    a = smoothed[distance <= radius].max()
    opposite = np.flatnonzero(distance >= period / 2 - radius)
    peak = opposite[smoothed[opposite].argmax()]
    b = smoothed[peak]
    ratio = float(b / a) if a > 0 else 0.0
    if beat_shift is not None:
        return float((phase + beat_shift * period) % period), ratio, beat_shift
    if b > 0 and b >= 1.25 * a:
        return float(times[peak] % period), ratio, 0.5
    return phase, ratio, 0.0


def _phase(onset, fine, duration, period, beat_shift):
    base = np.arange(0, duration, period)
    phases = np.arange(0, period, 0.001)
    coarse = phases[_fold(onset, SAMPLE_RATE / HOP, base, phases).argmax()]
    smoothed = _smooth_fold(fine, coarse, period)
    shift, _, _ = _fine_peak(smoothed, period / 4)
    phase = float((coarse + shift) % period)
    return _half_beat(smoothed, phase, period, beat_shift,
                      origin=coarse - (len(smoothed) // 2) / 1000)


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
        smoothed = _smooth_fold(fine[start:stop], phase + delta - start / 1000, period)
        shift, rho, interior = _fine_peak(smoothed, radius)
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


def _local_offsets(beats, fine):
    """T3 一遍，返回可靠拍的下标和对应的偏移（秒）。"""
    indices = np.arange(len(beats))
    positions = beats[:, None] * 1000 + np.arange(-150, 151)
    values = np.interp(positions, np.arange(len(fine)), fine, left=0, right=0)
    # 每列为同一偏移，前缀和相减得到 [i-8, i+8] 内所有拍的总和。
    prefix = np.pad(values.cumsum(axis=0), ((1, 0), (0, 0)))
    sums = prefix[np.minimum(indices + 9, len(beats))] - prefix[np.maximum(indices - 8, 0)]
    smoothed = signal.convolve(sums, np.ones((1, 5)) / 5, mode="same", method="direct")
    search = smoothed[:, 90:211]  # -60 到 +60 ms
    peaks = search.argmax(axis=1)
    reliable = np.flatnonzero((peaks > 0) & (peaks < 120)
                              & (search[indices, peaks] >= 2 * smoothed.mean(axis=1)))
    return reliable, (peaks[reliable] - 60) / 1000


def _clean_tracked_beats(beats, period, duration):
    """T5：按全局拍长去重、等分过长的间隔，最后裁剪到歌曲范围。"""
    kept = []
    for t in sorted(beats):
        if not kept or t - kept[-1] >= 0.6 * period:
            kept.append(t)

    filled = kept[:1]
    for start, end in zip(kept, kept[1:]):
        gap = end - start
        if gap >= 1.6 * period:
            count = round(gap / period)
            filled.extend(start + gap * i / count for i in range(1, count))
        filled.append(end)
    times = np.asarray(filled)
    return times[(times >= 0) & (times < duration)]


def _tracked_beats(onset, fine, duration, global_bpm):
    # T1、T2：用缩放后的全局速度约束逐帧速度，再找粗拍点。
    prior = stats.uniform(global_bpm / 1.3, global_bpm * 1.3 - global_bpm / 1.3)
    tempo = librosa.feature.tempo(onset_envelope=onset, sr=SAMPLE_RATE, hop_length=HOP,
                                  aggregate=None, ac_size=8.0, prior=prior)
    tempo = signal.medfilt(tempo, kernel_size=2 * (2 * SAMPLE_RATE // HOP) + 1)
    _, frames = librosa.beat.beat_track(onset_envelope=onset, sr=SAMPLE_RATE, hop_length=HOP,
                                        bpm=tempo, tightness=100, trim=False)
    if len(frames) < 16:
        raise ValueError("跟随模式检测到的粗拍点不足 16 个")
    beats = frames * HOP / SAMPLE_RATE

    # T3：每一遍都用当前全部拍点重新对齐，只统计第二遍的可靠拍。
    reliable_count = 0
    for iteration in range(2):
        reliable, offsets = _local_offsets(beats, fine)
        if iteration == 1:
            reliable_count = len(reliable)
        if len(reliable) < 4:
            break
        beats += np.interp(np.arange(len(beats)), reliable, offsets)

    # T4：在拍点附近吸附到足够突出的精细起音峰。
    curve = np.convolve(fine, np.ones(5) / 5, mode="same")
    for i, k in enumerate(np.rint(beats * 1000).astype(int)):
        if k - 20 < 0 or k + 20 >= len(curve):
            continue
        window = curve[k - 20:k + 21]
        peak = int(window.argmax())
        if 0 < peak < 40 and window[peak] >= np.percentile(curve[max(0, k - 4000):k + 4000], 97):
            beats[i] = (k - 20 + peak) / 1000

    return _clean_tracked_beats(beats, 60 / global_bpm, duration), reliable_count


def _downbeat(beats, low):
    bass = np.interp(beats * 1000, np.arange(len(low)), low)
    return int(np.argmax([bass[i::4].sum() for i in range(4)]))


def track_beats(mono, *, tempo_scale=1, beat_shift=None, beat_mode="grid") -> Rhythm:
    validate_beat_options(tempo_scale, beat_shift, beat_mode)
    duration = len(mono) / SAMPLE_RATE
    if duration <= 2:
        raise ValueError("音频太短，首尾各需留出 1 秒")
    onset = librosa.onset.onset_strength(y=mono, sr=SAMPLE_RATE, hop_length=HOP).astype(float)
    if not onset.any():
        raise ValueError("音频中没有检测到起音")
    fine, low = _fine_onsets(mono)
    global_bpm = _tempo(onset) * tempo_scale
    if beat_mode == "tracked":
        beats, reliable = _tracked_beats(onset, fine, duration, global_bpm)
        bpm = float(60 / np.median(np.diff(beats)))
        return Rhythm(bpm, float(beats[0]), beats, "tracked", _downbeat(beats, low),
                      onset, fine, reliable, len(beats), None, None)

    period = 60 / global_bpm
    phase, ratio, applied_shift = _phase(onset, fine, duration, period, beat_shift)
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
    return Rhythm(60 / period, phase, beats, mode, _downbeat(beats, low), onset, fine,
                  len(centers), total, median_ms, p90_ms, ratio, applied_shift)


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
