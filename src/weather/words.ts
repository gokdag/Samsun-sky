import { LAPSE, type Air } from './field.ts';

/** What people call it. Texts in app/strings.ts, symbols in ui/skies.ts. */
export type Kind = 'clear' | 'veiled' | 'few' | 'partly' | 'mostly' | 'overcast' | 'mist' | 'fog' | 'drizzle' | 'rain' | 'downpour' | 'snow' | 'thunder';

/** The weather at one place in a few words. */
export interface Spell {
  kind: Kind;
  /** °C near the ground. */
  temp: number;
  /** Kilometres per hour near the ground, and the eighth of the compass it comes from, 0 = north. */
  wind: number;
  from: number;
}

/** ground: height of the place in metres. */
export function spell(a: Air, ground: number): Spell {
  const cover = 1 - (1 - a.low) * (1 - a.mid);
  const sight = 3.912 / Math.max(a.haze, 0.01);
  let kind: Kind;
  if (a.thunder > 0.5) kind = 'thunder';
  else if (a.rain >= 0.1) kind = ground > a.melt ? 'snow' : a.rain < 1 ? 'drizzle' : a.rain < 7.6 ? 'rain' : 'downpour';
  else if (sight < 1) kind = 'fog';
  else if (sight < 3) kind = 'mist';
  else if (cover < 0.12) kind = a.high > 0.5 ? 'veiled' : 'clear';
  else kind = cover < 0.35 ? 'few' : cover < 0.65 ? 'partly' : cover < 0.92 ? 'mostly' : 'overcast';
  const from = (Math.atan2(-a.windE, -a.windN) * 4) / Math.PI;
  return { kind, temp: a.temp - LAPSE * Math.max(0, ground), wind: Math.hypot(a.windE, a.windN) * 3.6, from: ((Math.round(from) % 8) + 8) % 8 };
}
