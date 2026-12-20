let context;

function getContext() {
  if (!context) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    context = new AudioContext({ latencyHint: 'interactive' });
  }
  return context;
}

export async function unlockAudio() {
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  const ctx = getContext();
  const resumed = ctx.state === 'running' ? undefined : ctx.resume();
  // 首次 start 和 resume 都留在用户手势的同步调用栈中。
  const silent = ctx.createBufferSource();
  silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
  silent.connect(ctx.destination);
  silent.onended = () => silent.disconnect();
  silent.start();
  await resumed;
}

export function decodeAudio(arrayBuffer) {
  return new Promise((resolve, reject) => {
    const decoding = getContext().decodeAudioData(arrayBuffer, resolve, reject);
    if (decoding) decoding.then(resolve, reject);
  });
}

// 对局与校准各自管理节点，退出时只断开本次挂载的声音。
export function createAudio() {
  const ctx = getContext();
  const nodes = new Map();

  function connect(source, onEnded) {
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(ctx.destination);
    nodes.set(source, gain);
    source.onended = () => {
      nodes.delete(source);
      source.disconnect();
      gain.disconnect();
      if (onEnded) onEnded();
    };
    return gain.gain;
  }

  function playSong(buffer, songStartCtx, onEnded) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    connect(source, onEnded).value = 1;
    source.start(songStartCtx);
  }

  function tone(hz) {
    const oscillator = ctx.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.value = hz;
    return oscillator;
  }

  function hit() {
    const source = tone(1200);
    const gain = connect(source);
    const now = ctx.currentTime;
    gain.setValueAtTime(0.25, now);
    gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    source.start(now);
    source.stop(now + 0.025);
  }

  function beat(at) {
    const source = tone(1000);
    const gain = connect(source);
    gain.setValueAtTime(0, at);
    gain.linearRampToValueAtTime(0.5, at + 0.005);
    gain.setValueAtTime(0.5, at + 0.025);
    gain.linearRampToValueAtTime(0, at + 0.030);
    source.start(at);
    source.stop(at + 0.030);
  }

  function destroy() {
    for (const [source, gain] of nodes) {
      source.onended = null;
      source.stop();
      source.disconnect();
      gain.disconnect();
    }
    nodes.clear();
  }

  return { ctx, playSong, hit, beat, destroy };
}
