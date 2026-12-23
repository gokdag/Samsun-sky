/**
 * Yelkovan's shape, modelled in metres from distance functions and strips: no third-party models.
 * Origin: the seat on the broom. -z is forward, +y up. Runs in a worker, so it must not import three.js.
 *
 * The design follows the yelkouan shearwater: dark slate above, cream below, long narrow wings, a hood drawn
 * like the bird's head with its hooked bill as a visor. A coral scarf, and a broom of delta reed.
 */
import { capsule, smin, surfaceNets } from '../gfx/surfaceNets.ts';

export type V3 = readonly [number, number, number];

/** Surfaces, told apart by the shader. */
export const STUFF = { reed: 0, leather: 1, slate: 2, cream: 3, coral: 4, skin: 5, copper: 6, bead: 7, plume: 8, hood: 9 } as const;
/** Moving parts. */
export const BONE = { body: 0, chest: 1, head: 2, upper: 3, fore: 4 } as const;
/** Joints in the pose the model is built in. */
export const JOINT = {
  waist: [0, 0.3, 0.02], neck: [0, 0.63, -0.25], shoulder: [0.185, 0.565, -0.2], elbow: [0.268, 0.33, -0.39], hand: [0.03, 0.088, -0.62],
} as const satisfies Record<string, V3>;
/** Half the span of the cape. */
export const SPAN = 2.5;

export interface Shape {
  position: Float32Array;
  normal: Float32Array;
  /** surface, ambient occlusion, and two coordinates for patterns */
  aux: Float32Array;
  /** bone a, bone b, share of b */
  skin: Float32Array;
  index: Uint32Array;
}

type Field = (x: number, y: number, z: number) => number;
type Skin = (x: number, y: number, z: number) => [number, number, number];

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const ball = (x: number, y: number, z: number, c: V3, r: V3): number => {
  const [a, b, d] = [(x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]];
  const k = Math.hypot(a, b, d);
  return (k * (k - 1)) / Math.max(1e-6, Math.hypot(a / r[0], b / r[1], d / r[2]));
};
const flip = (v: V3): V3 => [-v[0], v[1], v[2]];
const { shoulder, elbow, hand } = JOINT;
const LEFT_HAND: V3 = [-0.032, 0.094, -0.75];
const LEFT_ELBOW: V3 = [-0.262, 0.335, -0.46];

// --- the body ------------------------------------------------------------------------------------------------------

