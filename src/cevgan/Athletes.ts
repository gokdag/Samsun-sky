import { BufferAttribute, BufferGeometry, CanvasTexture, DepthTexture, DoubleSide, FloatType, GLSL3, GreaterEqualCompare, Group, LessEqualCompare, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, NearestFilter, NoColorSpace, OrthographicCamera, RawShaderMaterial, RedFormat, Texture, UnsignedByteType, Vector3, Vector4, WebGLRenderTarget, type Frustum, type IUniform, type WebGLRenderer, Sphere } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import type { Figures, Person, Skin } from './figures.ts';
import type { Game, Player } from './Game.ts';
import { CASTER_FS, FIGURE_LIGHT, HAIR_FS, HAIR_VS, HEAD_FS, HEAD_VS, KIT_FS, KIT_VS, SKIN_GLSL } from './kit.glsl.ts';
import { ARENA_GLSL, BANKS } from './pitch.ts';
import { Body, BONE } from './rig.ts';

type Uniforms = Record<string, IUniform>;
/** What the match needs from the engine. */
export interface Stage {
  renderer: WebGLRenderer;
  shared: Uniforms;
  /** Light matrix of the shadow map that is being drawn. */
  vp: Matrix4;
  reversed: boolean;
  /** Range factor for the detail of the crowd. */
  crowd: number;
  /** Samples a pixel; 0: no smooth cut-outs. */
  samples: number;
  anisotropy: number;
  /** The shadow maps of the players; others only need something to refer to. */
  noShadow: IUniform;
}

/** Main colour, second colour and accent of each side, in linear light. */
export const COLOURS: readonly (readonly [number, number, number][])[] = [
  [[0.018, 0.085, 0.105], [0.62, 0.66, 0.66], [0.06, 0.42, 0.42]],
  [[0.46, 0.115, 0.022], [0.68, 0.58, 0.4], [0.06, 0.018, 0.042]],
];
export const colours = (team: number): Vector3[] => COLOURS[team].map((c) => new Vector3(...c));

export const LIT = PRECISION + ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + ARENA_GLSL + FIGURE_LIGHT;
/** Side of one player's shadow map in texels, and how they lie in the atlas. */
const TILE = 512;
const [ACROSS, DOWN] = [4, 3];
/** Half the width of what one shadow map covers, and half its depth, metres. */
const [EXTENT, RANGE] = [1.55, 3];

export interface Pictures {
  skin: Texture[];
  hair: Record<string, Texture>;
}

export async function picture(url: string, anisotropy: number, most = Infinity, priority: RequestPriority = 'auto'): Promise<Texture> {
  const res = await fetch(url, { priority });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const blob = await res.blob();
  const as: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
  let image = await createImageBitmap(blob, as);
  if (image.width > most) {
    image.close();
    image = await createImageBitmap(blob, { ...as, resizeWidth: most, resizeHeight: most, resizeQuality: 'high' });
  }
  const t = new Texture(image);
  t.flipY = false;
  t.colorSpace = NoColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  // the graphics card has it now: 16 MB of the page's memory for a picture of 2048 pixels
  t.onUpdate = () => {
    image.close();
    t.onUpdate = null;
  };
  return t;
}

export async function loadPictures(base: string, people: Person[], anisotropy: number): Promise<Pictures> {
  const names = [...new Set(people.map((p) => p.hair).filter((h) => h !== null))];
  const [skin, hair] = await Promise.all([
    Promise.all(people.map((_, i) => picture(`${base}match/skin-${i}.webp`, anisotropy))),
    Promise.all(names.map((n) => picture(`${base}match/hair-${n}.webp`, anisotropy))),
  ]);
  return { skin, hair: Object.fromEntries(names.map((n, i) => [n, hair[i]])) };
}

