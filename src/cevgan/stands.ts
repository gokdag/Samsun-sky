/** Who sits where: seats of the stadium after its plan (pipeline/match/bowl.py), and simple bodies for faces far away. Pure. */
import { random } from '../yelkovan/Yelkovan.ts';

export interface Bowl {
  rows: [number, number];
  rise: [number, number];
  /** Height of the first row of each tier, and of the band between the tiers, above the grass. */
  base: [number, number];
  ribbon: number;
  /** First and last line of each tier, edge of the roof and back wall: x, z of 169 points. */
  low: [number[], number[]];
  high: [number[], number[]];
  roof: number[];
  wall: number[];
}
/** Seats of the real stadium. */
export const SEATS = 33919;
export const BLOCKS = 28;

/** People of one block of one tier. */
export interface Block {
  count: number;
  /** x, y of the step they stand on, z, the way they face (clockwise from north). */
  place: Float32Array;
  /** Shirt, and a number of their own. */
  shirt: Uint8Array;
  /** Hair or headscarf, and how dark the skin is. */
  hair: Uint8Array;
  /** Height, side they are for (0 Poyraz, 128 neither, 255 Lodos), team scarf, trousers. */
  more: Uint8Array;
  /** Man or woman (0, 1), what is on the head (0 nothing, 1 short, 2 full, 3 long hair, 4 headscarf, 5 cap, 6 knitted hat), face, pattern of the clothes. */
  look: Uint8Array;
  /** All seats, taken or not: x, y, z, the way they face. */
  seats: Float32Array;
  /** Colour of the seats. */
  white: boolean;
  centre: [number, number, number];
  radius: number;
}

type Colour = [number, number, number];
const EVERYDAY: Colour[] = [[34, 38, 52], [70, 74, 80], [204, 204, 200], [22, 22, 24], [150, 128, 98], [72, 80, 52], [52, 70, 104], [120, 40, 40], [176, 176, 182], [96, 62, 42], [230, 228, 222], [44, 58, 66], [128, 104, 132], [170, 142, 72]];
const FANS: Colour[][] = [
  [[36, 84, 94], [36, 84, 94], [64, 168, 168], [206, 212, 212]],
  [[182, 94, 40], [182, 94, 40], [212, 196, 166], [70, 36, 60]],
];
const HAIR: Colour[] = [[36, 29, 25], [36, 29, 25], [48, 36, 29], [66, 47, 34], [31, 27, 25], [92, 68, 46], [40, 31, 27], [54, 40, 31], [110, 106, 102], [142, 138, 132]];
const SCARVES: Colour[] = [[196, 188, 176], [70, 84, 110], [150, 86, 96], [40, 42, 48], [120, 136, 118], [176, 150, 110]];

