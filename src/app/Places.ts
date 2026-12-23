import { curvatureDrop } from '../core/geo.ts';

export type Kind = 'place' | 'peak' | 'water' | 'dam' | 'nature' | 'airport' | 'sight' | 'landmark' | 'river';
export interface Place {
  n: string;
  k: Kind;
  x: number;
  z: number;
  /** Terrain height in metres. */
  y: number;
  /** 0 = city … 7 = single farm. */
  r: number;
  ele?: number;
  km2?: number;
  /** Height of a landmark above the ground, metres. */
  h?: number;
}
export interface River {
  n: string;
  km: number;
  l: number[];
}
export interface PlaceData {
  map: { file: string; x: number; z: number; w: number; h: number };
  bounds: [number, number, number, number];
  province: number[][];
  districts: { n: string; r: number[][] }[];
  places: Place[];
  rivers: River[];
}

const FOLD: Record<string, string> = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c', â: 'a', î: 'i', û: 'u' };
/** Case and accent insensitive form, so "cakalli" finds "Çakallı" and "istavloz" finds "İstavloz". */
export const fold = (s: string): string => s.toLocaleLowerCase('tr').replace(/[ışğüöçâîû]/g, (c) => FOLD[c]).replace(/[^a-z0-9 ]/g, '').trim();

export function inside(ring: number[], x: number, z: number): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (ring[i + 1] > z !== ring[j + 1] > z && x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) c = !c;
  }
  return c;
}

const CELL = 4000;

/** Names from OpenStreetMap with fast nearest and text search. */
export class Places {
  private readonly grid = new Map<string, Place[]>();
  private readonly keys: string[];

  constructor(readonly data: PlaceData) {
    for (const p of data.places) {
      const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
      const a = this.grid.get(k);
      if (a) a.push(p);
      else this.grid.set(k, [p]);
    }
    this.keys = data.places.map((p) => fold(p.n));
  }

  static async load(base: string): Promise<Places> {
    const r = await fetch(`${base}places.json`);
    if (!r.ok) throw new Error(`places.json: ${r.status}`);
    return new Places((await r.json()) as PlaceData);
  }

  around(x: number, z: number, radius: number): Place[] {
    const out: Place[] = [];
    for (let i = Math.floor((x - radius) / CELL); i <= Math.floor((x + radius) / CELL); i++) for (let j = Math.floor((z - radius) / CELL); j <= Math.floor((z + radius) / CELL); j++) {
      for (const p of this.grid.get(`${i},${j}`) ?? []) if ((p.x - x) ** 2 + (p.z - z) ** 2 < radius * radius) out.push(p);
    }
    return out;
  }

  /** Closest settlement or feature; larger places count from further away. */
  nearest(x: number, z: number): Place | null {
    let best: Place | null = null;
    let score = Infinity;
    for (const p of this.around(x, z, 9000)) {
      if (p.k === 'nature' || p.r > 6) continue;
      const s = Math.hypot(p.x - x, p.z - z) * (0.55 + p.r * 0.16);
      if (s < score) [score, best] = [s, p];
    }
    return best;
  }

  district(x: number, z: number): string | null {
    for (const d of this.data.districts) if (d.r.some((r) => inside(r, x, z))) return d.n;
    return null;
  }

  search(q: string, limit = 8): Place[] {
    const f = fold(q);
    if (!f) return [];
    const hits: { p: Place; s: number }[] = [];
    this.data.places.forEach((p, i) => {
      const at = this.keys[i].indexOf(f);
      if (at < 0) return;
      hits.push({ p, s: (this.keys[i] === f ? 0 : at === 0 ? 10 : this.keys[i][at - 1] === ' ' ? 20 : 40) + p.r });
    });
    for (const r of this.data.rivers) {
      const k = fold(r.n);
      if (k.includes(f) && !hits.some((h) => h.p.n === r.n && h.p.k === 'river')) {
        const m = (r.l.length >> 2) * 2;
        hits.push({ p: { n: r.n, k: 'river', x: r.l[m], z: r.l[m + 1], y: 0, r: 2 }, s: (k.startsWith(f) ? 10 : 20) + 2 });
      }
    }
    return hits.sort((a, b) => a.s - b.s).slice(0, limit).map((h) => h.p);
  }

  find(name: string, kind?: Kind): Place | undefined {
    return this.data.places.find((p) => p.n === name && (!kind || p.k === kind));
  }
}

/** Height at which a distant point appears, given the curved Earth. */
export const apparent = (y: number, d: number): number => y - curvatureDrop(d);
