/** Reads the statues made by pipeline/monument/asset.py. Pure: runs in a worker, and in Node for the tests. */
import { unpack, type Entry } from '../data/pack.ts';

/** Up to 65,535 vertices, because the index has 16 bits: a larger model comes in parts. */
export interface Part {
  /** Steps from the middle, and which material (LOOK). */
  pos: Int16Array;
  /** Normal and how much of the sky is seen, x127. */
  nor: Int8Array;
  /** Place in the pictures, x16384. */
  uv: Int16Array;
  /** Colour, for the far level of painted figures. */
  tint?: Uint8Array;
  index: Uint16Array;
}
export interface Model {
  /** Metres of one step. */
  unit: number;
  middle: [number, number, number];
  radius: number;
  /** Surface in square metres. */
  area: number;
  /** How far the surface of each level strays from that of the finest one, metres. */
  stray: number[];
  /** How far the highest point is above the middle. */
  top: number;
  /** Finest level first. */
  levels: Part[][];
  /** A file can hold several figures, each once and where it was built: whose the parts of each level are, */
  of?: number[][];
  /** and where they are set down, some of them more than once: which one, metres right, up, back, turn to the left in radians, size. */
  stand?: [who: number, x: number, y: number, z: number, turn: number, scale: number][];
}
interface Meta extends Omit<Model, 'levels' | 'top'> {
  parts: number[];
  arrays: Record<string, Entry>;
}

export function readModel(buf: ArrayBuffer): Model {
  const { meta, wide, bytes, small, index } = unpack<Meta>(buf);
  const part = (at: string): Part => ({ pos: wide(`pos.${at}`), nor: small(`nor.${at}`), uv: wide(`uv.${at}`), index: index(`index.${at}`), ...(meta.arrays[`tint.${at}`] ? { tint: bytes(`tint.${at}`) } : {}) });
  const levels = meta.parts.map((n, l) => Array.from({ length: n }, (_, i) => part(`${l}.${i}`)));
  let top = 0;
  for (const { pos } of levels.at(-1)!) for (let i = 1; i < pos.length; i += 4) top = Math.max(top, pos[i] * meta.unit);
  return { unit: meta.unit, middle: meta.middle, radius: meta.radius, area: meta.area, stray: meta.stray ?? meta.parts.map(() => 0.03), top, levels, of: meta.of, stand: meta.stand };
}
