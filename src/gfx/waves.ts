import { DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';

/**
 * Tileable patch of wind waves: a sum of directional sinusoids that fit the tile exactly.
 * Channels: slope along wind, slope across wind (biased), slope magnitude squared, height.
 */
export function makeWaveTexture(n = 512, waves = 130): DataTexture {
  let s = 20260728;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const sx = new Float32Array(n * n);
  const sz = new Float32Array(n * n);
  const h = new Float32Array(n * n);
  const TAU = Math.PI * 2;
  for (let w = 0; w < waves; w++) {
    // whole numbers of crests per tile, 2..46, biased towards the wind direction
    const k = 2 * (23 ** ((w + rnd()) / waves));
    const a = (rnd() + rnd() + rnd() - 1.5) * (1.3 + 1.5 * Math.min(1, k / 18)); // short waves run in all directions
    const kx = Math.max(1, Math.round(k * Math.cos(a)));
    const kz = Math.round(k * Math.sin(a));
    const kk = Math.hypot(kx, kz);
    const amp = kk ** -1.12; // slope spectrum falls gently, so small ripples stay visible
    const ph = rnd() * TAU;
    // rows and columns separate, which keeps this to a few million additions
    const cx = Array.from({ length: n }, (_, i) => Math.cos((TAU * kx * i) / n + ph));
    const ex = Array.from({ length: n }, (_, i) => Math.sin((TAU * kx * i) / n + ph));
    for (let y = 0; y < n; y++) {
      const cy = Math.cos((TAU * kz * y) / n);
      const sy = Math.sin((TAU * kz * y) / n);
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const c = cx[x] * cy - ex[x] * sy;
        const q = ex[x] * cy + cx[x] * sy;
        h[i] += amp * c;
        sx[i] -= amp * kx * q;
        sz[i] -= amp * kz * q;
      }
    }
  }
  // steepen crests a little, normalise to unit rms slope 0.2
  let e = 0;
  for (let i = 0; i < sx.length; i++) e += sx[i] * sx[i] + sz[i] * sz[i];
  const g = 0.2 / Math.sqrt(e / sx.length);
  let hm = 0;
  for (const v of h) hm = Math.max(hm, Math.abs(v));
  const px = new Uint8Array(n * n * 4);
  const R = 0.6;
  const b = (v: number) => Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
  for (let i = 0; i < sx.length; i++) {
    const c = 1 + 0.35 * (h[i] / hm);
    const u = Math.max(-R, Math.min(R, sx[i] * g * c));
    const v = Math.max(-R, Math.min(R, sz[i] * g * c));
    px[i * 4] = b(u / R);
    px[i * 4 + 1] = b(v / R);
    px[i * 4 + 2] = Math.min(255, Math.round(((u * u + v * v) / (R * R)) * 255));
    px[i * 4 + 3] = b(h[i] / hm);
  }
  const t = new DataTexture(px, n, n, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  void FloatType;
  return t;
}