const legs: Field = (x, y, z) => {
  const s = Math.abs(x);
  let d = smin(capsule(s, y, z, [0.075, 0.13, 0.12], [0.172, -0.125, -0.2], 0.088, 0.062), capsule(s, y, z, [0.172, -0.125, -0.2], [0.122, -0.285, 0.16], 0.06, 0.043), 0.03);
  d = smin(d, ball(x, y, z, [0, 0.15, 0.1], [0.15, 0.1, 0.13]), 0.05);
  return d + 0.004 * Math.sin(s * 60 + z * 48 + y * 30) * ease(0.25, -0.1, y);
};
const boots: Field = (x, y, z) => {
  const s = Math.abs(x);
  let d = smin(capsule(s, y, z, [0.132, -0.262, 0.09], [0.12, -0.305, 0.215], 0.056, 0.05), capsule(s, y, z, [0.12, -0.305, 0.215], [0.112, -0.352, 0.4], 0.05, 0.034), 0.03);
  d = smin(d, capsule(s, y, z, [0.139, -0.24, 0.045], [0.136, -0.249, 0.066], 0.066, 0.064), 0.008); // turned-down cuff
  return d;
};
const tunic: Field = (x, y, z) => {
  const s = Math.abs(x);
  let d = capsule(x, y, z, [0, 0.2, 0.09], [0, 0.47, -0.11], 0.128, 0.142);
  d = smin(d, ball(x, y, z, [0, 0.48, -0.13], [0.185, 0.15, 0.15]), 0.05);
  d = smin(d, capsule(s, y, z, [0, 0.555, -0.17], [0.165, 0.56, -0.2], 0.085, 0.074), 0.05);
  // the hem over the hips
  d = smin(d, ball(x, y, z, [0, 0.185, 0.115], [0.163, 0.062, 0.15]) + 0.004 * Math.sin(Math.atan2(x, z - 0.11) * 11), 0.03);
  return d + 0.0035 * Math.sin(y * 74 + z * 40 + 2 * Math.sin(x * 22)) * ease(0.6, 0.3, y);
};
const leftArm: Field = (x, y, z) => {
  const s = flip(shoulder);
  const d = smin(capsule(x, y, z, s, LEFT_ELBOW, 0.07, 0.054), capsule(x, y, z, LEFT_ELBOW, [-0.075, 0.137, -0.69], 0.053, 0.036), 0.03);
  return d + 0.004 * Math.sin((x - y * 1.4 + z) * 62);
};
const rightArm: Field = (x, y, z) => {
  const d = smin(capsule(x, y, z, shoulder, elbow, 0.07, 0.054), capsule(x, y, z, elbow, [0.078, 0.137, -0.566], 0.053, 0.036), 0.03);
  return d + 0.004 * Math.sin((x + y * 1.4 - z) * 62);
};
const glove = (h: V3, e: V3, sign: number): Field => {
  // a flat mitten with a thumb, and a gauntlet that swallows the sleeve
  const f = [h[0] - e[0], h[1] - e[1], h[2] - e[2]];
  const l = Math.hypot(...f);
  const [a, b, c] = f.map((v) => v / l);
  const at = (k: number, side = 0, up = 0): V3 => [h[0] + a * k + c * side * -sign, h[1] + b * k + up, h[2] + c * k + a * side * sign];
  const [w0, w1, p0, p1, t0, t1] = [at(-0.135), at(-0.06), at(-0.035), at(0.052), at(-0.03, 0.03), at(0.024, 0.058)];
  return (x, y, z) => {
    let d = capsule(x, y, z, w0, w1, 0.062, 0.043);
    for (const s of [-0.017, 0, 0.017]) d = smin(d, capsule(x, y, z, at(-0.04, s), at(0.05 - Math.abs(s) * 0.5, s * 1.25), 0.023, 0.016), 0.012);
    d = smin(d, capsule(x, y, z, p0, p1, 0.022, 0.014), 0.012);
    return smin(d, capsule(x, y, z, t0, t1, 0.015, 0.0115), 0.012);
  };
};
const rightGlove = glove(hand, elbow, 1);
const leftGlove = glove(LEFT_HAND, LEFT_ELBOW, -1);

