import type { WebGLRenderer } from 'three';
import { TileArray } from '../gfx/TileArray.ts';
import type { Quality } from '../core/quality.ts';
import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';
import { HEIGHT_N, IMAGE_PX, tileUrl } from './tileformat.ts';
import type { TileRequest, TileResult } from './tile.worker.ts';
import type { TreeSet } from './trees.ts';

export interface Manifest {
  version: number;
  colorScale: number;
  levels: Record<string, { x0: number; y0: number; w: number; h: number; /** base64 bitmaps, row major */ height?: string; color?: string; detail?: string }>;
  [k: string]: unknown;
}

export type Layer = 'height' | 'color' | 'detail';
const LAYERS: Layer[] = ['height', 'color', 'detail'];

export interface Tile {
  key: number;
  level: number;
  ix: number;
  iy: number;
  x: number;
  z: number;
  size: number;
  state: 'queued' | 'loading' | 'decoded' | 'ready' | 'failed';
  layer: Record<Layer, number>;
  heights: Float32Array | null;
  min: number;
  max: number;
  /** Which layers the tile carries, known before it is loaded. */
  has: Record<Layer, boolean>;
  trees: TreeSet | null;
  canopy: Uint8Array | null;
  used: number;
  /** Last frame in which the view asked for the tile. */
  asked: number;
  priority: number;
  /** Seconds since the tile became visible, for fading. */
  born: number;
  retries: number;
}

export const keyOf = (level: number, ix: number, iy: number) => level * 0x4000000 + iy * 0x2000 + ix;

class Bitmap {
  constructor(readonly x0: number, readonly y0: number, readonly w: number, readonly h: number, private readonly bits: Uint8Array | null) {}
  has(ix: number, iy: number): boolean {
    const x = ix - this.x0;
    const y = iy - this.y0;
    if (!this.bits || x < 0 || y < 0 || x >= this.w || y >= this.h) return false;
    const i = y * this.w + x;
    return (this.bits[i >> 3] & (1 << (i & 7))) !== 0;
  }
}

const unbase64 = (s?: string) => (s ? Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) : null);

export interface StoreStats {
  requested: number;
  loaded: number;
  failed: number;
  bytes: number;
  decodeMs: number;
  uploadMs: number;
  inflight: number;
  evicted: number;
}

/** Streams tiles through workers into GPU texture arrays with least-recently-used eviction. */
export class TileStore {
  readonly arrays: Record<Layer, TileArray> & { slope: TileArray };
  readonly tiles = new Map<number, Tile>();
  readonly stats: StoreStats = { requested: 0, loaded: 0, failed: 0, bytes: 0, decodeMs: 0, uploadMs: 0, inflight: 0, evicted: 0 };
  frame = 0;
  onTree?: (t: Tile) => void;
  onEvict?: (t: Tile) => void;
  onHeight?: (t: Tile) => void;
  private readonly maps: Record<Layer, Bitmap[]> = { height: [], color: [], detail: [] };
  private readonly workers: Worker[] = [];
  private readonly busy: number[] = [];
  private asked: Tile[] = [];
  private wanted: Tile[] = [];
  /** Priority value of the first tile that finds no room in each texture array. */
  private readonly limit: Record<Layer, number> = { height: Infinity, color: Infinity, detail: Infinity };
  private ready: { t: Tile; r: TileResult }[] = [];
  private readonly pending = new Map<number, { t: Tile; w: number }>();
  private nextId = 1;
  private readonly perWorker = 3;