/** Lines 6k to 6k + 1 are the aisle of block k, the rest are seats. */
export function seat(bowl: Bowl, seed = 5): { blocks: Block[]; seats: number; people: number } {
  const tiers = [bowl.low, bowl.high];
  const at = (tier: number, line: number, row: number): [number, number] => {
    const k = (row + 0.45) / bowl.rows[tier];
    const [a, b] = tiers[tier];
    return [a[line * 2] + (b[line * 2] - a[line * 2]) * k, a[line * 2 + 1] + (b[line * 2 + 1] - a[line * 2 + 1]) * k];
  };
  const each = (f: (tier: number, block: number, row: number, line: [number, number][], length: number) => void) => {
    for (let tier = 0; tier < 2; tier++)
      for (let block = 0; block < BLOCKS; block++)
        for (let row = 0; row < bowl.rows[tier]; row++) {
          const line = [1, 2, 3, 4, 5, 6].map((i) => at(tier, block * 6 + i, row));
          let l = 0;
          for (let i = 1; i < 6; i++) l += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
          f(tier, block, row, line, l);
        }
  };
  let all = 0;
  each((_t, _b, _r, _l, l) => (all += l));
  const wide = all / SEATS;
  const rnd = random(seed);
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)];
  const lists: { places: number[][]; seats: number[] }[] = Array.from({ length: 2 * BLOCKS }, () => ({ places: [], seats: [] }));
  let seats = 0;
  let left = 0; // seats that did not fit into the rows before
  each((tier, block, row, line, l) => {
    left += l / wide;
    const n = Math.floor(left);
    left -= n;
    seats += n;
    const full = 0.66 + 0.13 * Math.sin(block * 1.9 + tier * 2.2) + 0.08 * Math.sin(block * 5.3 + 1) - 0.18 * (row / bowl.rows[tier]) ** 2;
    const here = lists[tier * BLOCKS + block];
    let i = 1;
    let from = 0;
    let part = Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]);
    let group = rnd() < full;
    for (let s = 0; s < n; s++) {
      if (rnd() < 0.42) group = rnd() < full; // they come in groups
      const d = ((s + 0.5) / n) * l;
      while (d > from + part && i < 5) {
        from += part;
        i++;
        part = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      }
      const k = (d - from) / part;
      const [dx, dz] = [line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]];
      // the lines run clockwise, so the pitch lies to the right of them
      const place = [line[i - 1][0] + dx * k, bowl.base[tier] + bowl.rise[tier] * row, line[i - 1][1] + dz * k, Math.atan2(-dz, -dx)];
      here.seats.push(...place);
      if (group) here.places.push(place);
    }
  });
  let people = 0;
  const blocks = lists.map(({ places: list, seats: chairs }, number) => {
    const n = list.length;
    people += n;
    const b: Block = {
      count: n, place: new Float32Array(n * 4), shirt: new Uint8Array(n * 4), hair: new Uint8Array(n * 4), more: new Uint8Array(n * 4), look: new Uint8Array(n * 4),
      seats: new Float32Array(chairs), white: number >= BLOCKS && (number - BLOCKS) % 7 === 3, centre: [0, 0, 0], radius: 0,
    };
    list.forEach(([x, y, z, face], i) => {
      b.place.set([x + (rnd() - 0.5) * 0.06, y, z + (rnd() - 0.5) * 0.06, face + (rnd() - 0.5) * 0.2], i * 4);
      // north of the middle they are for Poyraz, south of it for Lodos
      const lean = Math.min(1, Math.max(-1, z / 34));
      const fan = rnd() < 0.36 + 0.34 * Math.abs(lean);
      const side = rnd() < 0.5 + 0.48 * lean ? 1 : 0;
      const shirt = fan && rnd() < 0.8 ? pick(FANS[side]) : pick(EVERYDAY);
      const f = 0.8 + 0.35 * rnd();
      b.shirt.set([...shirt.map((c) => Math.min(255, c * f)), rnd() * 255], i * 4);
      const woman = rnd() < 0.44;
      const child = rnd() < 0.09;
      const r = rnd();
      const head = woman ? (r < 0.34 && !child ? 4 : r < 0.72 ? 3 : r < 0.92 ? 2 : 6) : r < 0.62 ? 1 : r < 0.72 ? 2 : r < 0.80 ? 0 : r < 0.92 ? 5 : 6;
      const cover = head === 4 ? pick(SCARVES) : head >= 5 ? (fan ? pick(FANS[side]) : pick(EVERYDAY)) : pick(HAIR);
      b.hair.set([...cover, 255 * Math.min(1, Math.max(0, 0.22 + 0.24 * (rnd() + rnd() - 1) + (rnd() < 0.04 ? 0.55 : 0)))], i * 4);
      b.more.set([child ? 60 + rnd() * 60 : (woman ? 165 : 195) + rnd() * 60, fan ? side * 255 : 128, fan && rnd() < 0.5 ? 255 : 0, rnd() * 255], i * 4);
      b.look.set([woman ? 1 : 0, head, (woman ? 6 : 0) + Math.floor(rnd() * 6), Math.floor(rnd() * 6)], i * 4);
      b.centre[0] += x / n;
      b.centre[1] += y / n;
      b.centre[2] += z / n;
    });
    list.forEach(([x, y, z]) => (b.radius = Math.max(b.radius, Math.hypot(x - b.centre[0], y - b.centre[1], z - b.centre[2]) + 1.5)));
    return b;
  });
  return { blocks, seats, people };
}

/** What a point of the simple body belongs to; the shader bends the parts. */
export const PART = { trunk: 0, head: 1, armR: 2, armL: 3, legR: 4, legL: 5 } as const;
export const TONE = { skin: 0, shirt: 1, trousers: 2, hair: 3, shoes: 4 } as const;

export interface Body {
  /** x, y, z and part. Trunk: from the hip; head: from its middle; limbs: across, across, and 0..1..2 along both bones. */
  place: Float32Array;
  /** Normal and tone. */
  normal: Int8Array;
  index: Uint16Array;
}

