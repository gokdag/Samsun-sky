/** Where birds and cabins are at a given time. Everything follows from the time, so nothing has to be stored. */

export interface Flock {
  x: number;
  z: number;
  /** Level of the water. */
  y: number;
  /** 0 storks, 1 ducks, 2 herons, 3 gulls, 4 pelicans */
  kind: number;
  n: number;
  radius: number;
  height: number;
  seed: number;
  /** Places on the water; null for a flock that stays in the air. */
  birds: number[][] | null;
  /** Seconds since the birds took wing, -1 while they rest. */
  since: number;
  side: number;
  away: number;
}

/** beat: strength of the wing beat, -1 with folded wings. Angles in radians. */
export interface Spot { x: number; y: number; z: number; heading: number; pitch: number; bank: number; beat: number; phase: number }

const TAU = 2 * Math.PI;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Evenly spread numbers 0..1. */
const dice = (seed: number, i: number, k: number) => { const s = Math.sin(seed * 127.1 + i * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };

/** Airspeed by kind, m/s. */
export const SPEED = [10.5, 17, 9.5, 9, 13];
/** Seconds a flock that was put up stays in the air. */
export const round = (f: { kind: number; radius: number }): number => (TAU * f.radius) / SPEED[f.kind] + 4;
/** How close somebody may come before resting birds take wing, metres. */
export const FLEE = [0, 62, 0, 0, 48];
const at: [number, number, number] = [0, 0, 0];

function point(f: Flock, i: number, t: number): [number, number, number] {
  const a = dice(f.seed, i, 1);
  const b = dice(f.seed, i, 2);
  const c = dice(f.seed, i, 3);
  if (f.birds) {
    // One round: up from the water, along a circle, down again.
    const T = (TAU * f.radius) / SPEED[f.kind];
    const s = Math.min(T, Math.max(0, t - 3.4 * a));
    const g = (s / T) * TAU;
    const [dx, dz] = f.birds[i];
    const lift = smooth(0, 9, s) * smooth(0, 14, T - s);
    const tight = 1 - 0.55 * lift;
    // the circle touches the resting place and sets off away from the rider
    const u = Math.sin(g) * f.radius;
    const v = (1 - Math.cos(g)) * f.radius * f.side;
    const [e, n] = [Math.sin(f.away), Math.cos(f.away)];
    at[0] = f.x + dx * tight + e * u + n * v;
    at[1] = f.y + 0.03 + lift * (f.height * (0.75 + 0.5 * b) + 1.5 * Math.sin(t * 0.7 + 6 * c));
    at[2] = f.z + dz * tight + n * u - e * v;
  } else if (f.kind === 0) {
    // Storks circle in rising air that drifts slowly over the land.
    const m = t / 190 + f.seed;
    const r = 34 + 58 * a;
    const g = TAU * b + (t * SPEED[0]) / r;
    at[0] = f.x + f.radius * Math.sin(m) + r * Math.cos(g);
    at[1] = f.height + 70 * (c - 0.4) + 22 * Math.sin(t * 0.021 + TAU * c);
    at[2] = f.z + 0.7 * f.radius * Math.cos(m * 0.83) + r * Math.sin(g);
  } else if (f.kind === 2) {
    // Herons travel in a loose line along a figure of eight.
    const g = (t * SPEED[2]) / (f.radius * 1.3) + f.seed - (i * 5.5) / f.radius;
    at[0] = f.x + f.radius * Math.sin(g) + 9 * (a - 0.5);
    at[1] = f.height + 5 * (b - 0.5) + 3 * Math.sin(g * 3 + i * 0.3);
    at[2] = f.z + 0.55 * f.radius * Math.sin(2 * g) + 9 * (c - 0.5);
  } else {
    // Gulls wander each on its own round.
    const r = f.radius * (0.35 + 0.65 * a);
    const g = TAU * b + ((t * SPEED[3]) / r) * (c < 0.5 ? 1 : -1);
    at[0] = f.x + r * Math.cos(g) + 0.2 * r * Math.sin(2.3 * g + c * 9);
    at[1] = f.height * (0.45 + 1.1 * c) + 2.5 * Math.sin(t * 0.33 + TAU * a);
    at[2] = f.z + 0.8 * r * Math.sin(g) + 0.2 * r * Math.cos(1.7 * g + a * 9);
  }
  return at;
}

/** Place and attitude of bird i, from where it is a moment before and after. */
export function flight(f: Flock, i: number, time: number, out: Spot): void {
  if (f.birds && (f.since < 0 || f.since < 3.4 * dice(f.seed, i, 1))) {
    const [dx, dz] = f.birds[i];
    const g = time * 0.05 + i * 2.4;                                                                            // paddling about
    out.x = f.x + dx + 0.9 * Math.sin(g);
    out.y = f.y + 0.03 + 0.02 * Math.sin(time * 1.7 + i);
    out.z = f.z + dz + 0.9 * Math.cos(g * 0.8);
    out.heading = g * 0.6 + i;
    out.pitch = out.bank = out.phase = 0;
    out.beat = -1;
    return;
  }
  const t = f.birds ? f.since : time;
  const d = 0.12;
  const [ax, ay, az] = point(f, i, t - d);
  const [cx, cy, cz] = point(f, i, t + d);
  const [x, y, z] = point(f, i, t);
  const [vx, vz, wx, wz] = [x - ax, z - az, cx - x, cz - z];
  const v = Math.max(1e-3, Math.hypot(cx - ax, cz - az) / 2);
  out.x = x;
  out.y = y;
  out.z = z;
  out.heading = Math.atan2(cx - ax, -(cz - az));
  out.pitch = Math.atan2(cy - ay, 2 * v) * 0.8;
  const turn = Math.atan2(vx * wz - vz * wx, vx * wx + vz * wz) / d;
  out.bank = Math.max(-0.9, Math.min(0.9, Math.atan((turn * v) / d / 9.81)));
  const own = dice(f.seed, i, 4);
  const rest = Math.sin(time * (0.21 + 0.1 * own) + TAU * own);
  out.beat = f.kind === 0 ? 0.75 * smooth(0.88, 0.97, rest) : f.kind === 3 ? smooth(-0.1, 0.25, rest) * 0.8 : f.kind === 4 ? 0.8 * Math.max(smooth(-0.3, 0.1, rest), f.birds ? 1 - smooth(5, 9, t) : 0) : 1;
  out.phase = (time * TAU * [2.4, 6.2, 2.5, 3.1, 1.5][f.kind] * (0.94 + 0.12 * own) + TAU * own) % TAU;
}

/** Seconds a cabin travels and waits. */
export const RIDE = 105;
export const WAIT = 40;

/** Six cabins in two groups of three: one group goes up while the other comes down. */
export function cable([ax, az, ay, bx, bz, by, sag, half]: number[], t: number): { x: number; y: number; z: number }[] {
  const L = Math.hypot(bx - ax, bz - az);
  const [ux, uz] = [(bx - ax) / L, (bz - az) / L];
  const k = t / (RIDE + WAIT);
  const s = smooth(0, 1, Math.min(1, ((k % 1) * (RIDE + WAIT)) / RIDE));
  const up = Math.floor(k) % 2 === 0 ? s : 1 - s;
  const out = [];
  for (const side of [1, -1]) for (let i = 0; i < 3; i++) {
    const m = 5 + 3.4 * i + (side > 0 ? up : 1 - up) * (L - 16.8);
    const q = m / L;
    out.push({ x: ax + ux * m - uz * half * side, y: ay + (by - ay) * q - 4 * sag * q * (1 - q), z: az + uz * m + ux * half * side });
  }
  return out;
}
