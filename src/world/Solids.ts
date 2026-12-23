import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';
import { ROOM, type Box, type Opening } from '../flight/Flight.ts';

/** Numbers per zone and per box in a tile, and the kinds of zones: pipeline/mesh.py */
const ZONE = 12;
export const CUT = 1;
export const TUBE = 2;
export const BANK = 3;

interface Patch {
  x: number;
  z: number;
  boxes: Float32Array;
  zones: Float32Array;
}

/** What roads and tunnels make of the ground at a place, seen from a height. */
export interface Passage {
  floor: number;
  ceiling: number;
  /** Inside a tunnel, or in a cutting below the surface of the land. */
  inside: boolean;
  /** Between the walls of a tunnel. */
  tunnel: boolean;
}

/** Where enter() met the rectangle, along its axis from its centre; how far away the way leaves it, and where. */
let entry = 0;
let beyond = 0;
let exit = 0;

/** Distance along a unit vector to a rectangle in plan (x, z, half length, axis x, axis z, half width), -1 if it is missed. */
function enter(a: Float32Array, i: number, margin: number, x: number, z: number, dx: number, dz: number, reach: number): number {
  const px = a[i] - x;
  const pz = a[i + 1] - z;
  const u = a[i + 2];
  const w = a[i + 5] + margin;
  const along = px * dx + pz * dz;
  if (along < -u - w || along > reach + u + w || Math.abs(px * dz - pz * dx) > u + w) return -1;
  const ax = a[i + 3];
  const az = a[i + 4];
  const su = -(px * ax + pz * az);
  const sw = px * az - pz * ax;
  const vu = dx * ax + dz * az;
  const vw = dz * ax - dx * az;
  let lo = 0;
  let hi = reach;
  if (Math.abs(vu) > 1e-6) {
    const p = (-Math.sign(vu) * u - su) / vu;
    lo = Math.max(lo, p);
    hi = Math.min(hi, p + (2 * u) / Math.abs(vu));
  } else if (Math.abs(su) > u) return -1;
  if (Math.abs(vw) > 1e-6) {
    const p = (-Math.sign(vw) * w - sw) / vw;
    lo = Math.max(lo, p);
    hi = Math.min(hi, p + (2 * w) / Math.abs(vw));
  } else if (Math.abs(sw) > w) return -1;
  entry = su + vu * lo;
  beyond = hi;
  exit = su + vu * hi;
  return lo <= hi ? lo : -1;
}

/** The part of the structures that can be touched, flown under and flown through. No rendering, so that tests can use it in Node. */
export class Solids {
  level = 8;
  private readonly tiles = new Map<string, Patch>();
  private readonly found: Opening = { distance: Infinity, tunnel: false, top: 0 };
  private readonly passage: Passage = { floor: 0, ceiling: Infinity, inside: false, tunnel: false };

  put(key: string, boxes: Float32Array, zones: Float32Array): void {
    const [ix, iy] = key.split('_').map(Number);
    const s = ROOT_SIZE / 2 ** this.level;
    this.tiles.set(key, { x: ROOT_X + ix * s, z: ROOT_Z + iy * s, boxes, zones });
  }

  drop(key: string): void {
    this.tiles.delete(key);
  }

  keyAt(x: number, z: number): string {
    const s = ROOT_SIZE / 2 ** this.level;
    return `${Math.floor((x - ROOT_X) / s)}_${Math.floor((z - ROOT_Z) / s)}`;
  }

  private at(x: number, z: number): Patch | undefined {
    return this.tiles.get(this.keyAt(x, z));
  }

  /**
   * Floor and ceiling at a place for someone at height y, where the terrain lies at `ground`.
   * The answer is reused by the next call.
   */
  shape(x: number, y: number, z: number, ground: number): Passage {
    const p = this.passage;
    p.floor = ground;
    p.ceiling = Infinity;
    p.inside = p.tunnel = false;
    const t = this.at(x, z);
    if (!t) return p;
    const a = t.zones;
    const lx = x - t.x;
    const lz = z - t.z;
    let dug = Infinity;
    let raised = -Infinity;
    for (let i = 0; i < a.length; i += ZONE) {
      const dx = lx - a[i];
      const dz = lz - a[i + 1];
      const u = dx * a[i + 3] + dz * a[i + 4];
      if (u > a[i + 2] || u < -a[i + 2]) continue;
      const w = Math.abs(dz * a[i + 3] - dx * a[i + 4]);
      const road = a[i + 6] + a[i + 7] * u;
      if (a[i + 10] === BANK) {
        const over = w - a[i + 5];
        if (over <= 0) raised = Math.max(raised, road);
        else if (a[i + 11] > 0 && over < 40) raised = Math.max(raised, road - over / a[i + 11]);
      } else if (w <= a[i + 5]) {
        if (a[i + 10] === CUT) dug = Math.min(dug, road);
        else if (a[i + 10] === TUBE) {
          const roof = road + a[i + 8];
          if (y < roof + 0.6 && y > road - 6) {
            dug = Math.min(dug, road);
            p.ceiling = Math.min(p.ceiling, roof);
            p.tunnel = true;
          } else raised = Math.max(raised, a[i + 9]);
        }
      }
    }
    if (dug < Infinity) {
      p.floor = dug;
      p.inside = p.tunnel || y < ground;
    } else p.floor = Math.max(ground, raised);
    return p;
  }

