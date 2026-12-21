import {
  openDb, listSongs, getSong, getAudio, setSongOffset, addScore, bestScores, deleteSong, deleteSongs,
} from '../js/store/db.js';
import { importPackBuffer } from '../js/store/importer.js';
import { difficulties, makePack, removeDb } from './testdb.js';

const steps = [];
let stepName;

async function check(name, test) {
  stepName = name;
  if (!await test()) throw new Error('检查未通过');
  steps.push({ name, ok: true });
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
      const changed = await makePack({ changeChart: true });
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
    stepName = '生成第二首歌';
    const second = await makePack({ title: '第二首', sample: 1 });
    const ids = [songId, second.songId];
    await check('批量删除前导入两首不同的歌并各存一条成绩', async () => {
      await importPackBuffer(buffer);
      await importPackBuffer(second.buffer);
      for (const id of ids) {
        await addScore(id, 'normal', { score: 2000, rating: 'B', fullCombo: false });
        if ((await bestScores(id)).normal?.score !== 2000) return false;
      }
      return (await listSongs()).length === 2;
    });
    await check('deleteSongs([]) 保留两首歌', async () => {
      await deleteSongs([]);
      return (await listSongs()).length === 2;
    });
    await check('deleteSongs 删除两首歌', async () => {
      await deleteSongs(ids);
      return (await listSongs()).length === 0;
    });
    await check('批量删除后音频为空', async () => {
      const audio = await Promise.all(ids.map(getAudio));
      return audio.every(value => value === null);
    });
    await check('批量删除后成绩为空', async () => {
      const scores = await Promise.all(ids.map(bestScores));
      return scores.every(best => difficulties.every(key => best[key] === null));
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
