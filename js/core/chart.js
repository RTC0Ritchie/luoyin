import {
  APPROACH_BOW, APPROACH_DIST, BALL_R_END, BALL_R_START, FIELD_H, FIELD_W,
} from './constants.js';

const EPS = 1e-6;

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min - EPS && value <= max + EPS;
}

function startPosition({ x, y, dir }) {
  const angle = dir * Math.PI / 180;
  return {
    startX: x + APPROACH_DIST * Math.cos(angle),
    startY: y + APPROACH_DIST * Math.sin(angle),
  };
}

function distance(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * @param {number[][]} path 按顺序排列的折线顶点。
 * @returns {number} 各线段长度之和，单位为逻辑坐标单位。
 */
export function pathLength(path) {
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    length += distance(path[i - 1], path[i]);
  }
  return length;
}

/**
 * @param {number[][]} path 折线顶点。
 * @param {number} frac 从起点算起的弧长比例，超出范围时取端点。
 * @returns {number[]} 插值后的 [x, y]。
 */
export function pointOnPath(path, frac) {
  if (frac <= 0) return [...path[0]];
  if (frac >= 1) return [...path[path.length - 1]];
  let remaining = pathLength(path) * frac;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const length = distance(a, b);
    if (length > 0 && remaining <= length) {
      const u = remaining / length;
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    }
    remaining -= length;
  }
  return [...path[path.length - 1]];
}

function checkLongNote(note, next, fail) {
  const { t, end, ticks, path, x, y, type } = note;
  const validTimes = Number.isFinite(t) && Number.isFinite(end);
  if (!validTimes || end < t + 0.300 - EPS) {
    fail(10, 'end 必须比 t 至少晚 0.300 秒');
  }
  if (!Array.isArray(ticks) || ticks.length === 0) {
    fail(10, 'ticks 必须为非空数组');
  } else {
    for (let i = 0; i < ticks.length; i++) {
      const tick = ticks[i];
      if (!Number.isFinite(tick) || (validTimes && (tick <= t + EPS || tick >= end - EPS))) {
        fail(10, `ticks[${i}] 必须在 t 与 end 之间`);
      } else if (Number.isFinite(ticks[i - 1]) && tick < ticks[i - 1] + 0.150 - EPS) {
        fail(10, `ticks[${i}] 必须比前一节拍点至少晚 0.150 秒`);
      }
    }
  }
  if (Number.isFinite(next?.t) && Number.isFinite(end) && next.t < end + 0.150 - EPS) {
    fail(11, '下一个音符头必须比 end 至少晚 0.150 秒');
  }
  if (!Array.isArray(path) || path.length < 2) {
    fail(10, 'path 至少需要两个顶点');
    return;
  }
  for (let i = 0; i < path.length; i++) {
    const point = path[i];
    if (!Array.isArray(point) || point.length !== 2 ||
        !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      fail(10, `path[${i}] 必须是两个数值组成的坐标`);
      return;
    }
    if (!inRange(point[0], 70, 1130) || !inRange(point[1], 160, 790)) {
      fail(10, `path[${i}] 超出路径区`);
    }
    if (i === 0 && Number.isFinite(x) && Number.isFinite(y) &&
        (Math.abs(point[0] - x) > EPS || Math.abs(point[1] - y) > EPS)) {
      fail(10, 'path[0] 必须与圈心重合');
    }
    if (i > 0 && distance(path[i - 1], point) < 20 - EPS) {
      fail(10, `path[${i}] 与前一顶点距离不足 20`);
    }
  }
  const [min, max] = type === 'slide' ? [250, 800] : [100, 1600];
  if (!inRange(pathLength(path), min, max)) {
    fail(12, `${type} 的折线总长度必须在 ${min} 到 ${max} 之间`);
  }
}

/**
 * @param {object} obj 待校验的原始谱面。
 * @returns {{ok: boolean, errors: string[]}} 校验结果和按规则编号标注的错误。
 */