  constructor(readonly renderer: WebGLRenderer, readonly base: string, readonly manifest: Manifest, readonly quality: Quality, workerCount = Math.min(6, Math.max(2, (navigator.hardwareConcurrency || 4) - 3))) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const mips = Math.log2(IMAGE_PX) + 1;
    this.arrays = {
      height: new TileArray(renderer, { size: HEIGHT_N, layers: quality.heightLayers, internalFormat: gl.R32F, format: gl.RED, type: gl.FLOAT, mips: 1, linear: false }),
      slope: new TileArray(renderer, { size: HEIGHT_N, layers: quality.heightLayers, internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, mips: 1, linear: true }),
      color: new TileArray(renderer, { size: IMAGE_PX, layers: quality.colorLayers, internalFormat: gl.SRGB8_ALPHA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, mips, linear: true, anisotropy: quality.anisotropy }),
      detail: new TileArray(renderer, { size: IMAGE_PX, layers: quality.detailLayers, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, mips, linear: true, anisotropy: Math.min(4, quality.anisotropy) }),
    };
    for (const [l, v] of Object.entries(manifest.levels)) for (const k of LAYERS) this.maps[k][+l] = new Bitmap(v.x0, v.y0, v.w, v.h, unbase64(v[k]));
    for (let i = 0; i < workerCount; i++) {
      const w = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<TileResult>) => this.receive(e.data);
      this.workers.push(w);
      this.busy.push(0);
    }
  }

  exists(kind: Layer, level: number, ix: number, iy: number): boolean {
    return this.maps[kind][level]?.has(ix, iy) ?? false;
  }
  existsAny(level: number, ix: number, iy: number): boolean {
    return LAYERS.some((k) => this.exists(k, level, ix, iy));
  }
  get(level: number, ix: number, iy: number): Tile | undefined {
    return this.tiles.get(keyOf(level, ix, iy));
  }

  /** Ask for a tile; lower priority values load first. */
  request(level: number, ix: number, iy: number, priority: number): Tile | undefined {
    const key = keyOf(level, ix, iy);
    let t = this.tiles.get(key);
    if (!t) {
      if (!this.existsAny(level, ix, iy)) return undefined;
      const size = ROOT_SIZE / 2 ** level;
      t = { key, level, ix, iy, x: ROOT_X + ix * size, z: ROOT_Z + iy * size, size, state: 'queued', layer: { height: -1, color: -1, detail: -1 }, heights: null, min: 0, max: 0, has: { height: this.exists('height', level, ix, iy), color: this.exists('color', level, ix, iy), detail: this.exists('detail', level, ix, iy) }, trees: null, canopy: null, used: this.frame, asked: -1, priority, born: 0, retries: 0 };
      this.tiles.set(key, t);
    }
    if (t.asked !== this.frame) {
      t.asked = this.frame;
      t.priority = priority;
      this.asked.push(t);
    } else if (priority < t.priority) t.priority = priority;
    t.used = this.frame;
    return t;
  }

  beginFrame(): void {
    this.frame++;
    this.asked = [];
  }

  /**
   * A wide view can ask for more tiles than the texture arrays hold. Those that rank beyond the capacity are
   * not loaded at all: without this limit they would be fetched, find no room, and be fetched again for ever.
   * Tiles that the view does not ask for, but that slot() may not give up, take up room as well.
   */
  private admit(): void {
    const kept: Record<Layer, number> = { height: 0, color: 0, detail: 0 };
    for (const t of this.tiles.values()) if (t.asked !== this.frame && this.kept(t)) for (const k of LAYERS) if (t.layer[k] >= 0) kept[k]++;
    for (const k of LAYERS) {
      const room = this.arrays[k].spec.layers - Math.max(6, kept[k] + 2);
      const p: number[] = [];
      for (const t of this.asked) if (t.has[k]) p.push(t.priority);
      this.limit[k] = p.length <= room ? Infinity : p.sort((a, b) => a - b)[room];
    }
    this.wanted = this.asked.filter((t) => t.state === 'queued' && this.fits(t));
    if (this.frame % 300 === 0) for (const t of this.tiles.values()) if (t.state === 'queued' && t.asked < this.frame - 300) this.tiles.delete(t.key);
  }
  private fits(t: Tile): boolean {
    return LAYERS.every((k) => !t.has[k] || t.priority < this.limit[k]);
  }
  /** Coarse ancestors, and whatever was needed for this picture or the last one. */
  private kept(t: Tile): boolean {
    return t.level <= 3 || t.used >= this.frame - 1;
  }

  /** Dispatch the most urgent requests and upload finished tiles within a time budget. */
  endFrame(budgetMs = 3.5): void {
    this.admit();
    if (this.wanted.length) {
      this.wanted.sort((a, b) => a.priority - b.priority);
      for (const t of this.wanted) {
        const w = this.busy.indexOf(Math.min(...this.busy));
        if (this.busy[w] >= this.perWorker) break;
        if (t.state !== 'queued') continue;
        t.state = 'loading';
        this.busy[w]++;
        const id = this.nextId++;
        this.pending.set(id, { t, w });
        this.stats.requested++;
        this.stats.inflight++;
        this.workers[w].postMessage({ id, url: new URL(tileUrl(this.base, t.level, t.ix, t.iy), location.href).href, level: t.level, ix: t.ix, iy: t.iy, size: t.size } satisfies TileRequest);
      }
    }
    if (this.ready.length) {
      const t0 = performance.now();
      this.ready.sort((a, b) => a.t.level - b.t.level || a.t.priority - b.t.priority);
      while (this.ready.length && performance.now() - t0 < budgetMs) {
        const { t, r } = this.ready.shift()!;
        this.upload(t, r);
      }
      this.stats.uploadMs += performance.now() - t0;
    }
  }

  /** Tiles still on their way for the current view. */
  get remaining(): number {
    let n = this.stats.inflight + this.ready.length;
    for (const t of this.wanted) if (t.state === 'queued') n++;
    return n;
  }

  get idle(): boolean {
    return this.stats.inflight === 0 && this.ready.length === 0 && !this.wanted.some((t) => t.state === 'queued');
  }

  private receive(r: TileResult): void {
    const p = this.pending.get(r.id);
    if (!p) return;
    this.pending.delete(r.id);
    this.busy[p.w]--;
    this.stats.inflight--;
    if (!r.ok) {
      this.stats.failed++;
      if (++p.t.retries <= 3) p.t.state = 'queued';
      else {
        p.t.state = 'failed';
        console.error(`tile ${p.t.level}/${p.t.ix}_${p.t.iy}: ${r.error}`);
      }
      return;
    }
    this.stats.loaded++;
    this.stats.bytes += r.bytes ?? 0;
    this.stats.decodeMs += r.ms ?? 0;
    p.t.state = 'decoded';
    this.ready.push({ t: p.t, r });
  }

  private slot(kind: Layer): number {
    const a = this.arrays[kind].alloc();
    if (a >= 0) return a;
    // Evict the stalest tile that is not needed right now.
    let worst: Tile | null = null;
    for (const t of this.tiles.values()) {
      if (t.layer[kind] < 0 || this.kept(t)) continue;
      if (!worst || t.used < worst.used || (t.used === worst.used && t.priority > worst.priority)) worst = t;
    }
    // Then one that is asked for but ranks beyond the capacity, usually far behind the rider.
    if (!worst) for (const t of this.asked) if (t.layer[kind] >= 0 && t.level > 3 && t.priority >= this.limit[kind] && (!worst || t.priority > worst.priority)) worst = t;
    if (!worst) return -1;
    this.evict(worst);
    return this.arrays[kind].alloc();
  }

  private evict(t: Tile): void {
    this.stats.evicted++;
    this.onEvict?.(t);
    for (const k of LAYERS) {
      if (t.layer[k] < 0) continue;
      this.arrays[k].release(t.layer[k]);
      t.layer[k] = -1;
    }
    this.tiles.delete(t.key);
  }

  private upload(t: Tile, r: TileResult): void {
    if (t.used < this.frame - 240 && t.level > 3) {
      this.tiles.delete(t.key); // the camera moved on while this was decoding
      return;
    }
    const need: [Layer, boolean][] = [['height', !!r.height], ['color', !!r.color], ['detail', !!r.detail]];
    for (const [k, on] of need) {
      if (!on) continue;
      const l = this.slot(k);
      if (l < 0) {
        for (const [j] of need) if (t.layer[j] >= 0) (this.arrays[j].release(t.layer[j]), (t.layer[j] = -1));
        this.tiles.delete(t.key); // overtaken by more urgent tiles while it was decoding
        return;
      }
      t.layer[k] = l;
    }
    if (r.height) {
      this.arrays.height.upload(t.layer.height, [r.height]);
      this.arrays.slope.upload(t.layer.height, [r.slope!]);
      t.heights = r.height;
      t.min = r.min!;
      t.max = r.max!;
    }
    if (r.color) this.arrays.color.upload(t.layer.color, r.color);
    if (r.detail) this.arrays.detail.upload(t.layer.detail, r.detail);
    t.trees = r.trees ?? null;
    t.canopy = r.canopy ?? null;
    t.state = 'ready';
    t.born = performance.now();
    if (r.height) this.onHeight?.(t);
    if (t.trees) this.onTree?.(t);
  }

  /** Deepest resident tile at or above (level, ix, iy) that carries the given layer. */
  resident(kind: Layer, level: number, ix: number, iy: number): Tile | null {
    for (let l = level, x = ix, y = iy; l >= 0; l--, x >>= 1, y >>= 1) {
      const t = this.tiles.get(keyOf(l, x, y));
      if (t && t.state === 'ready' && t.layer[kind] >= 0) {
        t.used = this.frame;
        return t;
      }
    }
    return null;
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    for (const a of Object.values(this.arrays)) a.dispose();
  }
}
