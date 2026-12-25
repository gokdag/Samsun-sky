import type { Hall } from '../flight/Flight.ts';
import { ARENA, toPitch } from './pitch.ts';
import { KITE, SAIL, type Vec } from './rules.ts';

/**
 * The room between the stands of the stadium, for riders: how far the nearest thing is, and which way leads back into the open.
 * The plan is that of the model (Bowl in pipeline/sites.py): a rounded rectangle of 84 by 125 m, a lower tier, a band with the
 * front of the upper tier, the roof 26.8 m above the grass. The spectators on the stands and the trusses below the roof count too.
 */
const FRONT = { x: 0.76, z: -0.54, w: 30, l: 50.5, r: 12 };
const PEOPLE = 2.1;
const LOW = { y: 1.15 + PEOPLE, slope: 0.5 };
const HIGH = { d: 13.6, y: 13.25 + PEOPLE, slope: 0.6 };
const ROOF = { d: 5.4, low: 23.8, top: 30 };
const BOARD = { x: 7.6, d: 3.4, low: 19.8 };
/** Speed at which the room can be flown about in with ease, m/s. */
const PACE = 15;
/** Further than this behind the front wall nobody flies. */
const DEEP = 30;

const out: Hall = { gap: 0, nx: 0, ny: 0, nz: 0, pace: PACE };
const C = Math.cos(ARENA.turn);
const S = Math.sin(ARENA.turn);
const [LK, HK] = [LOW, HIGH].map((t) => 1 / Math.hypot(1, t.slope));

const near = { gap: 0, x: 0, y: 0, z: 0, d: 0, ox: 0, oz: 0 };

/**
 * The stands, their roof and the scoreboards, in the frame of the pitch: how far the nearest is (below 0: inside), which way
 * leads off it, and how far beyond the front wall the place lies (d, growing towards ox, oz). The answer is reused by the next call.
 */
export function walls(p: Vec): typeof near {
  const [qx, qz] = [p.x - FRONT.x, p.z - FRONT.z];
  const [sx, sz] = [Math.sign(qx) || 1, Math.sign(qz) || 1];
  const [ex, ez] = [Math.abs(qx) - FRONT.w, Math.abs(qz) - FRONT.l];
  // distance beyond the front wall, and the direction in which it grows
  let d: number;
  let [gx, gz] = [0, 0];
  if (ex > 0 && ez > 0) {
    const l = Math.hypot(ex, ez);
    (d = l - FRONT.r), (gx = (sx * ex) / l), (gz = (sz * ez) / l);
  } else if (ex > ez) (d = ex - FRONT.r), (gx = sx);
  else (d = ez - FRONT.r), (gz = sz);

  // each thing in the section across the stands: distance, and its normal as (along d, up)
  let gap = Infinity;
  let [a, b] = [0, 1];
  const thing = (g: number, na: number, nb: number) => {
    if (g < gap) (gap = g), (a = na), (b = nb);
  };
  const wedge = (from: number, foot: number, slope: number, k: number) => {
    const wall = from - d;
    const top = (p.y - foot - slope * (d - from)) * k;
    if (wall > top) thing(wall, -1, 0);
    else thing(top, -slope * k, k);
  };
  wedge(0, LOW.y, LOW.slope, LK);
  wedge(HIGH.d, HIGH.y, HIGH.slope, HK);
  const [edge, under, over] = [ROOF.d - d, ROOF.low - p.y, p.y - ROOF.top];
  if (edge > under) thing(Math.max(edge, over), -1, 0);
  else thing(Math.max(under, over), 0, -1);
  if (Math.abs(gz) > 0.9 && Math.abs(p.x) < BOARD.x) {
    const [front, below] = [BOARD.d - d, BOARD.low - p.y];
    if (below > front) thing(below, 0, -1);
    else thing(front, -1, 0);
  }
  near.gap = gap;
  near.x = a * gx;
  near.y = b;
  near.z = a * gz;
  near.d = d;
  near.ox = gx;
  near.oz = gz;
  return near;
}

/** The answer is reused by the next call. World metres. */
export function hall(x: number, y: number, z: number): Hall | null {
  if (Math.abs(x - ARENA.x) > 100 || Math.abs(z - ARENA.z) > 110) return null;
  const p = toPitch({ x, y, z });
  if (p.y > ROOF.top || p.y < -3) return null;
  const w = walls(p);
  if (w.d > DEEP) return null;
  let gap = p.y;
  let [nx, b, nz] = [0, 1, 0];
  if (w.gap < gap) [gap, nx, b, nz] = [w.gap, w.x, w.y, w.z];
  // the two kites with their frames
  const sz = Math.sign(p.z - FRONT.z) || 1;
  const [kx, ky] = [p.x, p.y - KITE.y];
  const [wide, tall] = [SAIL.w + 0.5, (ky > 0 ? SAIL.up : SAIL.down) + 0.5];
  const k = Math.hypot(1 / wide, 1 / tall);
  const flat = (Math.abs(kx) / wide + Math.abs(ky) / tall - 1) / k;
  const deep = Math.abs(p.z - sz * KITE.z) - 0.7;
  const kite = Math.max(flat, deep);
  if (kite < gap) {
    gap = kite;
    if (deep > flat) (nx = 0), (b = 0), (nz = Math.sign(p.z - sz * KITE.z) || 1);
    else (nx = (Math.sign(kx) || 1) / wide / k), (b = (Math.sign(ky) || 1) / tall / k), (nz = 0);
  }
  out.gap = gap;
  out.nx = nx * C - nz * S;
  out.nz = nx * S + nz * C;
  out.ny = b;
  return out;
}