export function validateChart(obj) {
  const errors = [];
  const { formatVersion, difficulty, level, approachMs, notes } = obj ?? {};
  function report(rule, reason, note) {
    const id = typeof note?.id === 'number' || typeof note?.id === 'string' ? note.id : '缺失或无效';
    const subject = note === undefined ? '谱面（无对应音符 id）' : `音符 id=${id}`;
    errors.push(`规则${rule}：${subject}，${reason}`);
  }

  if (formatVersion !== 1) report(1, 'formatVersion 必须为 1');
  if (!['easy', 'normal', 'hard'].includes(difficulty)) {
    report(1, 'difficulty 必须为 easy、normal 或 hard');
  }
  if (!Number.isInteger(level) || !inRange(level, 1, 10)) {
    report(1, 'level 必须为 1 到 10 的整数');
  }
  if (!Number.isInteger(approachMs) || !inRange(approachMs, 500, 1500)) {
    report(2, 'approachMs 必须为 500 到 1500 的整数');
  }
  if (!Array.isArray(notes) || notes.length === 0) {
    report(3, 'notes 必须为非空数组');
    return { ok: false, errors };
  }

  const timedNotes = [];
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i] ?? {};
    const prev = notes[i - 1];
    const { id, t, x, y, dir, group, label, type } = note;
    const fail = (rule, reason) => report(rule, reason, note);
    if (id !== i + 1) fail(3, `按数组顺序 id 应为 ${i + 1}`);
    if (Number.isFinite(t)) {
      timedNotes.push(note);
      if (Number.isFinite(prev?.t) && t <= prev.t + EPS) {
        fail(3, '音符必须按 t 升序排列');
      }
    }
    if (!Number.isFinite(t) || t < 1 - EPS || Math.abs(t - Math.round(t * 1000) / 1000) > EPS) {
      fail(4, 't 必须至少为 1 秒且最多保留三位小数');
    }
    if (!Number.isInteger(x) || !Number.isInteger(y) ||
        !inRange(x, 130, 1070) || !inRange(y, 210, 740)) {
      fail(6, 'x 和 y 必须是圈心区内的整数坐标');
    }
    if (!Number.isInteger(dir) || dir < 0 || dir >= 360) {
      fail(7, 'dir 必须是 0 到 359 的整数');
    } else if (Number.isFinite(x) && Number.isFinite(y)) {
      const { startX, startY } = startPosition(note);
      if (!inRange(startX, 0, FIELD_W) || !inRange(startY, 110, FIELD_H)) {
        fail(7, '光球起点超出演奏场或进入状态栏');
      }
    }
    const previousGroup = i === 0 ? 0 : prev?.group;
    if (!Number.isInteger(group) || group < 1 || !Number.isInteger(previousGroup) ||
        group < previousGroup || group > previousGroup + 1) {
      fail(8, 'group 必须从 1 开始，保持不变或递增 1');
    }
    const expectedLabel = group === previousGroup && Number.isInteger(prev?.label) ? prev.label + 1 : 1;
    if (!Number.isInteger(label) || label !== expectedLabel) {
      fail(8, 'label 必须在组内从 1 连续递增');
    }
    if (type === 'tap') {
      if ('end' in note || 'ticks' in note || 'path' in note) {
        fail(9, 'tap 不得包含 end、ticks 或 path');
      }
    } else if (type === 'hold' || type === 'slide') {
      checkLongNote(note, notes[i + 1], fail);
    } else {
      fail(13, 'type 必须为 tap、hold 或 slide，未知类型无法确定轨迹用途');
    }
  }

  // 即使原数组乱序，也检查时间上相邻的所有音符头。
  timedNotes.sort((a, b) => a.t - b.t);
  for (let i = 1; i < timedNotes.length; i++) {
    if (timedNotes[i].t < timedNotes[i - 1].t + 0.120 - EPS) {
      report(5, '与前一音符头的时间间隔不足 0.120 秒', timedNotes[i]);
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * @param {object} obj 原始谱面。
 * @returns {{difficulty: string, level: number, approachMs: number, notes: object[], lastTime: number}}
 *   附带光球起点、路径长度和结束时间的谱面。
 * @throws {Error} 谱面不合法时列出校验错误。
 */
export function prepareChart(obj) {
  const { ok, errors } = validateChart(obj);
  if (!ok) throw new Error(errors.join('\n'));
  const { difficulty, level, approachMs } = obj;
  let lastTime = 0;
  const notes = obj.notes.map(note => {
    const pathLen = note.type === 'tap' ? 0 : pathLength(note.path);
    const endTime = note.type === 'tap' ? note.t : note.end;
    lastTime = Math.max(lastTime, endTime);
    return { ...note, ...startPosition(note), pathLen, endTime };
  });
  return { difficulty, level, approachMs, notes, lastTime };
}

/**
 * @param {object} note 音符，预处理后可直接使用光球起点。
 * @param {number} approachMs 飞行时间（毫秒）。
 * @param {number} visualTime 当前绘制时刻（秒）。
 * @returns {{x: number, y: number, r: number, u: number}} 球心、半径和飞行进度。
 */
export function ballState(note, approachMs, visualTime) {
  const { t, x, y } = note;
  const { startX, startY } = note.startX === undefined ? startPosition(note) : note;
  const duration = approachMs / 1000;
  if (visualTime >= t) return { x, y, r: BALL_R_END, u: 1 };
  const u = Math.max(0, (visualTime - (t - duration)) / duration);
  const dx = x - startX;
  const dy = y - startY;
  const bend = APPROACH_BOW * Math.sin(Math.PI * u) / APPROACH_DIST;
  return {
    x: startX + dx * u - dy * bend,
    y: startY + dy * u + dx * bend,
    r: BALL_R_START + (BALL_R_END - BALL_R_START) * u,
    u,
  };
}
