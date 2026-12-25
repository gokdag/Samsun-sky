/**
 * The shipped world on disk, read with the app's own decoder and height field.
 * Nothing is mocked: a test that fails here fails for the player too.
 */
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { join } from 'node:path';
import { lonLatToWorld, ROOT_SIZE, ROOT_X, ROOT_Z } from '../src/core/geo.ts';
import { Places, type PlaceData } from '../src/app/Places.ts';
import { decodeHeights, readSections, type Sections } from '../src/data/tileformat.ts';
import type { Manifest, Tile, TileStore } from '../src/data/TileStore.ts';
import { HeightField, sampleTile } from '../src/world/HeightField.ts';
import { hall } from '../src/cevgan/hall.ts';
import { Solids } from '../src/world/Solids.ts';
import { readStructures } from '../src/data/structure.worker.ts';
import type { FlightEnv } from '../src/flight/Flight.ts';

export const DATA = join(import.meta.dirname, '..', 'public', 'data');
export const hasData = existsSync(join(DATA, 'manifest.json'));
export const manifest = hasData ? (JSON.parse(readFileSync(join(DATA, 'manifest.json'), 'utf8')) as Manifest & { crs: string; bytes: number }) : null;
export const places = hasData ? new Places(JSON.parse(readFileSync(join(DATA, 'places.json'), 'utf8')) as PlaceData) : null;

const path = (l: number, x: number, y: number) => join(DATA, 't', String(l), `${x}_${y}.skt`);
export function sections(l: number, x: number, y: number): { buf: ArrayBuffer; s: Sections } | null {
  if (!existsSync(path(l, x, y))) return null;
  const b = readFileSync(path(l, x, y));
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  return { buf, s: readSections(buf) };
}
const unzip = (buf: ArrayBuffer, s: { offset: number; length: number }) => inflateSync(new Uint8Array(buf, s.offset, s.length));

export function heightsOf(l: number, x: number, y: number): Float32Array | null {
  const t = sections(l, x, y);
  if (!t?.s.HGT) return null;
  const raw = unzip(t.buf, t.s.HGT);
  return decodeHeights(new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer), t.s.HGT.a, t.s.HGT.b);
}

const tiles = new Map<string, Tile | null>();
const masks = new Map<string, Uint8Array | null>();
export const store = {
  resident(_k: string, l: number, x: number, y: number): Tile | null {
    const k = `${l}/${x}_${y}`;
    if (!tiles.has(k)) {
      const h = heightsOf(l, x, y);
      const size = ROOT_SIZE / 2 ** l;
      tiles.set(k, h ? ({ level: l, ix: x, iy: y, x: ROOT_X + x * size, z: ROOT_Z + y * size, size, heights: h, state: 'ready' } as Tile) : null);
    }
    return tiles.get(k)!;
  },
} as unknown as TileStore;
export const field = new HeightField(store);

/** Water coverage 0..1 of the 10 m cell below a point. */
export function water(x: number, z: number): number {
  const s = ROOT_SIZE / 128;
  const u = (x - ROOT_X) / s;
  const v = (z - ROOT_Z) / s;
  const k = `${Math.floor(u)}_${Math.floor(v)}`;
  if (!masks.has(k)) {
    const t = sections(7, Math.floor(u), Math.floor(v));
    masks.set(k, t?.s.MSK ? new Uint8Array(unzip(t.buf, t.s.MSK)) : null);
  }
  const m = masks.get(k);
  if (!m) return coarse(x, z) < 0.3 ? 1 : 0; // open sea is only stored in the coarser levels
  return m ? m[Math.floor((v % 1) * 512) * 512 + Math.floor((u % 1) * 512)] / 255 : NaN;
}

/** Height from the finest level that covers a point. */
export function coarse(x: number, z: number): number {
  for (const l of [6, 5, 4]) {
    const u = ((x - ROOT_X) / ROOT_SIZE) * 2 ** l;
    const v = ((z - ROOT_Z) / ROOT_SIZE) * 2 ** l;
    const t = store.resident('height', l, Math.floor(u), Math.floor(v));
    if (t?.heights) return sampleTile(t.heights, u % 1, v % 1);
  }
  return NaN;
}

export const at = (lon: number, lat: number) => {
  const p = lonLatToWorld(lon, lat);
  return { ...p, y: field.height(p.x, p.z), water: water(p.x, p.z) };
};
/** Highest ground within a radius: mapped peaks are rarely on the exact post. */
export function summit(x: number, z: number, r = 160): number {
  let m = -Infinity;
  for (let i = -r; i <= r; i += 20) for (let j = -r; j <= r; j += 20) if (i * i + j * j <= r * r) m = Math.max(m, field.height(x + i, z + j));
  return m;
}
export const env = (): FlightEnv => {
  const l = manifest!.levels['7'];
  const s = ROOT_SIZE / 128;
  return { ground: (x, z) => Math.max(0, field.height(x, z)), canopy: () => 0, boxes: () => {}, bounds: { x0: ROOT_X + l.x0 * s, z0: ROOT_Z + l.y0 * s, x1: ROOT_X + (l.x0 + l.w) * s, z1: ROOT_Z + (l.y0 + l.h) * s } };
};
export const bearing = (a: { x: number; z: number }, b: { x: number; z: number }) => (Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI;
export const turn = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
export const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
export const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))];

/** Bridges, tunnels and landmarks as the flight model meets them, read from the shipped tiles as they are needed. */
export const structureIndex = existsSync(join(DATA, 's', 'index.json')) ? (JSON.parse(readFileSync(join(DATA, 's', 'index.json'), 'utf8')) as { level: number; tiles: Record<string, [number, number, number]> }) : null;
export function structureTile(key: string) {
  const b = inflateSync(readFileSync(join(DATA, 's', `${key}.bin`)));
  return readStructures(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}
export const solids = new Solids();
const have = new Set<string>();
/** Tiles around a place, so that a flight can be made there. */
export function near(x: number, z: number, radius = 3000): void {
  for (let i = -radius; i <= radius; i += 1000)
    for (let j = -radius; j <= radius; j += 1000) {
      const k = solids.keyAt(x + i, z + j);
      if (have.has(k) || !structureIndex?.tiles[k]) continue;
      have.add(k);
      const t = structureTile(k);
      solids.put(k, t.boxes, t.zones);
    }
}
/** The world with everything built on it, without trees and houses. */
export const built = (): FlightEnv => {
  const land = (x: number, z: number) => Math.max(0, field.height(x, z));
  const ground = (x: number, z: number, y = Infinity) => solids.shape(x, y, z, land(x, z)).floor;
  return {
    ...env(),
    hall,
    ground,
    ceiling: (x, z, y) => solids.shape(x, y, z, land(x, z)).ceiling,
    inside: (x, z, y) => {
      const p = solids.shape(x, y, z, land(x, z));
      return p.tunnel ? 2 : p.inside ? 1 : 0;
    },
    boxes: (x, z, r, out) => solids.boxes(x, z, r, out),
    opening: (x, y, z, dx, dz, low, high, reach, held, slack) => solids.opening(x, y, z, dx, dz, low, high, reach, ground, held, slack),
  };
};
