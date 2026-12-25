import type { QualityName } from '../core/quality.ts';
import type { Lang } from './strings.ts';

export interface Settings {
  lang: Lang;
  quality: QualityName;
  dynamic: boolean;
  /** Local time in hours (UTC+3); the date stays that of the satellite image. */
  hour: number;
  /** The weather over Samsun at this moment; `clouds` counts only without it. */
  live: boolean;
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
  /** Gök Çevganı is played in the stadium. */
  match: boolean;
}

const KEY = 'samsun-sky';
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

let asked: Partial<Settings> = {};
let kept: Partial<Settings> = {};

/** `only`: what the address of the page asks for. It counts for this visit and is not kept, unless the rider changes it. */
export function loadSettings(only: Partial<Settings> = {}): Settings {
  const s: Settings = {
    lang: navigator.language?.toLowerCase().startsWith('tr') ? 'tr' : navigator.language ? 'en' : 'tr',
    quality: 'high', dynamic: true, hour: 8.5, live: true, clouds: 0.36, fov: 64, tilt: calm() ? 0 : 0.62, sway: calm() ? 0 : 1, sensitivity: 1, invert: false, assist: true, labels: true, broom: true, film: false, volume: 0.6, guest: true, met: 0, guestIn: 0, match: true,
  };
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    for (const k of Object.keys(s) as (keyof Settings)[]) if (typeof o[k] === typeof s[k]) (s as unknown as Record<string, unknown>)[k] = o[k];
  } catch {
    /* private mode or damaged entry: defaults are fine */
  }
  asked = only;
  kept = Object.fromEntries((Object.keys(only) as (keyof Settings)[]).map((k) => [k, s[k]]));
  return { ...s, ...only };
}

export function saveSettings(s: Settings): void {
  const own: Record<string, unknown> = { ...s, film: undefined };
  for (const k of Object.keys(asked) as (keyof Settings)[]) if (s[k] === asked[k]) own[k] = kept[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(own));
  } catch {
    /* nothing to do without storage */
  }
}

/** Day of the satellite image; all light is computed for this date. */
export function dateAt(hour: number): Date {
  return new Date(Date.UTC(2026, 6, 28, 0, 0, 0) + (hour - 3) * 3600e3);
}
