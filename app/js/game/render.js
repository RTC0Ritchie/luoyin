import { ballState, pointOnPath } from '../core/chart.js';
import {
  BALL_R_END, FEVER_DURATION_SEC, FEVER_THRESHOLD, FIELD_H, FIELD_W,
  LEAD_IN_SEC, RING_R, SLIDE_END_R,
} from '../core/constants.js';
import { fieldTransform } from './input.js';

export const FONT = '-apple-system, "PingFang SC", "Noto Sans SC", sans-serif';
const WHITE = '#FFFFFF';
const SECONDARY = '#A9B4D0';
const ACCENT = '#FFC53D';
const COLORS = { tap: ACCENT, hold: '#2ED3B7', slide: '#8E7CFF', miss: '#8892A6' };
const RESULTS = {
  gold: ['绝佳', '#FFD76A'], perfect: ['完美', WHITE],
  great: ['不错', '#7EE0FF'], miss: ['错过', COLORS.miss],
};
const TAU = Math.PI * 2;
const clamp = value => Math.min(1, Math.max(0, value));

export function makeButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.style.cssText = 'min-width:56px;min-height:56px;padding:12px 28px;border:0;' +
    'border-radius:16px;background:#FFC53D;color:#0B1026;font:700 20px ' + FONT + ';';
  button.onclick = action;
  return button;
}

function disk(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function ring(ctx, x, y, r, width, color) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function text(ctx, value, x, y, size, color, align = 'center', baseline = 'middle') {
  ctx.font = '700 ' + size + 'px ' + FONT;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

function rounded(ctx, x, y, w, h, radius, color) {
  const r = Math.min(radius, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function sprite(radius, paint) {
  const image = document.createElement('canvas');
  image.width = image.height = radius * 4;
  const ctx = image.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, radius * 2, radius * 2);
  paint(ctx);
  return image;
}

function makeSprites() {
  const sprites = {};
  for (const [type, color] of Object.entries(COLORS)) {
    const target = sprite(RING_R, ctx => {
      disk(ctx, 0, 0, RING_R - 4, 'rgba(10,14,30,0.55)');
      ring(ctx, 0, 0, RING_R - 4, 8, color);
    });
    const ball = sprite(BALL_R_END, ctx => {
      const fill = ctx.createRadialGradient(0, 0, 0, 0, 0, BALL_R_END);
      fill.addColorStop(0, type === 'miss' ? color : WHITE);
      fill.addColorStop(1, color);
      disk(ctx, 0, 0, BALL_R_END, fill);
    });
    sprites[type] = { target, ball };
  }
  return sprites;
}

function stamp(ctx, image, x, y, radius) {
  ctx.drawImage(image, x - radius, y - radius, radius * 2, radius * 2);
}

function paintBackground(canvas) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#0B1026');
  gradient.addColorStop(1, '#1B1440');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  function spot(x, y, color) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, height * 0.65);
    light.addColorStop(0, color + '2D');
    light.addColorStop(1, color + '00');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
  }
  spot(width * 0.18, height * 0.28, '#3B4CCA');
  spot(width * 0.82, height * 0.76, '#7A3BCA');
}

// 只在挂载时计算各顶点的累计弧长，以及固定间距的点和箭头方向。
function makeTrack({ path, type }) {
  const step = type === 'hold' ? 80 : 60;
  const lengths = [0];
  const marks = [];
  let next = step;
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i - 1];
    const dx = path[i][0] - x;
    const dy = path[i][1] - y;
    const length = Math.hypot(dx, dy);
    lengths.push(lengths[i - 1] + length);
    while (next <= lengths[i]) {
      const f = (next - lengths[i - 1]) / length;
      marks.push({ d: next, x: x + dx * f, y: y + dy * f, ux: dx / length, uy: dy / length });
      next += step;
    }
  }
  return { lengths, marks, point: path[0] };
}

