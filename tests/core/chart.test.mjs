import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ballState, pathLength, pointOnPath, prepareChart, validateChart,
} from '../../app/js/core/chart.js';
import { close, fixture } from './helpers.mjs';

test('小谱面满足音符数量、分组、难度和全部校验规则', () => {
  const chart = fixture();
  assert.deepEqual(validateChart(chart), { ok: true, errors: [] });
  assert.equal(chart.difficulty, 'normal');
  assert.equal(chart.approachMs, 900);
  assert.equal(chart.notes[0].t, 2);
  assert.equal(chart.notes.length, 12);
  assert.deepEqual([...new Set(chart.notes.map(n => n.group))], [1, 2]);
  for (const [type, count] of [['tap', 8], ['hold', 2], ['slide', 2]]) {
    assert.equal(chart.notes.filter(n => n.type === type).length, count);
  }
});

const invalidCases = [
  [1, '格式版本错误', c => { c.formatVersion = 2; }],
  [1, '难度无效', c => { c.difficulty = 'other'; }],
  [1, '等级不是整数', c => { c.level = 1.5; }],
  [1, '等级过高', c => { c.level = 11; }],
  [2, '飞行时间过短', c => { c.approachMs = 499; }],
  [2, '飞行时间过长', c => { c.approachMs = 1501; }],
  [2, '飞行时间不是整数', c => { c.approachMs = 900.5; }],
  [3, '空谱面', c => { c.notes = []; }],
  [3, '音符乱序', c => { c.notes[1].t = 1.8; }],
  [3, '编号不连续', c => { c.notes[1].id = 9; }],
  [4, '时间早于 1 秒', c => { c.notes[0].t = 0.999; }],
  [4, '时间小数位过多', c => { c.notes[0].t = 2.0001; }],
  [4, '时间不是数值', c => { c.notes[0].t = '2'; }],
  [5, '两个头相距 119 ms', c => { c.notes[1].t = 2.119; }],
  [5, '乱序数组中不相邻的音符头重合', c => { c.notes[3].t = 2; }],
  [6, '圈心横坐标越界', c => { c.notes[0].x = 129; }],
  [6, '圈心纵坐标越界', c => { c.notes[0].y = 741; }],
  [6, '圈心坐标不是整数', c => { c.notes[0].x = 200.1; }],
  [7, '角度越界', c => { c.notes[0].dir = 360; }],
  [7, '角度不是整数', c => { c.notes[0].dir = 1.5; }],
  [7, '起点越过左边界', c => { c.notes[0].dir = 180; }],
  [7, '起点落入状态栏', c => { c.notes[0].dir = 270; }],
  [8, '组号不从 1 开始', c => { c.notes[0].group = 2; }],
  [8, '组号跳跃', c => { c.notes[6].group = 3; }],
  [8, '组号回退', c => { c.notes[11].group = 1; }],
  [8, '新组序号未重置', c => { c.notes[6].label = 7; }],
  [8, '组内序号重复', c => { c.notes[1].label = 1; }],
  [9, '点按带有 end', c => { c.notes[0].end = null; }],
  [9, '点按带有 ticks', c => { c.notes[0].ticks = []; }],
  [9, '点按带有 path', c => { c.notes[0].path = []; }],
  [10, '缺失结束时刻', c => { delete c.notes[2].end; }],
  [10, '持续时间不足', c => { Object.assign(c.notes[2], { end: 3.299, ticks: [3.15] }); }],
  [10, '节拍点为空', c => { c.notes[2].ticks = []; }],
  [10, '节拍点在头上', c => { c.notes[2].ticks = [3]; }],
  [10, '节拍点落在结尾', c => { c.notes[2].ticks = [4]; }],
  [10, '节拍点间隔不足', c => { c.notes[2].ticks = [3.1, 3.249]; }],
  [10, '节拍点逆序', c => { c.notes[2].ticks = [3.5, 3.2]; }],
  [10, '缺失路径', c => { delete c.notes[5].path; }],
  [10, '路径只有一个顶点', c => { c.notes[2].path.length = 1; }],
  [10, '路径起点偏离圈心', c => { c.notes[2].path[0][0]--; }],
  [10, '顶点不在路径区', c => { c.notes[2].path[1][1] = 791; }],
  [10, '顶点距离不足', c => { c.notes[2].path[1] = [900, 419]; }],
  [10, '顶点缺少坐标', c => { c.notes[2].path[1] = [900]; }],
  [11, '下个音符在长音符结束后 149 ms 出现', c => { c.notes[3].t = 4.149; }],
  [12, '长按装饰线过短', c => { c.notes[2].path = [[900, 400], [801, 400]]; }],
  [12, '长按装饰线过长', c => { c.notes[2].path = [[900, 400], [70, 400], [900, 400]]; }],
  [12, '滑动轨道过短', c => { c.notes[5].path = [[500, 300], [749, 300]]; }],
  [12, '滑动轨道过长', c => { c.notes[5].path = [[500, 300], [100, 300], [501, 300]]; }],
  [13, '未知音符类型无法确定轨迹用途', c => { c.notes[2].type = 'unknown'; }],
];

