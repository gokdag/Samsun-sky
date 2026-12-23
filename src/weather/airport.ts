import { lonLatToWorld } from '../core/geo.ts';
import type { Report } from './meteo.ts';

/**
 * Observations at the airports in and around the province: what somebody or an instrument there really saw within the
 * last hour (METAR). MET Norway passes them on to browsers.
 */
export interface Airport {
  id: string;
  x: number;
  z: number;
  /** Metres above the sea. */
  ground: number;
}
export const AIRPORTS: Airport[] = (
  [
    ['LTFH', 36.549, 41.254, 5], // Samsun-Çarşamba
    ['LTAP', 35.522, 40.829, 535], // Merzifon
    ['LTCM', 35.066, 42.016, 6], // Sinop
    ['LTAW', 36.367, 40.307, 560], // Tokat
    ['LTCB', 38.081, 40.966, 5], // Ordu-Giresun
  ] as const
).map(([id, lon, lat, ground]) => ({ id, ground, ...lonLatToWorld(lon, lat) }));

export const airportUrl = `https://api.met.no/weatherapi/tafmetar/1.0/metar.txt?icao=${AIRPORTS.map((a) => a.id).join()}`;

export interface Observation {
  id: string;
  time: number;
  /** Share of the sky covered by clouds below about 2600 m above the airport, and the height of the lowest layer above it in metres. */
  low: number;
  base: number | null;
  /** mm per hour, estimated from "light", nothing or "heavy". */
  rain: number;
  snow: number;
  thunder: boolean;
  /** Kilometres; 10 stands for ten or more. */
  sight: number;
  temp: number | null;
  dew: number | null;
  /** Metres per second towards the east and the north; null if changeable. */
  wind: [number, number] | null;
}

const SHARE: Record<string, number> = { FEW: 0.19, SCT: 0.44, BKN: 0.75, OVC: 1, VV: 1 };
const FEET = 0.3048;

/** One report, e.g. "LTFH 170150Z 16003KT 6000 -SHRASN SCT010 BKN028 02/02 Q1028 NOSIG=". Null if it holds no observation. */
export function parseMetar(line: string, now: number): Observation | null {
  const m = /^(?:METAR |SPECI )?(?:COR )?([A-Z]{4}) (\d\d)(\d\d)(\d\d)Z (.*)/.exec(line.trim());
  if (!m || /\bNIL\b/.test(m[5])) return null;
  // the report names only the day of the month
  const d = new Date(now);
  let time = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), +m[2], +m[3], +m[4]);
  if (time > now + 36e5) time = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, +m[2], +m[3], +m[4]);
  const body = ` ${m[5].split(/ (?:TEMPO|BECMG|NOSIG|RMK)\b|=/)[0]} `; // what follows is a forecast or a remark
  const cavok = body.includes(' CAVOK ');
  let low = 0;
  let base: number | null = null;
  for (const c of body.matchAll(/ (FEW|SCT|BKN|OVC|VV)(\d{3})/g)) {
    const h = +c[2] * 100 * FEET;
    if (h > 2600) continue;
    low = Math.max(low, SHARE[c[1]]);
    base = Math.min(base ?? Infinity, h);
  }
  let rain = 0;
  let snow = 0;
  let thunder = false;
  for (const w of body.matchAll(/ (-|\+)?((?:MI|BC|PR|DR|BL|SH|TS|FZ)*)((?:DZ|RA|SN|SG|PL|GR|GS|IC)*)(?= )/g)) {
    if (w[2].includes('TS')) thunder = true;
    if (!w[3]) continue;
    const drizzle = /^DZ$/.test(w[3]);
    const mm = drizzle ? 0.3 : w[1] === '-' ? 0.8 : w[1] === '+' ? 7 : 2.5;
    const frozen = /SN|SG|GS/.test(w[3]);
    const share = frozen ? (/RA|DZ/.test(w[3]) ? 0.5 : 1) : 0;
    rain = Math.max(rain, mm * (1 - share));
    snow = Math.max(snow, mm * share * (frozen ? 0.6 : 1));
  }
  const v = / (\d{4})(?:NDV)? /.exec(body.replace(/^.*?KT(?: \d{3}V\d{3})?/, ''));
  const t = / (M?\d\d)\/(M?\d\d) /.exec(body);
  const deg = (s: string) => (s[0] === 'M' ? -Number(s.slice(1)) : Number(s));
  const w = / (\d{3})(\d\d)(?:G\d\d)?KT /.exec(body);
  const a = w ? (+w[1] * Math.PI) / 180 : 0;
  const k = w ? +w[2] * 0.5144 : 0;
  if (!cavok && !v && !t) return null;
  return {
    id: m[1], time, low, base, rain, snow, thunder,
    sight: cavok || !v || v[1] === '9999' ? 10 : Math.min(10, Math.max(0.05, +v[1] / 1000)),
    temp: t ? deg(t[1]) : null,
    dew: t ? deg(t[2]) : null,
    wind: w ? [-Math.sin(a) * k, -Math.cos(a) * k] : null,
  };
}

/** The newest report of every airport that is not older than `age` milliseconds. */
export function parseAirports(text: string, now: number, age: number): Observation[] {
  const best = new Map<string, Observation>();
  for (const l of text.split('\n')) {
    const o = parseMetar(l, now);
    if (o && AIRPORTS.some((a) => a.id === o.id) && now - o.time <= age && o.time > (best.get(o.id)?.time ?? 0)) best.set(o.id, o);
  }
  return [...best.values()];
}

/** What stands in for the calculated weather when that is not to be had: the observation itself. It knows nothing about higher clouds and lying snow. */
export function standIn(o: Observation): Report {
  const ground = AIRPORTS.find((a) => a.id === o.id)!.ground;
  const temp = o.temp ?? 12;
  const wind = o.wind ?? [0, 0];
  return {
    ground, temp, dew: Math.min(temp, o.dew ?? temp - 6), rain: o.rain, snow: o.snow, thunder: o.thunder, fog: o.sight < 1 && o.rain + o.snow < 1,
    low: o.low, mid: 0, high: 0, sight: o.sight >= 10 ? 30 : o.sight, wind, aloft: [wind[0] * 1.6, wind[1] * 1.6], depth: 0, freeze: ground + temp * 154,
  };
}
