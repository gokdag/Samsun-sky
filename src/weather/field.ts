import type { Report } from './meteo.ts';
import { AIRPORTS, type Observation } from './airport.ts';
import type { Seen } from './satellite.ts';

/** Cells of 4 km over the province and what can be seen from its edges. World metres of the north-west corner. */
export const GRID = { x: -152000, z: -112000, cell: 4000, w: 76, h: 54 } as const;
const { w: W, h: H } = GRID;

/** What is known in every cell. Heights are metres above the sea. */
export const CHANNELS = [
  'low', 'mid', 'high', // share of the sky covered by clouds in three storeys, 0..1
  'base', 'top', // of the low clouds
  'rain', // rain and snow together in mm of water per hour
  'melt', // above this height it falls as snow
  'haze', // extinction near the ground, 1/km
  'floor', // the haze is even up to this height
  'deep', // and thins out above it: to about a third within so many metres
  'windE', 'windN', // m/s near the ground, towards east and north
  'aloftE', 'aloftN', // at about 1500 m
  'temp', // °C, reduced to sea level with 6.5° per 1000 m
  'snowline', // above this height the ground is white; NOWHERE without snow
  'thunder', // 0..1
] as const;
export type Channel = (typeof CHANNELS)[number];
export type Air = Record<Channel, number>;
const C = CHANNELS.length;
export const LAPSE = 0.0065;
export const NOWHERE = 9000;

export class Field {
  readonly data: Float32Array;
  constructor(data?: Float32Array) {
    this.data = data ?? new Float32Array(W * H * C);
  }

  /** The same everywhere. */
  fill(v: Air): void {
    for (let c = 0; c < W * H; c++) CHANNELS.forEach((k, i) => (this.data[c * C + i] = v[k]));
  }

  /** One cell after the other, row by row from the north-west. The object handed over is reused. */
  each(f: (v: Air, cell: number) => void): void {
    const v = {} as Air;
    for (let c = 0; c < W * H; c++) {
      for (let i = 0; i < C; i++) v[CHANNELS[i]] = this.data[c * C + i];
      f(v, c);
    }
  }

  /** Between the cells the values change evenly; outside the grid its edge goes on. */
  at(x: number, z: number): Air {
    const fx = Math.min(W - 1.001, Math.max(0, (x - GRID.x) / GRID.cell - 0.5));
    const fz = Math.min(H - 1.001, Math.max(0, (z - GRID.z) / GRID.cell - 0.5));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const a = fx - i;
    const b = fz - j;
    const o = (j * W + i) * C;
    const d = this.data;
    const out = {} as Air;
    CHANNELS.forEach((c, k) => {
      const p = o + k;
      out[c] = (d[p] * (1 - a) + d[p + C] * a) * (1 - b) + (d[p + W * C] * (1 - a) + d[p + W * C + C] * a) * b;
    });
    return out;
  }

