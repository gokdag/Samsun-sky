import { Frustum, Vector3, Sphere } from 'three';
import type { Tile, TileStore } from '../data/TileStore.ts';
import { REFRACTED_RADIUS, ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';

/** One patch is a quarter of a node. 16 cells keep triangles near ten pixels, so antialiasing does not shade every pixel twice. */
export const PATCH_CELLS = 16;
export const MAX_NODE_LEVEL = 12;
export const PATCH_FLOATS = 20;

const sphere = new Sphere();
const centre = new Vector3();

/**
 * Continuous-distance LOD selection (Strugar 2010) emitting one instance per quadrant.
 * Data tiles are looked up independently per layer, so geometry can refine beyond the data.
 */
export class Quadtree {
  /** xz offset, size, level | hgt u,v,scale,layer | col ... | det ... | morph start,end, min, max */
  readonly patches: Float32Array;
  readonly sorted: Float32Array;
  count = 0;
  nodes = 0;
  readonly ranges = new Float64Array(MAX_NODE_LEVEL + 2);
  private readonly dist: Float32Array;
  private readonly order: Uint32Array;
  private cx = 0;
  private cy = 0;
  private cz = 0;
  private frustum: Frustum | null = null;

  constructor(private readonly store: TileStore, public lodFactor: number, readonly capacity = 6000) {
    this.patches = new Float32Array(capacity * PATCH_FLOATS);
    this.sorted = new Float32Array(capacity * PATCH_FLOATS);
    this.dist = new Float32Array(capacity);
    this.order = new Uint32Array(capacity);
  }

  /** cam in world metres; frustum in camera-relative space (or null to keep everything). */
  update(cam: { x: number; y: number; z: number }, frustum: Frustum | null): void {
    this.cx = cam.x;
    this.cy = cam.y;
    this.cz = cam.z;
    this.frustum = frustum;
    this.count = 0;
    this.nodes = 0;
    for (let l = 0; l <= MAX_NODE_LEVEL; l++) this.ranges[l] = (ROOT_SIZE / 2 ** l) * this.lodFactor;
    this.ranges[MAX_NODE_LEVEL + 1] = 0;
    this.visit(0, 0, 0, null, null, null);
    this.sort();
  }

  private distanceTo(x: number, z: number, size: number, min: number, max: number): number {
    const dx = Math.max(x - this.cx, 0, this.cx - x - size);
    const dz = Math.max(z - this.cz, 0, this.cz - z - size);
    const dy = Math.max(min - this.cy, 0, this.cy - max);
    return Math.hypot(dx, dy, dz);
  }

  private visible(x: number, z: number, size: number, min: number, max: number): boolean {
    if (!this.frustum) return true;
    const px = x + size / 2 - this.cx;
    const pz = z + size / 2 - this.cz;
    const d2 = px * px + pz * pz;
    const drop = d2 / (2 * REFRACTED_RADIUS);
    centre.set(px, (min + max) / 2 - this.cy - drop, pz);
    sphere.center = centre;
    // curvature varies across big nodes; pad the bound by the change over half a node
    const pad = (Math.sqrt(d2) * size) / REFRACTED_RADIUS;
    sphere.radius = Math.hypot(size * 0.7072, (max - min) / 2 + 60) + pad;
    return this.frustum.intersectsSphere(sphere);
  }

  private visit(level: number, ix: number, iy: number, h: Tile | null, c: Tile | null, d: Tile | null): void {
    const size = ROOT_SIZE / 2 ** level;
    const x = ROOT_X + ix * size;
    const z = ROOT_Z + iy * size;
    const min = h ? h.min : -20;
    const max = h ? h.max : 4000;
    const dist = this.distanceTo(x, z, size, min, max);
    const seen = this.visible(x, z, size, min, max);
    // Tiles behind the camera still load, later, so that turning around is seamless.
    if (level <= 9 && this.store.existsAny(level, ix, iy)) {
      const t = this.store.request(level, ix, iy, (seen ? 0 : 1e6) + (dist / size) * 100 - level * 0.5 + (level < 5 ? -1e5 : 0));
      if (t && t.state === 'ready') {
        if (t.layer.height >= 0) h = t;
        if (t.layer.color >= 0) c = t;
        if (t.layer.detail >= 0) d = t;
      }
    }
    if (!seen && level > 1 && dist > size * 2) return;
    this.nodes++;
    const childRange = this.ranges[level + 1];
    const s2 = size / 2;
    for (let q = 0; q < 4; q++) {
      const qx = x + (q & 1) * s2;
      const qz = z + (q >> 1) * s2;
      if (level < MAX_NODE_LEVEL && this.distanceTo(qx, qz, s2, min, max) < childRange) {
        this.visit(level + 1, ix * 2 + (q & 1), iy * 2 + (q >> 1), h, c, d);
      } else if (seen && this.visible(qx, qz, s2, min, max)) {
        this.emit(level, qx, qz, s2, h, c, d, min, max);
      }
    }
  }

  private emit(level: number, x: number, z: number, size: number, h: Tile | null, c: Tile | null, d: Tile | null, min: number, max: number): void {
    if (this.count >= this.capacity || !h) return;
    const o = this.count * PATCH_FLOATS;
    const p = this.patches;
    p[o] = x - this.cx;
    p[o + 1] = z - this.cz;
    p[o + 2] = size;
    p[o + 3] = level;
    const win = (i: number, t: Tile | null, l: number) => {
      p[i] = t ? (x - t.x) / t.size : 0;
      p[i + 1] = t ? (z - t.z) / t.size : 0;
      p[i + 2] = t ? size / t.size : 0;
      p[i + 3] = t ? l : -1;
    };
    win(o + 4, h, h.layer.height);
    win(o + 8, c, c ? c.layer.color : -1);
    win(o + 12, d, d ? d.layer.detail : -1);
    const far = this.ranges[level];
    p[o + 16] = far * 0.72;
    p[o + 17] = far * 0.96;
    p[o + 18] = min;
    // width of one detail texel in metres, so the shader can fade 2.5 m features out
    p[o + 19] = d ? d.size / 512 : 1e4;
    this.dist[this.count] = this.distanceTo(x, z, size, min, max);
    this.order[this.count] = this.count;
    this.count++;
  }

  /** Front to back, so the depth test rejects hidden mountainsides early. */
  private sort(): void {
    const idx = this.order.subarray(0, this.count);
    const d = this.dist;
    idx.sort((a, b) => d[a] - d[b]);
    for (let i = 0; i < this.count; i++) {
      const s = idx[i] * PATCH_FLOATS;
      this.sorted.set(this.patches.subarray(s, s + PATCH_FLOATS), i * PATCH_FLOATS);
    }
  }
}
