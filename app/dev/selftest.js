import { LEAD_IN_SEC } from '../js/core/constants.js';
import { mountGame } from '../js/game/index.js';

const params = new URLSearchParams(location.search);
const testCase = params.get('case');
const autoplay = testCase === 'shield' ? 'mixed' : testCase;
const stage = document.getElementById('stage');
let reported = false;

function report(data) {
  if (reported) return;
  reported = true;
  const json = JSON.stringify({ case: testCase, ...data });
  stage.hidden = true;
  document.title = json;
  document.getElementById('result').textContent = json;
  console.log('SELFTEST ' + json);
}

function fail(error) {
  report({ error: error?.message ?? String(error) });
}
window.addEventListener('error', event => fail(event.error ?? event.message));
window.addEventListener('unhandledrejection', event => fail(event.reason));

// 仅截图时同步送入一帧，随后恢复浏览器 API，不向对局接口添加调试选项。
function takeFrame(start) {
  const request = window.requestAnimationFrame;
  let frame;
  let ms = 0;
  Object.defineProperty(performance, 'now', { configurable: true, value: () => ms });
  window.requestAnimationFrame = callback => {
    frame = callback;
    return 0;
  };
  try {
    start();
    ms = (0.1 + LEAD_IN_SEC + 3) * 1000;
    frame(ms);
  } finally {
    delete performance.now;
    window.requestAnimationFrame = request;
  }
}

async function run() {
  if (autoplay !== 'gold' && autoplay !== 'mixed') throw new Error('自测用例应为 gold、mixed 或 shield');
  const response = await fetch('../../tests/fixtures/chart_small.json');
  if (!response.ok) throw new Error('夹具谱面读取失败');
  const chart = await response.json();
  const start = () => mountGame(stage, {
    audioBuffer: null, chart,
    meta: { title: '落音', artist: '对局自测', durationSec: 14 },
    settings: {
      audioOffsetMs: 180, songOffsetMs: 0, visualOffsetMs: 0, hitSound: false, showEarlyLate: true,
      missShield: testCase === 'shield' ? 2 : 0,
    },
    debug: { fakeClock: true, autoplay },
    onExit(reason, result) { report({ reason, result }); },
  });
  if (params.get('shot') === '1') takeFrame(start);
  else start();
}

run().catch(fail);
