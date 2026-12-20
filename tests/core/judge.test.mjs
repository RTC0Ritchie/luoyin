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

function tick(index, ok = true, time = 2.25 + index * 0.25) {
  return { kind: 'tick', noteId: 1, index, ok, time };
}

function end(completed, time) {
  return { kind: 'end', noteId: 1, completed, time };
}

for (const [ms, expected] of [
  [0, 'gold'], [30, 'gold'], [40, 'gold'], [41, 'perfect'], [60, 'perfect'],
  [80, 'perfect'], [81, 'great'], [100, 'great'], [140, 'great'], [141, null],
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

test('按下距圈心 115 命中，116 不命中', () => {
  for (const radius of [115, 116]) {
    const events = single().pointerDown(1, 2, 300 + 0.6 * radius, 400 + 0.8 * radius);
    assert.equal(events.length, radius === 115 ? 1 : 0);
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
  assert.deepEqual(judge.advance(2.189), []);
  assert.deepEqual(judge.advance(2.190), []);
  assert.deepEqual(judge.advance(2.191), [
    { kind: 'head', noteId: 1, result: 'miss', time: 2.140, errMs: null },
  ]);
  assert.equal(judge.isFinished(), true);
  assert.deepEqual(judge.advance(3), []);
});

test('按下时间戳比上次 advance 早 40 ms 仍可正确判定', () => {
  const judge = single();
  assert.deepEqual(judge.advance(2.18), []);
  const [event] = judge.pointerDown(1, 2.14, 300, 400);
  assert.equal(event.result, 'great');
  assert.equal(event.time, 2.14);
  close(event.errMs, 140);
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

for (const radius of [160, 161]) {
  test(`长按移动到距圈心 ${radius} 处，按持有者位置判定`, () => {
    const judge = single('hold');
    judge.pointerDown(3, 2, 300, 400);
    assert.deepEqual(judge.pointerMove(3, 2.05, 300 + radius, 400), []);
    const expected = radius === 160
      ? [tick(0), tick(1), tick(2), end(true, 3)]
      : [tick(0, false), end(false, 2.25)];
    assert.deepEqual(judge.advance(3), expected);
    assert.deepEqual(judge.advance(4), []);
  });
}

function releasedHold(time = 2.30) {
  const judge = single('hold');
  judge.pointerDown(1, 2, 300, 400);
  assert.deepEqual(judge.pointerUp(1, time), []);
  assert.equal(judge.holderOf(1), null);
  assert.deepEqual(judge.advance(time), [tick(0)]);
  return judge;
}

test('长按在第二拍前 100 或 120 ms 抬手，第二拍成功，第三拍失败', () => {
  for (const time of [2.40, 2.38]) {
    const judge = releasedHold(time);
    assert.deepEqual(judge.advance(3), [tick(1), tick(2, false), end(false, 2.75)]);
  }
});

test('长按在第二拍前 130 ms 抬手，第二拍失败并立即结束', () => {
  const judge = releasedHold(2.37);
  assert.deepEqual(judge.advance(2.54), []);
  assert.deepEqual(judge.advance(2.55), [tick(1, false), end(false, 2.5)]);
  assert.equal(judge.isFinished(), true);
  assert.deepEqual(judge.advance(4), []);
});

for (const id of [2, 1]) {
  test(`长按抬手后在 2.48 用${id === 1 ? '相同' : '另一个'}编号重新按下，后两拍成功`, () => {
    const judge = releasedHold();
    assert.deepEqual(judge.pointerDown(id, 2.48, 300, 400), []);
    assert.deepEqual(judge.advance(2.49), []);
    assert.equal(judge.holderOf(1), id);
    assert.deepEqual(judge.advance(3), [tick(1), tick(2), end(true, 3)]);
  });
}

test('长按抬手后在距圈心 200 处按下，不能接手', () => {
  const judge = releasedHold();
  assert.deepEqual(judge.pointerDown(2, 2.48, 500, 400), []);
  assert.equal(judge.holderOf(1), null);
  assert.deepEqual(judge.advance(2.56), [tick(1, false), end(false, 2.5)]);
});

test('第二拍后 40 或 50 ms 接手，仍在检查窗口内', () => {
  for (const time of [2.54, 2.55]) {
    const judge = releasedHold();
    assert.deepEqual(judge.pointerDown(2, time, 300, 400), []);
    assert.deepEqual(judge.advance(2.56), [tick(1)]);
    assert.deepEqual(judge.advance(3), [tick(2), end(true, 3)]);
  }
});

test('第二拍失败后再按下，不能接手已结束的长按', () => {
  const judge = releasedHold();
  assert.deepEqual(judge.advance(2.56), [tick(1, false), end(false, 2.5)]);
  assert.deepEqual(judge.pointerDown(2, 2.57, 300, 400), []);
  assert.equal(judge.holderOf(1), null);
  assert.deepEqual(judge.advance(3), []);
});

test('复用同一编号时，前后两次按下之间没有位置', () => {
  const judge = releasedHold();
  judge.pointerDown(1, 2.56, 300, 400);
  assert.deepEqual(judge.advance(2.56), [tick(1, false), end(false, 2.5)]);
});

test('多个持有者共用检查时刻，最近的持有者抬手后回到上一位', () => {
  const judge = single('hold');
  judge.pointerDown(1, 2, 300, 400);
  judge.pointerDown(2, 2.01, 300, 400);
  assert.equal(judge.holderOf(1), 2);
  judge.pointerMove(2, 2.05, 300, 600);
  judge.pointerMove(1, 2.10, 300, 200);
  judge.pointerUp(2, 2.15);
  assert.equal(judge.holderOf(1), 1);
  judge.pointerMove(1, 2.20, 300, 600);
  // 只有指针 2 的抬手时刻 2.15，指针 1 的插值位置在圈内。
  assert.deepEqual(judge.advance(2.30), [tick(0)]);
});

test('同一次按下命中音符头后不会接手其他长音符', () => {
  const chart = fixture();
  chart.notes.length = 2;
  Object.assign(chart.notes[1], {
    type: 'hold', t: 2.16, x: 420, y: 400, dir: 180,
    end: 3, ticks: [2.5], path: [[420, 400], [700, 400]],
  });
  const judge = createJudge(prepareChart(chart));
  assert.equal(judge.pointerDown(1, 2.10, 420, 400)[0].noteId, 2);
  assert.equal(judge.pointerDown(2, 2.12, 300, 400)[0].noteId, 1);
  assert.equal(judge.holderOf(2), 1);
});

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

function straightSlide() {
  const judge = single('slide', { path: [[300, 400], [900, 400]], ticks: [2.4, 2.8] });
  judge.pointerDown(1, 2, 300, 400);
  return judge;
}

const slideSuccess = [tick(0, true, 2.4), tick(1, true, 2.8), end(true, 3)];

test('滑动停在起点，第一拍成功，第二拍距子折线起点 180 而失败', () => {
  const judge = straightSlide();
  assert.deepEqual(judge.advance(3), [
    tick(0, true, 2.4), tick(1, false, 2.8), end(false, 2.8),
  ]);
});

test('滑动在 2.05 到达终点并停住，两拍都成功', () => {
  const judge = straightSlide();
  judge.pointerMove(1, 2.05, 900, 400);
  assert.deepEqual(judge.advance(3), slideSuccess);
});

function followSlide(offset, lastMs = 3000) {
  const judge = straightSlide();
  for (let ms = 2050; ms <= lastMs; ms += 50) {
    const u = ms / 1000;
    judge.pointerMove(1, u, 300 + 600 * (u - 2), 400 + offset);
  }
  return judge;
}

test('每隔 50 ms 跟随滑动轨道，垂直偏移 160 全部成功，161 第一拍失败', () => {
  assert.deepEqual(followSlide(160).advance(3), slideSuccess);
  assert.deepEqual(followSlide(161).advance(3), [tick(0, false, 2.4), end(false, 2.4)]);
});

test('跟随滑动轨道到 2.70 抬手，提前 100 ms 仍能完成第二拍', () => {
  const judge = followSlide(0, 2700);
  judge.pointerUp(1, 2.70);
  assert.deepEqual(judge.advance(3), slideSuccess);
});

test('折线滑动按各线段的最短距离判断，转角外的延长线不算轨道', () => {
  for (const [x, y, ok] of [[500, 420, true], [700, 400, false]]) {
    const judge = single('slide', { path: [[300, 400], [500, 400], [500, 700]], ticks: [2.5] });
    judge.pointerDown(1, 2, 300, 400);
    judge.pointerMove(1, 2.45, x, y);
    assert.deepEqual(judge.advance(3), [tick(0, ok, 2.5), end(ok, ok ? 3 : 2.5)]);
  }
});

test('滑动取节拍点前后的样本插值，两个样本单独使用均偏离轨道 200', () => {
  const judge = single('slide', { ticks: [2.5] });
  judge.pointerDown(1, 2, 300, 400);
  judge.pointerMove(1, 2.46, 500, 200);
  assert.deepEqual(judge.advance(2.54), []);
  judge.pointerMove(1, 2.54, 500, 600);
  assert.deepEqual(judge.advance(2.55), [tick(0, true, 2.5)]);
  assert.deepEqual(judge.advance(3), [end(true, 3)]);
});

for (const type of ['hold', 'slide']) {
  test(`${type} 错过头时仅产生一个 head miss`, () => {
    const judge = single(type);
    assert.deepEqual(judge.advance(2.191), [
      { kind: 'head', noteId: 1, result: 'miss', errMs: null, time: 2.140 },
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