const HEAD: V3 = [0, 0.785, -0.335];
const face: Field = (x, y, z) => {
  let d = ball(x, y, z, [0, 0.782, -0.36], [0.079, 0.1, 0.082]);
  d = smin(d, capsule(x, y, z, [0, 0.795, -0.438], [0, 0.768, -0.456], 0.011, 0.016), 0.02);
  const s = Math.abs(x);
  return smin(d, -ball(s, y, z, [0.034, 0.8, -0.449], [0.02, 0.014, 0.018]), 0.0001) < d ? Math.max(d, -ball(s, y, z, [0.034, 0.8, -0.452], [0.021, 0.013, 0.016])) : d;
};
const eyes: Field = (x, y, z) => ball(Math.abs(x), y, z, [0.034, 0.8, -0.432], [0.0135, 0.0125, 0.0125]);
const hood: Field = (x, y, z) => {
  let d = ball(x, y, z, [HEAD[0], HEAD[1] + 0.022, HEAD[2] + 0.018], [0.122, 0.136, 0.142]);
  // cowl down to the shoulders
  d = smin(d, capsule(x, y, z, [0, 0.72, -0.28], [0, 0.6, -0.19], 0.108, 0.128), 0.06);
  // brow that carries the bill
  d = smin(d, capsule(x, y, z, [0, 0.868, -0.4], [0, 0.868, -0.46], 0.054, 0.032), 0.045);
  // the opening for the face
  const cut = smin(ball(x, y, z, [0, 0.765, -0.5], [0.083, 0.083, 0.17]), ball(x, y, z, [0, 0.72, -0.47], [0.07, 0.07, 0.1]), 0.03);
  d = -smin(-d, cut, 0.012);
  // rolled seam from the crown to the nape
  return d - 0.004 * Math.exp(-((x / 0.008) ** 2)) * ease(-0.42, -0.33, z);
};
const bill: Field = (x, y, z) => {
  const w = 1 + 0.9 * ease(-0.6, -0.46, z);
  let d = capsule(x / w, y, z, [0, 0.868, -0.455], [0, 0.862, -0.592], 0.025, 0.0125);
  d = smin(d, capsule(x, y, z, [0, 0.864, -0.588], [0, 0.836, -0.622], 0.0125, 0.005), 0.01); // the hook
  return smin(d, capsule(Math.abs(x), y, z, [0.011, 0.889, -0.482], [0.008, 0.878, -0.53], 0.0075, 0.006), 0.007); // tube nostrils, like the bird's
};
const beads: Field = (x, y, z) => ball(Math.abs(x), y, z, [0.104, 0.848, -0.372], [0.017, 0.02, 0.02]);
const rings: Field = (x, y, z) => {
  const s = Math.abs(x);
  const [ax, ay, az] = [s - 0.1035, y - 0.848, z + 0.372];
  // a ring lying on the side of the hood
  const out = ax * 0.9 + ay * 0.36 - az * 0.24;
  const r = Math.sqrt(Math.max(0, ax * ax + ay * ay + az * az - out * out));
  return Math.hypot(r - 0.0265, out) - 0.0062;
};
const scarf: Field = (x, y, z) => {
  // wound twice around the neck, lower at the throat than at the nape
  const loop = (cy: number, cz: number, r: number, thick: number) => {
    const [q, w] = [z - cz, y - cy - 0.32 * (z - cz)];
    const a = Math.atan2(x, -q);
    return Math.hypot(Math.hypot(x, q * 0.94) - r - 0.004 * Math.sin(a * 5 + cy * 90), w * 0.86) - thick + 0.0028 * Math.sin(a * 13 + w * 120);
  };
  const d = smin(loop(0.672, -0.262, 0.109, 0.033), loop(0.624, -0.245, 0.124, 0.036), 0.012);
  return smin(d, ball(x, y, z, [0, 0.69, -0.13], [0.05, 0.045, 0.045]), 0.03); // the knot behind the neck
};
const sash: Field = (x, y, z) => {
  // around the waist, square to the spine
  const [dy, dz] = [y - 0.285, z - 0.026];
  const along = dy * 0.8 - dz * 0.6;
  const deep = dy * 0.6 + dz * 0.8;
  return Math.hypot(Math.hypot(x, deep) - 0.13, along * 0.55) - 0.022 + 0.003 * Math.sin(along * 210 + x * 14);
};
const bells: Field = (x, y, z) => {
  let d = 1;
  for (const [bx, by, bz] of [[0.012, 0.062, -1.02], [-0.014, 0.044, -0.985], [0.004, 0.028, -1.03]]) {
    d = Math.min(d, ball(x, y, z, [bx, by, bz], [0.021, 0.021, 0.021]), capsule(x, y, z, [bx, by, bz], [0, 0.115, -1.01], 0.0035));
  }
  return d;
};

