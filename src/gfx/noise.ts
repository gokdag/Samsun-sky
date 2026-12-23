import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';

/** Tileable value-gradient noise; all octaves wrap at the texture edge. */
function tile(n: number, cells: number, seed: number): Float32Array {
  const g = new Float32Array(cells * cells * 2);
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296);
  for (let i = 0; i < cells * cells; i++) {
    const a = rnd() * Math.PI * 2;
    g[i * 2] = Math.cos(a);
    g[i * 2 + 1] = Math.sin(a);
  }
  const out = new Float32Array(n * n);
  const f = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < n; y++) {
    const v = (y / n) * cells;
    const j = v | 0;
    const ty = v - j;
    for (let x = 0; x < n; x++) {
      const u = (x / n) * cells;
      const i = u | 0;
      const tx = u - i;
      const d = (a: number, b: number) => {
        const k = (((j + b) % cells) * cells + ((i + a) % cells)) * 2;
        return g[k] * (tx - a) + g[k + 1] * (ty - b);
      };
      const a = f(tx);
      const b = f(ty);
      out[y * n + x] = (d(0, 0) * (1 - a) + d(1, 0) * a) * (1 - b) + (d(0, 1) * (1 - a) + d(1, 1) * a) * b;
    }
  }
  return out;
}

export function fbm(n: number, cells: number, octaves: number, seed: number, gain = 0.5): Float32Array {
  const out = new Float32Array(n * n);
  let amp = 1;
  for (let o = 0; o < octaves; o++) {
    const c = cells << o;
    if (c > n / 2) break;
    const t = tile(n, c, seed + o * 977);
    for (let i = 0; i < out.length; i++) out[i] += t[i] * amp;
    amp *= gain;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of out) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) / (max - min);
  return out;
}

/** RGBA: broad fbm, fine fbm, high-frequency noise, blue-ish white noise. */
export function makeNoiseTexture(n = 512): DataTexture {
  const a = fbm(n, 4, 7, 11);
  const b = fbm(n, 16, 5, 71);
  const c = fbm(n, 64, 3, 131, 0.7);
  const d = new Uint8Array(n * n * 4);
  let s = 12345;
  for (let i = 0; i < n * n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    d[i * 4] = a[i] * 255;
    d[i * 4 + 1] = b[i] * 255;
    d[i * 4 + 2] = c[i] * 255;
    d[i * 4 + 3] = s >>> 24;
  }
  const t = new DataTexture(d, n, n, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 2; // a dozen lookups per pixel: random variation does not need more
  t.needsUpdate = true;
  return t;
}
