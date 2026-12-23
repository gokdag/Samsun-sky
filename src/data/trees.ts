/**
 * Individual trees from the 2.5 m canopy height raster.
 *
 * Crown tops are the local maxima of the measured canopy surface, so position and height come
 * from data. Closed canopy without a resolvable maximum is filled at the same measured height,
 * in random order: on level canopy any fixed order would plant the trees in rows that nobody measured.
 *
 * Record (2 x u32): x|z<<16 (tile fraction * 65535), h*4 | r*20<<8 | variant<<16 | rnd<<24
 */
import { IMAGE_PX } from './tileformat.ts';

export const TREE_STRIDE = 2;
export const CELLS = 8; // cells per tile edge (160 m each at level 9)
export const CANOPY_CELLS = 64; // coarse crown-top grid for the flight model (20 m)
export const CLASS = { NONE: 0, BROADLEAF: 1, CONIFER: 2, SHRUB: 3, GRASS: 4, CROP: 5, BUILT: 6, BARE: 7, LAKE: 8, WETLAND: 9, RIVER: 10, SEA: 11, SAND: 12, ROCK: 13, ORCHARD: 14 } as const;

function hash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export interface TreeSet {
  data: Uint32Array;
  /** CELLS² + 1 prefix offsets, in trees. */
  cells: Uint32Array;
  /** The same trees in order of the rank by which the renderer thins distant forest. */
  ranked: Uint32Array;
  /** steps[k] = number of trees with a rank up to k / RANKS. */
  steps: Uint32Array;
}

export const RANKS = 32;
/** Share of the trees drawn at a distance; farther away fewer, wider crowns cover the same ground. Same formula in IMPOSTOR_VS. */
export function keepAt(d: number, far: number): number {
  const t = Math.min(1, Math.max(0, (d / far - 0.22) / (0.8 - 0.22)));
  return 1 + (0.34 - 1) * t * t * (3 - 2 * t);
}

/**
 * @param can  canopy height bytes (metres = v * unit)
 * @param cls  low nibble land cover
 * @param water signed distance bytes, > 128 inside water
 * @param road  signed distance bytes, > 128 on a road
 */
