import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareChart } from '../../app/js/core/chart.js';
import { createJudge } from '../../app/js/core/judge.js';
import { close, fixture } from './helpers.mjs';

function single(type = 'tap', changes = {}) {
  const chart = fixture();
  const extra = type === 'tap' ? {} : {
    end: 3, ticks: [2.25, 2.5, 2.75], path: [[300, 400], [700, 400]],
  };
  chart.notes = [{ ...chart.notes[0], type, ...extra, ...changes }];
  return createJudge(prepareChart(chart));
}

function tick(index, ok = true) {
  return { kind: 'tick', noteId: 1, index, ok, time: 2.25 + index * 0.25 };
}

function end(completed, time) {
  return { kind: 'end', noteId: 1, completed, time };
}

for (const [ms, expected] of [
  [0, 'gold'], [30, 'gold'], [35, 'gold'], [36, 'perfect'], [60, 'perfect'],
  [70, 'perfect'], [71, 'great'], [100, 'great'], [120, 'great'], [121, null], [130, null],
]) {
  test(`头判定误差 ±${ms} ms，${expected ?? '不命中'}`, () => {
    for (const err of ms === 0 ? [0] : [-ms, ms]) {
      const judge = single();
      const time = 2 + err / 1000;
      const events = judge.pointerDown(1, time, 300, 400);
      if (!expected) {
        assert.deepEqual(events, []);
        assert.equal(judge.noteState(1), 'pending');
      } else {
        assert.equal(events.length, 1);
        const { errMs, ...head } = events[0];
        close(errMs, err);
        assert.deepEqual(head, { kind: 'head', noteId: 1, result: expected, time });
        assert.equal(judge.noteState(1), 'done');
        assert.equal(judge.isFinished(), true);
      }
    }
  });
}

test('按下距圈心 90 或 100 命中，110 不命中', () => {
  for (const radius of [90, 100, 110]) {
    const events = single().pointerDown(1, 2, 300 + 0.6 * radius, 400 + 0.8 * radius);
    assert.equal(events.length, radius <= 100 ? 1 : 0);
  }
});

test('空按、移动和抬起均无事件，也不影响之后的命中', () => {
  const judge = single();
  assert.deepEqual(judge.pointerDown(1, 1, 300, 400), []);
  assert.deepEqual(judge.pointerMove(1, 1.95, 300, 400), []);
  assert.deepEqual(judge.pointerUp(1, 1.97), []);
  assert.deepEqual(judge.pointerDown(2, 2, 700, 700), []);
  assert.equal(judge.pointerDown(3, 2, 300, 400)[0].result, 'gold');
  assert.deepEqual(judge.pointerDown(4, 2, 300, 400), []);
});

function twoTaps() {
  const chart = fixture();
  chart.notes.length = 2;
  Object.assign(chart.notes[1], { t: 2.16, x: 390, y: 400, dir: 180 });
  return prepareChart(chart);
}

test('两个候选只命中较早的一个，即使它更远', () => {
  const judge = createJudge(twoTaps());
  assert.deepEqual(judge.pointerDown(1, 2.1, 390, 400).map(e => e.noteId), [1]);
  assert.equal(judge.noteState(2), 'pending');
  assert.equal(judge.isFinished(), false);
  assert.equal(judge.pointerDown(2, 2.16, 390, 400)[0].noteId, 2);
  assert.equal(judge.isFinished(), true);
});

test('按第 6.1 节单独验证同一时刻的候选优先取最近者', () => {
  const prepared = twoTaps();
  prepared.notes[1].t = 2;
  const judge = createJudge(prepared);
  assert.deepEqual(judge.pointerDown(1, 2, 380, 400).map(e => e.noteId), [2]);
  assert.equal(judge.isFinished(), false);
});

test('错过须严格超过判定半窗和缓冲，事件时刻不含缓冲', () => {
  const judge = single();
  assert.equal(judge.isFinished(), false);
  assert.deepEqual(judge.advance(2.169), []);
  assert.deepEqual(judge.advance(2.170), []);
  assert.deepEqual(judge.advance(2.171), [
    { kind: 'head', noteId: 1, result: 'miss', time: 2.12, errMs: null },
  ]);
  assert.equal(judge.isFinished(), true);
  assert.deepEqual(judge.advance(3), []);
});

test('按下时间戳比上次 advance 早 40 ms 仍可正确判定', () => {
  const judge = single();
  assert.deepEqual(judge.advance(2.16), []);
  const [event] = judge.pointerDown(1, 2.12, 300, 400);
  assert.equal(event.result, 'great');
  assert.equal(event.time, 2.12);
  close(event.errMs, 120);
  assert.deepEqual(judge.advance(2.2), []);
});

