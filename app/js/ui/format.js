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

export function importErrorText(error) {
  const message = error?.message ?? String(error);
  if (error?.name === 'QuotaExceededError' || message.includes('QuotaExceededError')) {
    return '存储空间不足，无法保存这首歌';
  }
  if (error?.name === 'PackError' || /^(歌曲包|(?:manifest|chart_\w+)\.json 不是有效的 UTF-8 JSON)/.test(message)) {
    return `这不是有效的 .luoyin 歌曲包（${message}）`;
  }
  return `导入失败：${message}`;
}
