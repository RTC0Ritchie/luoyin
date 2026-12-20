import { parsePack } from '../js/core/pack.js';
import { validateChart } from '../js/core/chart.js';
import { decodeAudio, mountCalibration, mountGame, unlockAudio } from '../js/game/index.js';

const form = document.getElementById('options');
const fields = form.elements;
const stage = document.getElementById('stage');
const output = document.getElementById('result');

function showStage(show) {
  stage.hidden = !show;
  form.parentElement.hidden = show;
}

async function launch(mount) {
  fields.start.disabled = fields.calibrate.disabled = true;
  output.textContent = '';
  try {
    await mount();
  } catch (error) {
    showStage(false);
    output.textContent = '启动失败，' + error.message;
  } finally {
    fields.start.disabled = fields.calibrate.disabled = false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  launch(async () => {
    const file = fields.pack.files[0];
    const difficulty = fields.difficulty.value;
    const debug = { fakeClock: fields.fakeClock.checked, autoplay: fields.autoplay.value || null };
    const settings = {
      audioOffsetMs: fields.audioOffsetMs.valueAsNumber,
      songOffsetMs: fields.songOffsetMs.valueAsNumber,
      visualOffsetMs: fields.visualOffsetMs.valueAsNumber,
      hitSound: fields.hitSound.checked,
      showEarlyLate: fields.showEarlyLate.checked,
    };
    if (!debug.fakeClock) await unlockAudio();
    const { manifest, audio, charts } = parsePack(await file.arrayBuffer());
    const chart = charts[difficulty];
    const { ok, errors } = validateChart(chart);
    if (!ok) throw new Error(errors.join('\n'));
    const audioBuffer = debug.fakeClock ? null : await decodeAudio(audio);
    showStage(true);
    mountGame(stage, {
      audioBuffer, chart, meta: manifest, settings, debug,
      onExit(reason, result) {
        showStage(false);
        output.textContent = JSON.stringify({ reason, result }, null, 2);
      },
    });
  });
});

fields.calibrate.addEventListener('click', () => {
  launch(async () => {
    await unlockAudio();
    showStage(true);
    mountCalibration(stage, {
      currentOffsetMs: fields.audioOffsetMs.valueAsNumber,
      onDone(offsetMs) {
        if (offsetMs !== null) fields.audioOffsetMs.value = offsetMs;
        showStage(false);
      },
    });
  });
});
