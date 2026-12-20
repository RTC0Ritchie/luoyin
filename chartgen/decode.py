"""以歌曲包音频解码后的 PCM 采样为唯一的分析时间基准。"""

from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf

from . import SAMPLE_RATE


def _ffmpeg(source, target, *options):
    command = [
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(source),
        "-map", "0:a:0", "-map_metadata", "-1", "-fflags", "+bitexact",
        "-flags:a", "+bitexact", "-ar", str(SAMPLE_RATE), "-ac", "2",
        *options, str(target),
    ]
    try:
        result = subprocess.run(command, capture_output=True)
    except FileNotFoundError as exc:
        raise ValueError("找不到音频工具 ffmpeg") from exc
    if result.returncode:
        action = "编码" if target.suffix == ".mp3" else "解码"
        raise ValueError(f"音频{action}失败，" + result.stderr.decode(errors="replace").strip())


def decode(source, *, audio="wav", audio_quality=4) -> tuple[bytes, np.ndarray]:
    if audio not in ("mp3", "wav"):
        raise ValueError("--audio 必须为 mp3 或 wav")
    if type(audio_quality) is not int or not 0 <= audio_quality <= 9:
        raise ValueError("--audio-quality 必须为 0 到 9 的整数")
    source = Path(source).resolve()
    if not source.is_file():
        raise ValueError(f"找不到输入音频 {source}")
    cache = Path(__file__).resolve().parents[1] / ".cache"
    cache.mkdir(exist_ok=True)
    # 使用可寻址的文件，使 ffmpeg 在结束时回填 RIFF 和 data 长度。
    with TemporaryDirectory(dir=cache) as tmp:
        wav = Path(tmp) / "audio.wav"
        entry = Path(tmp) / f"audio.{audio}"
        if audio == "mp3":
            _ffmpeg(source, entry, "-c:a", "libmp3lame", "-q:a", str(audio_quality),
                    "-id3v2_version", "0", "-write_xing", "0")
            source = entry
        _ffmpeg(source, wav, "-c:a", "pcm_s16le")
        samples, rate = sf.read(wav, dtype="float32", always_2d=True)
        audio_bytes = entry.read_bytes()
    if rate != SAMPLE_RATE or samples.shape[1] != 2 or not len(samples):
        raise ValueError("解码后没有有效的双声道音频")
    return audio_bytes, samples.mean(axis=1)
