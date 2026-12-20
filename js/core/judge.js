import {
  HIT_R, HOLD_KEEP_R, SETTLE_MS, SLIDE_KEEP_R,
  WINDOW_GOLD_MS, WINDOW_GREAT_MS, WINDOW_PERFECT_MS,
} from './constants.js';
import { pointOnPath } from './chart.js';

const EPS = 1e-6;

function headResult(error) {
  if (error <= WINDOW_GOLD_MS + EPS) return 'gold';
  if (error <= WINDOW_PERFECT_MS + EPS) return 'perfect';
  return 'great';
}

function tickOk(note, pointer, time) {
  if (pointer.upTime < time) return false;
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
  if (note.type === 'hold') {
    return Math.hypot(x - note.x, y - note.y) <= HOLD_KEEP_R + EPS;
  }
  const frac = (time - note.t) / (note.end - note.t);
  const [targetX, targetY] = pointOnPath(note.path, frac);
  return Math.hypot(x - targetX, y - targetY) <= SLIDE_KEEP_R + EPS;
}

/**
 * @param {object} preparedChart 经 prepareChart 处理的谱面。
 * @returns {object} 提供指针输入、时间推进、音符状态和持有者查询的判定器。
 */
export function createJudge(preparedChart) {
  const states = preparedChart.notes.map(note => ({
    note, status: 'pending', pointer: null, nextTick: 0,
  }));
  const pointers = new Map();
  let first = 0;

  function finish(state) {
    state.status = 'done';
    state.pointer = null;
    while (states[first]?.status === 'done') first++;
  }

  function pointerDown(pointerId, songTime, x, y) {
    // 同一编号再次按下时，旧长音符仍引用上一次触摸的样本和抬手时刻。
    const pointer = { id: pointerId, samples: [{ time: songTime, x, y }], upTime: Infinity };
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
    if (!hit) return [];
    const { note } = hit;
    if (note.type === 'tap') {
      finish(hit);
    } else {
      hit.status = 'holding';
      hit.pointer = pointer;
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
        const ok = tickOk(note, state.pointer, time);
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
    // 保留最近一秒的样本及它之前的最后一点，静止的指针也能插值。
    for (const { samples } of pointers.values()) {
      let drop = 0;
      while (drop + 1 < samples.length && samples[drop + 1].time < songTime - 1) drop++;
      if (drop) samples.splice(0, drop);
    }
    return events.sort((a, b) => a.time - b.time);
  }

  return {
    pointerDown, pointerMove, pointerUp, advance,
    noteState: noteId => states[noteId - 1].status,
    holderOf: noteId => states[noteId - 1].pointer?.id ?? null,
    isFinished: () => first === states.length,
  };
}
