import { ClampToEdgeWrapping, DataArrayTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector4, type IUniform, type Vector3 } from 'three';
import { Field, GRID, NOWHERE, type Air as Values } from '../weather/field.ts';
import { MIDDLE } from './air.glsl.ts';

const LAYERS = 4;
const CELLS = GRID.w * GRID.h;
/** Extinction of the clear day the tables of the atmosphere are made for, 1/km. */
const CLEAR = 0.036;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Share of the sky that ends up covered at a value of the density functions in Clouds.ts, counted in the map of cloud shadows
 * over 6 x 1300 km² under a high sun. The patterns are random, so only the average over a region keeps to it.
 */
type Table = readonly (readonly [value: number, share: number])[];
const LOW: Table = [[-1, 0], [-0.5, 0], [-0.2, 0.011], [-0.1, 0.028], [0, 0.062], [0.1, 0.121], [0.2, 0.203], [0.3, 0.312], [0.4, 0.442], [0.5, 0.57], [0.6, 0.694], [0.7, 0.8], [0.8, 0.882], [0.9, 0.951], [1, 0.993], [1.45, 1]];
const MID: Table = [[0, 0], [0.1, 0.001], [0.2, 0.01], [0.3, 0.045], [0.4, 0.129], [0.5, 0.268], [0.6, 0.448], [0.7, 0.638], [0.8, 0.8], [0.9, 0.911], [1, 0.969], [1.25, 1]];
const along = (t: Table, from: 0 | 1, x: number): number => {
  const to = (1 - from) as 0 | 1;
  for (let i = 1; i < t.length; i++) if (x <= t[i][from]) return t[i - 1][to] + (t[i][to] - t[i - 1][to]) * clamp((x - t[i - 1][from]) / Math.max(1e-9, t[i][from] - t[i - 1][from]), 0, 1);
  return t[t.length - 1][to];
};
export const threshold = (share: number): number => along(LOW, 1, share);
export const covered = (value: number): number => along(LOW, 0, value);

/** Fair weather for a flight without live data: heaps over the land, a light breeze. `cover` is the rider's own setting. */
export function fairField(cover: number): Field {
  const f = new Field();
  const v: Values = {
    low: cover > 0.01 ? covered(cover) : 0, mid: 0, high: 0.8, base: 2150, top: 2970, rain: 0, melt: NOWHERE, haze: CLEAR, floor: 0, deep: 900,
    windE: 4.2, windN: -2.7, aloftE: 7.5, aloftN: -3.5, temp: 24, snowline: NOWHERE, thunder: 0,
  };
  f.fill(v);
  return f;
}

/** Light that gets through a cloud of this optical depth as an even glow (two-stream solution for droplets). */
export const glow = (depth: number): number => 0.95 / (1 + 0.1125 * depth);

export interface Light {
  /** Direct sun that reaches the ground, on average over the broken cover. */
  sun: number;
  /** Share of the sky covered by clouds, and their light as a share of all the light that arrives above them. */
  over: number;
  glow: number;
}

/** Light below the clouds and between the low and the higher ones. `sunY`: sine of the sun's height. */
export function light(a: Pick<Values, 'low' | 'mid' | 'high' | 'base' | 'top'>, sunY: number): { below: Light; above: Light } {
  const s = Math.max(0.12, sunY);
  const direct = 0.86 * (1 - Math.exp(-6 * Math.max(0, sunY))); // share of the sun in the light of a clear sky
  const mid = 4 + 8 * a.mid;
  const high = 0.25 + 0.55 * a.high; // thin: things keep their shadows under it
  const sun = (1 - a.mid * (1 - Math.exp(-mid / s))) * (1 - a.high * (1 - Math.exp((-0.5 * high) / s)));
  const all = (1 - a.mid + a.mid * glow(mid)) * (1 - 0.05 * a.high);
  const over = 1 - (1 - a.mid) * (1 - 0.35 * a.high);
  const share = (sun_: number, all_: number, over_: number): Light => ({ sun: sun_, over: over_, glow: over_ < 0.01 ? 0 : clamp((all_ - direct * sun_ - (1 - direct) * (1 - over_)) / over_, 0.03, 1.2) });
  const thick = Math.min(80, 0.04 * (a.top - a.base));
  return { above: share(sun, all, over), below: share(sun * (1 - a.low), all * (1 - a.low + a.low * glow(thick)), 1 - (1 - a.low) * (1 - over)) };
}

/**
 * The state of the air over the region, on its way from one weather to the next, for the shaders and for everything else
 * that depends on it: light, wind, rain, sound.
 */
export class Air {
  readonly uniforms: Record<string, IUniform>;
  /** Weather where the camera is. */
  here: Values;
  /** 0 = fair weather after the rider's setting, 1 = live weather. */
  live = 0;
  /** Lowest base and highest top of the low clouds within sight, metres; null without any. */
  slab: [number, number] | null = null;
  /** Haze, fog or rain within sight. */
  mist = false;
  /** Anything at all to draw between the ground and the high clouds. */
  visible = true;
  /** Direct sun, cover and glow at the camera, below, between or above the clouds as the case may be. */
  light: Light = { sun: 1, over: 0, glow: 0 };
  private readonly now = new Field();
  private from: { field: Field; live: number };
  private to: { field: Field; live: number };
  private progress = 1;
  private lastProgress = -1;
  private seconds = 1;
  private cover: number;
  private sunY = 1;
  private age = 99;
  private readonly at = new Vector4(NaN, 0, 0, 0);
  private readonly painted = new Float32Array(CELLS * LAYERS * 4);
  private readonly half = new Uint16Array(CELLS * LAYERS * 4);
  private readonly texture: DataArrayTexture;

