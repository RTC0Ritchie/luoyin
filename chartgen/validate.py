"""按规格第 3 节检查已序列化精度的谱面。"""

import math

from . import DIFFICULTIES


def _number(value):
    return type(value) is int or (type(value) is float and math.isfinite(value))


def _integer(value):
    return type(value) is int or (type(value) is float and value.is_integer())


def valid_direction(x, y, angle):
    rad = math.radians(angle)
    sx = x + 380 * math.cos(rad)
    sy = y + 380 * math.sin(rad)
    return 0 <= sx <= 1200 and 110 <= sy <= 840


def _valid_ticks(ticks, t, end):
    return (
        isinstance(ticks, list) and len(ticks) >= 1
        and all(_number(v) and t < v < end for v in ticks)
        and all(b - a >= 0.150 - 1e-9 for a, b in zip(ticks, ticks[1:]))
    )


def _path_lengths(path, x, y):
    if not isinstance(path, list) or len(path) < 2 or path[0] != [x, y]:
        return None
    for point in path:
        if not (isinstance(point, list) and len(point) == 2 and all(map(_number, point))
                and 70 <= point[0] <= 1130 and 160 <= point[1] <= 790):
            return None
    return [math.dist(a, b) for a, b in zip(path, path[1:])]


def validate_chart(obj) -> list[str]:
    errors = []
    if not isinstance(obj, dict):
        return ["规则1：谱面必须是对象"]
    level = obj.get("level")
    if (not _number(obj.get("formatVersion")) or obj["formatVersion"] != 1
            or obj.get("difficulty") not in DIFFICULTIES or not _integer(level)
            or not 1 <= level <= 10):
        errors.append("规则1：版本、难度或等级无效")
    approach = obj.get("approachMs")
    if not _integer(approach) or not 500 <= approach <= 1500:
        errors.append("规则2：飞行时间必须是 500 到 1500 之间的整数毫秒")
    notes = obj.get("notes")
    if not isinstance(notes, list) or not notes:
        return errors + ["规则3：音符数组不能为空"]

    group, label = 0, 0
    times = []
    for i, note in enumerate(notes, 1):
        if not isinstance(note, dict):
            errors.append(f"规则3：第 {i} 个音符必须是对象")
            continue
        t = note.get("t")
        if not _integer(note.get("id")) or note["id"] != i:
            errors.append(f"规则3：第 {i} 个音符的编号不连续")
        if not _number(t) or t < 1 or round(t, 3) != t:
            errors.append(f"规则4：音符 {i} 的时刻须至少为 1 秒且最多有三位小数")
        if _number(t):
            if times and t < times[-1]:
                errors.append(f"规则3：音符 {i} 的时刻未按升序排列")
            times.append(t)

        x, y, angle = note.get("x"), note.get("y"), note.get("dir")
        center_ok = _integer(x) and _integer(y) and 130 <= x <= 1070 and 210 <= y <= 740
        if not center_ok:
            errors.append(f"规则6：音符 {i} 的圈心必须为圈心区内的整数坐标")
        if (not _integer(angle) or not 0 <= angle < 360
                or (center_ok and not valid_direction(x, y, angle))):
            errors.append(f"规则7：音符 {i} 的方向或光球起点无效")

        g, n = note.get("group"), note.get("label")
        if (not _integer(g) or g < 1 or g not in (group, group + 1)
                or not _integer(n) or n != (label + 1 if g == group else 1)):
            errors.append(f"规则8：音符 {i} 的组号或组内序号不连续")
        if _integer(g) and _integer(n):
            group, label = g, n

        kind = note.get("type")
        if kind == "tap":
            if any(key in note for key in ("end", "ticks", "path")):
                errors.append(f"规则9：点按音符 {i} 不允许有长音符字段")
            continue
        # 轨迹的用途完全由类型决定，谱面没有独立的用途字段。
        if kind not in ("hold", "slide"):
            errors.append(f"规则13：音符 {i} 的类型无效，无法确定轨迹用途")
            continue
        end = note.get("end")
        if (not _number(t) or not _number(end) or end - t < 0.300 - 1e-9
                or not _valid_ticks(note.get("ticks"), t, end)):
            errors.append(f"规则10：长音符 {i} 的结束时刻或节拍点无效")
        segments = _path_lengths(note.get("path"), x, y)
        if not segments or min(segments) < 20 - 1e-9:
            errors.append(f"规则10：长音符 {i} 的轨迹顶点或间距无效")
        if i < len(notes) and isinstance(notes[i], dict) and _number(end):
            next_t = notes[i].get("t")
            if _number(next_t) and next_t - end < 0.150 - 1e-9:
                errors.append(f"规则11：长音符 {i} 结束后不足 150 毫秒就出现了下一个音符")
        if segments:
            lower, upper = (250, 800) if kind == "slide" else (100, 1600)
            if not lower - 1e-9 <= sum(segments) <= upper + 1e-9:
                errors.append(f"规则12：长音符 {i} 的折线总长超出范围")
    times.sort()
    if any(b - a < 0.120 - 1e-9 for a, b in zip(times, times[1:])):
        errors.append("规则5：音符头之间的间隔不足 120 毫秒")
    return errors
