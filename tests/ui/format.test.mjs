import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePack } from '../../app/js/core/pack.js';
import {
  deviationText, difficultyName, formatBpm, formatDuration, formatScore, importErrorText, importSummary,
  libraryTabs, songTab, tabCounts, tabList, tabName,
} from '../../app/js/ui/format.js';

test('歌曲分栏的顺序和中文名称', () => {
  assert.deepEqual(libraryTabs, ['all', 'western', 'jk', 'chinese', 'instrumental']);
  assert.deepEqual(tabList([]), libraryTabs);
  assert.deepEqual(libraryTabs.map(tabName), ['全部', '欧美', '日韩', '华语', '纯音乐']);
  assert.equal(tabName('自定义'), '自定义');
});

test('歌曲分类去掉首尾空白，接受内置和自定义名称，缺失或无效时不分栏', () => {
  assert.equal(songTab({ category: 'jk' }), 'jk');
  assert.equal(songTab({ category: ' jk ' }), 'jk');
  assert.equal(songTab({ category: 'rock' }), 'rock');
  assert.equal(songTab({ category: '自定义' }), '自定义');
  assert.equal(songTab({ category: ' 甲 ' }), '甲');
  assert.equal(songTab({ category: ' ' + '甲'.repeat(20) + ' ' }), '甲'.repeat(20));
  assert.equal(songTab({}), null);
  for (const category of ['', '   ', 'all', ' all ', 5, '甲'.repeat(21)]) {
    assert.equal(songTab({ category }), null);
  }
});

test('分栏计数把未分类和分类无效的歌曲只计入全部', () => {
  const songs = [
    { category: 'western' }, { category: 'jk' }, { category: 'jk' },
    {}, { category: 'rock' }, { category: 'instrumental' }, { category: ' all ' },
  ].map(manifest => ({ manifest }));
  assert.deepEqual(tabCounts(songs), { all: 7, western: 1, jk: 2, chinese: 0, instrumental: 1, rock: 1 });
});

test('自定义分栏去重后按默认字符串顺序排在内置分栏之后，逐栏计数', () => {
  const songs = [
    { category: 'jk' }, { category: '乙类' }, {},
    { category: '甲类' }, { category: '乙类' }, { category: 'constructor' },
  ].map(manifest => ({ manifest }));
  assert.deepEqual(tabList(songs), [
    'all', 'western', 'jk', 'chinese', 'instrumental', 'constructor', '乙类', '甲类',
  ]);
  const counts = tabCounts(songs);
  assert.deepEqual(counts, {
    all: 6, western: 0, jk: 1, chinese: 0, instrumental: 0, constructor: 1, 乙类: 2, 甲类: 1,
  });
  assert.ok(Object.hasOwn(counts, 'constructor'));
  assert.equal(counts.constructor, 1);
});

test('与对象原型属性同名的分栏原样显示且独立计数', () => {
  const keys = ['__proto__', 'constructor', 'toString'];
  const songs = [...keys, ' __proto__ '].map(category => ({ manifest: { category } }));
  assert.deepEqual(tabList(songs), [...libraryTabs, ...keys]);
  const counts = tabCounts(songs);
  for (const key of keys) {
    assert.equal(tabName(key), key);
    assert.ok(Object.hasOwn(counts, key));
    assert.equal(counts[key], key === '__proto__' ? 2 : 1);
  }
});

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

test('导入汇总按新增、更新、失败排序，谱面变化提示在失败明细之前', () => {
  const reason = '这不是有效的 .luoyin 歌曲包（歌曲包文件头错误）';
  const results = [
    ...Array.from({ length: 5 }, (_, i) => ({ fileName: i + '.luoyin', status: 'added' })),
    { fileName: 'u.luoyin', status: 'updated', chartsChanged: true },
    { fileName: 'a.txt', status: 'failed', reason },
  ];
  assert.deepEqual(importSummary(results), {
    headline: '导入完成：新增 5 首，更新 1 首，失败 1 个',
    details: ['有 1 首谱面有变化，旧成绩已清除', 'a.txt：这不是有效的 .luoyin 歌曲包（歌曲包文件头错误）'],
  });
});

test('仅新增时没有导入明细', () => {
  const results = ['a', 'b', 'c'].map(name => ({ fileName: name + '.luoyin', status: 'added' }));
  assert.deepEqual(importSummary(results), { headline: '导入完成：新增 3 首', details: [] });
});

test('空间不足时在失败明细后列出未处理的文件数', () => {
  assert.deepEqual(importSummary([
    { fileName: 'a.luoyin', status: 'added' },
    { fileName: 'b.luoyin', status: 'failed', reason: '存储空间不足，无法保存这首歌' },
    { fileName: 'c.luoyin', status: 'skipped' },
    { fileName: 'd.luoyin', status: 'skipped' },
  ]), {
    headline: '导入完成：新增 1 首，失败 1 个，未处理 2 个',
    details: ['b.luoyin：存储空间不足，无法保存这首歌', '还有 2 个文件没有处理'],
  });
});

test('仅更新且谱面没有变化时没有导入明细', () => {
  assert.deepEqual(importSummary([
    { fileName: 'a.luoyin', status: 'updated', chartsChanged: false },
    { fileName: 'b.luoyin', status: 'updated', chartsChanged: false },
  ]), { headline: '导入完成：更新 2 首', details: [] });
});

test('失败文件的明细保持输入顺序', () => {
  assert.deepEqual(importSummary([
    { fileName: 'b.txt', status: 'failed', reason: '导入失败：读取失败' },
    { fileName: 'a.txt', status: 'failed', reason: '导入失败：谱面不合法' },
  ]), {
    headline: '导入完成：失败 2 个',
    details: ['b.txt：导入失败：读取失败', 'a.txt：导入失败：谱面不合法'],
  });
});
