"""以歌曲包中的 PCM 采样为唯一的分析时间基准。"""

from io import BytesIO
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf

from . import SAMPLE_RATE


def decode(source) -> tuple[bytes, np.ndarray]:
    source = Path(source).resolve()
    if not source.is_file():
        raise ValueError(f"找不到输入音频 {source}")
    cache = Path(__file__).resolve().parents[1] / ".cache"
    cache.mkdir(exist_ok=True)
    # 使用可寻址的文件，使 ffmpeg 在结束时回填 RIFF 和 data 长度。
    with TemporaryDirectory(dir=cache) as tmp:
        path = Path(tmp) / "audio.wav"
        command = [
            "ffmpeg", "-nostdin", "-v", "error", "-i", str(source),
            "-map", "0:a:0", "-map_metadata", "-1", "-fflags", "+bitexact",
            "-flags:a", "+bitexact", "-ar", str(SAMPLE_RATE), "-ac", "2",
            "-c:a", "pcm_s16le", str(path),
        ]
        try:
            result = subprocess.run(command, capture_output=True)
        except FileNotFoundError as exc:
            raise ValueError("找不到解码工具 ffmpeg") from exc
        if result.returncode:
            raise ValueError("音频解码失败，" + result.stderr.decode(errors="replace").strip())
        wav = path.read_bytes()
    samples, rate = sf.read(BytesIO(wav), dtype="float32", always_2d=True)
    if rate != SAMPLE_RATE or samples.shape[1] != 2 or not len(samples):
        raise ValueError("解码后没有有效的双声道音频")
    return wav, samples.mean(axis=1)