for (const [rule, name, mutate] of invalidCases) {
  test(`规则${rule}：${name}`, () => {
    const chart = fixture();
    mutate(chart);
    const { ok, errors } = validateChart(chart);
    assert.equal(ok, false);
    assert.ok(errors.some(s => s.startsWith(`规则${rule}：`)), errors.join('\n'));
    for (const error of errors) assert.match(error, /^规则\d+：.*id.+/);
  });
}

test('有效边界包含最小头间隔、节拍点间隔、路径长度和长音符间隔', () => {
  const chart = fixture();
  chart.approachMs = 500;
  chart.notes[0].t = 1;
  chart.notes[1].t = 1.120;
  Object.assign(chart.notes[2], {
    end: 3.300, ticks: [3.05, 3.2], path: [[900, 400], [880, 400], [800, 400]],
  });
  chart.notes[3].t = 3.450;
  chart.notes[5].path = [[500, 300], [750, 300]];
  assert.deepEqual(validateChart(chart), { ok: true, errors: [] });
  chart.approachMs = 1500;
  chart.notes[1].t -= 0.0000005;
  chart.notes[5].path[1][0] -= 0.0000005;
  assert.deepEqual(validateChart(chart), { ok: true, errors: [] });
});

test('无效输入给出校验错误，预处理拒绝不合法的谱面', () => {
  for (const input of [null, {}, { notes: [null, null] }]) {
    assert.equal(validateChart(input).ok, false);
    assert.throws(() => prepareChart(input), Error);
  }
  const chart = fixture();
  chart.notes[0].x = 0;
  assert.throws(() => prepareChart(chart), /规则6：.*id=1/);
});

test('音符字段误填为 JSON 对象时返回规则错误，不尝试把对象转成数值', () => {
  for (const key of Object.keys(fixture().notes[2])) {
    const chart = fixture();
    chart.notes[2][key] = { toString: 1 };
    const { ok, errors } = validateChart(chart);
    assert.equal(ok, false, key);
    assert.match(errors[0], /^规则\d+：/);
  }
});

test('预处理保留原字段，计算起点、折线长度、结束时刻和最后时刻', () => {
  const chart = fixture();
  const { notes, ...meta } = prepareChart(chart);
  assert.deepEqual(meta, { difficulty: 'normal', level: 5, approachMs: 900, lastTime: 11.5 });
  assert.deepEqual(notes[0], { ...chart.notes[0], startX: 680, startY: 400, pathLen: 0, endTime: 2 });
  close(notes[1].startX, 600);
  close(notes[1].startY, 220);
  close(notes[2].startX, 520);
  close(notes[2].startY, 400);
  assert.equal(notes[2].pathLen, 400);
  assert.equal(notes[2].endTime, 4);
  assert.equal(notes[5].pathLen, 500);
  assert.equal(notes[5].endTime, 6.5);
  assert.deepEqual(chart, fixture());
});

test('折线按弧长插值，在两端夹取越界比例', () => {
  const path = [[1, 2], [4, 6], [4, 21]];
  assert.equal(pathLength(path), 20);
  for (const frac of [-1, 0]) assert.deepEqual(pointOnPath(path, frac), [1, 2]);
  assert.deepEqual(pointOnPath(path, 0.25), [4, 6]);
  assert.deepEqual(pointOnPath(path, 0.5), [4, 11]);
  for (const frac of [1, 2]) assert.deepEqual(pointOnPath(path, frac), [4, 21]);
});

test('光球从右侧起飞，中点向上弯曲 22，抵达后停在圈心', () => {
  const { notes, approachMs } = prepareChart(fixture());
  for (const [time, x, y, r, u] of [
    [0, 680, 400, 14, 0], [1.1, 680, 400, 14, 0],
    [1.55, 490, 378, 36, 0.5],
    [2, 300, 400, 58, 1], [2.5, 300, 400, 58, 1],
  ]) {
    const state = ballState(notes[0], approachMs, time);
    close(state.x, x);
    close(state.y, y);
    close(state.r, r);
    close(state.u, u);
  }
});
