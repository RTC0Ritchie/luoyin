const MAGIC = 'LUOYINPK';
const NAMES = [
  'manifest.json', null, 'chart_easy.json', 'chart_normal.json', 'chart_hard.json',
];
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readJson(data, start, length, name) {
  try {
    return JSON.parse(decoder.decode(new Uint8Array(data, start, length)));
  } catch {
    throw new Error(`${name} 不是有效的 UTF-8 JSON`);
  }
}

function validMp3Audio(audio) {
  const sync = audio?.sync;
  if (audio?.entry !== 'audio.mp3' || audio.codec !== 'mp3' ||
      !sync || typeof sync !== 'object' || Array.isArray(sync) ||
      sync.rate !== 5512.5 || sync.count !== 4096 ||
      !Number.isFinite(sync.startSec) || sync.startSec < 0 || typeof sync.data !== 'string') {
    return false;
  }
  try {
    return atob(sync.data).length === 8192;
  } catch {
    return false;
  }
}

/**
 * @param {object} data 歌曲包的完整二进制缓冲区。
 * @returns {{manifest: object, audio: object, charts: {easy: object, normal: object, hard: object}}}
 *   清单、独立的原始音频字节缓冲区和三张尚未校验的谱面。
 * @throws {Error} 容器、条目或 JSON 格式错误时给出中文原因。
 */
export function parsePack(data) {
  let view;
  try {
    view = new DataView(data);
  } catch {
    throw new Error('歌曲包必须是二进制缓冲区');
  }
  if (view.byteLength < 16) throw new Error('歌曲包头部不完整');
  for (let i = 0; i < MAGIC.length; i++) {
    if (view.getUint8(i) !== MAGIC.charCodeAt(i)) throw new Error('歌曲包魔数错误');
  }
  if (view.getUint32(8, true) !== 1) throw new Error('歌曲包容器版本错误');
  const headerLength = view.getUint32(12, true);
  const dataStart = 16 + headerLength;
  if (dataStart > view.byteLength) throw new Error('歌曲包头部长度越界');
  const header = readJson(data, 16, headerLength, '歌曲包头部');
  const entries = header?.entries;
  if (!Array.isArray(entries) || entries.length !== NAMES.length) {
    throw new Error('歌曲包必须包含五个条目');
  }
  let cursor = 0;
  for (let i = 0; i < NAMES.length; i++) {
    const { name, offset, length } = entries[i] ?? {};
    if (NAMES[i] !== null && name !== NAMES[i]) {
      throw new Error(`歌曲包条目名称或顺序错误，第 ${i + 1} 项应为 ${NAMES[i]}`);
    }
    if (!Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(length) || length < 0 ||
        offset + length > view.byteLength - dataStart) {
      throw new Error(`歌曲包条目 ${name} 的范围越界或无效`);
    }
    if (offset !== cursor) throw new Error(`歌曲包条目 ${name} 未按顺序首尾相接`);
    cursor += length;
  }

  const parseEntry = entry => readJson(data, dataStart + entry.offset, entry.length, entry.name);
  const manifest = parseEntry(entries[0]);
  if (manifest?.format !== 'luoyin-pack' || ![1, 2].includes(manifest.formatVersion)) {
    throw new Error('歌曲包清单格式或版本错误');
  }
  const audioName = manifest.formatVersion === 1 ? 'audio.wav' : 'audio.mp3';
  if (entries[1].name !== audioName) {
    throw new Error(`歌曲包条目名称或顺序错误，清单版本 ${manifest.formatVersion} 的第 2 项应为 ${audioName}`);
  }
  if (manifest.formatVersion === 2 && !validMp3Audio(manifest.audio)) {
    throw new Error('歌曲包的对齐参考无效');
  }
  const charts = {
    easy: parseEntry(entries[2]),
    normal: parseEntry(entries[3]),
    hard: parseEntry(entries[4]),
  };
  const audioStart = dataStart + entries[1].offset;
  const audio = data.slice(audioStart, audioStart + entries[1].length);
  return { manifest, audio, charts };
}
