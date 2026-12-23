import type { WebGLRenderer } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QUALITY } from '../../src/core/quality.ts';
import { TileStore, type Manifest, type Tile } from '../../src/data/TileStore.ts';
import type { TileRequest, TileResult } from '../../src/data/tile.worker.ts';

/** Answers of the workers that are still on their way. */
let answers: (() => void)[] = [];
class FakeWorker {
  onmessage: ((e: { data: TileResult }) => void) | null = null;
  postMessage(q: TileRequest): void {
    const one = new Uint8Array(1);
    answers.push(() => this.onmessage?.({ data: { id: q.id, ok: true, bytes: 1, ms: 0, height: new Float32Array(1), slope: new Uint16Array(1), min: 0, max: 1, color: [one], detail: [one] } }));
  }
  terminate(): void {}
}
/** A graphics context that accepts everything and does nothing. */
const gl = new Proxy({}, { get: (_, name) => (/^[A-Z]/.test(String(name)) ? 0 : name === 'getExtension' ? () => null : () => 0) });
const renderer = { getContext: () => gl, state: { activeTexture() {}, bindTexture() {}, pixelStorei() {} } } as unknown as WebGLRenderer;

const LAYERS = 40;
const every = (n: number) => btoa(String.fromCharCode(...new Uint8Array((n * n) / 8).fill(255)));
const all = (n: number) => ({ x0: 0, y0: 0, w: n, h: n, height: every(n), color: every(n), detail: every(n) });
const world = { version: 1, colorScale: 1, levels: { 3: all(8), 8: all(64) } } as unknown as Manifest;
const quality = { ...QUALITY.low, heightLayers: LAYERS, colorLayers: LAYERS, detailLayers: LAYERS };

type Wish = [level: number, ix: number, iy: number, priority: number];
/** Draw some pictures of the same view. The workers answer one picture later. */
function look(store: TileStore, wishes: Wish[], frames: number, also?: () => void): void {
  for (let k = 0; k < frames; k++) {
    const due = answers;
    answers = [];
    for (const a of due) a();
    store.beginFrame();
    for (const w of wishes) store.request(...w);
    also?.();
    store.endFrame(1e6);
  }
}
const ready = (store: TileStore) => [...store.tiles.values()].filter((t) => t.state === 'ready');
const fine = (n: number, from = 0): Wish[] => Array.from({ length: n }, (_, i) => [8, (from + i) % 64, Math.floor((from + i) / 64), 10 + i]);
const coarse = (n: number): Wish[] => Array.from({ length: n }, (_, i) => [3, i % 8, Math.floor(i / 8), -1e5]);

describe('the store of landscape tiles', () => {
  beforeEach(() => {
    answers = [];
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('location', { href: 'http://localhost/' });
  });
  const open = () => new TileStore(renderer, 'data/', world, quality);
  /** Nothing more may be loaded for a view that does not change. */
  const settles = (store: TileStore, wishes: Wish[], also?: () => void) => {
    look(store, wishes, 60, also);
    expect(store.idle).toBe(true);
    const before = store.stats.requested;
    look(store, wishes, 200, also);
    expect(store.stats.requested).toBe(before);
    expect(store.idle).toBe(true);
  };

  it('loads what a view asks for', () => {
    const store = open();
    settles(store, fine(20));
    expect(ready(store)).toHaveLength(20);
  });

  it('comes to rest when a view asks for more than there is room for, and shows the most urgent part of it', () => {
    const store = open();
    settles(store, fine(100));
    const urgent = ready(store).map((t) => t.priority).sort((a, b) => a - b);
    expect(urgent.length).toBeGreaterThan(LAYERS - 10);
    expect(urgent).toEqual(urgent.map((_, i) => 10 + i));
  });

  it('comes to rest beside coarse tiles that stay from places visited earlier', () => {
    // It once counted on six of them. With more, two tiles were fetched over and over, and the veil stayed for 20 s.
    for (const n of [5, 10, 20, 30]) {
      const store = open();
      settles(store, coarse(n));
      settles(store, fine(LAYERS - 6));
      expect(ready(store).filter((t) => t.level === 3)).toHaveLength(n);
      expect(ready(store).filter((t) => t.level === 8).length).toBeGreaterThanOrEqual(LAYERS - n - 6);
    }
  });

  it('comes to rest beside tiles that something else still uses', () => {
    const store = open();
    const old = fine(12, 500);
    settles(store, old);
    const use = () => old.forEach(([l, x, y]) => store.resident('height', l, x, y));
    settles(store, fine(LAYERS - 6), use);
    expect(old.every(([l, x, y]) => store.get(l, x, y)?.state === 'ready')).toBe(true);
  });

  it('comes to rest when many tiles are equally urgent', () => {
    const store = open();
    settles(store, coarse(8));
    settles(store, fine(100).map(([l, x, y]) => [l, x, y, 7]));
  });

  it('makes room for a new view', () => {
    const store = open();
    settles(store, fine(30));
    settles(store, fine(30, 1000));
    const here = new Set(fine(30, 1000).map(([l, x, y]) => store.get(l, x, y)).filter((t): t is Tile => t?.state === 'ready'));
    expect(here.size).toBe(30);
  });

  it('never gives a layer to two tiles', () => {
    const store = open();
    for (let k = 0; k < 40; k++) look(store, [...coarse(k % 12), ...fine(20 + ((k * 13) % 50), (k * 37) % 3000)], 1 + (k % 7));
    look(store, fine(10), 60);
    for (const kind of ['height', 'color', 'detail'] as const) {
      const used = ready(store).map((t) => t.layer[kind]);
      expect(new Set(used).size).toBe(used.length);
      expect(used.length + store.arrays[kind].available).toBe(LAYERS);
    }
  });
});
