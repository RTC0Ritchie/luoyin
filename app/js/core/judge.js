import {
  HIT_R, HOLD_KEEP_R, SETTLE_MS, SLIDE_KEEP_R, SLIDE_PROGRESS_TOL, TICK_EARLY_MS,
  WINDOW_GOLD_MS, WINDOW_GREAT_MS, WINDOW_PERFECT_MS,
} from './constants.js';

const EPS = 1e-6;

function headResult(error) {
  if (error <= WINDOW_GOLD_MS + EPS) return 'gold';
  if (error <= WINDOW_PERFECT_MS + EPS) return 'perfect';
  return 'great';
}

function positionOk(note, time, x, y) {
  if (note.type === 'hold') {
    return Math.hypot(x - note.x, y - note.y) <= HOLD_KEEP_R + EPS;
  }
  const { path, pathLen } = note;
  const frac = Math.max(0, Math.min(1, (time - note.t) / (note.end - note.t)));
  const start = Math.max(0, frac - SLIDE_PROGRESS_TOL) * pathLen;
  const end = Math.min(1, frac + SLIDE_PROGRESS_TOL) * pathLen;
  // 各段只取落在指定弧长范围内的部分，将垂足限制在这两个端点之间。
  let offset = 0;
  for (let i = 1; i < path.length && offset <= end; i++) {
    const [ax, ay] = path[i - 1];
    const dx = path[i][0] - ax;
    const dy = path[i][1] - ay;
    const length = Math.hypot(dx, dy);
    const lo = Math.max(0, start - offset);
    const hi = Math.min(length, end - offset);
    if (lo <= hi) {
      const projection = ((x - ax) * dx + (y - ay) * dy) / length;
      const u = Math.max(lo, Math.min(hi, projection)) / length;
      if (Math.hypot(x - ax - u * dx, y - ay - u * dy) <= SLIDE_KEEP_R + EPS) return true;
    }
    offset += length;
  }
  return false;
}

function holderOk(note, pointer, time) {
  if (time < pointer.downTime || time > pointer.upTime) return false;
  const { samples } = pointer;
  let i = samples.length - 1;
  while (i >= 0 && samples[i].time > time) i--;
  if (i < 0) return false;
  const before = samples[i];
  const after = samples[i + 1];
  let { x, y } = before;
  if (after) {
    const u = (time - before.time) / (after.time - before.time);
    x += (after.x - x) * u;
    y += (after.y - y) * u;
  }
  return positionOk(note, time, x, y);
}

function tickOk(note, holders, time) {
  const start = time - (TICK_EARLY_MS + EPS) / 1000;
  const end = time + (SETTLE_MS + EPS) / 1000;
  // 所有持有者共用同一个检查时刻集合，包含别的手指提供的采样时刻。
  const times = new Set([time]);
  for (const { samples, downTime, upTime } of holders) {
    if (downTime >= start && downTime <= end) times.add(downTime);
    if (upTime >= start && upTime <= end) times.add(upTime);
    for (const sample of samples) {
      if (sample.time >= start && sample.time <= end) times.add(sample.time);
    }
  }
  for (const u of times) {
    for (const pointer of holders) {
      if (holderOk(note, pointer, u)) return true;
    }
  }
  return false;
}

/**
 * @param {object} preparedChart 经 prepareChart 处理的谱面。
 * @returns {object} 提供指针输入、时间推进、音符状态和持有者查询的判定器。
 */