export function extractTrees(can: Uint8Array, cls: Uint8Array, water: Uint8Array | null, road: Uint8Array | null, unit: number, seedX: number, seedY: number): TreeSet {
  const n = IMAGE_PX;
  const min = Math.ceil(2.4 / unit);
  const taken = new Uint8Array(n * n);
  const perCell: number[][] = Array.from({ length: CELLS * CELLS }, () => []);
  const cellPx = n / CELLS;

  const add = (px: number, py: number, h: number, rnd: number, crowded: boolean) => {
    const xi = Math.min(n - 1, Math.max(0, px | 0));
    const yi = Math.min(n - 1, Math.max(0, py | 0));
    const i = yi * n + xi;
    if (water && water[i] > 130) return;
    if (road && road[i] > 128) return;
    const k = cls[i] & 15;
    const conifer = k === CLASS.CONIFER;
    // Crown radius from height. In a closed stand the crowns have to meet, however low it is: hazelnut groves are a single green cover.
    let r = conifer ? (crowded ? 1.5 + h * 0.08 : 0.9 + h * 0.1) : crowded ? Math.min(2.5 + h * 0.08, 0.85 + h * 0.44) : 1.1 + h * 0.2;
    r *= 0.86 + ((rnd >>> 8) & 255) / 900;
    let variant = conifer ? 4 + (rnd & 1) : (rnd >>> 3) % 3;
    if (h < 5.5 && !conifer) variant = 3; // hazelnut, scrub and young growth
    if (!conifer && h > 13 && !crowded && ((rnd >>> 5) & 3) === 0 && (k === CLASS.CROP || k === CLASS.GRASS || k === CLASS.WETLAND)) variant = 6; // poplar rows of the plains
    if (variant === 6) r = 1 + h * 0.075;
    const u = Math.min(65535, Math.max(0, Math.round((px / n) * 65535)));
    const v = Math.min(65535, Math.max(0, Math.round((py / n) * 65535)));
    const c = Math.min(CELLS - 1, (px / cellPx) | 0) + CELLS * Math.min(CELLS - 1, (py / cellPx) | 0);
    perCell[c].push((u | (v << 16)) >>> 0, (Math.min(255, Math.round(h * 4)) | (Math.min(255, Math.round(r * 20)) << 8) | (variant << 16) | ((rnd >>> 24) << 24)) >>> 0);
  };

  const key = new Uint32Array(n * n);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) if (can[i] >= min) key[i] = hash(seedX * n + x, seedY * n + y);
  /** Draws lots between equals. Mixed once more, so that the winners' other random properties stay unbiased. */
  const lot = (i: number) => Math.imul(key[i], 0x9e3779b1) >>> 0;
  const claim = (x: number, y: number, i: number) => {
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (x + a >= 0 && x + a < n && y + b >= 0 && y + b < n) taken[i + b * n + a] = 1;
  };

  // 1. measured crown tops
  for (let y = 0, i = 0; y < n; y++) {
    const b0 = y > 0 ? -1 : 0;
    const b1 = y < n - 1 ? 1 : 0;
    for (let x = 0; x < n; x++, i++) {
      const h = can[i];
      if (h < min) continue;
      const a0 = x > 0 ? -1 : 0;
      const a1 = x < n - 1 ? 1 : 0;
      let top = true;
      let level = false;
      for (let b = b0; top && b <= b1; b++) {
        for (let a = a0; a <= a1; a++) {
          const c = i + b * n + a;
          if (can[c] < h || c === i) continue;
          level = true;
          if (can[c] > h || lot(c) > lot(i)) {
            top = false;
            break;
          }
        }
      }
      if (!top) continue;
      const rnd = key[i];
      const dx = can[i + a1] - can[i + a0];
      const dy = can[i + b1 * n] - can[i + b0 * n];
      const open = Math.min(can[i + a0], can[i + a1], can[i + b0 * n], can[i + b1 * n]) < h * 0.45;
      const loose = level ? 64 : 160; // a tie says no more than that the top is somewhere in this pixel
      add(x + 0.5 + Math.max(-0.4, Math.min(0.4, dx / (h + 1))) + ((rnd & 63) - 32) / loose, y + 0.5 + Math.max(-0.4, Math.min(0.4, dy / (h + 1))) + (((rnd >>> 6) & 63) - 32) / loose, h * unit, rnd, !open);
      claim(x, y, i);
    }
  }
  // 2. closed canopy between the resolved crowns; each round settles the pixels that outrank their undecided neighbours
  for (let round = 0; round < 4; round++) {
    for (let y = 0, i = 0; y < n; y++) {
      for (let x = 0; x < n; x++, i++) {
        if (taken[i] || can[i] < min + 2) continue;
        const mine = lot(i);
        let first = true;
        for (let b = y > 0 ? -1 : 0; first && b <= (y < n - 1 ? 1 : 0); b++) {
          for (let a = x > 0 ? -1 : 0; a <= (x < n - 1 ? 1 : 0); a++) {
            const c = i + b * n + a;
            if (!taken[c] && can[c] >= min + 2 && lot(c) > mine) {
              first = false;
              break;
            }
          }
        }
        if (!first) continue;
        const rnd = key[i];
        add(x + 0.5 + ((rnd & 63) - 32) / 64, y + 0.5 + (((rnd >>> 6) & 63) - 32) / 64, can[i] * unit, rnd, true);
        claim(x, y, i);
      }
    }
  }

  const cells = new Uint32Array(CELLS * CELLS + 1);
  let total = 0;
  for (let c = 0; c < perCell.length; c++) {
    cells[c] = total;
    total += perCell[c].length / 2;
  }
  cells[perCell.length] = total;
  const data = new Uint32Array(total * TREE_STRIDE);
  let o = 0;
  for (const list of perCell) {
    const m = list.length / 2;
    for (let k = 0; k < m; k++) {
      data[o] = list[k * 2];
      data[o + 1] = list[k * 2 + 1];
      o += TREE_STRIDE;
    }
  }
  // same rank as in the vertex shader, so that a prefix of the list is exactly what the shader would keep
  const rank = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const v = ((data[i * 2 + 1] >>> 24) / 255) * 7.13 + ((data[i * 2] & 65535) / 65535) * 91.7 + ((data[i * 2] >>> 16) / 65535) * 57.3;
    rank[i] = v - Math.floor(v);
  }
  const order = Uint32Array.from({ length: total }, (_, i) => i).sort((a, b) => rank[a] - rank[b]);
  const ranked = new Uint32Array(total * TREE_STRIDE);
  const steps = new Uint32Array(RANKS + 1);
  for (let i = 0; i < total; i++) {
    ranked[i * 2] = data[order[i] * 2];
    ranked[i * 2 + 1] = data[order[i] * 2 + 1];
    // a little slack covers rounding differences between the two computations of the rank
    steps[Math.max(0, Math.min(RANKS, Math.ceil(rank[order[i]] * RANKS - 0.02)))]++;
  }
  for (let k = 1; k <= RANKS; k++) steps[k] += steps[k - 1];
  return { data, cells, ranked, steps };
}

/** Tallest crown in each 20 m cell, same unit as the raster. */
export function canopyGrid(can: Uint8Array): Uint8Array {
  const m = IMAGE_PX / CANOPY_CELLS;
  const out = new Uint8Array(CANOPY_CELLS * CANOPY_CELLS);
  for (let y = 0; y < IMAGE_PX; y++) {
    const r = ((y / m) | 0) * CANOPY_CELLS;
    for (let x = 0; x < IMAGE_PX; x++) {
      const v = can[y * IMAGE_PX + x];
      const i = r + ((x / m) | 0);
      if (v > out[i]) out[i] = v;
    }
  }
  return out;
}