const upperShare = (x: number, y: number, z: number, a: V3, b: V3) => {
  const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  return ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz);
};
const trunk: Skin = (_x, y, z) => [BONE.body, BONE.chest, ease(0.18, 0.44, y * 0.8 - (z - 0.02) * 0.6 + 0.05)];
const pieces: { f: Field; lo: V3; hi: V3; cell: number; stuff: number; skin: Skin }[] = [
  { f: legs, lo: [-0.27, -0.35, -0.3], hi: [0.27, 0.27, 0.26], cell: 0.012, stuff: STUFF.slate, skin: () => [0, 0, 0] },
  { f: boots, lo: [-0.23, -0.41, -0.04], hi: [0.23, -0.15, 0.46], cell: 0.0105, stuff: STUFF.leather, skin: () => [0, 0, 0] },
  { f: tunic, lo: [-0.28, 0.08, -0.33], hi: [0.28, 0.68, 0.32], cell: 0.012, stuff: STUFF.cream, skin: trunk },
  { f: sash, lo: [-0.18, 0.12, -0.16], hi: [0.18, 0.44, 0.2], cell: 0.0095, stuff: STUFF.coral, skin: trunk },
  // the left hand stays on the reed while the chest turns
  { f: leftArm, lo: [-0.36, 0.05, -0.78], hi: [-0.03, 0.67, -0.1], cell: 0.0105, stuff: STUFF.cream, skin: (x, y, z) => [BONE.chest, BONE.body, ease(0, 1, upperShare(x, y, z, flip(shoulder), LEFT_HAND))] },
  { f: leftGlove, lo: [-0.24, 0.02, -0.84], hi: [0.05, 0.28, -0.54], cell: 0.0072, stuff: STUFF.leather, skin: () => [0, 0, 0] },
  { f: rightArm, lo: [0.03, 0.05, -0.66], hi: [0.36, 0.67, -0.08], cell: 0.0105, stuff: STUFF.cream, skin: (x, y, z) => {
    const k = upperShare(x, y, z, shoulder, elbow);
    return k < 0.6 ? [BONE.chest, BONE.upper, ease(-0.25, 0.3, k)] : [BONE.upper, BONE.fore, ease(-0.16, 0.2, upperShare(x, y, z, elbow, hand))];
  } },
  { f: rightGlove, lo: [-0.05, 0.0, -0.71], hi: [0.24, 0.27, -0.42], cell: 0.0072, stuff: STUFF.leather, skin: () => [BONE.fore, BONE.fore, 0] },
  { f: face, lo: [-0.1, 0.66, -0.49], hi: [0.1, 0.9, -0.26], cell: 0.0062, stuff: STUFF.skin, skin: () => [BONE.head, BONE.head, 0] },
  { f: eyes, lo: [-0.055, 0.78, -0.455], hi: [0.055, 0.82, -0.41], cell: 0.0042, stuff: STUFF.bead, skin: () => [BONE.head, BONE.head, 0] },
  { f: hood, lo: [-0.17, 0.45, -0.54], hi: [0.17, 0.98, -0.03], cell: 0.0078, stuff: STUFF.hood, skin: (_x, y, z) => [BONE.chest, BONE.head, ease(0.58, 0.74, y - (z + 0.25) * 0.4)] },
  { f: bill, lo: [-0.07, 0.82, -0.64], hi: [0.07, 0.92, -0.42], cell: 0.0052, stuff: STUFF.slate, skin: () => [BONE.head, BONE.head, 0] },
  { f: beads, lo: [-0.13, 0.82, -0.4], hi: [0.13, 0.88, -0.34], cell: 0.005, stuff: STUFF.bead, skin: () => [BONE.head, BONE.head, 0] },
  { f: rings, lo: [-0.14, 0.805, -0.415], hi: [0.14, 0.892, -0.33], cell: 0.0045, stuff: STUFF.cream, skin: () => [BONE.head, BONE.head, 0] },
  { f: scarf, lo: [-0.18, 0.52, -0.44], hi: [0.18, 0.79, -0.06], cell: 0.0075, stuff: STUFF.coral, skin: (_x, y) => [BONE.chest, BONE.head, ease(0.64, 0.74, y)] },
  { f: bells, lo: [-0.05, -0.005, -1.07], hi: [0.05, 0.13, -0.95], cell: 0.0052, stuff: STUFF.copper, skin: () => [0, 0, 0] },
];
const solid = pieces.filter((p) => p.f !== rings && p.f !== beads && p.f !== eyes && p.f !== bells);

/** The arm that greets leaves the body: neither may carry the shade of the other. */
const greets = (f: Field) => f === rightArm || f === rightGlove;
/** How open a point of the surface is to its surroundings, from the distance functions of everything near it. */
function occlusion(own: Field, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  const arm = greets(own);
  let o = 0;
  let w = 0.62;
  for (const d of [0.022, 0.055, 0.11, 0.2]) {
    const [a, b, c] = [x + nx * d, y + ny * d, z + nz * d];
    let near = d;
    for (const p of solid) {
      if (greets(p.f) !== arm) continue;
      if (a < p.lo[0] - d || a > p.hi[0] + d || b < p.lo[1] - d || b > p.hi[1] + d || c < p.lo[2] - d || c > p.hi[2] + d) continue;
      near = Math.min(near, p.f(a, b, c));
    }
    o += (w * (d - Math.max(near, -d * 0.5))) / d;
    w *= 0.62;
  }
  return clamp(1 - o * 0.82, 0.12, 1);
}