export function createJudge(preparedChart) {
  const states = preparedChart.notes.map(note => ({
    note, status: 'pending', holders: [], nextTick: 0,
  }));
  const pointers = new Map();
  let first = 0;

  function finish(state) {
    state.status = 'done';
    state.holders.length = 0;
    while (states[first]?.status === 'done') first++;
  }

  function holderOf(noteId) {
    const { holders } = states[noteId - 1];
    for (let i = holders.length - 1; i >= 0; i--) {
      if (holders[i].upTime === Infinity) return holders[i].id;
    }
    return null;
  }

  function pointerDown(pointerId, songTime, x, y) {
    // 同一编号再次按下时，旧长音符仍引用上一次触摸的样本和抬手时刻。
    const pointer = {
      id: pointerId, downTime: songTime, upTime: Infinity, samples: [{ time: songTime, x, y }],
    };
    pointers.set(pointerId, pointer);
    let hit = null;
    let closest = Infinity;
    for (let i = first; i < states.length; i++) {
      const state = states[i];
      const { note } = state;
      const errMs = (songTime - note.t) * 1000;
      if (errMs < -WINDOW_GREAT_MS - EPS || (hit && note.t > hit.note.t)) break;
      if (state.status !== 'pending' || errMs > WINDOW_GREAT_MS + EPS) continue;
      const distance = Math.hypot(x - note.x, y - note.y);
      if (distance <= HIT_R + EPS && distance < closest) {
        hit = state;
        closest = distance;
      }
    }
    if (!hit) {
      // 谱面按 id 递增，只有未命中音符头时才尝试接手。
      for (let i = first; i < states.length; i++) {
        const state = states[i];
        if (state.status === 'holding' && positionOk(state.note, songTime, x, y)) {
          state.holders.push(pointer);
          break;
        }
      }
      return [];
    }
    const { note } = hit;
    if (note.type === 'tap') {
      finish(hit);
    } else {
      hit.status = 'holding';
      hit.holders.push(pointer);
    }
    const errMs = (songTime - note.t) * 1000;
    return [{
      kind: 'head', noteId: note.id, result: headResult(Math.abs(errMs)), errMs, time: songTime,
    }];
  }

  function pointerMove(pointerId, songTime, x, y) {
    const pointer = pointers.get(pointerId);
    if (pointer) {
      const { samples } = pointer;
      let i = samples.length;
      while (i > 0 && samples[i - 1].time > songTime) i--;
      samples.splice(i, 0, { time: songTime, x, y });
    }
    return [];
  }

  function pointerUp(pointerId, songTime) {
    const pointer = pointers.get(pointerId);
    if (pointer) {
      pointer.upTime = songTime;
      pointers.delete(pointerId);
    }
    return [];
  }

  function advance(songTime) {
    const events = [];
    for (let i = first; i < states.length; i++) {
      const state = states[i];
      const { note } = state;
      if (note.t > songTime) break;
      if (state.status === 'pending') {
        if ((songTime - note.t) * 1000 > WINDOW_GREAT_MS + SETTLE_MS + EPS) {
          events.push({
            kind: 'head', noteId: note.id, result: 'miss', errMs: null,
            time: note.t + WINDOW_GREAT_MS / 1000,
          });
          finish(state);
        }
        continue;
      }
      if (state.status !== 'holding') continue;
      while (state.nextTick < note.ticks.length) {
        const index = state.nextTick;
        const time = note.ticks[index];
        if ((songTime - time) * 1000 < SETTLE_MS - EPS) break;
        const ok = tickOk(note, state.holders, time);
        events.push({ kind: 'tick', noteId: note.id, index, ok, time });
        state.nextTick++;
        if (!ok) {
          events.push({ kind: 'end', noteId: note.id, completed: false, time });
          finish(state);
          break;
        }
      }
      if (state.status === 'holding' && state.nextTick === note.ticks.length && songTime >= note.end) {
        events.push({ kind: 'end', noteId: note.id, completed: true, time: note.end });
        finish(state);
      }
    }
    // 先结算再裁剪，未结算的窗口最早从当前时刻前 170 ms 开始。
    // 保留最近一秒的样本及它之前的最后一点，静止的指针也能插值。
    for (const { samples } of pointers.values()) {
      let drop = 0;
      while (drop + 1 < samples.length && samples[drop + 1].time < songTime - 1) drop++;
      if (drop) samples.splice(0, drop);
    }
    return events.sort((a, b) => a.time - b.time);
  }

  return {
    pointerDown, pointerMove, pointerUp, advance, holderOf,
    noteState: noteId => states[noteId - 1].status,
    isFinished: () => first === states.length,
  };
}