test('长按一直停在圈心，不受装饰路径影响，逐点成功并在 end 完成', () => {
  const judge = single('hold');
  assert.equal(judge.holderOf(1), null);
  judge.pointerDown(7, 2, 300, 400);
  assert.equal(judge.noteState(1), 'holding');
  assert.equal(judge.holderOf(1), 7);
  assert.deepEqual(judge.advance(2.299), []);
  assert.deepEqual(judge.advance(2.3), [tick(0)]);
  assert.deepEqual(judge.advance(2.55), [tick(1)]);
  assert.deepEqual(judge.advance(2.8), [tick(2)]);
  assert.equal(judge.isFinished(), false);
  assert.deepEqual(judge.advance(2.999), []);
  assert.deepEqual(judge.advance(3), [end(true, 3)]);
  assert.equal(judge.holderOf(1), null);
  assert.equal(judge.noteState(1), 'done');
  assert.equal(judge.isFinished(), true);
});

test('长按中途抬手后下一拍失败，复用同一指针编号也无法补救', () => {
  const judge = single('hold');
  judge.pointerDown(1, 2, 300, 400);
  assert.deepEqual(judge.advance(2.3), [tick(0)]);
  assert.deepEqual(judge.pointerUp(1, 2.35), []);
  assert.deepEqual(judge.pointerDown(1, 2.4, 300, 400), []);
  assert.deepEqual(judge.advance(2.54), []);
  assert.deepEqual(judge.advance(2.55), [tick(1, false), end(false, 2.5)]);
  assert.equal(judge.isFinished(), true);
  assert.deepEqual(judge.advance(4), []);
});

for (const radius of [120, 130, 140]) {
  test(`长按移动到距圈心 ${radius} 处，按持有者位置判定`, () => {
    const judge = single('hold');
    judge.pointerDown(3, 2, 300, 400);
    judge.pointerDown(4, 2.1, 300, 400);
    assert.deepEqual(judge.pointerMove(3, 2.2, 300 + radius, 400), []);
    judge.pointerMove(4, 2.2, 300, 400);
    const expected = radius <= 130
      ? [tick(0), tick(1), tick(2), end(true, 3)]
      : [tick(0, false), end(false, 2.25)];
    assert.deepEqual(judge.advance(3), expected);
    assert.deepEqual(judge.advance(4), []);
  });
}

test('滑动沿折线按弧长匀速移动，全部节拍点成功', () => {
  const judge = single('slide', { path: [[300, 400], [350, 400], [350, 750]] });
  judge.pointerDown(1, 2, 300, 400);
  judge.pointerMove(1, 2.125, 350, 400);
  judge.pointerMove(1, 2.25, 350, 450);
  judge.pointerMove(1, 2.5, 350, 550);
  judge.pointerMove(1, 2.75, 350, 650);
  judge.pointerMove(1, 3, 350, 750);
  assert.deepEqual(judge.advance(3), [tick(0), tick(1), tick(2), end(true, 3)]);
});

test('滑动停在起点，期望点离开容许半径后立即结束', () => {
  const judge = single('slide');
  judge.pointerDown(1, 2, 300, 400);
  assert.deepEqual(judge.advance(3), [tick(0), tick(1, false), end(false, 2.5)]);
});

test('滑动取节拍点前后的样本插值，两个样本单独使用均偏离目标 200', () => {
  const judge = single('slide', { ticks: [2.5] });
  judge.pointerDown(1, 2, 300, 400);
  judge.pointerMove(1, 2.46, 300, 400);
  assert.deepEqual(judge.advance(2.54), []);
  judge.pointerMove(1, 2.54, 700, 400);
  assert.deepEqual(judge.advance(2.55), [{ ...tick(0), time: 2.5 }]);
  assert.deepEqual(judge.advance(3), [end(true, 3)]);
});

test('滑动距轨道期望点恰好 140 成功，超过 140 失败', () => {
  for (const distance of [140, 141]) {
    const judge = single('slide');
    judge.pointerDown(1, 2, 300, 400);
    judge.pointerMove(1, 2.25, 400, 400 + distance);
    assert.deepEqual(judge.advance(2.3)[0], tick(0, distance === 140));
  }
});

for (const type of ['hold', 'slide']) {
  test(`${type} 错过头时仅产生一个 head miss`, () => {
    const judge = single(type);
    assert.deepEqual(judge.advance(2.171), [
      { kind: 'head', noteId: 1, result: 'miss', errMs: null, time: 2.12 },
    ]);
    assert.equal(judge.isFinished(), true);
    assert.deepEqual(judge.advance(4), []);
  });
}

test('末拍之后、结算之前抬手，末拍和结束仍成功', () => {
  const judge = single('hold');
  judge.pointerDown(1, 2, 300, 400);
  assert.deepEqual(judge.pointerUp(1, 2.76), []);
  assert.deepEqual(judge.advance(2.8), [tick(0), tick(1), tick(2)]);
  assert.deepEqual(judge.advance(3), [end(true, 3)]);
});

test('末拍距结束不足 50 ms 时等末拍结算，事件保留各自的歌曲时刻', () => {
  const judge = single('hold', { ticks: [2.98] });
  judge.pointerDown(1, 2, 300, 400);
  assert.deepEqual(judge.advance(3), []);
  assert.equal(judge.isFinished(), false);
  assert.deepEqual(judge.advance(3.03), [{ ...tick(0), time: 2.98 }, end(true, 3)]);
});
