"""按组设置随机种子，依次摆放圈心、光球起点及长音符折线。"""

from itertools import groupby
import math
import random

from . import APPROACH_MS
from .validate import valid_direction

_POSITIONS = [(x, y) for x in range(150, 1051, 100) for y in range(230, 741, 85)]


def _samples(path):
    """从起点按弧长每 40 取一点，同时保留折点和终点。"""
    yield path[0]
    at = 40
    for a, b in zip(path, path[1:]):
        length = math.dist(a, b)
        while at < length:
            yield (a[0] + (b[0] - a[0]) * at / length, a[1] + (b[1] - a[1]) * at / length)
            at += 40
        at -= length
        yield b


def _distance_range(gap_ms):
    if gap_ms <= 200:
        return 150, 200
    if gap_ms <= 350:
        return 170, 260
    if gap_ms <= 650:
        return 230, 420
    if gap_ms <= 1300:
        return 250, 560
    return 200, 800


def _position(rng, ref, gap_ms, centers, samples):
    def allowed(p, radius):
        return (all(math.dist(p, q) >= radius for q in centers)
                and all(math.dist(p, q) >= 120 for q in samples))

    if ref is None:
        return rng.choice([p for p in _POSITIONS if allowed(p, 170)])
    lo, hi = _distance_range(gap_ms)
    same_side = [p for p in _POSITIONS if gap_ms > 350 or (p[0] < 600) == (ref[0] < 600)]
    for low, high, radius in ((lo, hi, 170), (lo / 1.5, hi * 1.5, 170), (lo / 1.5, hi * 1.5, 150)):
        choices = [p for p in same_side if low <= math.dist(p, ref) <= high and allowed(p, radius)]
        if choices:
            return rng.choice(choices)
    choices = [p for p in same_side if allowed(p, 150)]
    if not choices:
        choices = [p for p in _POSITIONS if allowed(p, 150)]
    return max(choices, key=lambda p: math.dist(p, ref))


def _direction(pos, ref, gap_ms):
    x, y = pos
    a, b = ref if ref is not None and gap_ms <= 1300 else (600, 470)
    angle = 270 if (a, b) == pos else math.degrees(math.atan2(b - y, a - x))
    for delta in range(0, 181, 15):
        for deg in (angle + delta, angle - delta):
            rounded = round(deg % 360) % 360
            if valid_direction(x, y, deg) and valid_direction(x, y, rounded):
                return rounded
    raise ValueError("无法确定合法的光球起点")


def _move(pos, degrees, distance):
    rad = math.radians(degrees)
    return [pos[0] + distance * math.cos(rad), pos[1] + distance * math.sin(rad)]


def _inside(path):
    return all(70 <= x <= 1130 and 160 <= y <= 790 for x, y in path)


def _clear(path, centers):
    return all(math.dist(p, center) >= 120 for p in _samples(path) for center in centers)


def _hold(pos, seconds, centers, rng):
    total = min(1500, 420 * seconds)
    axes = list(range(0, 360, 45))
    rng.shuffle(axes)
    clipped = []
    for tilt in (60, 75):
        for axis in axes:
            path = [list(pos)]
            if total <= 420:
                path.append(_move(pos, axis, total))
            else:
                remaining = total
                offset = tilt
                while remaining > 0:
                    length = remaining if remaining < 220 else 200
                    path.append(_move(path[-1], axis + offset, length))
                    offset = -offset
                    remaining -= length
            if _inside(path):
                if _clear(path, centers):
                    return path
                continue
            bounded = [[min(1130, max(70, x)), min(790, max(160, y))] for x, y in path]
            lengths = list(map(math.dist, bounded, bounded[1:]))
            if min(lengths) >= 20 and 100 <= sum(lengths) <= 1600 and _clear(bounded, centers):
                overflow = sum(abs(x - bx) + abs(y - by) for (x, y), (bx, by) in zip(path, bounded))
                clipped.append((overflow, bounded))
    if not clipped:
        return None
    return min(clipped, key=lambda item: item[0])[1]


def _slide(pos, long_slide, centers, rng):
    turn = not long_slide and rng.choice((False, True))
    axes = list(range(0, 360, 45))
    rng.shuffle(axes)
    for axis in axes:
        path = [list(pos)]
        if long_slide:
            center = _move(pos, axis, 200)
            path.extend(_move(center, axis + 180 + 180 * i / 16, 200) for i in range(1, 17))
        elif turn:
            path.append(_move(pos, axis, 200))
            path.append(_move(path[-1], axis + 90, 200))
        else:
            path.append(_move(pos, axis, 400))
        if _inside(path) and _clear(path, centers):
            return path
    return None


def layout(heads, difficulty, seed):
    approach = APPROACH_MS[difficulty]
    notes = []
    visible = []
    for _, group in groupby(heads, key=lambda head: head.group):
        phrase = list(group)
        fingerprint = "|".join(
            f"{h.slot - h.group_start},{h.kind},{h.length / 4:g}" for h in phrase
        )
        rng = random.Random(f"{seed}|{difficulty}|{fingerprint}")
        for h in phrase:
            start_ms = round(h.t * 1000) - approach
            visible = [item for item in visible if item[0] >= start_ms]
            centers = [p for _, p, _ in visible]
            samples = [p for _, _, points in visible for p in points]
            ref, gap_ms = None, None
            if notes:
                prev = notes[-1]
                gap_ms = round((h.t - prev.get("end", prev["t"])) * 1000)
                if h.label != 1 or gap_ms <= 1300:
                    ref = prev["path"][-1] if prev["type"] == "slide" else (prev["x"], prev["y"])
            pos = _position(rng, ref, gap_ms, centers, samples)
            note = {
                "id": len(notes) + 1, "type": h.kind, "t": h.t, "x": pos[0], "y": pos[1],
                "dir": _direction(pos, ref, gap_ms), "group": h.group, "label": h.label,
            }
            points = []
            if h.kind != "tap":
                path = _slide(pos, h.long_slide, centers, rng) if h.kind == "slide" else None
                if path is None:
                    note["type"] = "hold"
                    path = _hold(pos, round(h.end - h.t, 3), centers, rng)
                if path is None:
                    note["type"] = "tap"
                else:
                    note.update(end=h.end, ticks=h.ticks, path=path)
                    points = list(_samples(path))
            visible.append((round(note.get("end", note["t"]) * 1000) + 150, pos, points))
            notes.append(note)
    return notes
