const KEY = 'luoyin.settings';

export const libraryTabs = ['all', 'western', 'jk', 'chinese', 'instrumental'];

export function defaultSettings() {
  return {
    v: 1,
    output: 'speaker',
    audioOffsetMs: { speaker: 30, bluetooth: 180 },
    calibrated: { speaker: false, bluetooth: false },
    calibPromptShown: { speaker: false, bluetooth: false },
    visualOffsetMs: 0,
    topMarginPx: 16,
    hitSound: null,
    showEarlyLate: true,
    missShield: 0,
    libraryTab: 'all',
  };
}

export function clampStep(value, delta, min, max) {
  return Math.min(max, Math.max(min, value + delta));
}

export function sanitizeShield(text) {
  return Math.min(999, Number(text.replace(/\D/g, '')));
}

export function loadSettings(storage) {
  const settings = defaultSettings();
  let saved;
  try {
    saved = JSON.parse(storage.getItem(KEY));
  } catch {
    return settings;
  }
  if (!saved || typeof saved !== 'object') return settings;
  if (saved.output === 'speaker' || saved.output === 'bluetooth') settings.output = saved.output;
  for (const output of ['speaker', 'bluetooth']) {
    const ms = saved.audioOffsetMs?.[output];
    if (Number.isFinite(ms)) settings.audioOffsetMs[output] = clampStep(ms, 0, -100, 500);
    for (const key of ['calibrated', 'calibPromptShown']) {
      const value = saved[key]?.[output];
      if (typeof value === 'boolean') settings[key][output] = value;
    }
  }
  if (Number.isFinite(saved.visualOffsetMs)) {
    settings.visualOffsetMs = clampStep(saved.visualOffsetMs, 0, -100, 100);
  }
  if (Number.isFinite(saved.topMarginPx)) {
    settings.topMarginPx = clampStep(saved.topMarginPx, 0, 0, 80);
  }
  if (typeof saved.hitSound === 'boolean') settings.hitSound = saved.hitSound;
  if (typeof saved.showEarlyLate === 'boolean') settings.showEarlyLate = saved.showEarlyLate;
  if (Number.isFinite(saved.missShield)) {
    settings.missShield = clampStep(Math.round(saved.missShield), 0, 0, 999);
  }
  const { libraryTab } = saved;
  if (typeof libraryTab === 'string' && libraryTab.length >= 1 && libraryTab.length <= 20) {
    settings.libraryTab = libraryTab;
  }
  return settings;
}

export function saveSettings(storage, settings) {
  storage.setItem(KEY, JSON.stringify(settings));
}

export function effectiveHitSound(settings) {
  return settings.hitSound ?? (settings.output === 'speaker');
}

export function currentAudioOffset(settings) {
  return settings.audioOffsetMs[settings.output];
}
