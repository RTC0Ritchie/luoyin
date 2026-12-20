import { currentAudioOffset, effectiveHitSound, sanitizeShield } from '../store/settings.js';
import { APP_VERSION } from '../version.js';
import { button, el, group, stepper } from './dom.js';

function setting(label, ...controls) {
  return group('setting', el('span', 'setting-name', label), group('controls', ...controls));
}

function toggle(label, getValue, onChange) {
  const control = button('', () => {
    onChange(!getValue());
    update();
  }, 'toggle');
  control.setAttribute('role', 'switch');
  control.setAttribute('aria-label', label);
  function update() {
    const enabled = getValue();
    control.setAttribute('aria-checked', String(enabled));
    control.textContent = enabled ? '开' : '关';
  }
  update();
  return { row: setting(label, control), update };
}

function shieldSetting(settings, save) {
  const input = el('input', 'shield-input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.maxLength = 3;
  input.value = String(settings.missShield);
  input.setAttribute('aria-label', '失误抵免');
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '');
    settings.missShield = sanitizeShield(input.value);
    save();
  });
  function commit() {
    settings.missShield = sanitizeShield(input.value);
    input.value = String(settings.missShield);
    save();
  }
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') commit();
  });
  const row = setting('失误抵免', input);
  row.classList.add('shield-setting');
  row.append(el('p', 'shield-note',
    "每局可以抵免的失误次数（0–999）。没按上的音符会自动扣掉 1 次，并记为'不错'。对所有歌曲和难度都有效。"));
  return row;
}

function storageSetting() {
  const status = el('span', 'storage-status');
  const request = button('申请持久存储', () => update(true));
  request.hidden = true;
  async function update(apply) {
    request.disabled = true;
    let persisted = false;
    try {
      const storage = navigator.storage;
      persisted = apply ? await storage.persist() : await storage?.persisted?.();
    } catch {
      // 浏览器可能不支持持久存储，或拒绝这次申请。
    }
    status.textContent = persisted ? '已获得持久存储' : '未获得持久存储';
    request.hidden = Boolean(persisted);
    request.disabled = !navigator.storage?.persist;
  }
  update(false);
  return setting('存储', status, request);
}

export function mount(container, ctx) {
  const { settings: s, save } = ctx;
  const page = el('section', 'page settings');
  const header = el('header', 'page-header');
  header.append(button('返回', ctx.back), el('h1', '', '设置'), el('span', 'version', '版本 ' + APP_VERSION));

  const speaker = button('外放', () => select('speaker'), 'output-choice');
  const bluetooth = button('蓝牙', () => select('bluetooth'), 'output-choice');
  const sound = setting('声音偏移');
  const visual = stepper('画面偏移', s.visualOffsetMs, 100, ms => {
    s.visualOffsetMs = ms;
    save();
  });
  const hit = toggle('打击音', () => effectiveHitSound(s), value => {
    s.hitSound = value;
    save();
  });
  const early = toggle('显示早晚提示', () => s.showEarlyLate, value => {
    s.showEarlyLate = value;
    save();
  });

  function select(output) {
    s.output = output;
    save();
    updateOutput();
  }

  function updateOutput() {
    speaker.setAttribute('aria-pressed', String(s.output === 'speaker'));
    bluetooth.setAttribute('aria-pressed', String(s.output === 'bluetooth'));
    const label = el('span', 'setting-name', '声音偏移');
    if (!s.calibrated[s.output]) label.append(el('span', 'uncalibrated', '尚未校准'));
    const offset = stepper('声音偏移', currentAudioOffset(s), 500, ms => {
      s.audioOffsetMs[s.output] = ms;
      save();
    });
    sound.replaceChildren(label, group('controls', button('开始校准', ctx.calibrate), offset));
    hit.update();
  }

  updateOutput();
  page.append(header, group('settings-body',
    setting('输出方式', speaker, bluetooth), sound, setting('画面偏移', visual),
    hit.row, early.row, shieldSetting(s, save), storageSetting(),
  ));
  container.append(page);
  return { destroy: () => page.remove() };
}