/** Somebody at a distance, in two grades: 0 with ninety triangles, 1 with thirty. */
export function person(level: 0 | 1): Body {
  const p: number[] = [];
  const n: number[] = [];
  const t: number[] = [];
  const loft = (rings: { at: [number, number, number]; r: [number, number]; tone: number }[], sides: number, part: number, limb = false, shift = 0) => {
    const base = p.length / 4;
    rings.forEach((r, j) => {
      const [a, b] = [rings[Math.max(0, j - 1)], rings[Math.min(rings.length - 1, j + 1)]];
      const slope = limb ? 0 : (a.r[0] - b.r[0]) / Math.max(1e-3, b.at[1] - a.at[1]);
      for (let i = 0; i < sides; i++) {
        const k = ((i + shift) / sides) * Math.PI * 2;
        const [c, s] = [Math.cos(k), Math.sin(k)];
        if (limb) p.push(c * r.r[0], s * r.r[1], r.at[1], part);
        else p.push(r.at[0] + c * r.r[0], r.at[1], r.at[2] + s * r.r[1], part);
        const v = limb ? [c, s, 0] : [c / Math.max(r.r[0], 1e-3), slope / Math.max(r.r[0], r.r[1], 1e-3), s / Math.max(r.r[1], 1e-3)];
        const l = Math.hypot(...v) || 1;
        n.push((v[0] / l) * 127, (v[1] / l) * 127, (v[2] / l) * 127, r.tone);
      }
    });
    for (let j = 0; j + 1 < rings.length; j++)
      for (let i = 0; i < sides; i++) {
        const [a, b] = [base + j * sides + i, base + j * sides + ((i + 1) % sides)];
        t.push(a, a + sides, b, b, a + sides, b + sides);
      }
  };
  const { skin, shirt, trousers, hair, shoes } = TONE;
  const ring = (y: number, rx: number, rz: number, tone: number, z = 0) => ({ at: [0, y, z] as [number, number, number], r: [rx, rz] as [number, number], tone });
  const joint = (s: number, r: number, tone: number) => ({ at: [0, s, 0] as [number, number, number], r: [r, r] as [number, number], tone });
  if (level === 0) {
    loft([ring(-0.12, 0.17, 0.13, trousers), ring(0.28, 0.17, 0.12, shirt), ring(0.47, 0.13, 0.08, shirt), ring(0.58, 0.05, 0.05, skin)], 4, PART.trunk);
    loft([ring(-0.115, 0.03, 0.04, skin, -0.02), ring(-0.03, 0.082, 0.10, skin), ring(0.05, 0.088, 0.112, hair), ring(0.12, 0.03, 0.04, hair)], 4, PART.head, false, 0.5);
    for (const s of [0, 1]) {
      loft([joint(0, 0.06, shirt), joint(0.95, 0.05, shirt), joint(1.88, 0.04, shirt), joint(2.3, 0.03, skin)], 3, PART.armR + s, true);
      loft([joint(0.1, 0.09, trousers), joint(0.95, 0.065, trousers), joint(2.05, 0.05, shoes)], 3, PART.legR + s, true);
    }
  } else {
    loft([ring(-0.12, 0.19, 0.13, trousers), ring(0.50, 0.19, 0.12, shirt)], 3, PART.trunk, false, 0.25);
    loft([ring(-0.11, 0.05, 0.05, skin), ring(0.02, 0.09, 0.10, skin), ring(0.12, 0.05, 0.05, hair)], 3, PART.head, false, 0.25);
    for (const s of [0, 1]) loft([joint(0, 0.06, shirt), joint(2.2, 0.045, shirt)], 2, PART.armR + s, true);
    loft([joint(0.1, 0.16, trousers), joint(2.05, 0.10, shoes)], 2, PART.legR, true);
  }
  return { place: new Float32Array(p), normal: new Int8Array(n.map(Math.round)), index: new Uint16Array(t) };
}

/** Shell of a seat: x across, y above the step, z towards its back; and its normal. */
export function chair(): { place: Float32Array; normal: Float32Array; index: Uint16Array } {
  // from the front edge over the pan and up the back
  const line: [number, number][] = [[0.395, -0.300], [0.415, -0.285], [0.408, -0.12], [0.402, 0.05], [0.440, 0.115], [0.60, 0.150], [0.775, 0.185], [0.785, 0.200]];
  const p: number[] = [];
  const n: number[] = [];
  const t: number[] = [];
  const wide = 6;
  line.forEach(([y, z], j) => {
    const [a, b] = [line[Math.max(0, j - 1)], line[Math.min(line.length - 1, j + 1)]];
    const [dy, dz] = [b[0] - a[0], b[1] - a[1]];
    const l = Math.hypot(dy, dz);
    for (let i = 0; i <= wide; i++) {
      const u = (i / wide) * 2 - 1;
      const bowl = 0.030 * u * u * (j > 0 && j < line.length - 1 ? 1 : 0.4);
      const w = 0.215 * (j === line.length - 1 ? 0.82 : 1);
      p.push(u * w, y + (bowl * dz) / l, z - (bowl * dy) / l);
      const v = [-u * 0.28, dz / l, -dy / l];
      const m = Math.hypot(...v);
      n.push(v[0] / m, v[1] / m, v[2] / m);
    }
  });
  for (let j = 0; j + 1 < line.length; j++)
    for (let i = 0; i < wide; i++) {
      const a = j * (wide + 1) + i;
      t.push(a, a + wide + 1, a + 1, a + 1, a + wide + 1, a + wide + 2);
    }
  return { place: new Float32Array(p), normal: new Float32Array(n), index: new Uint16Array(t) };
}
