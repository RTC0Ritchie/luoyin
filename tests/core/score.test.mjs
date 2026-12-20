import test from 'node:test';
import assert from 'node:assert/strict';
import { createScore } from '../../app/js/core/score.js';
import { close } from './helpers.mjs';

function head(result, time, errMs = 0) {
  return { kind: 'head', noteId: time, result, errMs: result === 'miss' ? null : errMs, time };
}

function beat(ok, time) {
  return { kind: 'tick', noteId: Math.floor(time), index: 0, ok, time };
}

test('三档头命中和节拍点的基础分、能量，结束事件不再计分', () => {
  const score = createScore(3);
  for (const [event, delta, gauge, combo] of [
    [head('gold', 1), 300, 5, 1],
    [head('perfect', 2, 60), 200, 8, 2],
    [head('great', 3, 90), 100, 9, 3],
    [beat(true, 3.25), 100, 11, 4],
    [{ kind: 'end', noteId: 3, completed: true, time: 3.5 }, 0, 11, 4],
  ]) {
    assert.deepEqual(score.apply(event), {
      scoreDelta: delta, combo, multiplier: 1, feverActive: false,
      feverStarted: false, feverEnded: false, feverGauge: gauge,
    });
  }
  assert.deepEqual(score.snapshot(), {
    score: 700, combo: 4, maxCombo: 4, feverActive: false, feverGauge: 11, feverRemainingSec: 0,
  });
});

test('按增加后的连击数计算 24→25、49→50、99→100 的倍率', () => {
  const score = createScore(100);
  const expected = new Map([[24, 1], [25, 1.2], [49, 1.2], [50, 1.5], [99, 1.5], [100, 1.8]]);
  for (let n = 1; n <= 100; n++) {
    const change = score.apply(head('great', n, 100));
    if (expected.has(n)) {
      assert.equal(change.combo, n);
      assert.equal(change.multiplier, expected.get(n));
      assert.equal(change.scoreDelta, 100 * expected.get(n));
    }
  }
  assert.equal(score.result().score, 24 * 100 + 25 * 120 + 50 * 150 + 180);
});

function charge(score, count) {
  for (let i = 1; i <= count; i++) score.apply(head('gold', i));
}

test('第 50 个绝佳触发共鸣并当次翻倍，20 秒内不再积累能量', () => {
  const score = createScore(53);
  charge(score, 49);
  assert.equal(score.snapshot().feverGauge, 245);
  assert.deepEqual(score.apply(head('gold', 50)), {
    scoreDelta: 900, combo: 50, multiplier: 1.5, feverActive: true,
    feverStarted: true, feverEnded: false, feverGauge: 0,
  });
  assert.deepEqual(score.snapshot(), {
    score: 17100, combo: 50, maxCombo: 50, feverActive: true, feverGauge: 0, feverRemainingSec: 20,
  });
  assert.equal(score.apply(beat(true, 50.5)).scoreDelta, 300);
  assert.equal(score.apply(head('perfect', 51, -60)).scoreDelta, 600);
  assert.equal(score.apply(head('gold', 52)).feverGauge, 0);
  assert.equal(score.result().feverCount, 1);
  assert.deepEqual(score.tick(69.5), { feverActive: true, feverEnded: false, feverRemainingSec: 0.5 });
  assert.equal(score.snapshot().feverRemainingSec, 0.5);
  assert.deepEqual(score.tick(70), { feverActive: false, feverEnded: true, feverRemainingSec: 0 });
  assert.deepEqual(score.tick(71), { feverActive: false, feverEnded: false, feverRemainingSec: 0 });
  const next = score.apply(head('gold', 72));
  assert.equal(next.scoreDelta, 450);
  assert.equal(next.feverGauge, 5);
});

test('节拍点也能触发共鸣，跨过共鸣结束时刻的下一次命中正常计分', () => {
  const score = createScore(51);
  charge(score, 49);
  score.apply(head('perfect', 50, 40));
  const trigger = score.apply(beat(true, 50.5));
  assert.equal(trigger.feverStarted, true);
  assert.equal(trigger.scoreDelta, 300);
  const next = score.apply(head('gold', 70.5));
  assert.equal(next.feverEnded, true);
  assert.equal(next.feverActive, false);
  assert.equal(next.scoreDelta, 450);
  assert.equal(next.feverGauge, 5);
});

for (const [name, event] of [['头错过', head('miss', 51)], ['节拍点失败', beat(false, 50.5)]]) {
  test(`共鸣中${name}立即结束共鸣并重置连击`, () => {
    const score = createScore(52);
    charge(score, 50);
    assert.deepEqual(score.apply(event), {
      scoreDelta: 0, combo: 0, multiplier: 1, feverActive: false,
      feverStarted: false, feverEnded: true, feverGauge: 0,
    });
    assert.equal(score.snapshot().feverRemainingSec, 0);
    assert.equal(score.result().maxCombo, 50);
    assert.equal(score.result().counts.miss, 1);
    assert.equal(score.apply(head('gold', 52)).feverGauge, 5);
  });
}

test('非共鸣时错过减 10 能量，最低为零，失败的 end 不重复扣罚', () => {
  const score = createScore(4);
  charge(score, 3);
  assert.equal(score.apply(beat(false, 3.25)).feverGauge, 5);
  assert.equal(score.apply({ kind: 'end', noteId: 3, completed: false, time: 3.25 }).feverGauge, 5);
  assert.equal(score.apply(head('miss', 4)).feverGauge, 0);
  assert.equal(score.result().counts.miss, 2);
  assert.equal(score.result().fullCombo, false);
});

for (const [rating, gold, great, miss] of [
  ['SSS', 60, 0, 0], ['SS', 40, 5, 0], ['S', 20, 10, 2], ['A', 19, 20, 5],
  ['B', 80, 0, 10], ['C', 0, 0, 20], ['D', 0, 0, 21],
]) {
  test(`评级 ${rating} 的边界及优先顺序`, () => {
    const score = createScore(100);
    let n = 0;
    for (const [kind, count, err] of [
      ['gold', gold, 0], ['great', great, 80], ['miss', miss, null],
      ['perfect', 100 - gold - great - miss, 60],
    ]) {
      for (let i = 0; i < count; i++) score.apply(head(kind, ++n, err));
    }
    assert.equal(score.result().rating, rating);
    assert.equal(score.result().fullCombo, miss === 0);
  });
}

test('结算只对命中的头计算带符号均值、总体标准差和早晚次数', () => {
  const score = createScore(5);
  for (const event of [
    head('gold', 1, -20), beat(true, 1.25), head('perfect', 2, 60),
    head('great', 3, -100), head('gold', 4, 0), beat(false, 4.25), head('miss', 5),
  ]) score.apply(event);
  const { meanErrMs, stdErrMs, ...summary } = score.result();
  close(meanErrMs, -15);
  close(stdErrMs, Math.sqrt(3275));
  assert.deepEqual(summary, {
    score: 1000, rating: 'D', fullCombo: false, maxCombo: 5, noteCount: 5,
    counts: { gold: 2, perfect: 1, great: 1, miss: 2 }, tickOk: 1,
    feverCount: 0, earlyCount: 2, lateCount: 1,
  });
});

test('全错过时偏差统计为零', () => {
  const score = createScore(1);
  score.apply(head('miss', 1));
  const { meanErrMs, stdErrMs, earlyCount, lateCount } = score.result();
  assert.deepEqual([meanErrMs, stdErrMs, earlyCount, lateCount], [0, 0, 0, 0]);
});
