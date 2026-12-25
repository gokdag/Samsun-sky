/** Reads the players made by pipeline/match/build.py. Pure: runs in a worker, and in Node for the tests. */

export interface Person {
  name: string;
  /** Where the loose ends of the sash are tied. */
  knot: [number, number, number];
  /** Places of all 28 bones in the pose everything is modelled in, metres from the seat. */
  joints: [number, number, number][];
  /** Radius of the eyeballs. */
  eye: [number, number];
  iris: [number, number, number];
  hair: string | null;
  /** The last so many triangles of the hair are a coarser set of the same locks. */
  coarse?: number;
  /** Middle line of a braid or tail that swings. */
  chain?: [number, number, number][] | null;
  colour: [number, number, number];
  gear: boolean;
}
/** One mesh: place and material number; normal and shade; coordinates for the pattern and how freely it flaps; bones and weights. */
export interface Skin {
  pos: Int16Array;
  nor: Int8Array;
  rest?: Int16Array;
  bone?: Uint8Array;
  weight?: Uint8Array;
  index: Uint16Array[];
}
export interface Head extends Skin {
  uv: Int16Array;
  morph: Int16Array[];
}
export interface Hair extends Skin {
  uv: Int16Array;
  /** The way the strands run. */
  way: Int8Array;
}
export interface Figures {
  unit: number;
  /** From the grip of a stick to the middle of its crook, and the way it points in the pose of the model. */
  crook: number;
  line: [number, number, number];
  /** Joints of the resting body on the right: shoulder, elbow, wrist, hip, knee, ankle; neck. */
  rest: [number, number, number][];
  people: Person[];
  expressions: string[];
  /** Same coordinates, bones and triangles for all; places and normals one a player. */
  kit: { rest: Int16Array; bone: Uint8Array; weight: Uint8Array; index: Uint16Array[]; pos: Int16Array[]; nor: Int8Array[] };
  head: { uv: Int16Array; bone: Uint8Array; weight: Uint8Array; index: Uint16Array; morph: Int16Array[]; pos: Int16Array[]; nor: Int8Array[] };
  hair: (Hair | null)[];
  gear: (Skin | null)[];
  stick: Skin[];
  scoop: Skin[];
  ball: Skin[];
}

type Kind = 'i16' | 'u16' | 'i8' | 'u8';
interface Meta {
  unit: number;
  crook: number;
  line: [number, number, number];
  rest: [number, number, number][];
  people: Person[];
  expressions: string[];
  cloth: Record<string, [number, number]>;
  arrays: Record<string, [Kind, number, number, number]>;
}

/** The arrays of a file written by Pack in pipeline/match/build.py. */
function unpack<M extends { arrays: Meta['arrays'] }>(buf: ArrayBuffer) {
  const size = new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size))) as M;
  const base = 4 + size;

  /** Columns of differences, low bytes before high ones -> rows. */
  const wide = (name: string): Int16Array => {
    const [, width, at, n] = meta.arrays[name];
    const b = new Uint8Array(buf, base + at, n * 2);
    const out = new Int16Array(n);
    const rows = n / width;
    let v = 0;
    for (let c = 0, k = 0; c < width; c++) for (let r = 0; r < rows; r++, k++) out[r * width + c] = v = (v + (b[k] | (b[n + k] << 8))) << 16 >> 16;
    return out;
  };
  const bytes = (name: string): Uint8Array => {
    const [, width, at, n] = meta.arrays[name];
    const b = new Uint8Array(buf, base + at, n);
    const out = new Uint8Array(n);
    const rows = n / width;
    for (let c = 0, k = 0; c < width; c++) for (let r = 0; r < rows; r++, k++) out[r * width + c] = b[k];
    return out;
  };
  return { meta, wide, bytes, small: (name: string) => new Int8Array(bytes(name).buffer), index: (name: string) => new Uint16Array(wide(name).buffer) };
}

/** The spectators made by pipeline/match/crowd.py: a man, what makes him a woman, and hats; in two grades. */
export interface Spectators {
  unit: number;
  /** Joints in the pose of the model, wrists last; and the height of the soles. */
  joints: [number, number, number][];
  ground: number;
  levels: { man: Int16Array; woman: Int16Array; nor: Int8Array; uv: Int16Array; bone: Uint8Array; index: Uint16Array }[];
}
export function readSpectators(buf: ArrayBuffer): Spectators {
  const { meta, wide, bytes, small, index } = unpack<Omit<Spectators, 'levels'> & { arrays: Meta['arrays'] }>(buf);
  return {
    unit: meta.unit, joints: meta.joints, ground: meta.ground,
    levels: [0, 1].map((l) => ({ man: wide(`man.${l}`), woman: wide(`woman.${l}`), nor: small(`nor.${l}`), uv: wide(`uv.${l}`), bone: bytes(`bone.${l}`), index: index(`index.${l}`) })),
  };
}

