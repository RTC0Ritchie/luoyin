import { createAudio } from './audio.js';
import { createClockCore } from './clock.js';
import { eventTimeMs, fieldTransform } from './input.js';
import { FONT, makeButton } from './render.js';

const PERIOD = 60 / 100;
const BEATS = 20;
const LIMIT_MS = 300;

function median(values) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function mountCalibration(container, { currentOffsetMs, onDone }) {
  const audio = createAudio();
  const { ctx } = audio;
  const clock = createClockCore();
  const samples = [];
  const root = document.createElement('div');
  root.style.cssText = 'position:relative;width:100%;height:100%;display:flex;flex-direction:column;gap:32px;' +
    'align-items:center;justify-content:center;color:white;text-align:center;touch-action:none;' +
    'user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;' +
    'background:linear-gradient(#0B1026,#1B1440);font:22px/1.6 ' + FONT + ';';
  const circle = document.createElement('div');
  circle.style.cssText = 'border-radius:50%;box-sizing:border-box;border:8px solid #FFC53D;' +
    'background:rgba(255,197,61,0.18);touch-action:none;';
  const description = document.createElement('div');
  description.style.cssText = 'max-width:90%;white-space:pre-line;';
  const buttons = document.createElement('div');
  buttons.style.cssText = 'display:flex;gap:16px;justify-content:center;flex-wrap:wrap;';
  container.append(root);
  let firstBeat, frameId;
  let destroyed = false;

  const observer = new ResizeObserver(resize);
  observer.observe(root);
  function resize() {
    const { width, height } = root.getBoundingClientRect();
    circle.style.width = circle.style.height = 260 * fieldTransform(width, height).scale + 'px';
  }

  function show(message, ...actions) {
    description.textContent = message;
    buttons.replaceChildren(...actions, makeButton('取消', () => done(null)));
    root.replaceChildren(description, buttons);
  }

  function tap(event) {
    if (event.target.closest('button')) return;
    event.preventDefault();
    const time = clock.ctxTimeAt(eventTimeMs(event));
    if (!Number.isFinite(time) || ctx.state !== 'running') return;
    const index = Math.max(0, Math.min(BEATS - 1, Math.round((time - firstBeat) / PERIOD)));
    const error = (time - (firstBeat + index * PERIOD)) * 1000;
    if (index >= 4 && Math.abs(error) <= LIMIT_MS + 1e-6) samples.push(error);
  }

  function finish() {
    root.removeEventListener('pointerdown', tap);
    audio.destroy();
    const retry = makeButton('重试', start);
    if (samples.length < 10) {
      show('有效敲击太少，请重试', retry);
      return;
    }
    const center = median(samples);
    const offset = Math.round(center);
    const deviation = median(samples.map(value => Math.abs(value - center)));
    let summary = '声音偏移 ' + offset + ' ms\n离散程度 ' + Number(deviation.toFixed(1)) + ' ms';
    if (deviation > 40) summary += '\n敲得不太稳，建议重试';
    show(summary, makeButton('采用这个结果', () => done(offset)), retry);
  }

  function frame() {
    if (ctx.state === 'running') {
      const now = performance.now();
      clock.sample(ctx.currentTime, now);
      if (clock.ctxTimeAt(now) > firstBeat + (BEATS - 1) * PERIOD + LIMIT_MS / 1000) {
        finish();
        return;
      }
    } else {
      clock.reset();
    }
    frameId = requestAnimationFrame(frame);
  }

  async function start() {
    const cancel = makeButton('取消', () => done(null));
    cancel.style.position = 'absolute';
    cancel.style.bottom = '32px';
    root.replaceChildren(circle, cancel);
    resize();
    if (ctx.state !== 'running') await ctx.resume();
    if (destroyed) return;
    clock.reset();
    samples.length = 0;
    firstBeat = ctx.currentTime + 0.1;
    for (let i = 0; i < BEATS; i++) audio.beat(firstBeat + i * PERIOD);
    root.addEventListener('pointerdown', tap, { passive: false });
    frame();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelAnimationFrame(frameId);
    observer.disconnect();
    root.removeEventListener('pointerdown', tap);
    audio.destroy();
    root.remove();
  }

  function done(offset) {
    if (destroyed) return;
    destroy();
    onDone(offset);
  }

  show('戴好你平时用的耳机或外放，跟着节拍声，用手指敲屏幕上的圆。前 4 下不计入。', makeButton('开始', start));
  return { destroy };
}