function drawTrack(ctx, slot, time) {
  const { note, track, alpha, holding } = slot;
  const { path, type, end, pathLen } = note;
  const hold = type === 'hold';
  const start = hold ? slot.hitTime : note.t;
  const progress = holding ? clamp((time - start) / (end - start)) : 0;
  const fraction = hold ? 1 - progress : progress;
  const cut = fraction * pathLen;
  const last = path[path.length - 1];
  track.point = holding ? pointOnPath(path, fraction) : (hold ? last : path[0]);
  const [px, py] = track.point;
  const color = COLORS[type];

  ctx.globalAlpha = alpha * (hold ? 0.6 : 0.35);
  ctx.strokeStyle = color;
  ctx.lineWidth = hold ? 6 : 76;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  if (hold) {
    ctx.moveTo(note.x, note.y);
    for (let i = 1; i < path.length && track.lengths[i] < cut; i++) {
      ctx.lineTo(path[i][0], path[i][1]);
    }
    ctx.lineTo(px, py);
  } else {
    ctx.moveTo(px, py);
    for (let i = 1; i < path.length; i++) {
      if (track.lengths[i] > cut) ctx.lineTo(path[i][0], path[i][1]);
    }
  }
  ctx.stroke();

  if (hold) {
    for (const mark of track.marks) {
      if (mark.d > cut) break;
      disk(ctx, mark.x, mark.y, 7, color);
    }
    if (holding) {
      ctx.globalAlpha = alpha;
      disk(ctx, px, py, 14, WHITE);
    }
  } else {
    ctx.globalAlpha = alpha * 0.7;
    ctx.lineWidth = 5;
    ctx.strokeStyle = WHITE;
    ctx.beginPath();
    for (const { d, x, y, ux, uy } of track.marks) {
      if (d <= cut) continue;
      ctx.moveTo(x - 7 * ux - 12 * uy, y - 7 * uy + 12 * ux);
      ctx.lineTo(x + 7 * ux, y + 7 * uy);
      ctx.lineTo(x - 7 * ux + 12 * uy, y - 7 * uy - 12 * ux);
    }
    ctx.stroke();
    ctx.globalAlpha = alpha;
    ring(ctx, last[0], last[1], SLIDE_END_R, 6, color);
  }
}

function drawBall(ctx, slot, time, approachMs, sprites) {
  const { note, holding, alpha, track } = slot;
  const { x, y, type } = note;
  ctx.globalAlpha = alpha;
  if (!holding) {
    const ball = ballState(note, approachMs, time);
    stamp(ctx, sprites[type].ball, ball.x, ball.y, ball.r);
  } else if (type === 'hold') {
    const r = BALL_R_END * (1 + 0.035 * Math.sin(TAU * (time - slot.hitTime) / 0.4));
    disk(ctx, x, y, r, COLORS.hold);
    const flash = 1 - clamp((time - slot.flash) / 0.12);
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.7;
      disk(ctx, x, y, r, WHITE);
    }
  } else {
    stamp(ctx, sprites.slide.ball, track.point[0], track.point[1], BALL_R_END);
  }
}

function drawEffects(ctx, effects, time, sprites) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const { x, y, start, result, type } = effects[i];
    const age = time - start;
    if (age >= 0.6) {
      effects.splice(i, 1);
    } else if (result === 'miss') {
      ctx.globalAlpha = 1 - clamp(age / 0.25);
      stamp(ctx, sprites.miss.target, x, y, RING_R);
      stamp(ctx, sprites.miss.ball, x, y, BALL_R_END);
    } else if (age < 0.3) {
      const u = clamp(age / 0.3);
      ctx.globalAlpha = 1 - u;
      ring(ctx, x, y, RING_R + 60 * u, 8, COLORS[type]);
    }
  }
  for (const { x, y, start, result, hint } of effects) {
    const u = clamp((time - start) / 0.6);
    const [label, color] = RESULTS[result];
    const top = y - 105 - 20 * u;
    ctx.globalAlpha = 1 - u;
    text(ctx, label, x, top, 36, color);
    if (hint) text(ctx, hint, x, top + 34, 22, SECONDARY);
  }
  ctx.globalAlpha = 1;
}