/** Name and number for the back (red) and the number for the chest (green). */
function print(name: string, number: number): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 512);
  g.globalCompositeOperation = 'lighter';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const fit = (text: string, size: number, width: number, y: number) => {
    g.font = `800 ${size}px "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
    const w = g.measureText(text).width;
    g.save();
    g.translate(256, y);
    g.scale(Math.min(1.12, width / w), 1);
    g.fillText(text, 0, 0);
    g.restore();
  };
  g.fillStyle = '#f00';
  fit(name.toLocaleUpperCase('tr'), 84, 440, 92);
  fit(String(number), 380, 350, 428);
  g.fillStyle = '#0f0';
  fit(String(number), 520, 440, 440);
  const t = new CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = NoColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}

const attribute = (a: Int16Array | Int8Array | Uint8Array, width: number, normalised = false) => new BufferAttribute(a, width, normalised);
function geometry(attributes: Record<string, BufferAttribute>, index: BufferAttribute): BufferGeometry {
  const g = new BufferGeometry();
  for (const [k, a] of Object.entries(attributes)) g.setAttribute(k, a);
  g.setIndex(index);
  return g;
}
const prop = (s: Skin): BufferGeometry => geometry({ aPos: attribute(s.pos, 4), aNor: attribute(s.nor, 4, true), aRest: attribute(s.rest!, 4) }, new BufferAttribute(s.index[0], 1));

/** Everything that belongs to one player. */
interface Figure {
  player: Player;
  body: Body;
  /** In the frame of the pitch, like body.place. */
  group: Group;
  caster: Group;
  kit: Mesh[];
  hair: Mesh[];
  stick: Mesh[];
  dark: { kit: Mesh[]; hair: Mesh[]; stick: Mesh };
  uniforms: Uniforms;
  /** The player's shadow map: light and place it was drawn for, in the frame of the body. */
  shade: { map: Matrix4; age: number };
}

export class Athletes {
  readonly group = new Group();
  /** For the shadow map of the engine. */
  readonly casters = new Group();
  readonly figures: Figure[];
  /** The ball, in the frame of the pitch. */
  readonly ball = new Group();
  private readonly balls: Mesh[];
  private readonly ballUniforms: Uniforms;
  private readonly atlas: WebGLRenderTarget;
  private readonly vp: IUniform<Matrix4>;
  private readonly own = new Matrix4();
  private readonly cam = new OrthographicCamera();
  private readonly sphere = new Sphere(undefined, 2.4);
  private frame = 0;

  constructor(private readonly stage: Stage, f: Figures, pictures: Pictures, game: Game) {
    const { shared, reversed } = stage;
    const depth = new DepthTexture(TILE * ACROSS, TILE * DOWN, FloatType);
    depth.compareFunction = reversed ? GreaterEqualCompare : LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    this.atlas = new WebGLRenderTarget(TILE * ACROSS, TILE * DOWN, { format: RedFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: depth, generateMipmaps: false });
    stage.renderer.initRenderTarget(this.atlas);
    stage.noShadow.value = depth;
    this.vp = { value: stage.vp };
    const common: Uniforms = { ...shared, uFigShadow: { value: depth }, uShadowVP: this.vp, uJoint: { value: f.rest.map((j) => new Vector3(...j)) } };

    const { kit, head } = f;
    const same = { aRest: attribute(kit.rest, 4), aBone: attribute(kit.bone, 4), aWeight: attribute(kit.weight, 4, true) };
    const kitIndex = kit.index.map((i) => new BufferAttribute(i, 1));
    const faces = { aUv: attribute(widen(head.uv), 4), aBone: attribute(head.bone, 4), aWeight: attribute(head.weight, 4, true), ...Object.fromEntries(head.morph.map((m, i) => [`aMorph${i}`, attribute(m, 4)])) };
    const headIndex = new BufferAttribute(head.index, 1);
    const sticks = f.stick.map(prop);
    const scoops = f.scoop.map(prop);
    const soft = stage.samples > 0;
    const paint = (vs: string, fs: string, uniforms: Uniforms, defines = '') =>
      new RawShaderMaterial({ glslVersion: GLSL3, uniforms, side: DoubleSide, alphaToCoverage: soft, vertexShader: PRECISION + defines + SKIN_GLSL + vs, fragmentShader: LIT.replace(PRECISION, PRECISION + defines + (soft ? '#define CUT\n' : '')) + fs });
    const shadow = (vs: string, uniforms: Uniforms, defines = '') => new RawShaderMaterial({ glslVersion: GLSL3, uniforms, side: DoubleSide, vertexShader: PRECISION + '#define CASTER\n' + defines + SKIN_GLSL + vs, fragmentShader: PRECISION + CASTER_FS });
    const mesh = (g: BufferGeometry, m: RawShaderMaterial, to: Group) => {
      const o = new Mesh(g, m);
      o.frustumCulled = false;
      to.add(o);
      return o;
    };

    this.figures = game.players.map((player, i) => {
      const who = f.people[i];
      const keeper = player.who.role === 'agci';
      const body = new Body(who, f.line, f.crook, keeper, i);
      const uniforms: Uniforms = {
        ...common,
        uBones: { value: body.bones }, uTail: { value: body.tails }, uFace: { value: body.face }, uGust: { value: body.gust },
        uTeam: { value: colours(player.team) }, uSide: { value: player.team }, uKeeper: { value: keeper ? 1 : 0 }, uPrint: { value: print(player.who.name, player.who.number) },
        uSkin: { value: pictures.skin[i] }, uIris: { value: new Vector3(...who.iris) }, uHairColour: { value: new Vector3(...who.colour) }, uSweat: { value: 0.3 }, uGlow: { value: 0 },
        uHair: { value: who.hair ? pictures.hair[who.hair] : null },
        uFigMat: { value: new Matrix4() }, uFigInfo: { value: new Vector4((i % ACROSS) / ACROSS, Math.floor(i / ACROSS) / DOWN, 0, 0) }, uKey: { value: new Vector4(0, 1, 0, -1) },
      };
      const [group, caster] = [new Group(), new Group()];
      this.group.add(group);
      this.casters.add(caster);
      const own = { ...same, aPos: attribute(kit.pos[i], 4), aNor: attribute(kit.nor[i], 4, true) };
      const cloth = kitIndex.map((t) => geometry(own, t));
      const face = geometry({ ...faces, aPos: attribute(head.pos[i], 4), aNor: attribute(head.nor[i], 4, true) }, headIndex);
      const [cloths, rigid] = [paint(KIT_VS, KIT_FS, uniforms), paint(KIT_VS, KIT_FS, uniforms, '#define RIGID\n')];
      const [darkCloth, darkRigid] = [shadow(KIT_VS, uniforms), shadow(KIT_VS, uniforms, '#define RIGID\n')];
      mesh(face, paint(HEAD_VS, HEAD_FS, uniforms), group);
      mesh(face, shadow(HEAD_VS, uniforms), caster);
      const lock = f.hair[i];
      const locks: BufferGeometry[] = [];
      if (lock) {
        const a = { aPos: attribute(lock.pos, 4), aNor: attribute(lock.nor, 4, true), aUv: attribute(lock.uv, 4), aWay: attribute(lock.way, 4, true), aBone: attribute(lock.bone!, 4), aWeight: attribute(lock.weight!, 4, true) };
        for (const t of lock.index) if (t.length) locks.push(geometry(a, new BufferAttribute(t, 1)));
      }
      const [hairy, darkHair] = [paint(HAIR_VS, HAIR_FS, uniforms), shadow(HAIR_VS, uniforms)];
      if (f.gear[i]) {
        const g = prop(f.gear[i]!);
        const at = `#define FIXED ${BONE.head}\n`;
        mesh(g, paint(KIT_VS, KIT_FS, uniforms, at), group);
        mesh(g, shadow(KIT_VS, uniforms, at), caster);
      }
      const poles = keeper ? scoops : sticks;
      const held = (m: Mesh) => {
        m.matrixAutoUpdate = false;
        return m;
      };
      return {
        player, body, group, caster, uniforms,
        kit: cloth.map((g) => mesh(g, cloths, group)),
        hair: locks.map((g) => mesh(g, hairy, group)),
        stick: poles.map((g) => held(mesh(g, rigid, group))),
        dark: { kit: cloth.slice(1).map((g) => mesh(g, darkCloth, caster)), hair: locks.slice(-1).map((g) => mesh(g, darkHair, caster)), stick: held(mesh(poles[1], darkRigid, caster)) },
        shade: { map: new Matrix4(), age: 99 },
      };
    });

    this.ballUniforms = { ...this.figures[0].uniforms, uGlow: { value: 0 }, uFigInfo: { value: new Vector4() }, uKey: { value: new Vector4(0, 1, 0, -2) }, uFigMat: { value: new Matrix4() } };
    const leather = paint(KIT_VS, KIT_FS, this.ballUniforms, '#define RIGID\n');
    const round = f.ball.map(prop);
    this.balls = round.map((g) => mesh(g, leather, this.ball));
    this.group.add(this.ball);
  }

  /** Another match: the same people. */
  follow(game: Game): void {
    this.figures.forEach((f, i) => {
      f.player = game.players[i];
      f.body.reset();
    });
  }

  /** Bend the bodies only. */
  move(dt: number, game: Game): void {
    for (const f of this.figures) f.body.update(dt, f.player, game);
  }

  /** Bend the bodies. root: the pitch relative to the camera; sun: towards the sun; flood: floodlights 0..1; sharp: pixels a metre at one metre. */
  update(dt: number, game: Game, root: Matrix4, frustum: Frustum, sun: Vector3, flood: number, sharp: number): void {
    this.frame++;
    const place = new Vector3();
    for (const f of this.figures) {
      const { body, group, caster } = f;
      if (dt > 0) body.update(dt, f.player, game);
      group.position.copy(body.place);
      group.quaternion.copy(body.turn);
      caster.position.copy(body.place);
      caster.quaternion.copy(body.turn);
      place.copy(body.place).applyMatrix4(root);
      const near = place.length();
      group.visible = frustum.intersectsSphere(this.sphere.set(place, 2.4));
      const size = sharp / Math.max(near, 0.3);
      const level = size > 105 ? 0 : size > 34 ? 1 : 2;
      f.kit.forEach((m, l) => (m.visible = l === level));
      f.stick.forEach((m, l) => {
        m.visible = l === level;
        m.matrix.copy(body.stick);
      });
      f.hair.forEach((m, l) => (m.visible = l === (level === 2 ? f.hair.length - 1 : 0)));
      f.dark.stick.matrix.copy(body.stick);
      this.light(f, place, sun, flood);
      f.shade.age++;
      (f.uniforms.uSweat as IUniform<number>).value = 0.25 + 0.5 * f.player.tired;
    }
    const b = game.ball;
    const at = game.now(b);
    this.ball.position.set(at.x, at.y, at.z);
    const d = place.copy(this.ball.position).applyMatrix4(root).length();
    this.balls.forEach((m, l) => (m.visible = l === (sharp / d > 90 ? 0 : sharp / d > 30 ? 1 : 2)));
    this.ballUniforms.uGlow.value = 0.6 + 5 * b.glow * b.glow;
  }

  /** The lamp that lights a player most: the sun, or one of the floodlights. */
  private light(f: Figure, rel: Vector3, sun: Vector3, flood: number): void {
    const key = f.uniforms.uKey.value as Vector4;
    if (flood < 0.02 || sun.y > 0.1) {
      key.set(sun.x, sun.y, sun.z, -1);
      return;
    }
    let least = Infinity;
    BANKS.forEach((b, i) => {
      const d = (b.x - f.body.place.x) ** 2 + (b.y - f.body.place.y) ** 2 + (b.z - f.body.place.z) ** 2;
      // stay with a lamp until another is clearly nearer
      const v = d * (key.w === i ? 0.8 : 1);
      if (v < least) (least = v), key.set(b.x, b.y, b.z, i);
    });
    const m = this.group.matrixWorld;
    const l = new Vector3(key.x, key.y, key.z).applyMatrix4(m).sub(rel).normalize();
    key.set(l.x, l.y, l.z, key.w);
  }

  /** Draw the shade the players throw on themselves; to be called when all matrices are up to date. */
  shade(sharp: number): void {
    const r = this.stage.renderer;
    const { reversed } = this.stage;
    const auto = r.autoClear;
    r.autoClear = false;
    const [X, Y, L, c] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    for (const [i, f] of this.figures.entries()) {
      const info = f.uniforms.uFigInfo.value as Vector4;
      const key = f.uniforms.uKey.value as Vector4;
      const near = c.setFromMatrixPosition(f.group.matrixWorld).length();
      const seen = f.group.visible && sharp / near > 12 && (key.w >= 0 || key.y > 0.01);
      info.z = seen ? 1 / ACROSS : 0;
      info.w = seen ? 1 / DOWN : 0;
      if (!seen) continue;
      // far away every third frame will do
      if (f.shade.age < 3 && sharp / near < 60 && (this.frame + i) % 3) {
        (f.uniforms.uFigMat.value as Matrix4).multiplyMatrices(f.shade.map, this.own.copy(f.group.matrixWorld).invert());
        continue;
      }
      L.set(key.x, key.y, key.z).normalize();
      X.set(0, 1, 0).cross(L).normalize();
      Y.copy(L).cross(X);
      c.set(0, 0.22, 0.02).applyMatrix4(f.group.matrixWorld);
      const e = 1 / EXTENT;
      const kz = reversed ? 0.5 / RANGE : -1 / RANGE;
      const bz = reversed ? 0.5 : 0;
      const [ox, oy, oz] = [-X.dot(c), -Y.dot(c), -L.dot(c)];
      this.own.set(X.x * e, X.y * e, X.z * e, ox * e, Y.x * e, Y.y * e, Y.z * e, oy * e, L.x * kz, L.y * kz, L.z * kz, oz * kz + bz, 0, 0, 0, 1);
      const h = 0.5 * e;
      const [zk, zb] = [reversed ? kz : kz * 0.5, 0.5];
      const m = f.uniforms.uFigMat.value as Matrix4;
      m.set(X.x * h, X.y * h, X.z * h, ox * h + 0.5, Y.x * h, Y.y * h, Y.z * h, oy * h + 0.5, L.x * zk, L.y * zk, L.z * zk, oz * zk + zb, 0, 0, 0, 1);
      f.shade.map.multiplyMatrices(m, f.group.matrixWorld);
      f.shade.age = 0;
      f.dark.kit[0].visible = sharp / near > 60;
      f.dark.kit[1].visible = !f.dark.kit[0].visible;
      this.vp.value = this.own;
      const [x, y] = [(i % ACROSS) * TILE, Math.floor(i / ACROSS) * TILE];
      this.atlas.viewport.set(x, y, TILE, TILE);
      this.atlas.scissor.set(x, y, TILE, TILE);
      this.atlas.scissorTest = true;
      r.setRenderTarget(this.atlas);
      r.clear(true, true, false);
      r.render(f.caster, this.cam);
    }
    r.setRenderTarget(null);
    r.autoClear = auto;
    this.vp.value = this.stage.vp;
    for (const f of this.figures) {
      f.dark.kit[0].visible = false;
      f.dark.kit[1].visible = true;
    }
  }

  dispose(): void {
    this.atlas.depthTexture?.dispose();
    this.atlas.dispose();
  }
}

/** Three columns to four: the graphics card wants rows of whole words. */
function widen(a: Int16Array): Int16Array {
  const out = new Int16Array((a.length / 3) * 4);
  for (let i = 0, j = 0; i < a.length; i += 3, j += 4) {
    out[j] = a[i];
    out[j + 1] = a[i + 1];
    out[j + 2] = a[i + 2];
  }
  return out;
}
