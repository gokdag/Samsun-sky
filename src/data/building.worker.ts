/// <reference lib="webworker" />
/**
 * Meshes one L8 tile of building records (pipeline/buildings.py).
 *
 * record: f32 x, z (tile metres) | i16 ground*10 | u16 height*10 | u8 corners, roof, foundation*10, seed, r, g, b, tagged | corners * i16[2] / 40 m
 */
export interface BuildingRequest {
  id: number;
  url: string;
}
export interface BuildingResult {
  id: number;
  ok: boolean;
  error?: string;
  position?: Float32Array;
  /** nx, ny, nz (x127), surface kind */
  normal?: Int8Array;
  /** 5 cm units */
  uv?: Uint16Array;
  color?: Uint8Array;
  index?: Uint32Array;
  /** Index count that covers the n largest buildings, for n = 1/8 .. 8/8 of the tile. */
  steps?: number[];
  count?: number;
  min?: number;
  max?: number;
  /** Simplified solids for collision: x, z, half extents along u, axis u (xz), half extent v, base, top. */
  boxes?: Float32Array;
}

export const KIND = { WALL: 0, FLAT: 1, TILE: 2, PLASTER: 3, METAL: 4, TOWER: -1 } as const;

function earclip(p: number[][]): number[] {
  const n = p.length;
  const idx = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const area = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 4000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length];
      const b = idx[i];
      const c = idx[(i + 1) % idx.length];
      if (area(p[a], p[b], p[c]) >= -1e-9) continue; // clockwise in x/z = counter-clockwise from above
      let inside = false;
      for (const k of idx) {
        if (k === a || k === b || k === c) continue;
        if (area(p[a], p[b], p[k]) <= 0 && area(p[b], p[c], p[k]) <= 0 && area(p[c], p[a], p[k]) <= 0) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push(a, b, c);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

export function meshBuildings(buf: ArrayBuffer): Omit<BuildingResult, 'id' | 'ok'> {
  const v = new DataView(buf);
  const count = v.getUint32(0, true);
  const F: number[] = [];
  const meta: number[] = []; // nx, ny, nz, kind, u, v, r, g, b, seed
  const index: number[] = [];
  const steps: number[] = [];
  const boxes = new Float32Array(count * 9);
  let o = 4;
  let min = Infinity;
  let max = -Infinity;
  let nv = 0;
  const vert = (x: number, y: number, z: number, nx: number, ny: number, nz: number, kind: number, u: number, w: number, c: number[], seed: number) => {
    F.push(x, y, z);
    meta.push(nx * 127, ny * 127, nz * 127, kind, u, w, c[0], c[1], c[2], seed);
    return nv++;
  };
  for (let b = 0; b < count; b++) {
    const cx = v.getFloat32(o, true);
    const cz = v.getFloat32(o + 4, true);
    const ground = v.getInt16(o + 8, true) / 10;
    const height = v.getUint16(o + 10, true) / 10;
    const n = v.getUint8(o + 12);
    const roof = v.getUint8(o + 13);
    const deep = v.getUint8(o + 14) / 10;
    const seed = v.getUint8(o + 15);
    const col = [v.getUint8(o + 16), v.getUint8(o + 17), v.getUint8(o + 18)];
    o += 20;
    const p: number[][] = [];
    for (let i = 0; i < n; i++, o += 4) p.push([cx + v.getInt16(o, true) / 40, cz + v.getInt16(o + 2, true) / 40]);
    const base = ground - deep;
    const top = ground + height;
    min = Math.min(min, base);
    max = Math.max(max, top + 6);

    // principal axes from the longest edge
    let ax = 1;
    let az = 0;
    let best = 0;
    for (let i = 0; i < n; i++) {
      const a = p[i];
      const c = p[(i + 1) % n];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L > best) {
        best = L;
        ax = (c[0] - a[0]) / L;
        az = (c[1] - a[1]) / L;
      }
    }
    let u0 = Infinity;
    let u1 = -Infinity;
    let w0 = Infinity;
    let w1 = -Infinity;
    for (const q of p) {
      const u = q[0] * ax + q[1] * az;
      const w = -q[0] * az + q[1] * ax;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      w0 = Math.min(w0, w);
      w1 = Math.max(w1, w);
    }
    const mu = (u0 + u1) / 2;
    const mw = (w0 + w1) / 2;
    boxes.set([mu * ax - mw * az, mu * az + mw * ax, (u1 - u0) / 2, ax, az, (w1 - w0) / 2, base, top + (roof === 1 ? 2 : 0), roof], b * 9);

    const hip = roof === 1;
    const eaves = hip ? 0.45 : 0;
    // walls; the texture's v runs from the entrance level, u along the wall
    const wall = height > 45 ? KIND.TOWER : KIND.WALL;
    for (let i = 0; i < n; i++) {
      const a = p[i];
      const c = p[(i + 1) % n];
      const dx = c[0] - a[0];
      const dz = c[1] - a[1];
      const L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      // outline is counter-clockwise seen from above (x east, z south), so the outward normal is (-dz, dx) turned out
      const nx = -dz / L;
      const nz = dx / L;
      const k0 = vert(a[0], base, a[1], nx, 0, nz, wall, 0, 1000 - deep * 20, col, seed);
      const k1 = vert(c[0], base, c[1], nx, 0, nz, wall, L * 20, 1000 - deep * 20, col, seed);
      const k2 = vert(c[0], top, c[1], nx, 0, nz, wall, L * 20, 1000 + height * 20, col, seed);
      const k3 = vert(a[0], top, a[1], nx, 0, nz, wall, 0, 1000 + height * 20, col, seed);
      index.push(k0, k1, k2, k0, k2, k3);
    }
    const at = (u: number, w: number): [number, number] => [u * ax - w * az, u * az + w * ax];
    if (hip) {
      // hipped tile roof over the oriented rectangle, ridge along the long axis
      let [a0, a1, c0, c1] = [u0 - eaves, u1 + eaves, w0 - eaves, w1 + eaves];
      let swap = false;
      if (c1 - c0 > a1 - a0) swap = true;
      const [s0, s1, t0, t1] = swap ? [c0, c1, a0, a1] : [a0, a1, c0, c1];
      const P = (s: number, t: number) => (swap ? at(t, s) : at(s, t));
      const half = (t1 - t0) / 2;
      const rise = Math.min(2.6, half * 0.5);
      const m = (t0 + t1) / 2;
      const inset = Math.min(half, (s1 - s0) / 2 - 0.01);
      const r0 = P(s0 + inset, m);
      const r1 = P(s1 - inset, m);
      const C = [P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1)];
      const face = (q: [number, number, number][], along: number) => {
        const [A, B, D] = q;
        let N = [(B[1] - A[1]) * (D[2] - A[2]) - (B[2] - A[2]) * (D[1] - A[1]), (B[2] - A[2]) * (D[0] - A[0]) - (B[0] - A[0]) * (D[2] - A[2]), (B[0] - A[0]) * (D[1] - A[1]) - (B[1] - A[1]) * (D[0] - A[0])];
        const flip = N[1] < 0;
        const l = Math.hypot(...N) * (flip ? -1 : 1) || 1;
        N = N.map((e) => e / l);
        const ids = q.map((e) => vert(e[0], e[1], e[2], N[0], N[1], N[2], KIND.TILE, (along ? e[2] : e[0]) * 20 + 30000, (along ? e[0] : e[2]) * 20 + 30000, col, seed));
        const tri = (i: number, j: number, k: number) => (flip ? index.push(ids[i], ids[k], ids[j]) : index.push(ids[i], ids[j], ids[k]));
        tri(0, 1, 2);
        if (q.length === 4) tri(0, 2, 3);
      };
      const e = (q: [number, number], y: number): [number, number, number] => [q[0], y, q[1]];
      const y0 = top - 0.05;
      const y1 = top + rise;
      face([e(C[0], y0), e(C[1], y0), e(r1, y1), e(r0, y1)], 0);
      face([e(C[2], y0), e(C[3], y0), e(r0, y1), e(r1, y1)], 0);
      face([e(C[1], y0), e(C[2], y0), e(r1, y1)], 1);
      face([e(C[3], y0), e(C[0], y0), e(r0, y1)], 1);
      max = Math.max(max, y1);
    } else {
      const kind = roof === 2 ? KIND.TILE : (u1 - u0) * (w1 - w0) > 900 ? KIND.METAL : KIND.FLAT;
      const first = nv;
      for (const q of p) vert(q[0], top, q[1], 0, 1, 0, kind, q[0] * 20 + 30000, q[1] * 20 + 30000, col, seed);
      const tri = n === 4 ? [0, 1, 2, 0, 2, 3] : earclip(p);
      for (const t of tri) index.push(first + t);
      // stair house and water tank on apartment roofs
      if (roof === 0 && height > 9 && u1 - u0 > 9 && w1 - w0 > 9 && kind === KIND.FLAT) {
        const s = 1.7 + (seed & 3) * 0.3;
        const [bx, bz] = at(mu + ((seed >> 2) & 3) - 1.5, mw);
        const q = [[-s, -s], [s, -s], [s, s], [-s, s]].map(([i, j]) => [bx + i * ax - j * az, bz + i * az + j * ax]);
        for (let i = 0; i < 4; i++) {
          const a = q[i];
          const c = q[(i + 1) % 4];
          const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
          const nx = (c[1] - a[1]) / L;
          const nz = -(c[0] - a[0]) / L;
          const k0 = vert(a[0], top, a[1], nx, 0, nz, KIND.PLASTER, 0, 0, col, seed);
          const k1 = vert(c[0], top, c[1], nx, 0, nz, KIND.PLASTER, 0, 0, col, seed);
          const k2 = vert(c[0], top + 2.6, c[1], nx, 0, nz, KIND.PLASTER, 0, 0, col, seed);
          const k3 = vert(a[0], top + 2.6, a[1], nx, 0, nz, KIND.PLASTER, 0, 0, col, seed);
          index.push(k0, k2, k1, k0, k3, k2);
        }
        const r = q.map((e) => vert(e[0], top + 2.6, e[1], 0, 1, 0, KIND.PLASTER, 0, 0, col, seed));
        index.push(r[0], r[2], r[1], r[0], r[3], r[2]);
      }
    }
    if (roof === 3) {
      // generic mosque silhouette at the mapped position: central dome and one minaret
      const [dx, dz] = at(mu, mw);
      const R = Math.min(u1 - u0, w1 - w0) * 0.36;
      const ring = 12;
      const levels = 4;
      const ids: number[][] = [];
      for (let j = 0; j <= levels; j++) {
        const t = (j / levels) * Math.PI * 0.5;
        ids.push(
          Array.from({ length: ring }, (_, i) => {
            const a = (i / ring) * Math.PI * 2;
            const n0 = Math.cos(a) * Math.cos(t);
            const n2 = Math.sin(a) * Math.cos(t);
            return vert(dx + n0 * R, top + Math.sin(t) * R * 0.95, dz + n2 * R, n0, Math.sin(t), n2, KIND.METAL, 0, 0, [150, 158, 165], 255);
          }),
        );
      }
      for (let j = 0; j < levels; j++) for (let i = 0; i < ring; i++) {
        const i2 = (i + 1) % ring;
        index.push(ids[j][i], ids[j + 1][i], ids[j][i2], ids[j][i2], ids[j + 1][i], ids[j + 1][i2]);
      }
      const [mx, mz] = at(u1 + 1.2, w1 + 1.2);
      const H = Math.max(18, height * 2.6 + 8);
      const prof: [number, number][] = [[1.25, base - ground], [1.25, 5], [0.95, 6], [0.9, H * 0.7], [1.5, H * 0.72], [1.5, H * 0.75], [0.8, H * 0.76], [0.75, H * 0.88], [0.95, H * 0.885], [0.02, H * 1.04]];
      let prev: number[] | null = null;
      for (let j = 0; j < prof.length; j++) {
        const [r, y] = prof[j];
        const cap = j >= 8;
        const cur: number[] = Array.from({ length: 8 }, (_, i) => {
          const a = (i / 8) * Math.PI * 2;
          return vert(mx + Math.cos(a) * r, ground + y, mz + Math.sin(a) * r, Math.cos(a), 0.1, Math.sin(a), cap ? KIND.METAL : KIND.PLASTER, 0, 0, cap ? [120, 130, 138] : [235, 232, 224], 200);
        });
        if (prev) for (let i = 0; i < 8; i++) {
          const i2 = (i + 1) % 8;
          index.push(prev[i], cur[i], prev[i2], prev[i2], cur[i], cur[i2]);
        }
        prev = cur;
      }
      max = Math.max(max, ground + H * 1.05);
    }
    while (steps.length < Math.floor(((b + 1) * 8) / count)) steps.push(index.length);
  }
  while (steps.length < 8) steps.push(index.length);
  const position = new Float32Array(F);
  const normal = new Int8Array(nv * 4);
  const uv = new Uint16Array(nv * 2);
  const color = new Uint8Array(nv * 4);
  for (let i = 0; i < nv; i++) {
    const m = i * 10;
    for (let k = 0; k < 4; k++) normal[i * 4 + k] = meta[m + k];
    for (let k = 0; k < 2; k++) uv[i * 2 + k] = Math.max(0, Math.min(65535, meta[m + 4 + k]));
    for (let k = 0; k < 4; k++) color[i * 4 + k] = meta[m + 6 + k];
  }
  return { position, normal, uv, color, index: new Uint32Array(index), steps, count, min, max, boxes };
}

if (typeof self !== 'undefined' && 'postMessage' in self && typeof (globalThis as { document?: unknown }).document === 'undefined') {
  self.onmessage = async (e: MessageEvent<BuildingRequest>) => {
    const post = (self as unknown as DedicatedWorkerGlobalScope).postMessage.bind(self);
    try {
      const res = await fetch(e.data.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
      const r = meshBuildings(raw);
      post({ id: e.data.id, ok: true, ...r } satisfies BuildingResult, [r.position!, r.normal!, r.uv!, r.color!, r.index!, r.boxes!].map((a) => a.buffer as ArrayBuffer));
    } catch (err) {
      post({ id: e.data.id, ok: false, error: String(err) } satisfies BuildingResult);
    }
  };
}
