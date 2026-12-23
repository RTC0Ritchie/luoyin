import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampStep, currentAudioOffset, defaultSettings, effectiveHitSound, loadSettings, sanitizeShield,
  saveSettings,
} from '../../app/js/store/settings.js';

function storageWith(value) {
  const data = new Map([['luoyin.settings', value]]);
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, next) => data.set(key, next),
  };
}

test('默认设置完整，每次创建的嵌套字段相互独立', () => {
  const expected = {
    v: 1, output: 'speaker',
    audioOffsetMs: { speaker: 30, bluetooth: 180 },
    calibrated: { speaker: false, bluetooth: false },
    calibPromptShown: { speaker: false, bluetooth: false },
    visualOffsetMs: 0, topMarginPx: 16, hitSound: null, showEarlyLate: true, missShield: 0,
    libraryTab: 'all',
  };
  const settings = defaultSettings();
  assert.deepEqual(settings, expected);
  settings.audioOffsetMs.speaker = 90;
  settings.calibrated.bluetooth = true;
  settings.calibPromptShown.speaker = true;
  assert.deepEqual(defaultSettings(), expected);
});

test('存储不可读、键缺失、JSON 损坏或不是对象时退回默认', () => {
  const inaccessible = { getItem() { throw new Error('无法读取'); } };
  assert.deepEqual(loadSettings(inaccessible), defaultSettings());
  for (const raw of [null, '', '{bad', 'null', '[]', '12', '"外放"']) {
    assert.deepEqual(loadSettings(storageWith(raw)), defaultSettings());
  }
});

test('只替换缺失或错误的字段，保留同组的有效字段', () => {
  const storage = storageWith(JSON.stringify({
    v: 2, output: 'headphones', extra: 12,
    audioOffsetMs: { speaker: '70', bluetooth: 210 },
    calibrated: { speaker: true }, calibPromptShown: { speaker: 1, bluetooth: true },
    visualOffsetMs: null, hitSound: 'false', showEarlyLate: false,
  }));
  assert.deepEqual(loadSettings(storage), {
    v: 1, output: 'speaker', audioOffsetMs: { speaker: 30, bluetooth: 210 },
    calibrated: { speaker: true, bluetooth: false },
    calibPromptShown: { speaker: false, bluetooth: true },
    visualOffsetMs: 0, topMarginPx: 16, hitSound: null, showEarlyLate: false, missShield: 0,
    libraryTab: 'all',
  });
  assert.deepEqual(loadSettings(storageWith('{"audioOffsetMs":null,"showEarlyLate":1}')), defaultSettings());
});

test('歌曲列表记住分栏，缺省或无效时回到全部', () => {
  const storage = storageWith(null);
  assert.equal(defaultSettings().libraryTab, 'all');
  for (const [libraryTab, expected] of [
    ['jk', 'jk'], ['rock', 'rock'], ['自定义', '自定义'], ['甲', '甲'], ['甲'.repeat(20), '甲'.repeat(20)],
    ['', 'all'], ['甲'.repeat(21), 'all'], [2, 'all'],
  ]) {
    saveSettings(storage, { ...defaultSettings(), libraryTab });
    assert.equal(loadSettings(storage).libraryTab, expected);
  }
});

test('顶部留白默认 16 px，只读取有限数字并夹到 0 到 80', () => {
  assert.equal(defaultSettings().topMarginPx, 16);
  for (const [topMarginPx, expected] of [
    [40, 40], [200, 80], [-8, 0], ['24', 16], [undefined, 16],
  ]) {
    const storage = storageWith(JSON.stringify({ topMarginPx }));
    assert.equal(loadSettings(storage).topMarginPx, expected);
  }
});

test('失误抵免默认关闭，只读取有限数字并四舍五入后夹到 0 到 999', () => {
  assert.equal(defaultSettings().missShield, 0);
  for (const [missShield, expected] of [
    [5, 5], [1000, 999], [-3, 0], [2.6, 3], ['7', 0], [undefined, 0],
  ]) {
    const storage = storageWith(JSON.stringify({ missShield }));
    assert.equal(loadSettings(storage).missShield, expected);
  }
});

test('sanitizeShield 仅保留数字，空串按 0 处理，最多 999 次', () => {
  for (const [text, expected] of [
    ['', 0], ['12a', 12], ['999', 999], ['0005', 5], ['abc', 0], ['1234', 999],
  ]) {
    assert.equal(sanitizeShield(text), expected);
  }
});

test('两种声音偏移和画面偏移分别夹到上下限', () => {
  for (const [value, audio, visual] of [[-501, -100, -100], [850, 500, 100]]) {
    const saved = { audioOffsetMs: { speaker: value, bluetooth: value }, visualOffsetMs: value };
    const loaded = loadSettings(storageWith(JSON.stringify(saved)));
    assert.deepEqual(loaded.audioOffsetMs, { speaker: audio, bluetooth: audio });
    assert.equal(loaded.visualOffsetMs, visual);
  }
});

test('保存到 luoyin.settings 后能还原设置，声音偏移随输出切换', () => {
  const storage = storageWith(null);
  const s = defaultSettings();
  s.output = 'bluetooth';
  s.audioOffsetMs.bluetooth = 163;
  s.calibrated.bluetooth = true;
  s.calibPromptShown.speaker = true;
  s.visualOffsetMs = -15;
  s.hitSound = false;
  s.missShield = 5;
  saveSettings(storage, s);
  assert.deepEqual(JSON.parse(storage.getItem('luoyin.settings')), s);
  const loaded = loadSettings(storage);
  assert.deepEqual(loaded, s);
  assert.equal(currentAudioOffset(loaded), 163);
  loaded.output = 'speaker';
  assert.equal(currentAudioOffset(loaded), 30);
});

test('外放和蓝牙跟随默认，手动开关均优先于默认', () => {
  for (const [output, hitSound, expected] of [
    ['speaker', null, true], ['bluetooth', null, false],
    ['speaker', true, true], ['bluetooth', true, true],
    ['speaker', false, false], ['bluetooth', false, false],
  ]) {
    assert.equal(effectiveHitSound({ output, hitSound }), expected);
  }
});

test('clampStep 先加减再夹紧，校准值不必是 5 的倍数', () => {
  assert.equal(clampStep(33, 5, -100, 500), 38);
  assert.equal(clampStep(0, -5, -100, 100), -5);
  assert.equal(clampStep(-98, -5, -100, 500), -100);
  assert.equal(clampStep(498, 5, -100, 500), 500);
  assert.equal(clampStep(100, 5, -100, 100), 100);
});
