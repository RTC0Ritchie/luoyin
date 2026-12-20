import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareChart, pointOnPath } from '../../app/js/core/chart.js';
import { createJudge } from '../../app/js/core/judge.js';
import { createScore } from '../../app/js/core/score.js';
import { close, fixture } from './helpers.mjs';

function simulate(chart, delayMs) {
  const judge = createJudge(chart);
  const score = createScore(chart.notes.length);
  const inputs = [];
  for (const note of chart.notes) {
    const down = note.t + delayMs / 1000;
    inputs.push({ time: down, send: () => judge.pointerDown(note.id, down, note.x, note.y) });
    if (note.type === 'slide') {
      for (let ms = 16; down + ms / 1000 < note.end; ms += 16) {
        const time = down + ms / 1000;
        const [x, y] = pointOnPath(note.path, (time - down) / (note.end - down));
        inputs.push({ time, send: () => judge.pointerMove(note.id, time, x, y) });
      }
    }
    const up = note.type === 'tap' ? down + 0.01 : note.end;
    inputs.push({ time: up, send: () => judge.pointerUp(note.id, up) });
  }

  let index = 0;
  const ends = [];
  function accept(events) {
    for (const event of events) {
      score.apply(event);
      if (event.kind === 'end') ends.push(event);
    }
  }
  for (let ms = 0; ms <= chart.lastTime * 1000 + 200; ms += 16) {
    const now = ms / 1000;
    while (index < inputs.length && inputs[index].time <= now) {
      accept(inputs[index++].send());
    }
    accept(judge.advance(now));
    score.tick(now);
  }
  assert.equal(index, inputs.length);
  assert.equal(judge.isFinished(), true);
  assert.deepEqual(ends, chart.notes.filter(n => n.type !== 'tap').map(n => ({
    kind: 'end', noteId: n.id, completed: true, time: n.end,
  })));
  return { result: score.result(), combo: score.snapshot().combo };
}

// 全部 perfect 时 goldRate = 0，达不到 S 的 20%，missRate 和 greatRate 都为 0，故为 A。
for (const [delayMs, expected, rating] of [[0, 'gold', 'SSS'], [60, 'perfect', 'A']]) {
  test(`每 16 ms 推进，全部按下延后 ${delayMs} ms 时全连并获得 ${rating}`, () => {
    const chart = prepareChart(fixture());
    const { result, combo } = simulate(chart, delayMs);
    const heads = chart.notes.length;
    const ticks = chart.notes.reduce((total, note) => total + (note.ticks?.length ?? 0), 0);
    assert.equal(result.counts[expected], heads);
    assert.equal(result.counts.miss, 0);
    assert.equal(result.fullCombo, true);
    assert.equal(result.rating, rating);
    assert.equal(result.tickOk, ticks);
    assert.equal(combo, heads + ticks);
    assert.equal(result.maxCombo, heads + ticks);
    assert.equal(result.score, (delayMs ? 200 : 300) * heads + 100 * ticks);
    close(result.meanErrMs, delayMs);
    close(result.stdErrMs, 0);
  });
}
