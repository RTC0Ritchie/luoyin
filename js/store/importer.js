import { parsePack } from '../core/pack.js';
import { validateChart } from '../core/chart.js';
import { clearScores, getSong, putSong } from './db.js';

export async function importPackBuffer(arrayBuffer, onSaving = null) {
  let pack;
  try {
    pack = parsePack(arrayBuffer);
  } catch (error) {
    error.name = 'PackError';
    throw error;
  }
  const { manifest, charts, audio } = pack;
  for (const key of ['easy', 'normal', 'hard']) {
    const { ok, errors } = validateChart(charts[key]);
    if (!ok) throw new Error(`谱面 ${key} 不合法：${errors[0]}`);
  }
  const { songId, title } = manifest;
  const previous = await getSong(songId);
  const replaced = previous !== null;
  const chartsChanged = replaced && JSON.stringify(previous.charts) !== JSON.stringify(charts);
  const record = {
    songId, manifest, charts,
    songOffsetMs: previous?.songOffsetMs ?? 0,
    importedAt: previous?.importedAt ?? Date.now(),
  };
  if (onSaving) await onSaving();
  // parsePack 已用 ArrayBuffer.slice 独立复制 WAV 段。
  await putSong(record, audio);
  if (chartsChanged) await clearScores(songId);
  return { songId, title, replaced, chartsChanged };
}
