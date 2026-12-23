import { describe, expect, it } from 'vitest';
import { IMAGE_PX as N } from '../../src/data/tileformat.ts';
import { CELLS, CLASS, RANKS, extractTrees } from '../../src/data/trees.ts';

const UNIT = 0.2; // metres per step of the height byte
const raster = (f: (x: number, y: number) => number) => Uint8Array.from({ length: N * N }, (_, i) => f(i % N, (i / N) | 0));
const broad = new Uint8Array(N * N).fill(CLASS.BROADLEAF);

interface Tree {
  x: number;
  y: number;
  h: number;
  r: number;
}
const list = (t: { data: Uint32Array }): Tree[] =>
  Array.from({ length: t.data.length / 2 }, (_, i) => {
    const [a, b] = [t.data[i * 2], t.data[i * 2 + 1]];
    return { x: ((a & 65535) / 65535) * N, y: ((a >>> 16) / 65535) * N, h: (b & 255) / 4, r: ((b >>> 8) & 255) / 20 };
  });

describe('trees from the canopy height raster', () => {
  it('puts a tree where a crown was measured, as tall as it was measured', () => {
    const tops = [[100, 200, 18], [300, 40, 9], [420, 410, 26]] as const;
    const can = raster((x, y) => Math.max(0, ...tops.map(([a, b, h]) => (h - 3.2 * Math.hypot(x - a, y - b)) / UNIT)));
    const trees = list(extractTrees(can, broad, null, null, UNIT, 3, 4));
    for (const [a, b, h] of tops) {
      const t = trees.reduce((p, q) => (Math.hypot(q.x - a - 0.5, q.y - b - 0.5) < Math.hypot(p.x - a - 0.5, p.y - b - 0.5) ? q : p));
      expect(Math.hypot(t.x - a - 0.5, t.y - b - 0.5), 'distance in pixels of 2.5 m').toBeLessThan(0.6);
      expect(Math.abs(t.h - h)).toBeLessThan(0.3);
    }
  });

  it('plants no rows on level canopy, where every pixel is as high as the next', () => {
    const trees = list(extractTrees(raster(() => 20), broad, null, null, UNIT, 277, 250));
    const density = trees.length / (N * N);
    expect(density, 'trees per pixel').toBeGreaterThan(0.15);
    expect(density).toBeLessThan(0.24);
    // a lattice would use every second column or row only
    for (const axis of ['x', 'y'] as const) {
      const even = trees.filter((t) => (Math.floor(t[axis]) & 1) === 0).length / trees.length;
      expect(Math.abs(even - 0.5), `even against odd positions along ${axis}`).toBeLessThan(0.03);
    }
    // nor may the places within a pixel repeat
    const phase = trees.map((t) => t.x % 1);
    for (let k = 0; k < 4; k++) expect(phase.filter((p) => p >= k / 4 && p < (k + 1) / 4).length / trees.length).toBeGreaterThan(0.2);
  });

  it('closes a closed canopy, low groves included', () => {
    for (const metres of [4, 8, 16, 24]) {
      const trees = list(extractTrees(raster(() => metres / UNIT), broad, null, null, UNIT, 1, 1));
      const covered = new Uint8Array(400 * 400); // a quarter pixel grid over 100 x 100 pixels
      for (const t of trees) {
        const [cx, cy, r] = [(t.x - 200) * 4, (t.y - 200) * 4, (t.r / 2.5) * 4];
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(399, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(399, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) covered[y * 400 + x] = 1;
      }
      expect(covered.reduce((a, b) => a + b, 0) / covered.length, `share of ground under crowns at ${metres} m`).toBeGreaterThan(metres < 5 ? 0.45 : 0.55);
    }
  });

  it('keeps roads and water clear and gives the same forest every time', () => {
    const strip = raster((x) => (x > 200 && x < 220 ? 200 : 60));
    const a = extractTrees(raster(() => 60), broad, strip, null, UNIT, 9, 9);
    expect(list(a).filter((t) => t.x > 202 && t.x < 219)).toHaveLength(0);
    expect(list(extractTrees(raster(() => 60), broad, null, strip, UNIT, 9, 9)).filter((t) => t.x > 202 && t.x < 219)).toHaveLength(0);
    expect(extractTrees(raster(() => 60), broad, strip, null, UNIT, 9, 9).data).toEqual(a.data);
    expect(a.cells).toHaveLength(CELLS * CELLS + 1);
    expect(a.cells[CELLS * CELLS]).toBe(a.data.length / 2);
    expect(a.steps[RANKS]).toBe(a.data.length / 2);
  });
});
