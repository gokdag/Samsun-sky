import type { QualityName } from '../core/quality.ts';
import type { Lang } from './strings.ts';

export interface Settings {
  lang: Lang;
  quality: QualityName;
  dynamic: boolean;
  /** Local time in hours (UTC+3); the date stays that of the satellite image. */
  hour: number;
  clouds: number;
  fov: number;
  tilt: number;
  sway: number;
  sensitivity: number;
  invert: boolean;
  assist: boolean;
  labels: boolean;
  broom: boolean;
  /** Cinematic camera; belongs to the moment, so it is not remembered. */
  film: boolean;
  volume: number;
  /** Yelkovan may turn up on rare occasions; how often the two have greeted each other; seconds of flight until the next visit, 0 when still open. */
  guest: boolean;
  met: number;
  guestIn: number;
}

const KEY = 'samsun-sky';
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function loadSettings(): Settings {
  const s: Settings = {
    lang: navigator.language?.toLowerCase().startsWith('tr') ? 'tr' : navigator.language ? 'en' : 'tr',
    quality: 'high', dynamic: true, hour: 8.5, clouds: 0.36, fov: 64, tilt: calm() ? 0 : 0.62, sway: calm() ? 0 : 1, sensitivity: 1, invert: false, assist: true, labels: true, broom: true, film: false, volume: 0.6, guest: true, met: 0, guestIn: 0,
  };
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    for (const k of Object.keys(s) as (keyof Settings)[]) if (typeof o[k] === typeof s[k]) (s as unknown as Record<string, unknown>)[k] = o[k];
  } catch {
    /* private mode or damaged entry: defaults are fine */
  }
  return s;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, film: undefined }));
  } catch {
    /* nothing to do without storage */
  }
}

/** Day of the satellite image; all light is computed for this date. */
export function dateAt(hour: number): Date {
  return new Date(Date.UTC(2026, 6, 28, 0, 0, 0) + (hour - 3) * 3600e3);
}
