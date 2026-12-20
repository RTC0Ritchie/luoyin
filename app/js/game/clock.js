function withSongTime(sample, reset, ctxTimeAt) {
  let songStartCtx = 0;
  return {
    sample, reset, ctxTimeAt,
    setSongStart(ctxTime) { songStartCtx = ctxTime; },
    engineSongTime(perfMs) { return ctxTimeAt(perfMs) - songStartCtx; },
  };
}

export function createClockCore() {
  // 帧采样按时间到达。更小且更旧的值不可能再成为窗口最大值。
  const samples = [];
  function sample(ctxTime, perfMs) {
    const d = ctxTime - perfMs / 1000;
    while (samples.length && samples[0].perfMs < perfMs - 2000) samples.shift();
    while (samples.length && samples[samples.length - 1].d <= d) samples.pop();
    samples.push({ perfMs, d });
  }
  function reset() {
    samples.length = 0;
  }
  function ctxTimeAt(perfMs) {
    return samples.length ? perfMs / 1000 + samples[0].d : NaN;
  }
  return withSongTime(sample, reset, ctxTimeAt);
}

export function createFakeClockCore() {
  return withSongTime(() => {}, () => {}, perfMs => perfMs / 1000);
}
