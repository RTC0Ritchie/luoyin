import { pointOnPath, prepareChart } from '../core/chart.js';
import { LEAD_IN_SEC } from '../core/constants.js';
import { createJudge } from '../core/judge.js';
import { createScore } from '../core/score.js';
import { createAudio } from './audio.js';
import { createClockCore, createFakeClockCore } from './clock.js';
import { listenInput } from './input.js';
import { createRenderer } from './render.js';

function createAutoplay(notes, mode, judge, accept, advance) {
  const offsets = [null, 0, 0.05, -0.05, 0.1];
  const actions = [];
  for (const note of notes) {
    const delay = mode === 'mixed' ? offsets[note.id % 5] : 0;
    if (delay === null) continue;
    const id = 1000 + note.id - 1;
    const down = note.t + delay;
    const up = note.type === 'tap' ? down + 0.05 : note.end + 0.02;
    actions.push({ note, id, time: down, press: true });
    actions.push({ note, id, time: up, press: false, nextMove: down + 0.016 });
  }
  actions.sort((a, b) => a.time - b.time);

  let index = 0;
  return now => {
    while (index < actions.length) {
      const action = actions[index];
      const { note, id, time, press } = action;
      // 长音符内没有别的音符头，按需补齐两帧之间的所有滑动样本。
      if (!press && note.type === 'slide') {
        while (action.nextMove <= Math.min(now, time)) {
          const at = action.nextMove;
          const [x, y] = pointOnPath(note.path, (at - note.t) / (note.end - note.t));
          accept(judge.pointerMove(id, at, x, y));
          action.nextMove += 0.016;
        }
      }
      if (time > now) break;
      if (press) {
        // 跳帧时，先结算此前已经到期的错过和节拍点。
        advance(time);
        accept(judge.pointerDown(id, time, note.x, note.y));
      } else {
        accept(judge.pointerUp(id, time));
      }
      index++;
    }
  };
}

export function mountGame(container, { audioBuffer, chart, meta, settings, debug = {}, onExit }) {
  const prepared = prepareChart(chart);
  const judge = createJudge(prepared);
  const score = createScore(prepared.notes.length, settings.missShield);
  const audio = debug.fakeClock ? null : createAudio();
  const ctx = audio?.ctx;
  const clock = debug.fakeClock ? createFakeClockCore() : createClockCore();
  const offset = (settings.audioOffsetMs + settings.songOffsetMs) / 1000;
  const visualOffset = settings.visualOffsetMs / 1000;
  const duration = audioBuffer?.duration ?? meta.durationSec;
  const autoplay = debug.autoplay && createAutoplay(prepared.notes, debug.autoplay, judge, accept, advance);
  let phase = 'playing';
  let frameId;
  let countdownTimer;
  let pausedAt;
  let lastAdvance = -Infinity;

  const view = createRenderer(container, prepared, meta, settings, judge, {
    resume: countdown,
    retry: () => exit('retry'),
    quit: () => exit('quit'),
  });
  const judgeTime = ms => clock.engineSongTime(ms) - offset;
  // 自动演奏时将真实指针独立编号，避免与 1000 起的虚拟指针冲突。
  const realId = id => autoplay ? -1 - id : id;
  const unlisten = listenInput(view.canvas, {
    topInsetPx: settings.topInsetPx,
    down(id, ms, x, y) {
      if (phase === 'playing') accept(judge.pointerDown(realId(id), judgeTime(ms), x, y));
    },
    move(id, ms, x, y) {
      if (phase === 'playing') accept(judge.pointerMove(realId(id), judgeTime(ms), x, y));
    },
    up(id, ms) {
      const time = phase === 'playing' ? ms : Math.min(ms, pausedAt);
      accept(judge.pointerUp(realId(id), judgeTime(time)));
    },
    pause,
  });

  function accept(events, at) {
    for (const event of events) {
      const { shielded } = score.apply(event);
      view.effect(event, (at ?? event.time) + visualOffset, shielded);
      if (event.kind === 'head' && event.result !== 'miss' && settings.hitSound) audio?.hit();
    }
  }

  function advance(time) {
    lastAdvance = Math.max(lastAdvance, time);
    accept(judge.advance(lastAdvance), lastAdvance);
  }

  function frame() {
    if (phase !== 'playing') return;
    const now = performance.now();
    clock.sample(ctx ? ctx.currentTime : now / 1000, now);
    const songTime = clock.engineSongTime(now);
    const time = songTime - offset;
    if (autoplay) autoplay(time);
    advance(time);
    score.tick(lastAdvance);
    view.draw(time + visualOffset, score.snapshot());
    if (time >= prepared.lastTime + 2 || songTime >= duration) {
      exit('finished');
      return;
    }
    frameId = requestAnimationFrame(frame);
  }

  function pause() {
    if (phase === 'destroyed' || phase === 'paused') return;
    if (phase === 'playing') pausedAt = performance.now();
    phase = 'paused';
    cancelAnimationFrame(frameId);
    clearTimeout(countdownTimer);
    if (ctx && ctx.state !== 'suspended') ctx.suspend();
    view.overlay('paused');
  }

  function countdown() {
    if (phase !== 'paused') return;
    phase = 'countdown';
    let remaining = 3;
    function step() {
      if (remaining === 0) {
        resume();
        return;
      }
      view.overlay(remaining--);
      countdownTimer = setTimeout(step, 1000);
    }
    step();
  }

  async function resume() {
    phase = 'resuming';
    if (ctx) {
      try {
        await ctx.resume();
      } catch {
        pause();
        return;
      }
      if (phase !== 'resuming') return;
      if (ctx.state !== 'running' || document.hidden) {
        pause();
        return;
      }
    } else {
      songStartCtx += (performance.now() - pausedAt) / 1000;
      clock.setSongStart(songStartCtx);
    }
    clock.reset();
    phase = 'playing';
    view.overlay(null);
    frame();
  }

  function visibilityChanged() {
    if (document.hidden) pause();
  }

  function audioChanged() {
    if (ctx.state === 'interrupted' || (phase === 'playing' && ctx.state === 'suspended')) {
      pause();
    } else if (ctx.state === 'running' && (phase === 'paused' || phase === 'countdown')) {
      ctx.suspend();
    }
  }

  function destroy() {
    if (phase === 'destroyed') return;
    phase = 'destroyed';
    cancelAnimationFrame(frameId);
    clearTimeout(countdownTimer);
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.removeEventListener('pagehide', pause);
    ctx?.removeEventListener('statechange', audioChanged);
    unlisten();
    audio?.destroy();
    view.destroy();
  }

  function exit(reason) {
    if (phase === 'destroyed') return;
    const result = reason === 'finished' ? { ...score.result(), difficulty: prepared.difficulty } : null;
    destroy();
    onExit(reason, result);
  }

  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('pagehide', pause);
  ctx?.addEventListener('statechange', audioChanged);
  let songStartCtx = (ctx ? ctx.currentTime : performance.now() / 1000) + 0.1 + LEAD_IN_SEC;
  clock.setSongStart(songStartCtx);
  audio?.playSong(audioBuffer, songStartCtx, () => exit('finished'));
  if (!document.hidden && ctx?.state === 'suspended') {
    view.draw(ctx.currentTime - songStartCtx - offset + visualOffset, score.snapshot());
    resume();
  } else {
    frame();
    if (document.hidden || (ctx && ctx.state !== 'running')) pause();
  }
  return { destroy };
}
