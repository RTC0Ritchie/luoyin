import {
  openDb, listSongs, getSong, getAudio, setSongOffset, addScore, bestScores, deleteSong,
} from '../js/store/db.js';
import { importPackBuffer } from '../js/store/importer.js';

const encoder = new TextEncoder();
const jsonBytes = obj => encoder.encode(JSON.stringify(obj));
const difficulties = ['easy', 'normal', 'hard'];

function silentWav() {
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
  return wav;
}

async function makePack(changeChart = false) {
  const response = await fetch('../../tests/fixtures/chart_small.json');
  const fixture = await response.json();
  const wav = silentWav();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', wav));
  const songId = Array.from(hash.slice(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
  const manifest = {
    format: 'luoyin-pack', formatVersion: 1, songId, title: '存储自测', artist: '落音',
    durationSec: 2, bpm: 120, firstBeatSec: 0, sampleRate: 44100, channels: 2,
    generator: { name: 'luoyin-chartgen', version: '1.0.0', seed: '20261220' },
    charts: {},
  };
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

const steps = [];
let stepName;

async function check(name, test) {
  stepName = name;
  if (!await test()) throw new Error('检查未通过');
  steps.push({ name, ok: true });
}

function removeDb(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function run() {
  const dbName = 'luoyin-storetest-' + Date.now();
  let db;
  try {
    stepName = '生成歌曲包';
    const { buffer, songId, wavSize } = await makePack();
    stepName = 'openDb';
    db = await openDb(dbName);
    let first;
    await check('首次导入', async () => {
      first = await importPackBuffer(buffer);
      return first.songId === songId && first.replaced === false;
    });
    await check('首次导入 chartsChanged 为假', () => first.chartsChanged === false);
    await check('listSongs', async () => {
      const songs = await listSongs();
      return songs.length === 1 && songs[0].songId === songId && !('charts' in songs[0]);
    });
    await check('getAudio', async () => (await getAudio(songId))?.byteLength === wavSize);
    await check('setSongOffset', async () => {
      await setSongOffset(songId, 15);
      return (await getSong(songId)).songOffsetMs === 15;
    });
    await check('覆盖导入保留偏移', async () => {
      const result = await importPackBuffer(buffer);
      return result.replaced === true && (await getSong(songId)).songOffsetMs === 15;
    });
    await check('原样覆盖保留成绩', async () => {
      await addScore(songId, 'normal', { score: 2000, rating: 'B', fullCombo: false });
      const result = await importPackBuffer(buffer);
      return result.replaced === true && result.chartsChanged === false &&
        (await bestScores(songId)).normal?.score === 2000;
    });
    await check('一张谱面变化清除三个难度的成绩', async () => {
      for (const key of ['easy', 'hard']) {
        await addScore(songId, key, { score: 1000, rating: 'C', fullCombo: false });
      }
      const previous = await getSong(songId);
      const changed = await makePack(true);
      const result = await importPackBuffer(changed.buffer);
      const song = await getSong(songId);
      const best = await bestScores(songId);
      return result.songId === songId && result.replaced === true && result.chartsChanged === true &&
        difficulties.every(key => best[key] === null) && song.songOffsetMs === 15 &&
        song.importedAt === previous.importedAt && (await getAudio(songId))?.byteLength === wavSize;
    });
    for (const score of [1000, 3000]) {
      await check('addScore ' + score, async () => {
        await addScore(songId, 'normal', { score, rating: 'A', fullCombo: false });
        return true;
      });
    }
    await check('bestScores', async () => (await bestScores(songId)).normal?.score === 3000);
    await check('deleteSong', async () => {
      await deleteSong(songId);
      return (await getSong(songId)) === null && (await getAudio(songId)) === null;
    });
    await check('删除后列表为空', async () => (await listSongs()).length === 0);
    await check('删除后成绩为空', async () => {
      const best = await bestScores(songId);
      return difficulties.every(key => best[key] === null);
    });
  } catch (error) {
    steps.push({ name: stepName, ok: false, error: error.message });
  } finally {
    db?.close();
    try {
      await removeDb(dbName);
    } catch (error) {
      steps.push({ name: '删除测试数据库', ok: false, error: error.message });
    }
  }
  const json = JSON.stringify({ ok: steps.every(step => step.ok), steps });
  document.title = json;
  document.getElementById('result').textContent = json;
  console.log('STORETEST ' + json);
}

run();
