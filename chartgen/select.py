"""在十六分格点上选头、分配长音符、分组。"""

from dataclasses import dataclass, field

import numpy as np

from . import SAMPLE_RATE
from .beats import Grid, mean_energy

_MIN_STEP = {"easy": 0.400, "normal": 0.240, "hard": 0.130}
_DENSITY = {
    "easy": (0.45, 0.85, 1.20),
    "normal": (0.90, 1.30, 1.70),
    "hard": (1.40, 2.10, 2.80),
}


@dataclass
class Head:
    slot: int
    t: float
    kind: str = "tap"
    length: int = 0  # 十六分格点数
    end: float | None = None
    ticks: list[float] = field(default_factory=list)
    long_slide: bool = False
    group: int = 0
    group_start: int = 0
    label: int = 0


def _bonus(slot):
    if slot % 16 == 0:
        return 0.25
    if slot % 4 == 0:
        return 0.15
    return 0.05 if slot % 2 == 0 else 0


def _eighth_run(slot, selected):
    count = 1
    for step in (-2, 2):
        other = slot + step
        while other in selected:
            count += 1
            other += step
    return count


def _limit_odd(selected, salience):
    # 奇数位数 / 总数 <= 3/20，即奇数位数 <= 偶数位数 * 3/17。
    odd = sorted((s for s in selected if s % 2), key=lambda s: (-salience[s], s))
    limit = (len(selected) - len(odd)) * 3 // 17
    selected.difference_update(odd[limit:])


def _pick_heads(grid, period, duration, difficulty):
    step = next((s for s in (1, 2, 4) if period * s / 4 >= _MIN_STEP[difficulty]), 8)
    selected = set()
    for bar, intensity in enumerate(grid.intensity):
        if intensity < 0:
            continue
        start = 16 * bar
        seconds = grid.times[start + 16] - grid.times[start]
        quota = max(1, round(_DENSITY[difficulty][intensity] * seconds))
        slots = range(start, start + 16, step)
        for s in sorted(slots, key=lambda s: (-(grid.salience[s] + _bonus(s)), s)):
            t = round(float(grid.times[s]), 3)
            if not 1.0 <= t <= duration - 1 or grid.salience[s] < 0.15:
                continue
            if s % 2:
                if grid.salience[s] < 0.5 or (s - 1 not in selected and s + 1 not in selected):
                    continue
            elif _eighth_run(s, selected) > 4:
                continue
            selected.add(s)
            quota -= 1
            if not quota:
                break
    _limit_odd(selected, grid.salience)
    return selected


def _sustain(mono, t, period):
    attack = mean_energy(mono, t - 0.030, t + 0.030)
    after = mean_energy(mono, t, t + period)
    if not attack:
        return float("inf") if after else 0.0
    return after / attack


def _candidates(mono, grid, period, selected, first, difficulty):
    slide_rate = 0.03 if difficulty == "easy" else 0.05

    def target():
        return round(len(selected) * 0.10) + round(len(selected) * slide_rate)

    ordered = sorted(selected)
    natural = [s for s, nxt in zip(ordered, ordered[1:]) if nxt - s >= 6]
    natural.sort(key=lambda s: (-_sustain(mono, grid.times[s], period), s))
    chosen = set(natural[:target()])
    for bar in range(first + 3, len(grid.intensity), 4):
        if len(chosen) >= target():
            break
        start = 16 * bar
        last = next((s for s in range(start + 12, start - 1, -4) if s in selected), None)
        if last is None or last in chosen or last + 4 >= len(grid.times):
            continue
        if round(float(grid.times[last + 4]), 3) > len(mono) / SAMPLE_RATE - 1:
            continue
        # 留出一拍持续时间及半拍空隙，随后按实际间隔决定最终长度。
        covered = range(last + 1, last + 6)
        selected.difference_update(covered)
        chosen.difference_update(covered)
        chosen.add(last)
    # 制造候选可能删掉奇数位的相邻音符。
    orphaned = [s for s in selected if s % 2 and s - 1 not in selected and s + 1 not in selected]
    selected.difference_update(orphaned)
    _limit_odd(selected, grid.salience)
    return sorted(chosen.intersection(selected))


def _long_note(head, nxt, kind, grid, period, duration):
    gap = nxt.slot - head.slot if nxt is not None else len(grid.times) - 1 - head.slot
    tick_step = 4 if period / 2 < 0.200 else 2
    short = 8 if period < 0.5 else 4
    if kind == "hold":
        lengths = [n for n in (16, 12, 8, 6, 4) if n <= gap - 2]
    else:
        lengths = [2 * short, short] if gap >= 12 else [short]
        if short > 4:
            lengths.append(4)
    for length in lengths:
        if length <= tick_step or head.slot + length >= len(grid.times):
            continue
        end = round(float(grid.times[head.slot + length]), 3)
        if end > duration - 1 or end - head.t < 0.300 - 1e-9:
            continue
        if nxt is not None and nxt.t - end < 0.150 - 1e-9:
            continue
        head.kind = kind
        head.length = length
        head.end = end
        head.ticks = [round(float(grid.times[head.slot + i]), 3)
                      for i in range(tick_step, length, tick_step)]
        head.long_slide = kind == "slide" and length == 2 * short
        return


def _group(heads, first):
    group = 0
    index = 0
    start = first * 16
    while index < len(heads):
        stop = index
        while stop < len(heads) and heads[stop].slot < start + 64:
            stop += 1
        width = 32 if stop - index > 16 else 64
        for origin in range(start, start + 64, width):
            label = 0
            while index < stop and heads[index].slot < origin + width:
                if not label:
                    group += 1
                label += 1
                head = heads[index]
                head.group, head.group_start, head.label = group, origin, label
                index += 1
        start += 64


def select_notes(mono, grid: Grid, period, difficulty) -> list[Head]:
    duration = len(mono) / SAMPLE_RATE
    first = int(np.flatnonzero(grid.intensity >= 0)[0])
    selected = _pick_heads(grid, period, duration, difficulty)
    candidates = _candidates(mono, grid, period, selected, first, difficulty)
    heads = [Head(s, round(float(grid.times[s]), 3)) for s in sorted(selected)]
    if len(heads) < 2:
        raise ValueError(f"{difficulty} 难度的可用音符头不足两个，无法计算平均密度")
    index = {head.slot: i for i, head in enumerate(heads)}
    slides = 0
    upper = 0.05 if difficulty == "easy" else 0.07
    for rank, slot in enumerate(candidates, 1):
        i = index[slot]
        nxt = heads[i + 1] if i + 1 < len(heads) else None
        kind = "slide" if rank % 3 == 0 and slides + 1 <= upper * len(heads) else "hold"
        _long_note(heads[i], nxt, kind, grid, period, duration)
        slides += heads[i].kind == "slide"
    _group(heads, first)
    return heads
