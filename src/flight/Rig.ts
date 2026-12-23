import type { FlightState } from './Flight.ts';
import { wrap } from './Flight.ts';

/** Critically damped spring, integrated exactly so that it is stable at any frame rate. */
export class Spring {
  v = 0;
  constructor(public x = 0) {}
  to(target: number, omega: number, dt: number): number {
    const d = this.x - target;
    const e = Math.exp(-omega * dt);
    const t = (this.v + omega * d) * dt;
    this.x = target + (d + t) * e;
    this.v = (this.v - omega * t) * e;
    return this.x;
  }
  set(x: number): void {
    this.x = x;
    this.v = 0;
  }
}

export interface RigSettings {
  fov: number;
  /** 0 = horizon always level, 1 = head tilts with the broom. */
  tilt: number;
  /** 0 = perfectly still head, 1 = natural sway. */
  sway: number;
  /** Cinematic camera: a longer lens on a heavy, perfectly steady head that glides after the broom. */
  film: boolean;
}

export interface ViewState {
  /** Eye position in world metres. */
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  fov: number;
  /** Grip of the broom relative to the eye, and its orientation. */
  broom: { x: number; y: number; z: number; heading: number; pitch: number; roll: number };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Smooth value noise for sway; no jitter above a few hertz. */
function drift(t: number, seed: number): number {
  return (Math.sin(t * 0.83 + seed) + Math.sin(t * 1.37 + seed * 2.1) * 0.6 + Math.sin(t * 2.29 + seed * 3.7) * 0.35) / 1.95;
}

/** The rider's head: looks where the rider aims, leans into turns and never shakes hard. */
export class Rig {
  settings: RigSettings = { fov: 64, tilt: 0.62, sway: 1, film: false };
  private readonly heading = new Spring();
  private readonly pitch = new Spring();
  private readonly roll = new Spring();
  private readonly fov = new Spring(64);
  private readonly heave = new Spring();
  private lastVy = 0;
  private time = 0;
  private fresh = true;

  reset(): void {
    this.fresh = true;
  }

  update(dt: number, s: FlightState, view: { heading: number; pitch: number } | null, free: { yaw: number; pitch: number }): ViewState {
    this.time += dt;
    const speed = Math.hypot(s.vx, s.vy, s.vz);
    const { film } = this.settings;
    const still = film ? 0 : this.settings.sway;
    const lens = film ? 27 + 0.35 * this.settings.fov : this.settings.fov;
    const agile = film ? 2.6 : view ? 22 : 7;
    // Without a mouse the head turns a little into the curve, as riders do.
    const wantH = (view ? view.heading : s.heading + clamp(s.yawRate * 0.32, -0.35, 0.35)) + free.yaw;
    const wantP = clamp((view ? view.pitch : s.pitch * 0.72 - 0.075) + free.pitch, -1.45, 1.45);
    if (this.fresh) {
      this.heading.set(wantH);
      this.pitch.set(wantP);
      this.roll.set(0);
      this.fov.set(lens);
      this.lastVy = s.vy;
      this.heave.set(0);
      this.fresh = false;
    }
    this.heading.x = wantH + wrap(this.heading.x - wantH);
    const h = this.heading.to(wantH, agile, dt);
    const p = this.pitch.to(wantP, agile, dt);
    const r = this.roll.to(s.bank * this.settings.tilt * Math.cos(free.yaw) * (film ? 0.7 : 1), film ? 2 : 8, dt);
    const rush = clamp((speed - 30) / 220, 0, 1);
    const f = this.fov.to(lens + (film ? 5 : 13) * rush, film ? 1.4 : 2.2, dt);
    // the body lags behind vertical acceleration by a few centimetres
    const g = clamp((s.vy - this.lastVy) / Math.max(dt, 1e-3), -25, 25);
    this.lastVy = s.vy;
    const lag = this.heave.to(-g * 0.0016 * still, 6, dt);

    const k = still * (0.35 + 0.65 * clamp(speed / 60, 0, 1));
    const t = this.time;
    const sx = drift(t, 1.3) * 0.022 * k;
    const sy = drift(t * 1.2, 4.1) * 0.028 * k + lag;
    const sp = drift(t * 1.1, 2.2) * 0.0035 * k;
    const sr = drift(t * 0.8, 5.7) * 0.0045 * k;

    // broom frame -> world
    const bh = s.heading;
    const bp = s.pitch + drift(t * 1.3, 8.8) * 0.009 * k;
    const br = s.bank + drift(t, 9.4) * 0.011 * k;
    const o = rotate(bh, bp * 0.8, br * 0.85, 0.0 + sx, 0.425 + sy, 0.66);
    return {
      x: s.x,
      y: s.y,
      z: s.z,
      heading: h,
      pitch: p + sp,
      roll: r + sr,
      fov: f,
      broom: { x: -o[0], y: -o[1], z: -o[2], heading: bh, pitch: bp + 0.05, roll: br },
    };
  }
}

/** Rotate a body-space vector (x right, y up, z back) by heading, pitch and bank. */
export function rotate(heading: number, pitch: number, bank: number, x: number, y: number, z: number): [number, number, number] {
  const cb = Math.cos(-bank);
  const sb = Math.sin(-bank);
  const x1 = cb * x - sb * y;
  const y1 = sb * x + cb * y;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = cp * y1 - sp * z;
  const z2 = sp * y1 + cp * z;
  const ch = Math.cos(-heading);
  const sh = Math.sin(-heading);
  return [ch * x1 + sh * z2, y2, -sh * x1 + ch * z2];
}
