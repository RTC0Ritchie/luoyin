"""在十六分格点上选头、分配长音符、按乐段分组。"""

from bisect import bisect_left
from dataclasses import dataclass, field

from . import PARAMETERS, SAMPLE_RATE
from .beats import Grid, mean_energy
from .sections import assign_groups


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


def _run_length(slot, selected, stride):
    # 按显著度选取时，新格点可能接通左右两串已选格点，也可能跨小节。
    count = 1
    for step in (-stride, stride):
        other = slot + step
        while other in selected:
            count += 1
            other += step
    return count


def _limit_odd(selected, salience, percent):
    # 删除奇数位也会改变总数，按不变的偶数位数推算上限。
    odd = sorted((s for s in selected if s % 2), key=lambda s: (-salience[s], s))
    limit = (len(selected) - len(odd)) * percent // (100 - percent)
    selected.difference_update(odd[limit:])


def _pick_heads(grid, period, duration, difficulty):
    params = PARAMETERS[difficulty]
    step = next((s for s in (1, 2, 4) if period * s / 4 >= params.min_step_ms / 1000), 8)
    selected = set()
    times = []
    for bar, intensity in enumerate(grid.intensity):
        if intensity < 0:
            continue
        start = 16 * bar
        seconds = grid.times[start + 16] - grid.times[start]
        quota = max(1, round(params.density[intensity] * seconds))
        slots = range(start, start + 16, step)
        for s in sorted(slots, key=lambda s: (-(grid.salience[s] + _bonus(s)), s)):
            t = round(float(grid.times[s]), 3)
            if not 1.0 <= t <= duration - 1 or grid.salience[s] < 0.15:
                continue
            if s % 2:
                if (grid.salience[s] < params.min_odd_salience
                        or (s - 1 not in selected and s + 1 not in selected)):
                    continue
            elif _run_length(s, selected, 2) > params.max_eighth_run:
                continue
            if (params.max_sixteenth_run is not None
                    and _run_length(s, selected, 1) > params.max_sixteenth_run):
                continue
            # 小节内按显著度选取，前后两侧都可能已有音符，且间隔限制跨小节。
            i = bisect_left(times, t)
            if ((i > 0 and t - times[i - 1] < 0.120 - 1e-9)
                    or (i < len(times) and times[i] - t < 0.120 - 1e-9)):
                continue
            times.insert(i, t)
            selected.add(s)
            quota -= 1
            if not quota:
                break
    _limit_odd(selected, grid.salience, params.max_odd_percent)
    return selected


def _sustain(mono, t, period):
    attack = mean_energy(mono, t - 0.030, t + 0.030)
    after = mean_energy(mono, t, t + period)
    if not attack:
        return float("inf") if after else 0.0
    return after / attack


def _candidates(mono, grid, period, selected, first, difficulty):
    def target():
        return round(len(selected) * 0.10) + round(len(selected) * 0.05)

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
    _limit_odd(selected, grid.salience, PARAMETERS[difficulty].max_odd_percent)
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
        head.ticks = []
        for i in range(tick_step, length, tick_step):
            tick = round(float(grid.times[head.slot + i]), 3)
            if not head.ticks or tick - head.ticks[-1] >= 0.150 - 1e-9:
                head.ticks.append(tick)
        head.long_slide = kind == "slide" and length == 2 * short
        return


def select_notes(mono, grid: Grid, period, difficulty, bounds) -> list[Head]:
    duration = len(mono) / SAMPLE_RATE
    selected = _pick_heads(grid, period, duration, difficulty)
    candidates = _candidates(mono, grid, period, selected, bounds[0], difficulty)
    heads = [Head(s, round(float(grid.times[s]), 3)) for s in sorted(selected)]
    if len(heads) < 2:
        raise ValueError(f"{difficulty} 难度的可用音符头不足两个，无法计算平均密度")
    index = {head.slot: i for i, head in enumerate(heads)}
    slides = 0
    for rank, slot in enumerate(candidates, 1):
        i = index[slot]
        nxt = heads[i + 1] if i + 1 < len(heads) else None
        kind = "slide" if rank % 3 == 0 and slides + 1 <= 0.07 * len(heads) else "hold"
        _long_note(heads[i], nxt, kind, grid, period, duration)
        slides += heads[i].kind == "slide"
    assign_groups(heads, bounds)
    return heads
