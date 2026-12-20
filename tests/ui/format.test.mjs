import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePack } from '../../app/js/core/pack.js';
import {
  deviationText, difficultyName, formatBpm, formatDuration, formatScore, importErrorText,
} from '../../app/js/ui/format.js';

test('时长先四舍五入到秒再进位，秒数补足两位', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(59.4), '0:59');
  assert.equal(formatDuration(59.6), '1:00');
  assert.equal(formatDuration(62.5), '1:03');
  assert.equal(formatDuration(263.7), '4:24');
});

test('BPM 保留至多一位小数', () => {
  assert.equal(formatBpm(99.99), '100');
  assert.equal(formatBpm(128.5), '128.5');
  assert.equal(formatBpm(128.54), '128.5');
  assert.equal(formatBpm(128.55), '128.6');
  assert.equal(formatBpm(120), '120');
});

test('三种难度的中文名称', () => {
  assert.deepEqual(['easy', 'normal', 'hard'].map(difficultyName), ['简单', '适中', '困难']);
});

test('分数使用逗号分隔千位', () => {
  assert.equal(formatScore(0), '0');
  assert.equal(formatScore(999), '999');
  assert.equal(formatScore(154800), '154,800');
  assert.equal(formatScore(1000000), '1,000,000');
});

test('平均偏差先判断 3 ms 阈值，再按绝对值四舍五入', () => {
  for (const n of [0, -2.9, 2.9]) assert.equal(deviationText(n), '几乎没有偏差');
  assert.equal(deviationText(-3), '平均偏早 3 ms');
  assert.equal(deviationText(3), '平均偏晚 3 ms');
  assert.equal(deviationText(-11.5), '平均偏早 12 ms');
  assert.equal(deviationText(8.4), '平均偏晚 8 ms');
});

test('导入错误区分存储配额、歌曲包格式、谱面校验和其他错误', () => {
  const quota = new DOMException('存储已满', 'QuotaExceededError');
  assert.equal(importErrorText(quota), '存储空间不足，无法保存这首歌');
  assert.equal(importErrorText(new Error('QuotaExceededError：已满')), '存储空间不足，无法保存这首歌');
  assert.throws(() => parsePack(new ArrayBuffer(16)), error => {
    assert.equal(importErrorText(error), '这不是有效的 .luoyin 歌曲包（歌曲包魔数错误）');
    return true;
  });
  const invalid = new Error('chart_easy.json 不是有效的 UTF-8 JSON');
  assert.equal(importErrorText(invalid), '这不是有效的 .luoyin 歌曲包（chart_easy.json 不是有效的 UTF-8 JSON）');
  assert.equal(importErrorText(new Error('谱面 easy 不合法：规则1')), '导入失败：谱面 easy 不合法：规则1');
  assert.equal(importErrorText(new Error('读取失败')), '导入失败：读取失败');
});
