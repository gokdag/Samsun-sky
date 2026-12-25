import { BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, UnsignedByteType } from 'three';

/**
 * Procedural trees typical of the province: oak, beech and hornbeam forms, hazelnut bushes, Scots/Turkish pine,
 * fir, and Lombardy poplars. Model space: y 0..1 spans the height, xz 0..1 spans the crown radius,
 * so measured height and crown width scale each instance.
 *
 * Vertex aux: x = ambient occlusion, y = 1 for leaves / 0 for bark, z = sway weight, w = leaf atlas cell
 */
export const VARIANTS = 7;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type V3 = [number, number, number];
const norm = (v: V3): V3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  aux: number[] = [];
  idx: number[] = [];

  /** Card centred at c, spanned by half vectors a and b. n is the shading normal. */
  card(c: V3, a: V3, b: V3, n: V3, ao: number, cell: number, sway: number, bend = 0): void {
    const i = this.pos.length / 3;
    const cu = (cell & 1) * 0.5;
    const cv = (cell >> 1) * 0.5;
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.pos.push(c[0] + a[0] * s + b[0] * t, c[1] + a[1] * s + b[1] * t - bend * t * t * 0.5 * (t > 0 ? 1 : 0), c[2] + a[2] * s + b[2] * t);
      const e = norm([n[0] + (a[0] * s + b[0] * t) * 0.8, n[1] + (a[1] * s + b[1] * t) * 0.8, n[2] + (a[2] * s + b[2] * t) * 0.8]);
      this.nor.push(...e);
      this.uv.push(cu + (s * 0.485 + 0.5) * 0.5, cv + (t * 0.485 + 0.5) * 0.5);
      this.aux.push(ao, 1, sway, cell);
    }
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** Tapered limb. rx scales xz because model space is anisotropic. */
  limb(p: V3, q: V3, r0: number, r1: number, sides: number, ry: number, sway: number): void {
    const d = norm([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
    const u = norm(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const v = cross(d, u);
    const i0 = this.pos.length / 3;
    for (let k = 0; k <= 1; k++)
      for (let s = 0; s < sides; s++) {
        const t = (s / sides) * Math.PI * 2;
        const n: V3 = [u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)];
        const r = k ? r1 : r0;
        const c = k ? q : p;
        this.pos.push(c[0] + n[0] * r, c[1] + n[1] * r * ry, c[2] + n[2] * r);
        this.nor.push(...n);
        this.uv.push(s / sides, k);
        this.aux.push(0.55, 0, sway * k, 0);
      }
    for (let s = 0; s < sides; s++) {
      const a = i0 + s;
      const b = i0 + ((s + 1) % sides);
      this.idx.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aux', new BufferAttribute(new Float32Array(this.aux), 4));
    g.setIndex(this.idx);
    return g;
  }
}

interface Form {
  /** crown base, widest point and shape of the envelope, all as a fraction of the height */
  base: number;
  wide: number;
  round: number;
  cell: number;
  lobes: number;
  aspect: number; // typical height / crown radius
}
const FORMS: Record<number, Form> = {
  0: { base: 0.24, wide: 0.6, round: 0.62, cell: 0, lobes: 9, aspect: 3.4 },
  1: { base: 0.3, wide: 0.62, round: 0.52, cell: 1, lobes: 7, aspect: 4.4 },
  2: { base: 0.18, wide: 0.55, round: 0.72, cell: 0, lobes: 11, aspect: 3.0 },
  3: { base: 0.02, wide: 0.55, round: 0.7, cell: 1, lobes: 8, aspect: 2.2 },
  6: { base: 0.08, wide: 0.4, round: 0.85, cell: 3, lobes: 9, aspect: 9.5 },
};

/** detail 0: coarse (mid distance), 1: near, 2: impostor source */
export function treeGeometry(variant: number, detail: 0 | 1 | 2): BufferGeometry {
  return variant === 4 || variant === 5 ? conifer(variant, detail) : broadleaf(variant, detail);
}

function broadleaf(variant: number, detail: number): BufferGeometry {
  const f = FORMS[variant];
  const R = rng(1000 + variant * 77);
  const b = new Builder();
  const cards = [380, 640, 900][detail];
  const size = [0.148, 0.12, 0.112][detail] * (variant === 6 ? 1.35 : 1);
  const inv = 1 / f.aspect; // y extent of a unit of crown radius
  const tall = variant === 6 ? 3.4 : 1; // poplar boughs run upwards
  const envelope = (y: number) => {
    const t = y < f.wide ? (f.wide - y) / (f.wide - f.base) : (y - f.wide) / (1 - f.wide);
    return Math.max(0, 1 - Math.abs(t) ** (y < f.wide ? 2.6 : 2.1)) ** f.round;
  };
  // Boughs: the crown is a union of leafy lobes, which gives the cauliflower relief seen from the air.
  const lobes: { c: V3; r: number }[] = [];
  for (let i = 0; i < f.lobes; i++) {
    const y = f.base + (1 - f.base) * (0.16 + 0.7 * ((i + 0.5) / f.lobes));
    const a = i * 2.399963 + R() * 0.7;
    const e = envelope(y);
    const d = e * (0.42 + R() * 0.2) * (y > 0.8 ? 0.5 : 1);
    lobes.push({ c: [Math.cos(a) * d, y, Math.sin(a) * d], r: (0.4 + 0.2 * R() + (y > 0.8 ? 0.06 : 0)) * (variant === 6 ? 1.35 : 1) });
  }
  if (variant !== 3) {
    b.limb([0, -0.03, 0], [0.02, f.base + 0.12, 0.01], 0.075, 0.05, detail ? 7 : 4, 1, 0.1);
    b.limb([0.02, f.base + 0.12, 0.01], [0, 0.82, 0], 0.05, 0.012, detail ? 5 : 3, 1, 0.5);
    if (detail) for (const l of lobes.slice(0, 7)) b.limb([0.01, Math.max(f.base * 0.9, l.c[1] - 0.2), 0], [l.c[0] * 0.9, l.c[1], l.c[2] * 0.9], 0.032, 0.008, 4, inv, 0.6);
  } else for (let i = 0; i < (detail ? 6 : 3); i++) b.limb([0, -0.03, 0], [Math.cos(i * 1.7) * 0.4, 0.6, Math.sin(i * 1.7) * 0.4], 0.03, 0.01, 3, inv, 0.5);
  for (let i = 0; i < cards; i++) {
    const l = lobes[i % lobes.length];
    const z = 1 - 2 * R();
    const a = R() * Math.PI * 2;
    const s = Math.sqrt(1 - z * z);
    const dir: V3 = [Math.cos(a) * s, z * 0.9 + 0.18, Math.sin(a) * s];
    const rr = l.r * (0.56 + 0.46 * Math.sqrt(R()) + (R() < 0.14 ? 0.2 * R() : 0)); // a few shoots stand proud
    const p: V3 = [l.c[0] + dir[0] * rr, l.c[1] + dir[1] * rr * inv * tall, l.c[2] + dir[2] * rr];
    const e = envelope(Math.min(0.99, Math.max(f.base + 0.01, p[1])));
    const rad = Math.hypot(p[0], p[2]);
    // The outline stays loose: leaves stop at different depths instead of lying on one smooth surface.
    const stop = e * (0.8 + 0.24 * R());
    if (rad > stop) {
      p[0] *= stop / rad;
      p[2] *= stop / rad;
    }
    p[1] = Math.min(0.9 + 0.085 * R(), Math.max(f.base * 0.9, p[1]));
    // shading normal: away from the lobe centre and from the crown axis, in metric proportions
    const n = norm([dir[0] * 0.75 + p[0] * 0.6, dir[1] * 0.75 + (p[1] - f.wide) * 1.5 + 0.22, dir[2] * 0.75 + p[2] * 0.6]);
    const face = norm([n[0] * 0.4 + (R() - 0.5) * 2, n[1] * 0.4 + (R() - 0.5) * 2, n[2] * 0.4 + (R() - 0.5) * 2]);
    const t = norm(cross(face, [R() - 0.5, R() * 0.4 + 0.2, R() - 0.5]));
    const w = cross(face, t);
    const k = size * (0.8 + R() * 0.5);
    const depth = Math.min(1, rad / Math.max(0.2, e));
    const ao = 0.3 + 0.45 * depth + 0.3 * Math.max(0, (p[1] - f.base) / (1 - f.base)) - (dir[1] < -0.2 ? 0.16 : 0);
    b.card(p, [t[0] * k, t[1] * k * inv * Math.min(2, tall), t[2] * k], [w[0] * k, w[1] * k * inv * Math.min(2, tall), w[2] * k], n, Math.min(1, Math.max(0.22, ao)), f.cell, 0.4 + 0.6 * p[1]);
  }
  return b.build();
}

function conifer(variant: number, detail: number): BufferGeometry {
  const fir = variant === 4;
  const R = rng(4200 + variant * 31);
  const b = new Builder();
  const whorls = [11, 18, 26][detail];
  const per = [5, 9, 11][detail];
  const inv = 1 / (fir ? 5.2 : 4.4);
  const base = fir ? 0.1 : 0.32;
  b.limb([0, -0.03, 0], [0, 0.55, 0], 0.07, 0.04, detail ? 6 : 4, 1, 0.1);
  b.limb([0, 0.55, 0], [0, 0.97, 0], 0.04, 0.006, detail ? 5 : 3, 1, 0.4);
  for (let w = 0; w < whorls; w++) {
    const t = (w + 0.35) / whorls;
    const y = base + (0.965 - base) * t;
    const len = (fir ? 1.02 * (1 - t) ** 0.82 + 0.05 : Math.sin((0.24 + 0.7 * t) * Math.PI) ** 0.62 * (1 - 0.45 * t ** 5)) * (0.86 + 0.28 * R());
    const n = Math.max(3, Math.round(per * (1 - t * 0.45)));
    const off = R() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = off + (i / n) * Math.PI * 2 + (R() - 0.5) * 0.5;
      const L = Math.min(1, len) * (0.8 + 0.3 * R());
      const droop = fir ? 0.2 - 0.38 * (1 - t) : 0.32;
      const d: V3 = [Math.cos(a), 0, Math.sin(a)];
      const c: V3 = [d[0] * L * 0.52, y + droop * L * 0.5 * inv + (R() - 0.5) * 0.02, d[2] * L * 0.52];
      const half = L * 0.55;
      // the coarse form has no upright sprays: its few plates stand on edge by turns, or the tree would be a pagoda seen from the side
      const roll = detail ? (R() - 0.5) * 0.9 : (i % 2 ? 1 : -1) * (0.6 + 0.4 * R());
      const width = half * (fir ? 0.62 : 0.78) + 0.05;
      const across: V3 = [-d[2] * width * Math.cos(roll), Math.sin(roll) * width * inv, d[0] * width * Math.cos(roll)];
      const ao = 0.34 + 0.34 * t + 0.24 * Math.min(1, L);
      b.card(c, across, [d[0] * half, droop * half * inv, d[2] * half], norm([d[0] * 0.75, 0.55 + t * 0.35, d[2] * 0.75]), ao, 2, 0.3 + 0.5 * t, 0.03);
      if (detail && i % 2 === 0) b.card([c[0] * 0.8, c[1] - 0.012, c[2] * 0.8], [-d[2] * 0.02, width * inv * 1.1, d[0] * 0.02], [d[0] * half * 0.9, droop * half * inv, d[2] * half * 0.9], norm([d[0], 0.35, d[2]]), ao * 0.85, 2, 0.3 + 0.5 * t);
    }
  }
  // the leader: upright sprays that close the gap above the last whorl
  const [mid, half, wide] = fir ? [0.9, 0.1, 0.13] : [0.93, 0.07, 0.2];
  for (const [x, z] of [[1, 0], [0, 1], [0.7, -0.7]]) b.card([0, mid, 0], [x * wide, 0, z * wide], [0, half, 0], [0.4 * z, 0.7, 0.4 * x], 0.9, 2, 1);
  return b.build();
}

/**
 * 2 x 2 atlas of leafy twigs, drawn once at start-up. R = brightness (0.5 = mean of the crown), G and B = direction a
 * leaf faces within the plane of its card, A = coverage.
 */
export function leafTexture(size = 1024): DataTexture {
  const c = new OffscreenCanvas(size, size);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const R = rng(99);
  const h = size / 2;
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const tone = (v: number, nx: number, ny: number) => `rgb(${byte(v * 0.5)},${byte(nx * 0.5 + 0.5)},${byte(ny * 0.5 + 0.5)})`;
  const cell = (cx: number, cy: number, draw: () => void) => {
    g.save();
    g.beginPath();
    g.rect(cx, cy, h, h);
    g.clip();
    draw();
    g.restore();
  };
  const leaf = (x: number, y: number, a: number, l: number, w: number, col: string) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(l * 0.25, -w, l * 0.75, -w * 0.9, l, 0);
    g.bezierCurveTo(l * 0.75, w * 0.9, l * 0.25, w, 0, 0);
    g.fill();
    g.restore();
  };
  // Leaves sit in small rounded clusters with air between them. Seen from afar, when single leaves blur, a card
  // still falls apart into clumps with a lit and a shaded side instead of turning into one giant leaf.
  const twig = (cx: number, cy: number, clusters: number, per: number, l: number, w: number, reach: number) =>
    cell(cx, cy, () => {
      const m = h / 2;
      const at: { x: number; y: number; k: number; r: number }[] = [];
      for (let i = 0; i < clusters; i++) {
        let best = { x: 0, y: 0 };
        let gap = -1;
        for (let n = 0; n < 14; n++) {
          const a = R() * 6.283;
          const r = Math.sqrt(R()) * reach;
          const p = { x: Math.cos(a) * r, y: Math.sin(a) * r };
          const d = at.reduce((q, o) => Math.min(q, Math.hypot(o.x - p.x, o.y - p.y)), 9);
          if (d > gap) [best, gap] = [p, d];
        }
        at.push({ ...best, k: (i * 0.618034) % 1, r: (0.98 - reach) * (0.62 + 0.38 * R()) });
      }
      at.sort((p, q) => p.k - q.k);
      g.strokeStyle = tone(0.45, 0, 0);
      g.lineWidth = h * 0.005;
      for (const o of at) {
        g.beginPath();
        g.moveTo(cx + m + o.x * m * 0.15, cy + m + o.y * m * 0.15);
        g.quadraticCurveTo(cx + m + (o.x * 0.6 + (R() - 0.5) * 0.2) * m, cy + m + (o.y * 0.6 + (R() - 0.5) * 0.2) * m, cx + m + o.x * m, cy + m + o.y * m);
        g.stroke();
      }
      for (const o of at)
        for (let j = 0; j < per; j++) {
          // outer leaves first, so that the lit middle of a cluster lies on top
          const t = Math.sqrt(1 - (j + 0.5) / per);
          const a = j * 2.399963 + R() * 0.6;
          const v = (0.66 + 0.5 * o.k) * (0.76 + 0.4 * (1 - t)) + (R() - 0.5) * 0.3;
          const len = l * h * (0.7 + 0.6 * R());
          const d = Math.max(0, o.r * t * m - len * 0.55);
          const nx = Math.cos(a) * t * 0.85 + (R() - 0.5) * 0.5;
          const ny = Math.sin(a) * t * 0.85 + (R() - 0.5) * 0.5;
          leaf(cx + m + o.x * m + Math.cos(a) * d, cy + m + o.y * m + Math.sin(a) * d, a + (R() - 0.5) * 1.5, len, w * h * (0.8 + 0.4 * R()), tone(v, nx, ny));
        }
    });
  twig(0, 0, 21, 44, 0.044, 0.0135, 0.78);
  twig(h, 0, 17, 40, 0.052, 0.0175, 0.76);
  twig(h, h, 24, 40, 0.038, 0.0135, 0.8);
  // conifer spray: needles along a branching axis, pointing outward (+v)
  const spray = (x: number, y: number, a: number, len: number, depth: number) => {
    const n = Math.round(len / (h * 0.0085));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const px = x + Math.cos(a) * len * t;
      const py = y + Math.sin(a) * len * t;
      if (depth < 2 && i % 7 === 3 && t < 0.92) for (const s of [-1, 1]) spray(px, py, a + s * (0.75 + R() * 0.25), len * (0.52 - 0.34 * t) * (depth ? 0.6 : 1), depth + 1);
      for (const s of [-1, 1]) {
        const b2 = a + s * (0.62 + R() * 0.4);
        const L = h * (0.04 + 0.022 * R());
        g.strokeStyle = tone(0.66 + 0.66 * R(), -Math.sin(a) * s * 0.55, Math.cos(a) * s * 0.55);
        g.lineWidth = h * 0.0062;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(b2) * L, py + Math.sin(b2) * L);
        g.stroke();
      }
    }
    g.strokeStyle = tone(0.5, 0, 0);
    g.lineWidth = h * 0.007;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    g.stroke();
  };
  cell(0, h, () => spray(h / 2, h + h * 0.02, Math.PI / 2, h * 0.93, 0));
  // Every cell keeps the same mean brightness, because the satellite decides how bright a crown is. Transparent
  // texels take neutral values, so filtering never pulls in a dark fringe.
  const px = new Uint8Array(g.getImageData(0, 0, size, size).data.buffer);
  for (let q = 0; q < 4; q++) {
    let sum = 0;
    let n = 0;
    const each = (f: (i: number) => void) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) f(((y + (q >> 1) * h) * size + x + (q & 1) * h) * 4);
    };
    each((i) => {
      if (px[i + 3] < 128) return;
      sum += px[i];
      n++;
    });
    each((i) => {
      if (px[i + 3] < 24) px.set([128, 128, 128, 0], i);
      else px[i] = Math.min(255, (px[i] * 128 * n) / sum);
    });
  }
  const t = new DataTexture(px, size, size, RGBAFormat, UnsignedByteType);
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
