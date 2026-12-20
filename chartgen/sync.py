"""版本 2 歌曲包的音频对齐参考。"""

import base64

import numpy as np

from . import SAMPLE_RATE

_COUNT = 4096
_STRIDE = 8


def make_sync(mono) -> dict:
    # 用采样下标比较候选的右边界，刚好放得下的窗口也要参与。
    length = _COUNT * _STRIDE
    limit = min(len(mono) - SAMPLE_RATE, 90 * SAMPLE_RATE)
    starts = range(5 * SAMPLE_RATE, limit - length + 1, SAMPLE_RATE // 2)
    best_score = -1.0
    for start in starts or (0,):
        samples = mono[start:start + length]
        if len(samples) < length:
            samples = np.pad(samples, (0, length - len(samples)))
        ref = samples.reshape(_COUNT, _STRIDE).mean(axis=1)
        score = np.sum(np.diff(ref) ** 2, dtype=np.float64)
        if score > best_score:
            best_score, best_start, best_ref = score, start, ref

    peak = np.max(np.abs(best_ref))
    if peak:
        best_ref *= 32767 / peak
    data = np.rint(best_ref).astype("<i2").tobytes()
    return {
        "rate": SAMPLE_RATE / _STRIDE,
        "startSec": best_start / SAMPLE_RATE,
        "count": _COUNT,
        "data": base64.b64encode(data).decode("ascii"),
    }