// --- the broom -------------------------------------------------------------------------------------------------------

class Builder {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly aux: number[] = [];
  readonly skin: number[] = [];
  readonly index: number[] = [];

  vertex(p: V3, n: V3, aux: readonly [number, number, number, number], skin: readonly [number, number, number] = [0, 0, 0]): number {
    this.position.push(...p);
    this.normal.push(...n);
    this.aux.push(...aux);
    this.skin.push(...skin);
    return this.position.length / 3 - 1;
  }

  /** Round rod along a line of points. */
  rod(line: V3[], radius: (t: number) => number, stuff: number, sides: number, tone: number, ao = 1): void {
    const base = this.position.length / 3;
    const n = line.length;
    for (let i = 0; i < n; i++) {
      const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(n - 1, i + 1)]];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l = Math.hypot(...d);
      const [dx, dy, dz] = d.map((v) => v / l);
      // side = d x up
      const sl = Math.hypot(dz, dx) || 1;
      const [sx, sz] = [-dz / sl, dx / sl];
      const [ux, uy, uz] = [-sz * dy, sz * dx - sx * dz, sx * dy];
      const r = radius(i / (n - 1));
      for (let j = 0; j <= sides; j++) {
        const t = (j / sides) * Math.PI * 2;
        const [c, s] = [Math.cos(t), Math.sin(t)];
        const m: V3 = [sx * c + ux * s, uy * s, sz * c + uz * s];
        this.vertex([line[i][0] + m[0] * r, line[i][1] + m[1] * r, line[i][2] + m[2] * r], m, [stuff, ao, i / (n - 1), tone]);
      }
    }
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < sides; j++) {
        const q = base + i * (sides + 1) + j;
        this.index.push(q, q + sides + 1, q + 1, q + 1, q + sides + 1, q + sides + 2);
      }
  }

  /** Flat blade that tapers to a point. */
  blade(line: V3[], width: number, side: V3, normal: V3, stuff: number, tone: number, ao: number): void {
    const base = this.position.length / 3;
    const n = line.length;
    line.forEach((p, i) => {
      const t = i / (n - 1);
      const w = width * (i === n - 1 ? 0.08 : Math.sin(Math.PI * (0.18 + 0.82 * t)) ** 0.6);
      this.vertex([p[0] - side[0] * w, p[1] - side[1] * w, p[2] - side[2] * w], normal, [stuff, ao, t, tone]);
      this.vertex([p[0] + side[0] * w, p[1] + side[1] * w, p[2] + side[2] * w], normal, [stuff, ao, t, tone]);
    });
    for (let i = 0; i < n - 1; i++) {
      const q = base + i * 2;
      this.index.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
    }
  }

  done(): Shape {
    return { position: new Float32Array(this.position), normal: new Float32Array(this.normal), aux: new Float32Array(this.aux), skin: new Float32Array(this.skin), index: new Uint32Array(this.index) };
  }
}

/** Centre line of the reed bundle. */
const reedY = (z: number) => 0.045 + 0.085 * ease(-0.45, -1.35, z) - 0.03 * ease(0.2, 1, z);