function drawCounter(ctx, value, x, y, size, color, scale, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  text(ctx, value, 0, 0, size, color);
  ctx.restore();
}

function drawStatus(ctx, state, time, duration, { comboAt, shieldTotal, shieldAt }) {
  const { score, combo, feverActive, feverGauge, feverRemainingSec, shieldLeft } = state;
  ctx.fillStyle = 'rgba(169,180,208,0.18)';
  ctx.fillRect(0, 0, FIELD_W, 4);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, 0, FIELD_W * clamp(time / duration), 4);
  rounded(ctx, 16, 16, 72, 72, 18, 'rgba(255,255,255,0.12)');
  rounded(ctx, 37, 34, 10, 36, 4, WHITE);
  rounded(ctx, 57, 34, 10, 36, 4, WHITE);

  const fill = feverActive ? feverRemainingSec / FEVER_DURATION_SEC : feverGauge / FEVER_THRESHOLD;
  rounded(ctx, 400, 30, 400, 16, 8, 'rgba(169,180,208,0.25)');
  if (fill > 0) rounded(ctx, 400, 30, 400 * fill, 16, 8, feverActive ? ACCENT : WHITE);
  if (feverActive) {
    text(ctx, '共鸣时刻 ×2', 600, 78, 28, ACCENT);
  } else {
    text(ctx, feverGauge + ' / ' + FEVER_THRESHOLD, 600, 22, 20, SECONDARY, 'center', 'alphabetic');
  }
  text(ctx, score, 1180, 60, 40, WHITE, 'right', 'alphabetic');
  const comboScale = combo === 0 ? 1 : 1 + 0.15 * (1 - clamp((time - comboAt) / 0.12));
  drawCounter(ctx, combo, 250, 50, 56, WHITE, comboScale, combo === 0 ? 0.35 : 1);
  text(ctx, '连击', 250, 92, 20, SECONDARY);
  if (shieldTotal > 0) {
    const pulse = 1 - clamp((time - shieldAt) / 0.3);
    drawCounter(ctx, '抵免 ' + shieldLeft, 900, 44, 24, pulse > 0 ? ACCENT : SECONDARY,
      1 + 0.2 * pulse, shieldLeft === 0 ? 0.35 : 1);
  }
}

function mountSurface(container, { resume, retry, quit }) {
  const root = document.createElement('div');
  root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;' +
    'background:#0B1026;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
  const shade = document.createElement('div');
  shade.style.cssText = 'position:absolute;inset:0;display:none;align-items:center;' +
    'justify-content:center;gap:20px;flex-wrap:wrap;background:rgba(11,16,38,0.78);' +
    'color:white;font:700 100px ' + FONT + ';';
  const buttons = [makeButton('继续', resume), makeButton('重来', retry), makeButton('退出', quit)];
  const digit = document.createElement('span');
  shade.append(...buttons, digit);
  root.append(canvas, shade);
  container.append(root);

  function overlay(value) {
    shade.style.display = value === null ? 'none' : 'flex';
    for (const button of buttons) button.hidden = value !== 'paused';
    digit.hidden = value === 'paused';
    digit.textContent = typeof value === 'number' ? String(value) : '';
  }
  function remove() {
    for (const button of buttons) button.onclick = null;
    root.remove();
  }
  return { canvas, overlay, remove };
}

