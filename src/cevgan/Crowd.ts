import { BufferAttribute, DataArrayTexture, DataTexture, DoubleSide, DynamicDrawUsage, FloatType, FrontSide, GLSL3, Group, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, RawShaderMaterial, RGBAFormat, Sphere, Vector2, Vector3, Vector4, type BufferGeometry, type Frustum, type IUniform, type Side, type Texture } from 'three';
import { GLOW } from './Floodlights.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { COLOURS, type Stage } from './Athletes.ts';
import { CROWD_LIGHT, FAR_FS, FAR_VS, FLAG_FS, FLAG_VS, FLASH_FS, FLASH_VS, NEAR_FS, NEAR_VS, SEAT_FS, SEAT_VS } from './crowd.glsl.ts';
import type { Spectators } from './figures.ts';
import type { Game } from './Game.ts';
import { ARENA_GLSL } from './pitch.ts';
import { chair, person, seat, SEATS, type Block, type Bowl } from './stands.ts';

/** Distances in metres at which spectators lose detail: a face, folds of the arms, a body, hardly more than colours. */
const NEAR = [8.5, 21, 62] as const;
/** So many at most in each grade at a range factor of 1, and so many seats. */
const MOST = [420, 1500, 9000, SEATS] as const;
/** Metres up to which seats are drawn one by one. */
const CHAIRS = 38;
const HATS = 7;
/** Places in the data textures. */
const WIDE = 256;

interface List {
  mesh: Mesh<InstancedBufferGeometry>;
  who: InstancedBufferAttribute;
  count: number;
}

export class Crowd {
  readonly group = new Group();
  readonly people: number;
  /** How many are warm enough for short sleeves, 0..1. */
  readonly warm: IUniform<number> = { value: 0.6 };
  private readonly blocks: Block[];
  /** First number of each block, among the people and among the seats. */
  private readonly first: [number, number][] = [];
  /** Bodies in four grades, the hats of the two finer ones, and seats. */
  private readonly bodies: List[];
  private readonly hats: List[][];
  private readonly chairs: List;
  private readonly mood = new Vector4();
  private readonly gaze = new Vector4(0, 10, 0, -10);
  private readonly joy = [0, 0];
  private readonly flashes: Mesh;
  private readonly many: IUniform<number> = { value: 0 };
  private readonly gain: IUniform<number> = { value: 1 };
  private wave = -10;
  private readonly sphere = new Sphere();
  private readonly eye = new Vector3();
  private readonly back = new Matrix4();
  /** Seconds since the lists were made, and where the camera was then. */
  private stale = 1e9;
  private readonly was = new Vector4();

  /** Range factor of the quality level. */
  private readonly detail: number;

