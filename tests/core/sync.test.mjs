import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { decodeSync, measureLead } from '../../app/js/core/sync.js';

const sampleRate = 44100;

function signal(seed) {
  const samples = new Float32Array(20 * sampleRate);
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = 2 * seed / 0x100000000 - 1;
    const t = i / sampleRate;
    samples[i] = noise * (0.2 + 0.8 * Math.abs(Math.sin(2 * Math.PI * 3 * t)));
  }
  return samples;
}

function makeSync(samples, startSec) {
  const count = 4096;
  const p0 = Math.round(startSec * sampleRate);
  const ref = new Float64Array(count);
  let peak = 0;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = 0; k < 8; k++) sum += samples[p0 + 8 * i + k];
    ref[i] = sum / 8;
    peak = Math.max(peak, Math.abs(ref[i]));
  }
  const scale = peak === 0 ? 1 : 32767 / peak;
  const quantized = Int16Array.from(ref, value => Math.round(value * scale));
  const bytes = Buffer.alloc(2 * count);
  for (let i = 0; i < count; i++) bytes.writeInt16LE(quantized[i], 2 * i);
  const sync = { rate: sampleRate / 8, count, startSec, data: bytes.toString('base64') };
  return { sync, quantized };
}

function pad(samples, length) {
  const padded = new Float32Array(samples.length + length);
  padded.set(samples, length);
  return padded;
}

function resample(samples, rate) {
  const result = new Float32Array(Math.round(samples.length * rate / sampleRate));
  for (let i = 0; i < result.length; i++) {
    const x = i * sampleRate / rate;
    const k = Math.floor(x);
    const next = samples[k + 1] ?? samples[k];
    result[i] = samples[k] + (next - samples[k]) * (x - k);
  }
  return result;
}

const a = signal(20261220);
const { sync, quantized } = makeSync(a, 6.0);

function checkLead(result, expected, tolerance = 0.00013) {
  assert.equal(result.ok, true, `相关系数 ${result.score}`);
  assert.ok(Math.abs(result.leadSec - expected) <= tolerance,
    `实测 ${result.leadSec} 秒，预期 ${expected} 秒`);
}

test('decodeSync 逐项还原 4096 个小端有符号采样', () => {
  const decoded = decodeSync(sync);
  assert.equal(decoded.length, 4096);
  assert.deepEqual(decoded, quantized);
});

test('原始信号的延迟为零，相关系数至少为 0.99', () => {
  const result = measureLead([a], sampleRate, sync);
  checkLead(result, 0);
  assert.ok(result.score >= 0.99);
});

for (const shift of [1105, -529, 2257]) {
  test(`测出 ${shift} 个采样的偏移`, () => {
    const b = shift > 0 ? pad(a, shift) : a.subarray(-shift);
    checkLead(measureLead([b], sampleRate, sync), shift / sampleRate);
  });
}

test('线性重采样到 48000 Hz 后在 500 ms 内测出延迟', t => {
  const b = resample(pad(a, 1105), 48000);
  const start = performance.now();
  const result = measureLead([b], 48000, sync);
  const elapsed = performance.now() - start;
  t.diagnostic(`measureLead 耗时 ${elapsed.toFixed(2)} ms`);
  assert.ok(elapsed < 500);
  checkLead(result, 1105 / sampleRate, 0.0002);
});

test('双声道取平均后与单声道一样对齐', () => {
  const right = a.map(value => 0.5 * value);
  checkLead(measureLead([a, right], sampleRate, sync), 0);
});

test('无关信号对齐失败，延迟回退为零', () => {
  const result = measureLead([signal(12345)], sampleRate, sync);
  assert.equal(result.ok, false);
  assert.equal(result.leadSec, 0);
});

test('缓冲区只有 3 秒，参考位置越界时按静音处理', () => {
  const result = measureLead([a.subarray(0, 3 * sampleRate)], sampleRate, sync);
  assert.deepEqual(result, { leadSec: 0, score: 0, ok: false });
});
