export function decodeSync(sync) {
  const bytes = atob(sync.data);
  const ref = new Int16Array(sync.count);
  for (let i = 0; i < ref.length; i++) {
    ref[i] = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8);
  }
  return ref;
}

export function measureLead(channels, sampleRate, sync) {
  const { startSec, count, rate } = sync;
  const left = Math.max(0, Math.floor((startSec - 0.2) * sampleRate));
  const right = Math.min(channels[0].length, Math.ceil((startSec + count / rate + 0.2) * sampleRate));
  if (left >= right) return { leadSec: 0, score: 0, ok: false };

  const prefix = new Float64Array(right - left + 1);
  for (let i = 0; i < right - left; i++) {
    let sum = 0;
    for (let c = 0; c < channels.length; c++) sum += channels[c][left + i];
    prefix[i + 1] = prefix[i] + sum / channels.length;
  }

  // 下标相对 left，区间外补零，前缀和在两端保持不变。
  function at(x) {
    if (x <= 0) return 0;
    if (x >= prefix.length - 1) return prefix[prefix.length - 1];
    const i = Math.floor(x);
    return prefix[i] + (x - i) * (prefix[i + 1] - prefix[i]);
  }

  const ref = decodeSync(sync);
  let refSum = 0;
  for (const value of ref) refSum += value;
  const refMean = refSum / count;
  let refVariance = 0;
  for (const value of ref) refVariance += (value - refMean) ** 2;
  if (refVariance === 0) return { leadSec: 0, score: 0, ok: false };

  const step = sampleRate / rate;
  let bestScore = -Infinity;
  let bestLead = 0;
  for (let j = 0; j <= 1200; j++) {
    const lead = (j - 600) * 0.00025;
    const start = (startSec + lead) * sampleRate - left;
    let previous = at(start);
    // 各段的前缀和差相加后只剩首尾两项。
    const mean = (at(start + count * step) - previous) / count;
    let variance = 0;
    let covariance = 0;
    for (let i = 0; i < count; i++) {
      const next = at(start + (i + 1) * step);
      const centered = next - previous - mean;
      previous = next;
      variance += centered * centered;
      covariance += centered * (ref[i] - refMean);
    }
    // 浮点舍入可能让完全相关的得分略微越过 ±1。
    const score = variance === 0 ? 0 :
      Math.max(-1, Math.min(1, covariance / Math.sqrt(variance * refVariance)));
    // 按延迟升序遍历，得分和绝对值都相同时保留较小的延迟。
    if (score > bestScore || (score === bestScore && Math.abs(lead) < Math.abs(bestLead))) {
      bestScore = score;
      bestLead = lead;
    }
  }
  const ok = bestScore >= 0.6;
  return { leadSec: ok ? bestLead : 0, score: bestScore, ok };
}