  constructor(stage: Stage, bowl: Bowl, shapes: Spectators, faces: Texture) {
    this.detail = stage.crowd;
    const most = (l: 0 | 1 | 2) => Math.ceil(MOST[l] * Math.max(1, stage.crowd * stage.crowd));
    const { blocks, people } = seat(bowl);
    this.people = people;
    const uniforms: Record<string, IUniform> = {
      ...stage.shared, uMood: { value: this.mood }, uGaze: { value: this.gaze }, uFaces: { value: faces }, uWarm: this.warm,
      uJoint: { value: shapes.joints.map((j) => new Vector3(...j)) }, uUnit: { value: new Vector2(shapes.unit, shapes.ground) }, uSides: { value: COLOURS.flatMap((c) => c.map((x) => new Vector3(...x))) },
    };
    const lib = ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + ARENA_GLSL;
    const paint = (vs: string, fs: string, extra: Record<string, IUniform> = {}, side: Side = FrontSide) =>
      new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { ...uniforms, ...extra }, side, vertexShader: PRECISION + '#define VERTEX_STAGE\n' + lib + CROWD_LIGHT + vs, fragmentShader: PRECISION + lib + (fs === FAR_FS ? '' : CROWD_LIGHT) + fs });
    const add = <G extends BufferGeometry>(g: G, m: RawShaderMaterial): Mesh<G> => {
      const o = new Mesh(g, m);
      o.frustumCulled = false;
      this.group.add(o);
      return o;
    };
    const many = ({ index, ...shape }: Record<string, BufferAttribute>, own: Record<string, InstancedBufferAttribute>, count: number) => {
      const g = new InstancedBufferGeometry();
      for (const [k, a] of Object.entries({ ...shape, ...own })) g.setAttribute(k, a);
      g.setIndex(index);
      g.instanceCount = count;
      return g;
    };
    // everybody's place and looks lie in textures; the lists only hold numbers
    const texture = (rows: number, fill: (put: Float32Array) => void) => {
      const d = new Float32Array(WIDE * rows * 4);
      fill(d);
      const t = new DataTexture(d, WIDE, rows, RGBAFormat, FloatType);
      t.needsUpdate = true;
      return t;
    };
    this.blocks = blocks;
    let [p0, s0] = [0, 0];
    for (const b of blocks) {
      this.first.push([p0, s0]);
      p0 += b.count;
      s0 += b.seats.length / 4;
    }
    const rows = Math.ceil(p0 / WIDE);
    const wear = new Uint8Array(WIDE * rows * 4 * 4);
    blocks.forEach((b, i) => ([b.shirt, b.hair, b.more, b.look].forEach((a, l) => wear.set(a, (l * WIDE * rows + this.first[i][0]) * 4))));
    const layers = new DataArrayTexture(wear, WIDE, rows, 4);
    layers.needsUpdate = true;
    const at = { uPlaces: { value: texture(rows, (d) => blocks.forEach((b, i) => d.set(b.place, this.first[i][0] * 4))) }, uWear: { value: layers } };
    const [fine, plain] = [paint(NEAR_VS, NEAR_FS, at, DoubleSide), paint(FAR_VS, FAR_FS, at)];
    const list = (shape: Record<string, BufferAttribute>, m: RawShaderMaterial, most: number): List => {
      const who = new InstancedBufferAttribute(new Uint32Array(most), 1).setUsage(DynamicDrawUsage);
      return { mesh: add(many(shape, { iWho: who }, 0), m), who, count: 0 };
    };
    // the triangles of a shape that belong to one hat, or to the body
    const real = shapes.levels.map((l) => {
      const all = { aMan: new BufferAttribute(l.man, 3, true), aWoman: new BufferAttribute(l.woman, 3, true), aNor: new BufferAttribute(l.nor, 4, true), aUv: new BufferAttribute(l.uv, 2, true), aBone: new BufferAttribute(l.bone, 4) };
      return Array.from({ length: HATS }, (_, hat) => {
        const t: number[] = [];
        for (let i = 0; i < l.index.length; i += 3) if (l.nor[l.index[i] * 4 + 3] === hat) t.push(l.index[i], l.index[i + 1], l.index[i + 2]);
        return { ...all, index: new BufferAttribute(new Uint16Array(t), 1) };
      });
    });
    const simple = ([0, 1] as const).map((l) => {
      const b = person(l);
      return { aBody: new BufferAttribute(b.place, 4), aNor: new BufferAttribute(b.normal, 4, true), index: new BufferAttribute(b.index, 1) };
    });
    this.bodies = [list(real[0][0], fine, most(0)), list(real[1][0], fine, most(1)), list(simple[0], plain, most(2)), list(simple[1], plain, p0)];
    this.hats = [0, 1].map((l) => Array.from({ length: HATS - 1 }, (_, k) => list(real[l][k + 1], fine, most(l as 0 | 1))));
    const s = chair();
    const shell = { position: new BufferAttribute(s.place, 3), normal: new BufferAttribute(s.normal, 3), index: new BufferAttribute(s.index, 1) };
    const chairs = texture(Math.ceil(s0 / WIDE), (d) => blocks.forEach((b, i) => {
      d.set(b.seats, this.first[i][1] * 4);
      // white ones are marked by a turn too many
      if (b.white) for (let k = 0; k < b.seats.length / 4; k++) d[(this.first[i][1] + k) * 4 + 3] += 100;
    }));
    this.chairs = list(shell, paint(SEAT_VS, SEAT_FS, { uPlaces: { value: chairs } }, DoubleSide), 6000);

    // flags: a few in every block, more behind the goals
    const poles: number[] = [];
    const how: number[] = [];
    blocks.forEach((b, k) => {
      const n = Math.abs(b.centre[2]) > 45 ? 5 : 2;
      for (let i = 0; i < n; i++) {
        const j = Math.floor(((i + 0.35 + 0.3 * Math.sin(k * 7 + i)) / n) * b.count);
        const [x, y, z, w] = b.place.subarray(j * 4, j * 4 + 4);
        poles.push(x, y, z, w);
        how.push((Math.sin(k * 12.9 + i * 78.2) * 0.5 + 0.5) % 1, z > 0 ? 1 : 0, 1.3 + 0.7 * ((k * 0.37 + i * 0.61) % 1), 0);
      }
    });
    const p: number[] = [-2, 0, 0, -1, 0, 0, -2, 1, 0, -1, 1, 0];
    const t: number[] = [0, 1, 2, 1, 3, 2];
    const [nu, nv] = [14, 6];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) p.push(i / nu, j / nv, 0);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = 4 + j * (nu + 1) + i;
      t.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
    const three = (a: number[]) => new BufferAttribute(new Float32Array(a), 3);
    add(many({ position: three(p), index: new BufferAttribute(new Uint16Array(t), 1) }, { iPlace: new InstancedBufferAttribute(new Float32Array(poles), 4), iFlag: new InstancedBufferAttribute(new Float32Array(how), 4) }, poles.length / 4), paint(FLAG_VS, FLAG_FS, {}, DoubleSide));

    // one in twenty holds up a phone
    const spots: number[] = [];
    for (const b of blocks) for (let i = 7; i < b.count; i += 20) spots.push(b.place[i * 4], b.place[i * 4 + 1], b.place[i * 4 + 2], b.shirt[i * 4 + 3] / 255);
    const quad = many({ position: three([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), index: new BufferAttribute(new Uint16Array([0, 1, 2, 1, 3, 2]), 1) }, { iPlace: new InstancedBufferAttribute(new Float32Array(spots), 4) }, spots.length / 4);
    this.flashes = add(quad, new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { uMood: { value: this.mood }, uMany: this.many, uLampGain: this.gain }, vertexShader: PRECISION + FLASH_VS, fragmentShader: PRECISION + FLASH_FS, transparent: true, depthWrite: false, ...GLOW }));
    this.flashes.renderOrder = 1160;
  }

  /** At once in the mood of the moment, for a picture. */
  settle(game: Game): void {
    this.feel(1e3, game);
    this.mood.x = game.time;
    this.stale = 1e9;
  }

  private feel(dt: number, game: Game): void {
    const m = this.mood;
    m.y += (game.heat - m.y) * (1 - Math.exp(-dt * 1.6));
    const won = game.phase === 'goal' ? game.scorer?.team ?? -1 : game.phase === 'end' && game.score[0] !== game.score[1] ? (game.score[0] > game.score[1] ? 0 : 1) : -1;
    const last = game.phase === 'end' ? 24 : 7.5;
    for (const k of [0, 1]) this.joy[k] += ((won === k && game.since < last ? 1 : 0) - this.joy[k]) * (1 - Math.exp(-dt * (won === k ? 5 : 1.1)));
    m.z = this.joy[0];
    m.w = this.joy[1];
    // in the pause a wave runs round the stands, twice
    if (game.phase === 'pause' && game.since > 5 && game.since < 19) this.wave = -Math.PI + (game.since - 5) * 0.95;
    else this.wave = -10;
    const b = game.ball.p;
    this.gaze.set(this.gaze.x + (b.x - this.gaze.x) * Math.min(1, dt * 6), this.gaze.y + (b.y - this.gaze.y) * Math.min(1, dt * 6), this.gaze.z + (b.z - this.gaze.z) * Math.min(1, dt * 6), this.wave);
  }

  /** root: the pitch relative to the camera; sharp: pixels a metre covers at one metre; dark 0..1; exposure: how far the eye is open. */
  update(dt: number, game: Game, root: Matrix4, frustum: Frustum, sharp: number, dark: number, exposure: number): void {
    const m = this.mood;
    m.x = (m.x + dt) % 3600;
    this.feel(dt, game);
    this.many.value = dark * (0.0012 + 0.010 * Math.max(m.y - 0.4, 0) + 0.05 * Math.max(m.z, m.w));
    this.gain.value = 1 / Math.max(exposure, 1e-3);
    this.flashes.visible = dark > 0.02;

    // new lists when the camera has moved or turned, else now and then
    this.back.copy(root).invert();
    const e = this.eye.setFromMatrixPosition(this.back);
    const way = frustum.planes[5].normal;
    const moved = Math.hypot(e.x - this.was.x, e.y - this.was.y, e.z - this.was.z) + 14 * Math.abs(way.x + 3 * way.z + 7 * way.y - this.was.w);
    this.stale += dt;
    if (moved < 0.12 && this.stale < 0.5) return;
    this.stale = 0;
    this.was.set(e.x, e.y, e.z, way.x + 3 * way.z + 7 * way.y);
    this.sort(root, frustum, sharp);
  }

  private sort(root: Matrix4, frustum: Frustum, sharp: number): void {
    const { bodies, hats, chairs, eye, sphere } = this;
    // a long lens sees details from further away
    const zoom = Math.min(3, Math.max(0.6, sharp / 850)) * this.detail;
    const [a, b, c] = NEAR.map((d) => (d * zoom) ** 2);
    const far = Math.min(CHAIRS * zoom, 60);
    const all = [...bodies, ...hats[0], ...hats[1], chairs];
    for (const l of all) l.count = 0;
    const put = (l: List, who: number): boolean => {
      if (l.count >= l.who.array.length) return false;
      l.who.array[l.count++] = who;
      return true;
    };
    this.blocks.forEach((block, k) => {
      sphere.center.set(...block.centre).applyMatrix4(root);
      sphere.radius = block.radius + 1;
      if (!frustum.intersectsSphere(sphere)) return;
      const { place, look, seats } = block;
      const [p0, s0] = this.first[k];
      const near = sphere.center.length() - sphere.radius;
      for (let i = 0; i < block.count; i++) {
        const d = (place[i * 4] - eye.x) ** 2 + (place[i * 4 + 1] + 1 - eye.y) ** 2 + (place[i * 4 + 2] - eye.z) ** 2;
        let level = d < a ? 0 : d < b ? 1 : d < c ? 2 : 3;
        while (level < 3 && !put(bodies[level], p0 + i)) level++;
        if (level === 3) put(bodies[3], p0 + i);
        else if (level < 2 && look[i * 4 + 1]) put(hats[level][look[i * 4 + 1] - 1], p0 + i);
      }
      if (near < far)
        for (let i = 0; i < seats.length / 4; i++) if ((seats[i * 4] - eye.x) ** 2 + (seats[i * 4 + 1] - eye.y) ** 2 + (seats[i * 4 + 2] - eye.z) ** 2 < far * far) put(chairs, s0 + i);
    });
    for (const l of all) {
      l.mesh.geometry.instanceCount = l.count;
      l.mesh.visible = l.count > 0;
      if (!l.count) continue;
      l.who.clearUpdateRanges();
      l.who.addUpdateRange(0, l.count);
      l.who.needsUpdate = true;
    }
  }
}
