const encoder = new TextEncoder();
const jsonBytes = obj => encoder.encode(JSON.stringify(obj));
export const difficulties = ['easy', 'normal', 'hard'];

function testWav(sample) {
  const dataSize = 2 * 44100 * 4;
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);
  wav.set(encoder.encode('RIFF'));
  view.setUint32(4, 36 + dataSize, true);
  wav.set(encoder.encode('WAVEfmt '), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, 44100, true);
  view.setUint32(28, 44100 * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  wav.set(encoder.encode('data'), 36);
  view.setUint32(40, dataSize, true);
  view.setInt16(44, sample, true); // 改变第一个采样，让不同歌曲有不同的 songId。
  return wav;
}

export async function makePack({ title = '存储自测', sample = 0, changeChart = false, category } = {}) {
  const response = await fetch('../../tests/fixtures/chart_small.json');
  const fixture = await response.json();
  const wav = testWav(sample);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', wav));
  const songId = Array.from(hash.slice(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
  const manifest = {
    format: 'luoyin-pack', formatVersion: 1, songId, title, artist: '落音',
    durationSec: 2, bpm: 120, firstBeatSec: 0, sampleRate: 44100, channels: 2,
    generator: { name: 'luoyin-chartgen', version: '1.0.0', seed: '20261220' },
    charts: {},
  };
  if (category !== undefined) manifest.category = category;
  const approachMs = { easy: 1100, normal: 900, hard: 800 };
  const charts = difficulties.map(difficulty => {
    const entry = `chart_${difficulty}.json`;
    manifest.charts[difficulty] = { entry, level: fixture.level, noteCount: fixture.notes.length };
    const chart = { ...fixture, difficulty, approachMs: approachMs[difficulty] };
    if (changeChart && difficulty === 'normal') {
      const [first, ...rest] = fixture.notes;
      chart.notes = [{ ...first, x: first.x + 100 }, ...rest];
    }
    return [entry, jsonBytes(chart)];
  });
  const files = [['manifest.json', jsonBytes(manifest)], ['audio.wav', wav], ...charts];
  let offset = 0;
  const entries = files.map(([name, data]) => {
    const entry = { name, offset, length: data.byteLength };
    offset += entry.length;
    return entry;
  });
  const header = jsonBytes({ entries });
  const buffer = new ArrayBuffer(16 + header.length + offset);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  bytes.set(encoder.encode('LUOYINPK'));
  view.setUint32(8, 1, true);
  view.setUint32(12, header.length, true);
  bytes.set(header, 16);
  files.forEach(([, data], i) => bytes.set(data, 16 + header.length + entries[i].offset));
  return { buffer, songId, wavSize: wav.byteLength };
}

export function removeDb(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}
