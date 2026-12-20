import { clampStep } from '../store/settings.js';
import { formatBpm, formatDuration } from './format.js';

export const difficulties = ['easy', 'normal', 'hard'];

export function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function group(className, ...children) {
  const node = el('div', className);
  node.append(...children);
  return node;
}

export function button(label, onClick, kind = 'secondary') {
  const node = el('button', 'button ' + kind, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export function songTiming(manifest) {
  const timing = el('span', 'timing');
  timing.append(
    el('span', '', formatDuration(manifest.durationSec)),
    el('span', '', formatBpm(manifest.bpm) + ' BPM'),
  );
  return timing;
}

export function stepper(label, value, max, onChange) {
  const display = el('output');
  const minus = button('−', () => adjust(-5));
  const plus = button('+', () => adjust(5));
  minus.setAttribute('aria-label', '减小' + label);
  plus.setAttribute('aria-label', '增大' + label);
  function render() {
    display.textContent = value + ' ms';
    minus.disabled = value <= -100;
    plus.disabled = value >= max;
  }
  function adjust(delta) {
    value = clampStep(value, delta, -100, max);
    render();
    onChange(value);
  }
  render();
  return group('stepper', minus, display, plus);
}