  /** Solids near a place, in world metres. */
  boxes(x: number, z: number, radius: number, out: Box[]): void {
    const t = this.at(x, z);
    if (!t) return;
    const a = t.boxes;
    const lx = x - t.x;
    const lz = z - t.z;
    for (let i = 0; i < a.length; i += 9) {
      const reach = a[i + 2] + a[i + 5] + radius;
      const dx = lx - a[i];
      const dz = lz - a[i + 1];
      if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
      out.push({ x: t.x + a[i], z: t.z + a[i + 1], u: a[i + 2], ax: a[i + 3], az: a[i + 4], w: a[i + 5], bottom: a[i + 6], top: a[i + 7], slope: a[i + 8] });
    }
  }

  /**
   * The first tunnel mouth or bridge opening on the way, null if there is none; the answer is reused by the next call.
   * dx, dz: unit vector; low, high: rise per metre of the paths that the rider may take; floor: the ground at a place.
   */
  opening(x: number, y: number, z: number, dx: number, dz: number, low: number, high: number, reach: number, floor: (x: number, z: number) => number, held = NaN, slack = 0): Opening | null {
    const give = (top: number) => (Math.abs(top - held) < 1.5 ? slack : 0);
    const found = this.found;
    found.distance = Infinity;
    let ends = Infinity; // where the path comes down on a road from above
    const first = this.at(x, z);
    const last = this.at(x + dx * reach, z + dz * reach);
    for (const t of first === last ? [first] : [first, last]) {
      if (!t) continue;
      const lx = x - t.x;
      const lz = z - t.z;
      const { zones, boxes } = t;
      for (let i = 0; i < zones.length; i += ZONE) {
        if (zones[i + 10] !== TUBE) continue;
        // a rider does not look straight into a distant mouth: a dozen degrees to either side will do
        const d = enter(zones, i, 2 + 0.22 * Math.hypot(zones[i] - lx, zones[i + 1] - lz), lx, lz, dx, dz, reach);
        if (d <= 0 || d >= found.distance || Math.abs(dx * zones[i + 3] + dz * zones[i + 4]) < 0.5) continue;
        const road = zones[i + 6] + zones[i + 7] * entry;
        const roof = road + zones[i + 8];
        // Someone who follows the road is led in even from the height where the assist keeps the broom.
        const follows = Math.abs(dx * zones[i + 3] + dz * zones[i + 4]) > 0.96 && enter(zones, i, 3, lx, lz, dx, dz, reach) > 0;
        if (y + low * d > roof + (follows ? 6.5 : 1.5) + give(roof) || y + high * d < road - 1) continue;
        // in front of a mouth lies the road, in front of any other piece of the tunnel the hill
        const e = Math.sign(dx * zones[i + 3] + dz * zones[i + 4]) * (zones[i + 2] + 2);
        if (floor(t.x + zones[i] - zones[i + 3] * e, t.z + zones[i + 1] - zones[i + 4] * e) > roof - 1.5) continue;
        (found.distance = d), (found.tunnel = true), (found.top = roof);
      }
      for (let i = 0; i < boxes.length; i += 9) {
        if (boxes[i + 7] - boxes[i + 6] > 3.6) continue; // piers and walls have no room under them
        const d = enter(boxes, i, 0, lx, lz, dx, dz, reach);
        if (d < 0) continue;
        if (y + low * d > boxes[i + 7] + boxes[i + 8] * entry && y + low * beyond < boxes[i + 7] + boxes[i + 8] * exit) ends = Math.min(ends, d);
        if (d >= found.distance) continue;
        const under = boxes[i + 6] + boxes[i + 8] * entry;
        if (y + low * d > under - 0.7 + give(under) || y + high * d < under - 80) continue;
        if (under - floor(x + dx * d, z + dz * d) < ROOM) continue;
        (found.distance = d), (found.tunnel = false), (found.top = under);
      }
    }
    if (found.distance === Infinity || ends < found.distance) return null;
    if (found.tunnel) return found;
    // carriageways and ramps side by side: the lowest of them counts
    const { distance, top } = found;
    for (const t of first === last ? [first] : [first, last]) {
      if (!t) continue;
      for (let i = 0; i < t.boxes.length; i += 9) {
        if (t.boxes[i + 7] - t.boxes[i + 6] > 3.6) continue;
        const d = enter(t.boxes, i, 0, x - t.x, z - t.z, dx, dz, Math.min(reach, distance + 40));
        const under = t.boxes[i + 6] + t.boxes[i + 8] * entry;
        if (d >= 0 && under > top - 3) found.top = Math.min(found.top, under);
      }
    }
    return found;
  }
}
