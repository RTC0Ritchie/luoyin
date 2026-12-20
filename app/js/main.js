import { measureLead } from './core/sync.js';
import { decodeAudio, mountCalibration, mountGame, unlockAudio } from './game/index.js';
import * as db from './store/db.js';
import { importPackBuffer } from './store/importer.js';
import {
  clampStep, currentAudioOffset, effectiveHitSound, loadSettings, saveSettings,
} from './store/settings.js';
import { button, el, group } from './ui/dom.js';
import { showDialog } from './ui/dialog.js';
import { mount as list } from './ui/list.js';
import { mount as detail } from './ui/detail.js';
import { mount as resultView } from './ui/result.js';
import { mount as settingsView } from './ui/settings.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const fakeClock = params.get('fakeclock') === '1';
const mode = params.get('autoplay');
const autoplay = mode === 'gold' || mode === 'mixed' ? mode : null;
const syncWarnings = new Set();
let current, cached, storage, settings, waitingWorker, opening;

const updateBanner = button('有新版本，点这里更新', () => {
  waitingWorker?.postMessage({ type: 'SKIP_WAITING' });
}, 'update-banner');
updateBanner.hidden = true;

function registerWorker() {
  if (!('serviceWorker' in navigator) || !['http:', 'https:'].includes(location.protocol)) return;
  const service = navigator.serviceWorker;
  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;
  service.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    location.reload();
  });
  function offerUpdate(worker) {
    waitingWorker = worker;
    updateBanner.hidden = false;
  }
  service.register('./sw.js').then(registration => {
    if (registration.waiting) offerUpdate(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && service.controller) offerUpdate(worker);
      });
    });
  }).catch(() => {});
}

function save() {
  try {
    saveSettings(storage, settings);
  } catch {
    // 存储被禁用时仍可在本次运行中使用设置。
  }
}

function clear() {
  current?.destroy();
  current = null;
  app.replaceChildren();
}

function show(mount, data) {
  clear();
  current = mount(app, { db, settings, save, showList, showDetail, showSettings, play, ...data });
}

function showList() {
  cached = null;
  show(list, { updateBanner, importPackBuffer, opening });
}

function showDetail(songId) {
  show(detail, { songId });
}

function showSettings(songId) {
  show(settingsView, {
    back: songId ? () => showDetail(songId) : showList,
    calibrate: () => calibrate(songId),
  });
}

async function calibrate(songId) {
  const ready = unlockAudio();
  const output = settings.output;
  app.inert = true;
  try {
    await ready;
  } catch (error) {
    showDialog(app, { message: error.message, buttons: [{ label: '好', kind: 'primary' }] });
    return;
  } finally {
    app.inert = false;
  }
  clear();
  current = mountCalibration(app, {
    currentOffsetMs: currentAudioOffset(settings),
    onDone(ms) {
      if (ms !== null) {
        settings.audioOffsetMs[output] = clampStep(ms, 0, -100, 500);
        settings.calibrated[output] = true;
        save();
      }
      showSettings(songId);
    },
  });
}

function play(song, difficulty) {
  const ready = unlockAudio();
  const { output, calibrated, calibPromptShown } = settings;
  if (!calibrated[output] && !calibPromptShown[output]) {
    ready.catch(() => {});
    calibPromptShown[output] = true;
    save();
    showDialog(app, {
      message: '建议先校准声音偏移，这样判定才准。',
      buttons: [
        { label: '去校准', kind: 'primary', onClick: () => showSettings(song.songId) },
        { label: '先不用', kind: 'secondary', onClick: () => start(song, difficulty, unlockAudio()) },
      ],
    });
    return;
  }
  start(song, difficulty, ready);
}

async function loadAudio({ songId, manifest }) {
  if (cached?.songId === songId) return cached;
  cached = null;
  const audio = await db.getAudio(songId);
  if (!audio) throw new Error('音频解码失败');
  const buffer = await decodeAudio(audio);
  const sync = manifest.audio?.sync;
  let alignment = { leadSec: 0, score: 1, ok: true };
  if (manifest.formatVersion === 2 && sync) {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    alignment = measureLead(channels, buffer.sampleRate, sync);
  }
  cached = { songId, buffer, ...alignment };
  window.__luoyinSync = { songId, ...alignment, sampleRate: buffer.sampleRate };
  return cached;
}

