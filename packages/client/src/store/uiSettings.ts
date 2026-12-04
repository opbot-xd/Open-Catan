import type { UiSettings } from './types.js';

export const SETTINGS_STORAGE_KEY = 'catan_ui_settings_v1';

export function loadSavedSettings(): UiSettings {
  const defaults: UiSettings = {
    confirmCitiesAndRoads: true,
    holdToShakeDice: true,
    colorblindMode: false,
    highContrast: false,
    soundMuted: false,
    soundVolume: 0.75,
  };
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return defaults;
}

export function saveSettings(next: UiSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}
