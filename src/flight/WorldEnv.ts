import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';
import { keyOf, type TileStore } from '../data/TileStore.ts';
import { CANOPY_CELLS } from '../data/trees.ts';
import type { Buildings } from '../world/Buildings.ts';
import type { HeightField } from '../world/HeightField.ts';
import type { Solids } from '../world/Solids.ts';
import { hall } from '../cevgan/hall.ts';
import type { Box, FlightEnv, Opening } from './Flight.ts';

/** The streamed world as the flight model sees it. */
export class WorldEnv implements FlightEnv {
  readonly bounds: FlightEnv['bounds'];
  constructor(private readonly store: TileStore, private readonly heights: HeightField, private readonly buildings: Buildings, private readonly solids: Solids) {
    const l = store.manifest.levels['7'];
    const s = ROOT_SIZE / 128;
    this.bounds = { x0: ROOT_X + l.x0 * s, z0: ROOT_Z + l.y0 * s, x1: ROOT_X + (l.x0 + l.w) * s, z1: ROOT_Z + (l.y0 + l.h) * s };
  }

  ground(x: number, z: number, y = Infinity): number {
    const g = Math.max(0, this.heights.height(x, z));
    return this.solids.shape(x, y, z, g).floor;
  }

  ceiling(x: number, z: number, y: number): number {
    return this.solids.shape(x, y, z, Math.max(0, this.heights.height(x, z))).ceiling;
  }

  inside(x: number, z: number, y: number): number {
    const p = this.solids.shape(x, y, z, Math.max(0, this.heights.height(x, z)));
    return p.tunnel ? 2 : p.inside ? 1 : 0;
  }

  opening(x: number, y: number, z: number, dx: number, dz: number, low: number, high: number, reach: number, held?: number, slack?: number): Opening | null {
    return this.solids.opening(x, y, z, dx, dz, low, high, reach, this.floor, held, slack);
  }

  readonly hall = hall;

  private readonly floor = (x: number, z: number) => this.ground(x, z);

  canopy(x: number, z: number): number {
    const s = ROOT_SIZE / 512;
    const ix = Math.floor((x - ROOT_X) / s);
    const iy = Math.floor((z - ROOT_Z) / s);
    const t = this.store.tiles.get(keyOf(9, ix, iy));
    if (!t?.canopy) return 0;
    const n = CANOPY_CELLS;
    const cx = Math.min(n - 1, (((x - t.x) / t.size) * n) | 0);
    const cy = Math.min(n - 1, (((z - t.z) / t.size) * n) | 0);
    return t.canopy[cy * n + cx] * 0.2;
  }

  boxes(x: number, z: number, radius: number, out: Box[]): void {
    this.solids.boxes(x, z, radius, out);
    const b = this.buildings.boxesAt(x, z);
    if (!b) return;
    const lx = x - b.x;
    const lz = z - b.z;
    const a = b.boxes;
    for (let i = 0; i < a.length; i += 9) {
      const reach = a[i + 2] + a[i + 5] + radius;
      const dx = lx - a[i];
      const dz = lz - a[i + 1];
      if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
      out.push({ x: b.x + a[i], z: b.z + a[i + 1], u: a[i + 2], ax: a[i + 3], az: a[i + 4], w: a[i + 5], bottom: a[i + 6], top: a[i + 7] + (a[i + 8] === 3 ? 7 : 0) });
    }
  }
}
