import test from 'node:test';
import assert from 'node:assert/strict';
import { createClockCore, createFakeClockCore } from '../../app/js/game/clock.js';

test('每 16.7 ms 采样一次跳幅为 23 ms 的时钟，帧间换算误差不超过 1 ms', () => {
  const clock = createClockCore();
  for (let frame = 0; frame < 600; frame++) {
    const perfMs = frame * 16.7;
    const ctxTime = 5 + Math.floor(perfMs / 23) * 0.023;
    clock.sample(ctxTime, perfMs);
    for (const ms of [perfMs, perfMs + 8]) {
      assert.ok(Math.abs(clock.ctxTimeAt(ms) - (5 + ms / 1000)) <= 0.001, `第 ${frame} 帧`);
    }
  }
});

test('恰好 2000 ms 的采样仍有效，过期后改用窗口内的次大值', () => {
  const clock = createClockCore();
  clock.sample(10, 0);
  clock.sample(10.5, 1000);
  clock.sample(11, 2000);
  assert.equal(clock.ctxTimeAt(2000), 12);
  clock.sample(11, 2001);
  assert.equal(clock.ctxTimeAt(2000), 11.5);
});

test('无采样时返回 NaN，重置采样保留歌曲起点', () => {
  const clock = createClockCore();
  assert.ok(Number.isNaN(clock.ctxTimeAt(0)));
  clock.setSongStart(8.5);
  clock.sample(7, 1000);
  assert.equal(clock.engineSongTime(1250), -1.25);
  assert.equal(clock.engineSongTime(3500), 1);
  clock.reset();
  assert.ok(Number.isNaN(clock.ctxTimeAt(3500)));
  assert.ok(Number.isNaN(clock.engineSongTime(3500)));
  clock.sample(9, 8000);
  assert.equal(clock.engineSongTime(8250), 0.75);
});

test('假时钟直接将毫秒换为秒，采样和重置不影响换算', () => {
  const clock = createFakeClockCore();
  assert.equal(clock.ctxTimeAt(1250), 1.25);
  clock.setSongStart(2.5);
  clock.sample(99, 1250);
  assert.equal(clock.engineSongTime(1250), -1.25);
  clock.reset();
  assert.equal(clock.ctxTimeAt(3000), 3);
  assert.equal(clock.engineSongTime(3000), 0.5);
});
