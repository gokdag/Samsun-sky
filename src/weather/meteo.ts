import type { Station } from './places.ts';

/**
 * Weather at the stations from Open-Meteo, which serves the forecast models of the national weather services:
 * the values are calculated, for the quarter of an hour that contains the present, not measured on the spot.
 */
export const VARIABLES = [
  'temperature_2m', 'dew_point_2m', 'rain', 'showers', 'snowfall', 'weather_code', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'visibility', 'wind_speed_10m', 'wind_direction_10m', 'wind_speed_850hPa', 'wind_direction_850hPa', 'snow_depth', 'freezing_level_height',
] as const;
type Variable = (typeof VARIABLES)[number];

export const meteoUrl = (stations: Station[]): string =>
  `https://api.open-meteo.com/v1/forecast?latitude=${stations.map((s) => s.lat).join()}&longitude=${stations.map((s) => s.lon).join()}&current=${VARIABLES.join()}&wind_speed_unit=ms&timezone=GMT`;

/** Weather at one station. Shares run from 0 to 1, heights are metres above the sea. */
export interface Report {
  /** Height of the ground the model stands on. */
  ground: number;
  /** °C, two metres above the ground. */
  temp: number;
  dew: number;
  /** mm per hour as liquid water. */
  rain: number;
  snow: number;
  thunder: boolean;
  fog: boolean;
  low: number;
  mid: number;
  high: number;
  /** Kilometres. */
  sight: number;
  /** Metres per second towards the east and the north, near the ground and at about 1500 m. */
  wind: [number, number];
  aloft: [number, number];
  /** Lying snow in metres. */
  depth: number;
  /** Height of 0 °C. */
  freeze: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** Wind is named after where it comes from. */
const towards = (speed: number, from: number): [number, number] => {
  const a = (from * Math.PI) / 180;
  return [-Math.sin(a) * speed, -Math.cos(a) * speed];
};

/** One value set of the service into a report. Missing values fall back to harmless ones; without the essential ones there is no report. */
export function report(v: Partial<Record<Variable, number | null>>, elevation: number, hours: number): Report | null {
  const n = (k: Variable, a: number, b: number, other: number) => {
    const x = v[k];
    return typeof x === 'number' && Number.isFinite(x) ? clamp(x, a, b) : other;
  };
  const temp = n('temperature_2m', -45, 55, NaN);
  if (Number.isNaN(temp) || typeof v.cloud_cover_low !== 'number') return null;
  const code = n('weather_code', 0, 99, 0);
  const speed = n('wind_speed_10m', 0, 60, 0);
  const from = n('wind_direction_10m', 0, 360, 0);
  return {
    ground: clamp(elevation || 0, -10, 5000),
    temp,
    dew: Math.min(temp, n('dew_point_2m', -60, 40, temp - 6)),
    // amounts fallen within the interval, as a rate; the service gives snow as centimetres of fresh snow, 0.7 cm to the millimetre
    rain: clamp((n('rain', 0, 200, 0) + n('showers', 0, 200, 0)) / hours, 0, 150),
    snow: clamp(n('snowfall', 0, 100, 0) / 0.7 / hours, 0, 60),
    thunder: code >= 95,
    fog: code === 45 || code === 48,
    low: n('cloud_cover_low', 0, 100, 0) / 100,
    mid: n('cloud_cover_mid', 0, 100, 0) / 100,
    high: n('cloud_cover_high', 0, 100, 0) / 100,
    sight: n('visibility', 20, 100000, 30000) / 1000,
    wind: towards(speed, from),
    aloft: towards(n('wind_speed_850hPa', 0, 90, speed * 1.6), n('wind_direction_850hPa', 0, 360, from)),
    depth: n('snow_depth', 0, 10, 0),
    freeze: n('freezing_level_height', -500, 7000, elevation + temp * 154),
  };
}

export interface Model {
  /** Milliseconds since 1970: the moment the values stand for. */
  time: number;
  /** In the order of the stations asked for; null where the answer was unusable. */
  reports: (Report | null)[];
}

/** The answer to meteoUrl. Throws if it is not one. */
export function parseMeteo(json: unknown, stations: number): Model {
  const list = (Array.isArray(json) ? json : [json]) as { elevation?: number; current?: { time?: string; interval?: number } & Partial<Record<Variable, number | null>> }[];
  if (list.length !== stations) throw new Error(`weather for ${list.length} places instead of ${stations}`);
  const reports = list.map((l) => (l?.current ? report(l.current, l.elevation ?? 0, (l.current.interval || 900) / 3600) : null));
  const time = Date.parse(`${list.find((l) => l?.current?.time)?.current?.time ?? ''}Z`);
  if (!Number.isFinite(time) || reports.filter(Boolean).length < stations / 2) throw new Error('weather without values');
  return { time, reports };
}