export function readFigures(buf: ArrayBuffer): Figures {
  const { meta, wide, bytes, small, index } = unpack<Meta>(buf);
  /** Three columns and a fourth. */
  const four = (a: Int16Array, last: (i: number) => number): Int16Array => {
    const n = a.length / 3;
    const out = new Int16Array(n * 4);
    for (let i = 0; i < n; i++) {
      out[i * 4] = a[i * 3];
      out[i * 4 + 1] = a[i * 3 + 1];
      out[i * 4 + 2] = a[i * 3 + 2];
      out[i * 4 + 3] = last(i);
    }
    return out;
  };
  const near = (mean: Int16Array, name: string): Int16Array => {
    const a = wide(name);
    for (let i = 0; i < a.length; i++) a[i] += mean[i];
    return a;
  };

  const { people } = meta;
  const cloth = Object.values(meta.cloth).reduce((m, [a, n]) => Math.max(m, a + n), 0);
  const kitMean = wide('kit.mean');
  const kitMat = bytes('kit.mat');
  const kitNor = small('kit.nor');
  const kitIndex = [0, 1, 2].map((l) => index(`kit.index.${l}`));
  const kitPos = people.map((_, i) => near(kitMean, `kit.pos.${i}`));
  const headMean = wide('head.mean');
  const part = bytes('head.part');
  const mesh = (name: string, l: number | string, index_ = `${name}.index.${l}`): Skin => {
    const m = bytes(`${name}.mat.${l}`);
    return { pos: four(wide(`${name}.pos.${l}`), (i) => m[i]), nor: small(`${name}.nor.${l}`), rest: wide(`${name}.rest.${l}`), index: [index(index_)] };
  };
  return {
    unit: meta.unit,
    crook: meta.crook,
    line: meta.line,
    rest: meta.rest,
    people,
    expressions: meta.expressions,
    kit: {
      rest: wide('kit.rest'), bone: bytes('kit.bone'), weight: bytes('kit.weight'), index: kitIndex,
      pos: kitPos.map((p) => four(p, (i) => kitMat[i])),
      nor: kitPos.map((p) => drape(p, kitNor, kitIndex[0], cloth)),
    },
    head: {
      uv: wide('head.uv'), bone: bytes('head.bone'), weight: bytes('head.weight'), index: index('head.index'), morph: meta.expressions.map((_, j) => four(wide(`head.morph.${j}`), () => 0)),
      pos: people.map((_, i) => four(near(headMean, `head.pos.${i}`), (k) => part[k])), nor: people.map((_, i) => small(`head.nor.${i}`)),
    },
    hair: people.map((p, i) => {
      if (!p.hair) return null;
      const t = index(`hair.index.${i}`);
      const fine = t.length - (p.coarse ?? 0) * 3;
      return { pos: four(wide(`hair.pos.${i}`), () => 0), nor: small(`hair.nor.${i}`), uv: four(wide(`hair.uv.${i}`), () => 0), way: small(`hair.way.${i}`), bone: bytes(`hair.bone.${i}`), weight: bytes(`hair.weight.${i}`), index: [t.slice(0, fine), t.slice(fine)] };
    }),
    gear: people.map((p, i) => (p.gear ? mesh('gear', i) : null)),
    stick: [0, 1, 2].map((l) => mesh('stick', l)),
    scoop: [0, 1, 2].map((l) => mesh('scoop', l)),
    ball: [0, 1, 2].map((l) => mesh('ball', l)),
  };
}

/** Normals of the cloth from its own folds, and darker creases; everything after the cloth keeps what it came with. */
function drape(p: Int16Array, given: Int8Array, t: Uint16Array, count: number): Int8Array {
  const n = new Float32Array(count * 3);
  const mid = new Float32Array(count * 3);
  const edges = new Float32Array(count * 2); // how many neighbours, sum of squared distances
  for (let k = 0; k < t.length; k += 3) {
    const [i, j, l] = [t[k], t[k + 1], t[k + 2]];
    if (i >= count) continue;
    const [a, b, c] = [i * 3, j * 3, l * 3];
    const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const q of [a, b, c]) {
      n[q] += x;
      n[q + 1] += y;
      n[q + 2] += z;
    }
    for (const [f, g] of [[i, j], [j, l], [l, i]]) {
      const [dx, dy, dz] = [p[g * 3] - p[f * 3], p[g * 3 + 1] - p[f * 3 + 1], p[g * 3 + 2] - p[f * 3 + 2]];
      const d = dx * dx + dy * dy + dz * dz;
      mid[f * 3] += dx;
      mid[f * 3 + 1] += dy;
      mid[f * 3 + 2] += dz;
      mid[g * 3] -= dx;
      mid[g * 3 + 1] -= dy;
      mid[g * 3 + 2] -= dz;
      edges[f * 2]++;
      edges[g * 2]++;
      edges[f * 2 + 1] += d;
      edges[g * 2 + 1] += d;
    }
  }
  const out = given.slice();
  for (let i = 0; i < count; i++) {
    const l = Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) || 1;
    const [x, y, z] = [n[i * 3] / l, n[i * 3 + 1] / l, n[i * 3 + 2] / l];
    // neighbours above the surface: a crease
    const d2 = edges[i * 2 + 1] / Math.max(1, edges[i * 2]);
    const bend = ((mid[i * 3] * x + mid[i * 3 + 1] * y + mid[i * 3 + 2] * z) / Math.max(1, edges[i * 2])) / Math.sqrt(d2 || 1);
    out[i * 4] = Math.round(x * 127);
    out[i * 4 + 1] = Math.round(y * 127);
    out[i * 4 + 2] = Math.round(z * 127);
    out[i * 4 + 3] = Math.round(given[i * 4 + 3] * Math.min(1, Math.max(0.35, 1 - 2.6 * Math.max(0, bend - 0.01))));
  }
  return out;
}