  /** This field on its way to another one: 0 = here, 1 = there. */
  mix(to: Field, t: number, out: Field): Field {
    for (let i = 0; i < out.data.length; i++) out.data[i] = this.data[i] + (to.data[i] - this.data[i]) * t;
    return out;
  }
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Where rising air of this dampness forms clouds, metres above the ground: 125 m for every degree the dew point lies below. */
const condensation = (temp: number, dew: number) => Math.max(60, 125 * (temp - dew));

/** Clouds on the mountain itself, not haze over the land around it. */
const inCloud = (r: Report) => !r.fog && r.low > 0.8 && r.sight < 2.5 && r.temp - r.dew < 1.2 && r.ground > 500;

/**
 * An observation says something about its surroundings, too: less with distance and with age.
 *
 * Reach in metres and life in hours come from three months of reports from five airports around Samsun (docs/DATA_SOURCES.md):
 * the errors of the model at airports 100 km apart still have a correlation of about 0.2, those at the same airport one hour
 * apart 0.4 for rain, 0.6 for wind and 0.8 for clouds, sight and temperature.
 */
const REACH = { cloud: [60e3, 4], temp: [50e3, 6], sight: [60e3, 4], rain: [50e3, 1.2], wind: [25e3, 2] } as const;

export interface Sources {
  stations: readonly { x: number; z: number }[];
  reports: (Report | null)[];
  airports: Observation[];
  /** One entry per cell, row by row from the north-west; null without satellite. */
  seen: Seen[] | null;
  /** Milliseconds since 1970. */
  now: number;
}

/** Centre of a cell in world metres. */
export const centre = (i: number, j: number) => ({ x: GRID.x + (i + 0.5) * GRID.cell, z: GRID.z + (j + 0.5) * GRID.cell });

/** One weather from three sources: the model everywhere, corrected by what the satellite sees and by what the airports observe. */
export function fuse({ stations, reports, airports, seen, now }: Sources): Field {
  const known = stations.flatMap((s, i) => (reports[i] ? [{ ...s, r: reports[i] }] : []));
  if (!known.length) throw new Error('no station reports');
  const field = new Field();
  const blend = (x: number, z: number, value: (r: Report) => number, use: (r: Report) => boolean = () => true) => {
    let sum = 0;
    let all = 0;
    for (const s of known) {
      if (!use(s.r)) continue;
      const w = ((s.x - x) ** 2 + (s.z - z) ** 2 + 36e6) ** -1.5;
      sum += w * value(s.r);
      all += w;
    }
    return all ? sum / all : NaN;
  };
  const model = (x: number, z: number) => {
    const ground = blend(x, z, (r) => r.ground);
    const sight = blend(x, z, (r) => Math.log(r.sight), (r) => !inCloud(r));
    return {
      ground,
      low: blend(x, z, (r) => r.low),
      mid: blend(x, z, (r) => r.mid),
      high: blend(x, z, (r) => r.high),
      // above the ground, because the ground lies at different heights
      base: blend(x, z, (r) => (inCloud(r) || r.fog ? 60 : condensation(r.temp, r.dew))),
      rain: blend(x, z, (r) => r.rain),
      snow: blend(x, z, (r) => r.snow),
      melt: blend(x, z, (r) => (r.snow > r.rain ? Math.min(r.freeze - 250, r.ground - 150) : r.rain > 0.05 ? Math.max(r.freeze - 250, r.ground + 150) : r.freeze - 250)),
      sight: Number.isNaN(sight) ? Math.log(20) : sight,
      fog: blend(x, z, (r) => (r.fog ? 1 : 0)),
      east: blend(x, z, (r) => r.wind[0]),
      north: blend(x, z, (r) => r.wind[1]),
      aloftE: blend(x, z, (r) => r.aloft[0]),
      aloftN: blend(x, z, (r) => r.aloft[1]),
      temp: blend(x, z, (r) => r.temp + LAPSE * r.ground),
      thunder: blend(x, z, (r) => (r.thunder ? 1 : 0)),
    };
  };
  type Guess = ReturnType<typeof model> & { top: number };
  const satellite = (m: ReturnType<typeof model>, s: Seen | undefined): Guess => {
    const g: Guess = { ...m, top: NaN };
    if (!s || Number.isNaN(s.cloud)) return g;
    // Where it sees cloud there is some. Where it sees none there may be some all the same: whenever the model had low clouds
    // there, the airports reported them as well. So nothing is taken away but the thin veil high up.
    const c = s.cloud;
    g.high = Math.min(m.high, c);
    if (Number.isNaN(s.top) || c < 0.2) return g;
    // The highest clouds are known, what lies below them is not.
    if (s.top > 7000) g.high = Math.max(g.high, 0.55 * c);
    else {
      const closed = 0.75 * c; // what airports mostly report below
      g.high *= smooth(4500, 7000, s.top);
      if (s.top < 4000) {
        g.mid *= smooth(2200, 3500, s.top);
        g.low = Math.max(g.low, closed);
        g.top = s.top;
      } else if (1 - (1 - g.low) * (1 - g.mid) < closed) {
        // either the low clouds of the model are closed or, if it has none, these are clouds of the middle storey
        const w = smooth(0.08, 0.25, g.low);
        g.low = Math.max(g.low, closed * w);
        g.mid = Math.max(g.mid, closed * (1 - w));
      }
    }
    return g;
  };

  // what each airport reports beyond the model, there and then
  const fixes = airports.flatMap((o) => {
    const a = AIRPORTS.find((p) => p.id === o.id);
    if (!a) return [];
    const i = clamp(Math.floor((a.x - GRID.x) / GRID.cell), 0, W - 1);
    const j = clamp(Math.floor((a.z - GRID.z) / GRID.cell), 0, H - 1);
    const g = satellite(model(a.x, a.z), seen?.[j * W + i]);
    const hours = Math.max(0, now - o.time) / 36e5;
    const near = (k: keyof typeof REACH, x: number, z: number) => Math.exp(-Math.hypot(x - a.x, z - a.z) / REACH[k][0] - hours / REACH[k][1]);
    const ten = Math.log(10);
    return [{
      near,
      low: o.low - g.low,
      base: o.base === null ? null : o.base - g.base,
      rain: o.rain - g.rain,
      snow: o.snow - g.snow,
      sight: Math.min(ten, Math.log(o.sight)) - Math.min(ten, g.sight),
      temp: o.temp === null ? null : o.temp + LAPSE * a.ground - g.temp,
      east: o.wind ? o.wind[0] - g.east : null,
      north: o.wind ? o.wind[1] - g.north : null,
      thunder: (o.thunder ? 1 : 0) - g.thunder,
      fog: (o.sight < 1 && o.rain + o.snow < 1 ? 1 : 0) - g.fog,
    }];
  });
  type Fix = (typeof fixes)[number];
  const fix = (k: Exclude<keyof Fix, 'near'>, as: keyof typeof REACH, x: number, z: number) => {
    let sum = 0;
    let all = 0;
    for (const f of fixes) {
      const v = f[k];
      if (v === null) continue;
      const w = f.near(as, x, z);
      sum += w * w * v;
      all += w;
    }
    return all ? sum / all : 0;
  };

  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const { x, z } = centre(i, j);
    const g = satellite(model(x, z), seen?.[j * W + i]);
    const low = clamp(g.low + fix('low', 'cloud', x, z), 0, 1);
    const rain = Math.max(0, g.rain + fix('rain', 'rain', x, z));
    const snow = Math.max(0, g.snow + fix('snow', 'rain', x, z));
    const wet = rain + snow < 0.06 ? 0 : rain + snow;
    const thunder = clamp(g.thunder + fix('thunder', 'rain', x, z), 0, 1);
    const above = clamp(g.base + fix('base', 'cloud', x, z), 60, 2600);
    const base = g.ground + above;
    // Neither source knows how thick the clouds are, unless the satellite sees low tops. Rain and thunder need deep clouds.
    const sight = Math.exp(clamp(g.sight + fix('sight', 'sight', x, z), Math.log(0.06), Math.log(90)));
    const fog = clamp(g.fog + fix('fog', 'sight', x, z), 0, 1);
    const thin = 600 + 250 * low - 500 * fog;
    const deep = base + thin + Math.min(2300, 900 * wet ** 0.6) + 3000 * thunder;
    const top = clamp(Number.isNaN(g.top) ? deep : Math.max(g.top, base + thin / 2), base + thin / 2, 7000);
    const v: Air = {
      // rain falls from clouds, so there have to be some
      low: Math.max(low, 0.85 * smooth(0.05, 0.5, wet)), mid: g.mid, high: g.high, base, top, rain: wet, melt: snow > rain ? Math.min(g.melt, g.ground - 100) : g.melt,
      haze: 3.912 / sight,
      // fog lies flat on the ground, the haze of rain reaches up to the clouds, other haze fills the lower air
      floor: g.ground + 100 * fog, deep: 45 + (855 + (Math.max(500, above) - 900) * smooth(0.05, 0.4, wet)) * (1 - fog),
      windE: g.east + fix('east', 'wind', x, z), windN: g.north + fix('north', 'wind', x, z), aloftE: g.aloftE, aloftN: g.aloftN,
      temp: g.temp + fix('temp', 'temp', x, z), snowline: 0, thunder,
    };
    field.data.set(CHANNELS.map((c) => v[c]), (j * W + i) * C);
  }
  snowlines(field, known);
  return field;
}

