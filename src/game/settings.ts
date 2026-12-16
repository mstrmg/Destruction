/** Player options, saved in the browser. */
export type QualityPref = 'auto' | 'high' | 'low';

export interface Settings {
  quality: QualityPref;
  /** Look speed multiplier, 0.4–2.5. */
  sens: number;
  /** Master volume, 0–1. */
  volume: number;
  /** First-job tips already shown. */
  tipsSeen: boolean;
}

const KEY = 'wreckingday.settings.v1';
const DEFAULTS: Settings = { quality: 'auto', sens: 1, volume: 0.8, tipsSeen: false };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = { ...DEFAULTS, ...JSON.parse(raw) } as Settings;
      if (!['auto', 'high', 'low'].includes(s.quality)) s.quality = 'auto';
      s.sens = Math.min(2.5, Math.max(0.4, Number(s.sens) || 1));
      s.volume = Math.min(1, Math.max(0, Number(s.volume)));
      if (!Number.isFinite(s.volume)) s.volume = DEFAULTS.volume;
      return s;
    }
  } catch {
    /* private mode or bad data: use defaults */
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}