  constructor(cover: number) {
    this.cover = cover;
    const fair = fairField(cover);
    this.from = this.to = { field: fair, live: 0 };
    this.now.data.set(fair.data);
    this.here = this.now.at(0, 0);
    const t = (this.texture = new DataArrayTexture(this.half, GRID.w, GRID.h, LAYERS));
    Object.assign(t, { format: RGBAFormat, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, generateMipmaps: false });
    this.uniforms = {
      uAir: { value: t },
      uAirWin: { value: new Vector4(0, 0, 1 / (GRID.w * GRID.cell), 1 / (GRID.h * GRID.cell)) },
      uAirHere: { value: new Vector4(1, 0, 0, 0) },
      uLive: { value: 0 },
    };
    this.paint();
  }

  /** Cloudiness for flights without live weather. */
  set fair(cover: number) {
    if (cover === this.cover) return;
    this.cover = cover;
    if (this.to.live === 0) this.show(null, 0);
  }

  /** Change to this weather within so many seconds; null = fair weather after the rider's setting. */
  show(field: Field | null, seconds: number): void {
    const start = new Field();
    start.data.set(this.now.data);
    this.from = { field: start, live: this.live };
    this.to = field ? { field, live: 1 } : { field: fairField(this.cover), live: 0 };
    this.progress = seconds > 0 ? 0 : 1;
    this.seconds = Math.max(seconds, 1e-3);
    this.age = 99;
  }

  update(dt: number, p: Vector3, sunY: number): void {
    this.age += dt;
    if (this.progress < 1) this.progress = Math.min(1, this.progress + dt / this.seconds);
    const moving = this.age < 99 ? this.lastProgress !== this.progress : true;
    if ((moving && (this.age > 0.2 || this.progress === 1)) || Math.abs(sunY - this.sunY) > 0.01) {
      const k = this.progress * this.progress * (3 - 2 * this.progress);
      this.from.field.mix(this.to.field, k, this.now);
      this.live = this.from.live + (this.to.live - this.from.live) * k;
      this.sunY = sunY;
      this.lastProgress = this.progress;
      this.age = 0;
      this.paint();
      this.at.x = NaN;
    }
    if (!(Math.hypot(p.x - this.at.x, p.z - this.at.z) < 500)) this.look(p);
    const w = this.uniforms.uAirWin.value as Vector4;
    w.x = (p.x - GRID.x) * w.z;
    w.y = (p.z - GRID.z) * w.w;
    this.here = this.now.at(p.x, p.z);
    const { below, above } = light(this.here, sunY);
    const top = light({ ...this.here, low: 0, mid: 0 }, sunY).above;
    const up = this.here.low < 0.005 ? 0 : smooth(this.here.base, this.here.top, p.y);
    const out = smooth(MIDDLE - 60, MIDDLE + 60, p.y);
    const at = (k: keyof Light) => (below[k] + (above[k] - below[k]) * up) * (1 - out) + top[k] * out;
    this.light = { sun: 1 - this.live * (1 - at('sun')), over: this.live * at('over'), glow: at('glow') };
    (this.uniforms.uAirHere.value as Vector4).set(this.light.sun, this.light.over, this.light.glow, this.live * Math.max(up, out));
    this.uniforms.uLive.value = this.live;
  }

  /** Weather anywhere in the region. */
  sample(x: number, z: number): Values {
    return this.now.at(x, z);
  }

  private look(p: Vector3): void {
    this.at.set(p.x, 0, p.z, 0);
    let lo = Infinity;
    let hi = -Infinity;
    let mid = 0;
    let mist = 0;
    const reach = 74000 / GRID.cell;
    const ci = (p.x - GRID.x) / GRID.cell - 0.5;
    const cj = (p.z - GRID.z) / GRID.cell - 0.5;
    for (let j = 0; j < GRID.h; j++) for (let i = 0; i < GRID.w; i++) {
      if ((i - ci) ** 2 + (j - cj) ** 2 > reach * reach) continue;
      const o = (j * GRID.w + i) * 4;
      mid = Math.max(mid, this.painted[o + 3]);
      mist = Math.max(mist, this.painted[3 * CELLS * 4 + o]);
      if (this.painted[o] <= -0.9) continue;
      lo = Math.min(lo, this.painted[o + 1]);
      hi = Math.max(hi, this.painted[o + 2]);
    }
    this.slab = hi > lo ? [lo * 1000, hi * 1000] : null;
    this.mist = mist > 0.002;
    this.visible = !!this.slab || this.mist || mid > 0.01;
  }

  private paint(): void {
    const p = this.painted;
    const L = CELLS * 4;
    const k = this.live;
    this.now.each((a, c) => {
      const o = c * 4;
      const { below, above } = light(a, this.sunY);
      p.set([threshold(a.low), a.base / 1000, a.top / 1000, along(MID, 1, a.mid)], o);
      // without live weather the light is that of an open sky, and only the map of cloud shadows darkens it
      p.set([1 - k * (1 - below.sun), k * below.over, below.glow, a.high], L + o);
      p.set([1 - k * (1 - above.sun), k * above.over, above.glow, smooth(0.03, 0.5, a.rain)], 2 * L + o);
      p.set([Math.max(0, a.haze - CLEAR) * k, a.floor / 1000, Math.max(20, a.deep) / 1000, a.snowline / 1000], 3 * L + o);
    });
    for (let i = 0; i < p.length; i++) this.half[i] = DataUtils.toHalfFloat(p[i]);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
