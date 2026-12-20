import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { parsePack } from '../../app/js/core/pack.js';

const manifest = { format: 'luoyin-pack', formatVersion: 1, title: '合成测试', artist: '测试作者' };
const audio = Buffer.alloc(48, 0xa5);
audio.write('RIFF', 0);
audio.write('WAVE', 8);
const sync = { rate: 5512.5, count: 4096, startSec: 6, data: Buffer.alloc(8192).toString('base64') };
const mp3Audio = { entry: 'audio.mp3', codec: 'mp3', sync };
const v2 = {
  changes: { formatVersion: 2, audio: mp3Audio },
  audioName: 'audio.mp3',
  audioBytes: Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00]),
};
// 这些 JSON 故意没有音符，解析容器时不能调用谱面校验器。
const charts = {
  easy: { difficulty: 'easy', level: 1 },
  normal: { difficulty: 'normal', level: 5 },
  hard: { difficulty: 'hard', level: 10 },
};

function pack({ changes, alterEntries, invalidJson, audioName = 'audio.wav', audioBytes = audio } = {}) {
  const files = [
    ['manifest.json', { ...manifest, ...changes }],
    [audioName, audioBytes],
    ['chart_easy.json', charts.easy],
    ['chart_normal.json', charts.normal],
    ['chart_hard.json', charts.hard],
  ];
  const entries = [];
  let offset = 0;
  const data = files.map(([name, value]) => {
    const bytes = Buffer.isBuffer(value) ? value :
      Buffer.from(name === invalidJson ? '{' : JSON.stringify(value), 'utf8');
    entries.push({ name, offset, length: bytes.length });
    offset += bytes.length;
    return bytes;
  });
  alterEntries?.(entries);
  const header = Buffer.from(JSON.stringify({ entries }), 'utf8');
  const prefix = Buffer.alloc(16);
  prefix.write('LUOYINPK', 0, 'ascii');
  prefix.writeUInt32LE(1, 8);
  prefix.writeUInt32LE(header.length, 12);
  const bytes = Buffer.concat([prefix, header, ...data]);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

test('从内存歌曲包完整取回清单、原始音频和三个未校验的谱面对象', () => {
  const input = pack();
  const parsed = parsePack(input);
  assert.deepEqual(parsed.manifest, manifest);
  assert.deepEqual(parsed.charts, charts);
  assert.ok(parsed.audio instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(parsed.audio), audio);
});

function rejects(input, reason) {
  assert.throws(() => parsePack(input), error => {
    assert.ok(error instanceof Error);
    assert.match(error.message, reason);
    return true;
  });
}

test('拒绝错误魔数', () => {
  const data = pack();
  new Uint8Array(data)[7] = 0;
  rejects(data, /魔数/);
});

test('拒绝错误容器版本', () => {
  const data = pack();
  new DataView(data).setUint32(8, 2, true);
  rejects(data, /容器版本/);
});

test('拒绝不完整或长度越界的头部', () => {
  const data = pack();
  rejects(data.slice(0, 15), /头部/);
  new DataView(data).setUint32(12, 0xffffffff, true);
  rejects(data, /头部长度/);
});

test('拒绝损坏的头部 JSON 和无效的 UTF-8 字节', () => {
  for (const value of [0x5d, 0xff]) {
    const data = pack();
    new Uint8Array(data)[16] = value;
    rejects(data, /头部.*JSON/);
  }
});

test('拒绝缺少条目或顺序错误的歌曲包', () => {
  rejects(pack({ alterEntries: entries => entries.pop() }), /五个条目/);
  rejects(pack({ alterEntries: entries => {
    [entries[2], entries[3]] = [entries[3], entries[2]];
  } }), /顺序/);
});

test('逐一检查五个条目的范围，拒绝负数和非整数', () => {
  for (let i = 0; i < 5; i++) {
    for (const patch of [{ length: 1e6 }, { offset: -1 }, { length: -1 }, { offset: 0.5 }]) {
      rejects(pack({ alterEntries: entries => Object.assign(entries[i], patch) }), /范围/);
    }
  }
});

test('拒绝相邻条目重叠或存在空隙', () => {
  for (const delta of [-1, 1]) {
    rejects(pack({ alterEntries: entries => { entries[1].offset += delta; } }), /首尾相接/);
  }
});

test('拒绝清单 format 和 formatVersion 错误', () => {
  rejects(pack({ changes: { format: 'invalid' } }), /清单/);
  rejects(pack({ changes: { formatVersion: 2 } }), /清单/);
  rejects(pack({ changes: { formatVersion: 3 } }), /^歌曲包清单格式或版本错误$/);
});

test('版本 2 原样返回 MP3 字节、带对齐参考的清单和三张谱面', () => {
  const parsed = parsePack(pack(v2));
  assert.deepEqual(parsed.manifest, { ...manifest, ...v2.changes });
  assert.ok(parsed.audio instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(parsed.audio), v2.audioBytes);
  assert.deepEqual(parsed.charts, charts);
});

test('音频条目名称必须和清单版本相符', () => {
  rejects(pack({ ...v2, audioName: 'audio.wav' }), /条目名称.*audio\.mp3/);
  rejects(pack({ audioName: 'audio.mp3' }), /条目名称.*audio\.wav/);
});

test('版本 2 拒绝缺失或无效的音频信息与对齐参考', () => {
  const invalid = [
    undefined,
    { ...mp3Audio, entry: 'audio.wav' },
    { ...mp3Audio, codec: 'wav' },
    { ...mp3Audio, sync: null },
    ...[
      { data: Buffer.alloc(8191).toString('base64') },
      { data: '!' + sync.data },
      { data: null },
      { count: 4095 },
      { rate: 5512 },
      { startSec: -1 },
      { startSec: '6' },
    ].map(patch => ({ ...mp3Audio, sync: { ...sync, ...patch } })),
  ];
  for (const audio of invalid) {
    rejects(pack({ ...v2, changes: { formatVersion: 2, audio } }), /^歌曲包的对齐参考无效$/);
  }
});

for (const name of ['manifest.json', 'chart_easy.json', 'chart_normal.json', 'chart_hard.json']) {
  test(`拒绝 ${name} 的 JSON 语法错误`, () => {
    rejects(pack({ invalidJson: name }), /不是有效的.*JSON/);
  });
}
