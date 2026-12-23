/**
 * SKT1 tile container shared by the worker, the tests and the pipeline (pipeline/tiles.py).
 *
 * u32 magic | u32 sectionCount | sections: { u32 fourcc, u32 offset, u32 length, f32 a, f32 b } | payload
 *
 *  HGT  zlib( planar-predicted int16 259x259 ), metres = v * a + b  (one border sample on every side)
 *  SVF  zlib( u8 65x65 ) sky-view factor, 255 = open horizon
 *  COL  WebP 512x512, sRGB encoded surface reflectance * a
 *  MSK  zlib( u8 512x512 ) water coverage, 255 = water
 *  CAN  WebP grey 512x512, canopy height, metres = v * a
 *  WAT  lossless WebP grey 512x512, signed distance to the shoreline, positive in water; with u = v - 128
 *       metres = u * a up to |u| = 100, then ten times coarser
 *  ROD  lossless WebP grey 512x512, signed distance to the road edge, metres = (v - 128) * a, positive on the road
 *  CLS  lossless WebP grey 512x512, low nibble land cover, high nibble nearest road type
 */
export const MAGIC = 0x31544b53; // 'SKT1' little endian
export const HEIGHT_N = 259;
export const TILE_CELLS = 256;
export const IMAGE_PX = 512;

export interface Section {
  offset: number;
  length: number;
  a: number;
  b: number;
}
export type Sections = Record<string, Section>;

export function readSections(buf: ArrayBuffer): Sections {
  const v = new DataView(buf);
  if (buf.byteLength < 8 || v.getUint32(0, true) !== MAGIC) throw new Error('not an SKT1 tile');
  const n = v.getUint32(4, true);
  const out: Sections = {};
  for (let i = 0; i < n; i++) {
    const o = 8 + i * 20;
    const id = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)).trim();
    out[id] = { offset: v.getUint32(o + 4, true), length: v.getUint32(o + 8, true), a: v.getFloat32(o + 12, true), b: v.getFloat32(o + 16, true) };
  }
  return out;
}

/** Undo the planar predictor: v[y][x] = d + left + up - upLeft. */
export function decodeHeights(raw: Int16Array, a: number, b: number, n = HEIGHT_N): Float32Array {
  const out = new Float32Array(n * n);
  const q = new Int32Array(n * n);
  for (let y = 0, i = 0; y < n; y++) {
    for (let x = 0; x < n; x++, i++) {
      const l = x > 0 ? q[i - 1] : 0;
      const u = y > 0 ? q[i - n] : 0;
      const ul = x > 0 && y > 0 ? q[i - n - 1] : 0;
      q[i] = raw[i] + l + u - ul;
      out[i] = q[i] * a + b;
    }
  }
  return out;
}

export async function inflate(buf: ArrayBuffer, s: Section): Promise<ArrayBuffer> {
  const stream = new Blob([new Uint8Array(buf, s.offset, s.length)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).arrayBuffer();
}

export const tileUrl = (base: string, level: number, ix: number, iy: number) => `${base}t/${level}/${ix}_${iy}.skt`;
