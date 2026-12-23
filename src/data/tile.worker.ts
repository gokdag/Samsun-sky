/// <reference lib="webworker" />
import { decodeHeights, HEIGHT_N, IMAGE_PX, inflate, readSections, type Section } from './tileformat.ts';
import { canopyGrid, extractTrees, type TreeSet } from './trees.ts';

export interface TileRequest {
  id: number;
  url: string;
  level: number;
  ix: number;
  iy: number;
  size: number; // metres
}
export interface TileResult {
  id: number;
  ok: boolean;
  error?: string;
  bytes?: number;
  ms?: number;
  height?: Float32Array;
  /** RGBA half floats: dh/dx, dh/dz, sky view, spare. */
  slope?: Uint16Array;
  min?: number;
  max?: number;
  color?: Uint8Array[];
  colorScale?: number;
  detail?: Uint8Array[];
  trees?: TreeSet;
  canopy?: Uint8Array;
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function half(v: number): number {
  f32[0] = v;
  const x = u32[0];
  const s = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 255) - 112;
  if (e <= 0) return e < -10 ? s : s | (((x & 0x7fffff) | 0x800000) >> (14 - e));
  if (e >= 31) return s | 0x7bff;
  return s | (e << 10) | ((x >>> 13) & 0x3ff);
}