/** Lying snow deep enough to turn the ground white, metres. */
const WHITE = 0.02;
/** The height that best separates stations with and without snow around each cell. */
function snowlines(field: Field, known: { x: number; z: number; r: Report }[]): void {
  const k = CHANNELS.indexOf('snowline');
  const sorted = [...known].sort((a, b) => a.r.ground - b.r.ground);
  const white = sorted.map((s) => s.r.depth >= WHITE);
  const any = white.some(Boolean);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const { x, z } = centre(i, j);
    let line: number = NOWHERE;
    if (any) {
      const w = sorted.map((s) => ((s.x - x) ** 2 + (s.z - z) ** 2 + 225e6) ** -1.5);
      // walk upwards: stations below the line should be bare, those above it white
      let cost = 0;
      for (let q = 0; q < w.length; q++) if (!white[q]) cost += w[q];
      let best = cost;
      line = sorted[0].r.ground - 200;
      for (let q = 0; q < w.length; q++) {
        cost += white[q] ? w[q] : -w[q];
        if (cost < best) {
          best = cost;
          line = q + 1 < w.length ? (sorted[q].r.ground + sorted[q + 1].r.ground) / 2 : NOWHERE;
        }
      }
    }
    field.data[(j * W + i) * C + k] = line;
  }
}