async function start(song, difficulty, ready) {
  clear();
  if (fakeClock) {
    ready.catch(() => {});
    runGame(song, difficulty, null, 0);
    return;
  }
  app.append(group('status', '正在载入…'));
  const { songId } = song;
  let decoded;
  try {
    await ready;
    decoded = await loadAudio(song);
  } catch {
    app.replaceChildren(group('status', '音频解码失败', button('返回', () => showDetail(songId))));
    return;
  }
  app.replaceChildren();
  const launch = () => runGame(song, difficulty, decoded.buffer, decoded.leadSec);
  if (!decoded.ok && !syncWarnings.has(songId)) {
    syncWarnings.add(songId);
    showDialog(app, {
      message: '这首歌的音频对齐没有成功，卡点可能有偏差。可以在歌曲页用"本曲偏移"手动调整。',
      buttons: [{ label: '知道了', kind: 'primary', onClick: launch }],
    });
    return;
  }
  launch();
}

async function requestWakeLock() {
  try {
    return await navigator.wakeLock?.request('screen');
  } catch {
    return null;
  }
}

function measureSafeAreaTop() {
  const probe = el('div');
  probe.style.cssText = 'position: fixed; top: 0; left: 0; width: 0; ' +
    'height: env(safe-area-inset-top, 0px); visibility: hidden; pointer-events: none;';
  document.body.append(probe);
  const height = probe.getBoundingClientRect().height;
  probe.remove();
  return Number.isFinite(height) ? height : 0;
}

function runGame(song, difficulty, audioBuffer, leadSec) {
  const { title, artist, durationSec } = song.manifest;
  const options = {
    audioBuffer, chart: song.charts[difficulty], meta: { title, artist, durationSec },
    settings: {
      audioOffsetMs: currentAudioOffset(settings), songOffsetMs: song.songOffsetMs + leadSec * 1000,
      visualOffsetMs: settings.visualOffsetMs, hitSound: effectiveHitSound(settings),
      showEarlyLate: settings.showEarlyLate, missShield: settings.missShield,
      topInsetPx: measureSafeAreaTop() + settings.topMarginPx,
    },
    onExit(reason, result) {
      clear();
      if (reason === 'retry') {
        // 暂停时引擎挂起了音频上下文，在“重来”的手势中恢复它。
        start(song, difficulty, unlockAudio());
      } else if (reason === 'quit') {
        showDetail(song.songId);
      } else if (reason === 'finished') {
        finish(song, difficulty, result);
      }
    },
  };
  if (fakeClock || autoplay) options.debug = { fakeClock, autoplay };
  const game = mountGame(app, options);
  const lock = requestWakeLock();
  current = {
    destroy() {
      game.destroy();
      lock.then(held => held?.release()).catch(() => {});
    },
  };
}

async function finish(song, difficulty, result) {
  try {
    const previous = (await db.bestScores(song.songId))[difficulty];
    await db.addScore(song.songId, difficulty, result);
    const newRecord = previous === null || result.score > previous.score;
    show(resultView, { song, difficulty, result, newRecord });
  } catch (error) {
    show(resultView, { song, difficulty, result, newRecord: false });
    showDialog(app, {
      message: '成绩保存失败：' + error.message,
      buttons: [{ label: '好', kind: 'primary' }],
    });
  }
}

async function boot() {
  try { storage = window.localStorage; } catch {}
  settings = loadSettings(storage);
  try { navigator.storage?.persist?.().catch(() => {}); } catch {}
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch {}
  opening = db.openDb();
  showList();
  try {
    await opening;
  } catch (error) {
    clear();
    app.append(group('status', `无法打开本地存储（${error.message}）。请确认没有使用无痕浏览模式。`));
    return;
  }
  opening = null;
  registerWorker();
}

document.addEventListener('contextmenu', event => event.preventDefault());
boot();