export function createRenderer(container, chart, meta, settings, judge, controls) {
  const { topInsetPx } = settings;
  const { canvas, overlay, remove } = mountSurface(container, controls);
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = document.createElement('canvas');
  const sprites = makeSprites();
  const slots = chart.notes.map(note => ({
    note, track: note.path ? makeTrack(note) : null,
    hitTime: note.t, flash: -Infinity, alpha: 0, holding: false,
  }));
  const approach = chart.approachMs / 1000;
  const visible = [];
  const effects = [];
  let first = 0;
  const counters = { comboAt: -Infinity, shieldAt: -Infinity, shieldTotal: settings.missShield ?? 0 };
  let lastTime, lastState;
  let scale, left, top;

  function effect(event, start, shielded) {
    if (event.kind === 'end') return;
    const slot = slots[event.noteId - 1];
    const { note } = slot;
    let { x, y } = note;
    if (event.kind === 'tick' && event.ok) {
      counters.comboAt = slot.flash = start;
      return;
    }
    const result = event.kind === 'head' ? event.result : 'miss';
    let hint = '';
    if (result !== 'miss') {
      counters.comboAt = start;
      slot.hitTime = event.time;
      const error = Math.abs(event.errMs);
      if (settings.showEarlyLate && error >= 5) {
        hint = (event.errMs < 0 ? '早 ' : '晚 ') + Math.round(error);
      }
    } else if (event.kind === 'tick' && note.type === 'slide') {
      [x, y] = pointOnPath(note.path, (event.time - note.t) / (note.end - note.t));
    }
    if (shielded) counters.comboAt = counters.shieldAt = start;
    effects.push({ x, y, start, result: shielded ? 'great' : result, hint, type: note.type });
  }

  function draw(time, state) {
    lastTime = time;
    lastState = state;
    if (!scale) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(background, 0, 0);
    if (state.feverActive) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.setTransform(scale, 0, 0, scale, left, top);

    while (first < slots.length && judge.noteState(first + 1) === 'done') first++;
    visible.length = 0;
    for (let i = first; i < slots.length; i++) {
      const slot = slots[i];
      const age = time - (slot.note.t - approach);
      if (age < 0) break;
      const status = judge.noteState(slot.note.id);
      if (status === 'done') continue;
      slot.holding = status === 'holding';
      slot.alpha = clamp(age / 0.15);
      visible.push(slot);
      if (slot.track) drawTrack(ctx, slot, time);
    }
    for (let i = visible.length - 1; i >= 0; i--) {
      const { note, alpha, holding } = visible[i];
      if (holding) continue;
      ctx.globalAlpha = alpha;
      stamp(ctx, sprites[note.type].target, note.x, note.y, RING_R);
      ctx.globalAlpha = alpha * 0.9;
      text(ctx, note.label, note.x, note.y, note.label >= 10 ? 46 : 56, WHITE);
    }
    for (let i = visible.length - 1; i >= 0; i--) {
      drawBall(ctx, visible[i], time, chart.approachMs, sprites);
    }
    drawEffects(ctx, effects, time, sprites);
    drawStatus(ctx, state, time, meta.durationSec, counters);
    if (time >= -LEAD_IN_SEC && time < 0) {
      ctx.globalAlpha = clamp(-time / 0.5);
      text(ctx, meta.title, FIELD_W / 2, FIELD_H / 2 - 26, 54, WHITE);
      text(ctx, meta.artist, FIELD_W / 2, FIELD_H / 2 + 42, 30, SECONDARY);
      ctx.globalAlpha = 1;
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio, 2);
    const transform = fieldTransform(rect.width, rect.height, topInsetPx);
    scale = transform.scale * dpr;
    left = transform.left * dpr;
    top = transform.top * dpr;
    if (!scale) return;
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (canvas.width !== width || canvas.height !== height || background.width !== width ||
        background.height !== height || !lastState) {
      canvas.width = background.width = width;
      canvas.height = background.height = height;
      paintBackground(background);
    }
    if (lastState) draw(lastTime, lastState);
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  window.addEventListener('resize', resize);

  function destroy() {
    observer.disconnect();
    window.removeEventListener('resize', resize);
    remove();
  }
  return { canvas, overlay, effect, draw, destroy };
}
