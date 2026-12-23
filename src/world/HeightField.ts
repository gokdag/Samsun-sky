import type { TileStore, Tile } from '../data/TileStore.ts';
import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';
import { HEIGHT_N } from '../data/tileformat.ts';

const w = new Float64Array(4);
/** Uniform cubic B-spline blended toward interpolation; identical weights are used on the GPU. */
export function cubicWeights(t: number, out: Float64Array): void {
  // Catmull-Rom: passes through the posts, C1 continuous.
  const t2 = t * t;
  const t3 = t2 * t;
  out[0] = 0.5 * (-t3 + 2 * t2 - t);
  out[1] = 0.5 * (3 * t3 - 5 * t2 + 2);
  out[2] = 0.5 * (-3 * t3 + 4 * t2 + t);
  out[3] = 0.5 * (t3 - t2);
}

/** Bicubic sample of a 259² tile at tile fractions u, v in [0, 1]. */
export function sampleTile(h: Float32Array, u: number, v: number): number {
  const fx = Math.min(0.999999, Math.max(0, u)) * 256 + 1;
  const fy = Math.min(0.999999, Math.max(0, v)) * 256 + 1;
  const ix = fx | 0;
  const iy = fy | 0;
  cubicWeights(fx - ix, w);
  const [a, b, c, d] = w;
  cubicWeights(fy - iy, w);
  let s = 0;
  for (let j = 0; j < 4; j++) {
    const y = Math.min(HEIGHT_N - 1, iy - 1 + j) * HEIGHT_N;
    const x2 = Math.min(HEIGHT_N - 1, ix + 2);
    s += w[j] * (h[y + ix - 1] * a + h[y + ix] * b + h[y + ix + 1] * c + h[y + x2] * d);
  }
  return s;
}

/** CPU terrain queries against the finest resident elevation tile. */
export class HeightField {
  private last: Tile | null = null;
  constructor(private readonly store: TileStore) {}

  tileAt(x: number, z: number): Tile | null {
    const l = this.last;
    if (l && l.level === 7 && l.heights && l.state === 'ready' && x >= l.x && z >= l.z && x < l.x + l.size && z < l.z + l.size) return l;
    const u = (x - ROOT_X) / ROOT_SIZE;
    const v = (z - ROOT_Z) / ROOT_SIZE;
    if (u < 0 || v < 0 || u >= 1 || v >= 1) return null;
    this.last = this.store.resident('height', 7, Math.floor(u * 128), Math.floor(v * 128));
    return this.last;
  }

  height(x: number, z: number): number {
    const t = this.tileAt(x, z);
    return t?.heights ? sampleTile(t.heights, (x - t.x) / t.size, (z - t.z) / t.size) : 0;
  }

  normal(x: number, z: number, out: { x: number; y: number; z: number }, d = 12): void {
    const gx = (this.height(x + d, z) - this.height(x - d, z)) / (2 * d);
    const gz = (this.height(x, z + d) - this.height(x, z - d)) / (2 * d);
    const k = 1 / Math.hypot(gx, 1, gz);
    out.x = -gx * k;
    out.y = k;
    out.z = -gz * k;
  }
}
