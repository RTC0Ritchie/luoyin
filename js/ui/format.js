import { libraryTabs } from '../store/settings.js';

export { libraryTabs };

export function tabName(key) {
  if (!libraryTabs.includes(key)) return key;
  return { all: '全部', western: '欧美', jk: '日韩', chinese: '华语', instrumental: '纯音乐' }[key];
}

export function songTab(manifest) {
  const { category } = manifest;
  if (typeof category !== 'string') return null;
  const key = category.trim();
  return key.length >= 1 && key.length <= 20 && key !== 'all' ? key : null;
}

export function tabList(songs) {
  const custom = new Set();
  for (const { manifest } of songs) {
    const key = songTab(manifest);
    if (key && !libraryTabs.includes(key)) custom.add(key);
  }
  return libraryTabs.concat([...custom].sort());
}

export function tabCounts(songs) {
  const counts = new Map(libraryTabs.map(key => [key, 0]));
  counts.set('all', songs.length);
  for (const { manifest } of songs) {
    const key = songTab(manifest);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

export function formatDuration(sec) {
  const seconds = Math.round(sec);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function formatBpm(bpm) {
  return String(Math.round(bpm * 10) / 10);
}

export function difficultyName(key) {
  return { easy: '简单', normal: '适中', hard: '困难' }[key];
}

export function formatScore(n) {
  return n.toLocaleString('en-US');
}

export function deviationText(meanErrMs) {
  if (Math.abs(meanErrMs) < 3) return '几乎没有偏差';
  const direction = meanErrMs < 0 ? '早' : '晚';
  return `平均偏${direction} ${Math.round(Math.abs(meanErrMs))} ms`;
}

export function isQuotaExceededError(error) {
  return error?.name === 'QuotaExceededError' ||
    (error?.message ?? String(error)).includes('QuotaExceededError');
}

export function importErrorText(error) {
  if (isQuotaExceededError(error)) return '存储空间不足，无法保存这首歌';
  const message = error?.message ?? String(error);
  if (error?.name === 'PackError' || /^(歌曲包|(?:manifest|chart_\w+)\.json 不是有效的 UTF-8 JSON)/.test(message)) {
    return `这不是有效的 .luoyin 歌曲包（${message}）`;
  }
  return `导入失败：${message}`;
}

export function importSummary(results) {
  const counts = { added: 0, updated: 0, failed: 0, skipped: 0 };
  const details = [];
  let changed = 0;
  for (const { fileName, status, chartsChanged, reason } of results) {
    counts[status]++;
    if (status === 'updated' && chartsChanged) changed++;
    if (status === 'failed') details.push(`${fileName}：${reason}`);
  }
  const { added, updated, failed, skipped } = counts;
  const parts = [];
  if (added) parts.push(`新增 ${added} 首`);
  if (updated) parts.push(`更新 ${updated} 首`);
  if (failed) parts.push(`失败 ${failed} 个`);
  if (skipped) parts.push(`未处理 ${skipped} 个`);
  if (changed) details.unshift(`有 ${changed} 首谱面有变化，旧成绩已清除`);
  if (skipped) details.push(`还有 ${skipped} 个文件没有处理`);
  return { headline: '导入完成：' + parts.join('，'), details };
}