const toLinear = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  toLinear[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const toSrgb = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) {
  const c = i / 4096;
  toSrgb[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
}

const canvas = new OffscreenCanvas(IMAGE_PX, IMAGE_PX);
const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

async function pixels(buf: ArrayBuffer, s: Section): Promise<Uint8ClampedArray> {
  const bmp = await createImageBitmap(new Blob([new Uint8Array(buf, s.offset, s.length)], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, IMAGE_PX, IMAGE_PX).data;
}

function mipChain(base: Uint8Array, srgb: boolean): Uint8Array[] {
  const out = [base];
  let n = IMAGE_PX;
  let src = base;
  while (n > 1) {
    const m = n >> 1;
    const dst = new Uint8Array(m * m * 4);
    for (let y = 0; y < m; y++) {
      for (let x = 0; x < m; x++) {
        const a = (y * 2 * n + x * 2) * 4;
        const b = a + 4;
        const c = a + n * 4;
        const d = c + 4;
        const o = (y * m + x) * 4;
        if (srgb) {
          for (let k = 0; k < 3; k++) dst[o + k] = toSrgb[((toLinear[src[a + k]] + toLinear[src[b + k]] + toLinear[src[c + k]] + toLinear[src[d + k]]) * 1024 + 0.5) | 0];
          dst[o + 3] = (src[a + 3] + src[b + 3] + src[c + 3] + src[d + 3] + 2) >> 2;
        } else {
          for (let k = 0; k < 3; k++) dst[o + k] = (src[a + k] + src[b + k] + src[c + k] + src[d + k] + 2) >> 2;
          dst[o + 3] = src[a + 3];
        }
      }
    }
    out.push(dst);
    src = dst;
    n = m;
  }
  return out;
}

async function load(q: TileRequest): Promise<TileResult> {
  const t0 = performance.now();
  const res = await fetch(q.url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const sec = readSections(buf);
  const r: TileResult = { id: q.id, ok: true, bytes: buf.byteLength };

  if (sec.HGT) {
    const n = HEIGHT_N;
    const h = decodeHeights(new Int16Array(await inflate(buf, sec.HGT)), sec.HGT.a, sec.HGT.b);
    const svf = sec.SVF ? new Uint8Array(await inflate(buf, sec.SVF)) : null;
    const sn = svf ? Math.round(Math.sqrt(svf.length)) : 0;
    const step = q.size / 256;
    const slope = new Uint16Array(n * n * 4);
    let min = Infinity;
    let max = -Infinity;
    for (let y = 0; y < n; y++) {
      const yu = y > 0 ? y - 1 : 0;
      const yd = y < n - 1 ? y + 1 : n - 1;
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const xl = x > 0 ? x - 1 : 0;
        const xr = x < n - 1 ? x + 1 : n - 1;
        const v = h[i];
        if (v < min) min = v;
        if (v > max) max = v;
        slope[i * 4] = half((h[y * n + xr] - h[y * n + xl]) / ((xr - xl) * step));
        slope[i * 4 + 1] = half((h[yd * n + x] - h[yu * n + x]) / ((yd - yu) * step));
        let sky = 1;
        if (svf) {
          const fx = Math.min(sn - 1.001, Math.max(0, ((x - 1) / 256) * (sn - 1)));
          const fy = Math.min(sn - 1.001, Math.max(0, ((y - 1) / 256) * (sn - 1)));
          const ax = fx | 0;
          const ay = fy | 0;
          const tx = fx - ax;
          const ty = fy - ay;
          const j = ay * sn + ax;
          sky = ((svf[j] * (1 - tx) + svf[j + 1] * tx) * (1 - ty) + (svf[j + sn] * (1 - tx) + svf[j + sn + 1] * tx) * ty) / 255;
        }
        slope[i * 4 + 2] = half(sky);
        slope[i * 4 + 3] = half(1);
      }
    }
    Object.assign(r, { height: h, slope, min, max });
  }

  if (sec.COL) {
    const px = await pixels(buf, sec.COL);
    const rgba = new Uint8Array(px.buffer as ArrayBuffer);
    // Water coverage travels separately: a canvas would destroy colour under zero alpha.
    const mask = sec.MSK ? new Uint8Array(await inflate(buf, sec.MSK)) : null;
    for (let i = 0; i < IMAGE_PX * IMAGE_PX; i++) rgba[i * 4 + 3] = mask ? mask[i] : 0;
    r.color = mipChain(rgba, true);
    r.colorScale = sec.COL.a;
  }

  if (sec.CAN || sec.WAT || sec.ROD) {
    const n = IMAGE_PX * IMAGE_PX;
    const d = new Uint8Array(n * 4);
    const put = async (s: Section | undefined, k: number, empty: number) => {
      if (!s) {
        for (let i = 0; i < n; i++) d[i * 4 + k] = empty;
        return;
      }
      const p = await pixels(buf, s);
      for (let i = 0; i < n; i++) d[i * 4 + k] = p[i * 4];
    };
    await put(sec.CAN, 0, 0);
    await put(sec.WAT, 1, 0);
    await put(sec.ROD, 2, 0);
    let cls: Uint8Array | null = null;
    if (sec.CLS) {
      const p = await pixels(buf, sec.CLS);
      cls = new Uint8Array(n);
      for (let i = 0; i < n; i++) d[i * 4 + 3] = cls[i] = p[i * 4];
    }
    if (q.level === 9 && sec.CAN && cls) {
      const ch = (k: number) => {
        const a = new Uint8Array(n);
        for (let i = 0; i < n; i++) a[i] = d[i * 4 + k];
        return a;
      };
      const can = ch(0);
      r.canopy = canopyGrid(can);
      r.trees = extractTrees(can, cls, sec.WAT ? ch(1) : null, sec.ROD ? ch(2) : null, sec.CAN.a, q.ix, q.iy);
    }
    r.detail = mipChain(d, false);
  }
  r.ms = performance.now() - t0;
  return r;
}

let chain: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<TileRequest>) => {
  // One tile at a time per worker: the decode canvas is shared.
  chain = chain.then(async () => {
    try {
      const r = await load(e.data);
      const move: Transferable[] = [];
      for (const a of [r.height, r.slope, ...(r.color ?? []), ...(r.detail ?? []), r.trees?.data, r.trees?.cells, r.trees?.ranked, r.trees?.steps, r.canopy]) if (a) move.push(a.buffer as ArrayBuffer);
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(r, move);
    } catch (err) {
      (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: e.data.id, ok: false, error: String(err) } satisfies TileResult);
    }
  });
};
