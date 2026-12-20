import { FEVER_DURATION_SEC, FEVER_THRESHOLD } from './constants.js';

const POINTS = { gold: 300, perfect: 200, great: 100, tick: 100 };
const ENERGY = { gold: 5, perfect: 3, great: 1, tick: 2 };

function comboMultiplier(combo) {
  if (combo >= 100) return 1.8;
  if (combo >= 50) return 1.5;
  if (combo >= 25) return 1.2;
  return 1;
}

function ratingFor({ gold, great, miss }, noteCount) {
  const missRate = miss / noteCount;
  const greatRate = great / noteCount;
  const goldRate = gold / noteCount;
  if (miss === 0 && great === 0 && goldRate >= 0.60) return 'SSS';
  if (miss === 0 && greatRate <= 0.05 && goldRate >= 0.40) return 'SS';
  if (missRate <= 0.02 && greatRate <= 0.10 && goldRate >= 0.20) return 'S';
  if (missRate <= 0.05 && greatRate <= 0.20) return 'A';
  if (missRate <= 0.10) return 'B';
  if (missRate <= 0.20) return 'C';
  return 'D';
}

/**
 * @param {number} noteCount 谱面音符数，不含节拍点。
 * @returns {object} 计分器，提供 apply、tick、snapshot 和 result 方法。
 */
export function createScore(noteCount) {
  const counts = { gold: 0, perfect: 0, great: 0, miss: 0 };
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let tickOk = 0;
  let feverCount = 0;
  let feverGauge = 0;
  let feverUntil = null;
  let now = 0;
  let meanErrMs = 0;
  let squaredDeviations = 0;
  let earlyCount = 0;
  let lateCount = 0;

  function recordHit(result, errMs) {
    counts[result]++;
    if (errMs < 0) earlyCount++;
    if (errMs > 0) lateCount++;
    const hits = counts.gold + counts.perfect + counts.great;
    const diff = errMs - meanErrMs;
    meanErrMs += diff / hits;
    squaredDeviations += diff * (errMs - meanErrMs);
  }

  function advanceTime(songTime) {
    now = Math.max(now, songTime);
    if (feverUntil === null || now < feverUntil) return false;
    feverUntil = null;
    return true;
  }

  function remaining() {
    return feverUntil === null ? 0 : feverUntil - now;
  }

  function apply(event) {
    let feverEnded = advanceTime(event.time);
    let feverStarted = false;
    let base = 0;
    if (event.kind === 'head' || event.kind === 'tick') {
      const outcome = event.kind === 'head' ? event.result : (event.ok ? 'tick' : 'miss');
      if (outcome === 'miss') {
        counts.miss++;
        combo = 0;
        if (feverUntil !== null) {
          feverUntil = null;
          feverEnded = true;
        } else {
          feverGauge = Math.max(0, feverGauge - 10);
        }
      } else {
        if (outcome === 'tick') tickOk++;
        else recordHit(outcome, event.errMs);
        base = POINTS[outcome];
        combo++;
        maxCombo = Math.max(maxCombo, combo);
        if (feverUntil === null) {
          feverGauge += ENERGY[outcome];
          if (feverGauge >= FEVER_THRESHOLD) {
            feverGauge = 0;
            feverUntil = event.time + FEVER_DURATION_SEC;
            feverCount++;
            feverStarted = true;
          }
        }
      }
    }
    const multiplier = comboMultiplier(combo);
    const feverActive = feverUntil !== null;
    const scoreDelta = Math.floor(base * multiplier) * (feverActive ? 2 : 1);
    score += scoreDelta;
    return { scoreDelta, combo, multiplier, feverActive, feverStarted, feverEnded, feverGauge };
  }

  function tick(songTime) {
    const feverEnded = advanceTime(songTime);
    return { feverActive: feverUntil !== null, feverEnded, feverRemainingSec: remaining() };
  }

  function snapshot() {
    return {
      score, combo, maxCombo, feverActive: feverUntil !== null,
      feverGauge, feverRemainingSec: remaining(),
    };
  }

  function result() {
    const hits = counts.gold + counts.perfect + counts.great;
    return {
      score, rating: ratingFor(counts, noteCount), fullCombo: counts.miss === 0,
      maxCombo, noteCount, counts: { ...counts }, tickOk, feverCount, meanErrMs,
      stdErrMs: hits ? Math.sqrt(squaredDeviations / hits) : 0,
      earlyCount, lateCount,
    };
  }

  return { apply, tick, snapshot, result };
}
