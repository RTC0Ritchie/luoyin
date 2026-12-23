"""落音歌曲包的二进制读写。"""

import hashlib
import json
from pathlib import Path
import struct

from . import DIFFICULTIES, SAMPLE_RATE

_PREFIX = struct.Struct("<8sII")
_MAGIC = b"LUOYINPK"
_CHART_NAMES = tuple(f"chart_{d}.json" for d in DIFFICULTIES)


def normalize_category(category):
    if not isinstance(category, str):
        raise ValueError("--category 必须为字符串")
    category = category.strip()
    if not 1 <= len(category) <= 20 or category == "all":
        raise ValueError("--category 去掉首尾空白后须为 1 到 20 个字符，且不能为 all")
    return category


def _audio_name(manifest):
    version = manifest.get("formatVersion")
    if version == 1:
        return "audio.wav"
    if version == 2:
        return "audio.mp3"
    raise ValueError("歌曲包清单版本不正确")


def json_bytes(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def make_manifest(audio, title, artist, duration, bpm, first_beat, seed, charts, *,
                  sync=None, category=None):
    audio_info = {}
    if sync is not None:
        audio_info["audio"] = {"entry": "audio.mp3", "codec": "mp3", "sync": sync}
    manifest = {
        "format": "luoyin-pack",
        "formatVersion": 2 if sync is not None else 1,
        "songId": hashlib.sha1(audio).hexdigest()[:16],
        "title": title,
        "artist": artist,
        "durationSec": round(duration, 3),
        "bpm": bpm,
        "firstBeatSec": round(first_beat, 3),
        "sampleRate": SAMPLE_RATE,
        "channels": 2,
        **audio_info,
        "generator": {"name": "luoyin-chartgen", "version": "1.0.0", "seed": seed},
        "charts": {
            d: {
                "entry": f"chart_{d}.json",
                "level": charts[d]["level"],
                "noteCount": len(charts[d]["notes"]),
            }
            for d in DIFFICULTIES
        },
    }
    if category is not None:
        manifest["category"] = normalize_category(category)
    return manifest


def write_pack(path, manifest, audio, charts):
    names = ("manifest.json", _audio_name(manifest), *_CHART_NAMES)
    data = (json_bytes(manifest), audio, *(json_bytes(charts[d]) for d in DIFFICULTIES))
    entries = []
    offset = 0
    for name, block in zip(names, data):
        entries.append({"name": name, "offset": offset, "length": len(block)})
        offset += len(block)
    header = json_bytes({"entries": entries})
    with Path(path).open("wb") as stream:
        stream.write(_PREFIX.pack(_MAGIC, 1, len(header)))
        stream.write(header)
        stream.writelines(data)


def read_pack(path):
    """读回与浏览器 parsePack 相同的 manifest、audio、charts 结构。"""
    with Path(path).open("rb") as stream:
        prefix = stream.read(_PREFIX.size)
        if len(prefix) != _PREFIX.size:
            raise ValueError("歌曲包文件头不完整")
        magic, version, size = _PREFIX.unpack(prefix)
        if magic != _MAGIC or version != 1:
            raise ValueError("歌曲包标识或版本不正确")
        header = json.loads(stream.read(size).decode("utf-8"))
        entries = header.get("entries") if isinstance(header, dict) else None
        if not isinstance(entries, list) or len(entries) != 2 + len(_CHART_NAMES):
            raise ValueError("歌曲包条目数量不正确")
        offset = 0

        def read_entry(entry, name):
            nonlocal offset
            if not isinstance(entry, dict) or entry.get("name") != name or entry.get("offset") != offset:
                raise ValueError(f"歌曲包条目 {name} 的名称或位置不正确")
            length = entry.get("length")
            if type(length) is not int or length <= 0:
                raise ValueError(f"歌曲包条目 {name} 的长度不正确")
            block = stream.read(length)
            if len(block) != length:
                raise ValueError(f"歌曲包条目 {name} 不完整")
            offset += length
            return block

        manifest = json.loads(read_entry(entries[0], "manifest.json").decode("utf-8"))
        audio = read_entry(entries[1], _audio_name(manifest))
        charts = {
            d: json.loads(read_entry(entry, name).decode("utf-8"))
            for d, entry, name in zip(DIFFICULTIES, entries[2:], _CHART_NAMES)
        }
        if stream.read(1):
            raise ValueError("歌曲包末尾存在多余数据")
    return {"manifest": manifest, "audio": audio, "charts": charts}