function broom(b: Builder, coarse: boolean): void {
  let seed = 7;
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // five stems with their knots, loosely bound
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4;
    const shift = R() * 0.2;
    const [z0, z1] = [-1.3 + R() * 0.16, 0.72];
    const line = Array.from({ length: 46 }, (_, k): V3 => {
      const z = z0 + ((z1 - z0) * k) / 45;
      const w = a + z * 0.9;
      const r = 0.0135 + 0.004 * Math.sin(z * 5 + i * 2);
      return [Math.cos(w) * r, reedY(z) + Math.sin(w) * r, z];
    });
    b.rod(line, (t) => 0.0088 * (t < 0.02 ? 0.5 : 1) + 0.0022 * Math.exp(-((((((t * 7 + shift) % 1) - 0.5) / 0.035)) ** 2)), STUFF.reed, 7, R(), 0.9);
  }
  const ring = (z: number, r: number, thick: number, stuff: number) =>
    b.rod(Array.from({ length: 21 }, (_, i): V3 => [Math.cos((i / 20) * 6.2832) * r, reedY(z) + Math.sin((i / 20) * 6.2832) * r, z + 0.0005 * i * (i & 1)]), () => thick, stuff, 6, 0.5);
  for (const z of [-1.08, -1.066, -0.36, -0.348]) ring(z, 0.0275, 0.0045, STUFF.copper);
  for (const z of [0.5, 0.515, 0.53, 0.6, 0.615]) ring(z, 0.034 + (z - 0.5) * 0.09, 0.0062, STUFF.coral);
  // the tail: reeds with their feathery plumes
  for (let i = 0; i < 74; i += coarse ? 3 : 1) {
    const a = i * 2.39996;
    const out = Math.sqrt((i + 0.5) / 74);
    const len = 0.74 + 0.34 * R() - 0.16 * out;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const spread = 0.045 + 0.2 * out;
    const at = (t: number): V3 => {
      const q = 0.012 + 0.016 * out + (spread - 0.02) * t ** 1.25;
      return [c * q, reedY(0.5) + s * q * 0.92 - 0.075 * t * t, 0.5 + len * t];
    };
    const ao = 0.4 + 0.6 * out;
    b.rod([0, 0.3, 0.6, 0.85].map(at), (t) => 0.0042 - 0.0024 * t, STUFF.reed, 4, R(), ao);
    const tone = R();
    for (let k = 0; k < 15; k++) {
      const t = 0.42 + 0.56 * (k / 14);
      const o = at(t);
      const w = a + (k * 2.39996 + R());
      const [pc, ps] = [Math.cos(w), Math.sin(w)];
      const l = (0.13 + 0.07 * R()) * (1.15 - 0.6 * Math.abs(t - 0.62));
      const line: V3[] = [0, 0.35, 0.7, 1].map((q) => [o[0] + pc * l * 0.3 * q, o[1] + ps * l * 0.3 * q - l * 0.18 * q * q, o[2] + l * (q * 0.95)]);
      b.blade(line, (0.0062 + 0.004 * R()) * (coarse ? 2.2 : 1), [-ps, pc, 0], [pc * 0.8, ps * 0.8, 0.5], STUFF.plume, tone, ao * (0.75 + 0.25 * t));
    }
  }
}

/** Body, clothes and broom. Coarse: for the distance, about a sixth of the triangles. */
export function figure(coarse = false): Shape {
  const b = new Builder();
  for (const p of pieces) {
    if (coarse && (p.f === bells || p.f === eyes)) continue;
    const m = surfaceNets(p.f, [...p.lo], [...p.hi], p.cell * (coarse ? 2.3 : 1));
    const base = b.position.length / 3;
    for (let i = 0; i < m.position.length; i += 3) {
      const [x, y, z] = [m.position[i], m.position[i + 1], m.position[i + 2]];
      const [nx, ny, nz] = [m.normal[i], m.normal[i + 1], m.normal[i + 2]];
      const ao = p.f === bells || p.f === beads ? 1 : occlusion(p.f, x, y, z, nx, ny, nz);
      // the bird's cap: dark above a line that dips below the eye, cream underneath
      const cap = p.f === hood ? ease(-0.012, 0.012, y - 0.815 - 0.05 * ease(-0.36, -0.5, z) + 0.2 * ease(-0.34, -0.17, z)) : 0;
      b.vertex([x, y, z], [nx, ny, nz], p.f === face ? [p.stuff, ao, x, y] : [p.stuff, ao, cap, x + z], p.skin(x, y, z));
    }
    for (const i of m.index) b.index.push(base + i);
  }
  broom(b, coarse);
  return b.done();
}

/** Flat grids that the vertex shader bends into cloth: position holds the coordinates across (-1..1) and along (0..1). */
export function sheet(across: number, along: number): { position: Float32Array; index: Uint32Array } {
  const position = new Float32Array((across + 1) * (along + 1) * 3);
  const index = new Uint32Array(across * along * 6);
  let k = 0;
  for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) position.set([(i / across) * 2 - 1, j / along, 0], 3 * k++);
  k = 0;
  for (let j = 0; j < along; j++)
    for (let i = 0; i < across; i++) {
      const a = j * (across + 1) + i;
      index.set([a, a + across + 1, a + 1, a + 1, a + across + 1, a + across + 2], k);
      k += 6;
    }
  return { position, index };
}
