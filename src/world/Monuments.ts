import { BufferAttribute, BufferGeometry, DepthTexture, DoubleSide, FrontSide, Frustum, GLSL3, GreaterEqualCompare, Group, LessEqualCompare, LinearFilter, Matrix4, Mesh, NearestFilter, OrthographicCamera, RawShaderMaterial, RedFormat, Sphere, UnsignedByteType, UnsignedShortType, Vector2, Vector3, Vector4, WebGLRenderTarget, type IUniform, type Texture } from 'three';
import { LIT, picture } from '../cevgan/Athletes.ts';
import { CASTER_FS } from '../cevgan/kit.glsl.ts';
import type { Engine } from '../engine.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { AIR_GLSL, SNOW_GLSL } from '../sky/air.glsl.ts';
import type { Model, Part } from './monument.ts';
import { BRONZE_FS, LAMPS, MONUMENT_VS, OPEN_LIGHT, PAINTED_FS } from './monuments.glsl.ts';

type Uniforms = Record<string, IUniform>;
/** A place in landmarks.json, monuments (pipeline/landmarks.py). */
interface Site {
  /** Its files in public/data/monuments, how they are drawn, and metres (right, up, back) that one is moved away from where it was built. */
  files: [name: string, how: 'bronze' | 'painted', off?: [number, number, number]][];
  /** Origin of the frame of the models, world metres; degrees clockwise from north that they look to. */
  at: [number, number, number];
  heading: number;
  /** Side of its own shadow map in texels. */
  shadow: number;
  /** Strength of the light that comes from all around at night. */
  flood: number;
  /** Floodlights: place in the frame of the models, strength, below zero for those that shine up from the ground (pipeline/monument/lamps.py). */
  lamps?: [number, number, number, number][];
  /** Heights that the lamps above and those on the ground are turned to, and how much of the general light at night is left beside them. */
  aim?: [number, number];
  spill?: number;
  /** Half the breadth and the height of what stands in the middle and keeps the light of the lamps from the other side. */
  body?: [number, number];
  /** Albedo of the ground around it, which throws light up; without it that of the land. */
  floor?: [number, number, number];
}
/** Metres within which the fine levels are fetched, within which they can be seen, and beyond which they are given up again. They show from about 200 m; the rest is the head start of a rider at full speed. */
const [FETCH, SEEN, KEEP] = [1600, 400, 6000];
/** After so many failures a place stays in its simplest form. */
const TRIES = 4;
/** Square pixels a triangle may have on the screen: the pictures carry the fine shapes, only outlines show the triangles. */
const [GRAIN, BARE] = [7, 2.5];

/** What is drawn, and what throws the shade. */
interface Shape {
  bright: Mesh[];
  dark: Mesh[];
  /** Triangles a square metre. */
  dense: number;
}
interface Figure {
  /** In the frame of the place. */
  middle: Vector3;
  radius: number;
  /** Finest first. */
  levels: Shape[];
}
interface Statue {
  name: string;
  painted: boolean;
  off: Vector3;
  /** All of it in its simplest form, there from the start. */
  far: Shape;
  /** The fine levels: one figure, or many that share their shapes and are looked at each on its own. */
  figures: Figure[];
}
interface Place {
  site: Site;
  statues: Statue[];
  middle: Vector3;
  radius: number;
  /** How far its highest point is above the middle. */
  top: number;
  group: Group;
  caster: Group;
  uniforms: Uniforms;
  /** Points of its simplest form, for the measures of the shadow map. */
  cloud: Float32Array;
  /** Its own shadow map, made when it comes near. */
  target: WebGLRenderTarget | null;
  /** Breadth and height of what the map covers, and the larger side of a texel, metres. */
  size: Vector3;
  /** How far off its surface each level asks the map: it is drawn from the finest one, and a coarser one lies partly behind that. */
  hugs: { value: Vector2; stray: number }[];
  /** From the frame of the place into its shadow map, and the sun the map was drawn for. */
  map: Matrix4;
  lit: Vector3;
  loading: Promise<void> | null;
  tries: number;
  ready: boolean;
}

/** Statues that are looked at from close by: levels of detail, pictures of their fine shapes, and a shadow map of their own. */
export class Monuments {
  readonly group = new Group();
  readonly shadowGroup = new Group();
  private readonly places: Place[] = [];
  /** Shared by all casters: the engine's own light matrix, exchanged while an own map is drawn. */
  private readonly vp: IUniform<Matrix4>;
  private readonly cam = new OrthographicCamera();
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly ball = new Sphere();
  private readonly m = new Matrix4();
  /** The far levels on their way to the graphics card. Nothing is drawn before that, or the flight would stall when a statue first shows. */
  private start: Promise<void> = Promise.resolve();
  private begun = false;
  /** Stands in for the maps that are not there. */
  private readonly none: { own: unknown; near: unknown };
  /** Fine levels and pictures by name: a head can stand on two bodies. */
  private readonly stock = new Map<string, Promise<[Model, Texture, Texture]>>();

  constructor(private readonly engine: Engine, private readonly base: string) {
    this.vp = { value: engine.objects.vp };
    this.none = { own: engine.objects.uniforms.uObjShadow.value, near: engine.shared.uNearShadow.value };
    engine.scene.add(this.group);
    engine.objects.add(this.shadowGroup);
    engine.onAdvance.push(() => this.advance());
  }

  /** The far level of everything, during the start of the app. A place whose files cannot be had is left out. */
  async init(): Promise<void> {
    const res = await fetch(`${this.base}landmarks.json`);
    if (!res.ok) return;
    const { monuments = [] } = (await res.json()) as { monuments?: Site[] };
    const far = await Promise.all(monuments.map((s) => {
      const all = () => Promise.all(s.files.map(([name]) => this.read(`${name}-far`, 'high')));
      return all().catch(all).catch((e: unknown) => this.tell(s, e));
    }));
    monuments.forEach((s, i) => far[i] && this.places.push(this.build(s, far[i])));
    this.start = this.engine.upload([this.group], [this.shadowGroup]).then(() => void (this.begun = true));
    this.start.catch((e: unknown) => console.error('The monuments cannot be shown', e));
  }

  /** Whether the fine levels of what will be seen at the camera are there. */
  get idle(): boolean {
    const { x, z } = this.engine.position;
    return this.settled(x, z);
  }

  /** Whether the fine levels that will be seen at a place are there; if not they are fetched. */
  settled(x: number, z: number): boolean {
    return this.places.map((o) => {
      const far = Math.hypot(x - o.site.at[0], z - o.site.at[2]);
      if (o.ready || o.tries >= TRIES || far > FETCH) return true;
      this.prepare(o, far);
      return far > SEEN;
    }).every(Boolean);
  }

  /** Fetches the fine levels of a place. A failure is followed by a pause and another try; after the last one the flight goes on with the far level. */
  private prepare(o: Place, far: number): void {
    if (o.ready || o.loading || o.tries >= TRIES) return;
    o.loading = this.load(o, far > SEEN ? 'low' : 'high').catch(async (e: unknown) => {
      this.strip(o);
      if (++o.tries >= TRIES) this.tell(o.site, e);
      else await new Promise((r) => setTimeout(r, 1500 * o.tries));
    }).finally(() => (o.loading = null));
  }

  private tell(s: Site, e: unknown): null {
    console.error(`The monument ${s.files[0][0]} could not be loaded`, e);
    return null;
  }

  private async read(name: string, priority: RequestPriority): Promise<Model> {
    const worker = new Worker(new URL('./monument.worker.ts', import.meta.url), { type: 'module' });
    try {
      return await new Promise<Model>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<Model | { error: string }>) => ('error' in e.data ? reject(new Error(e.data.error)) : resolve(e.data));
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage([new URL(`${this.base}monuments/${name}.bin`, location.href).href, priority]);
      });
    } finally {
      worker.terminate();
    }
  }

  private build(site: Site, far: Model[]): Place {
    const { shared } = this.engine;
    // one ball around everything that stands here
    const at = far.map((m, i) => new Vector3(...m.middle).add(new Vector3(...(site.files[i][2] ?? [0, 0, 0]))));
    const middle = at.reduce((s, m) => s.add(m), new Vector3()).divideScalar(far.length);
    const radius = Math.max(...far.map((m, i) => middle.distanceTo(at[i]) + m.radius));
    const uniforms: Uniforms = {
      ...shared, uShadowVP: this.vp, uFigShadow: { value: this.none.own }, // not read before the own map is there, but the shader refers to one from its first frame on
      uFigMat: { value: new Matrix4() }, uFigInfo: { value: new Vector4() }, uKey: { value: new Vector4(0, 1, 0, -1) },
      uLift: { value: radius * 2 }, uNear: { value: 1 }, uFlood: { value: site.flood }, uFloor: { value: new Vector3(...(site.floor ?? [0.12, 0.115, 0.09])) },
      uAim: { value: new Vector2(...(site.aim ?? [0, 0])) },
      uLamps: { value: Array.from({ length: LAMPS }, (_, i) => new Vector4(...(site.lamps?.[i] ?? [0, 0, 0, 0]))) },
    };
    const top = Math.max(...far.map((m, i) => at[i].y - middle.y + m.top));
    const cloud = Float32Array.from(far.flatMap((m, i) => m.levels.flat().flatMap(({ pos }) => Array.from({ length: (pos.length / 4) * 3 }, (_, k) => pos[Math.floor(k / 3) * 4 + (k % 3)] * m.unit + at[i].getComponent(k % 3)))));
    const o: Place = { site, statues: [], middle, radius, top, group: new Group(), caster: new Group(), uniforms, cloud, target: null, size: new Vector3(1, 1, 0.001), hugs: [], map: new Matrix4(), lit: new Vector3(), loading: null, tries: 0, ready: false };
    this.group.add(o.group);
    this.shadowGroup.add(o.caster);
    far.forEach((m, i) => {
      const [name, how, off = [0, 0, 0]] = site.files[i];
      const s = { name, painted: how === 'painted', off: new Vector3(...off) };
      o.statues.push({ ...s, far: this.add(o, s, m, '#define FAR\n', {})[0].levels[0], figures: [] });
    });
    return o;
  }

  /** defines stand in the text of the shader, because engine.upload tells programs apart by their text alone. */
  private add(o: Place, s: Pick<Statue, 'painted' | 'off'>, model: Model, defines: string, more: Uniforms): Figure[] {
    const uniforms: Uniforms = { ...o.uniforms, ...more, uMiddle: { value: new Vector3(...model.middle).add(s.off) }, uStep: { value: model.unit } }; // each file has its own steps, the rest is shared
    const paint = model.levels.map((_, i) => {
      const uHug = { value: new Vector2(), stray: model.stray[i] };
      o.hugs.push(uHug);
      return new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { ...uniforms, uHug }, side: FrontSide, vertexShader: PRECISION + defines + AIR_GLSL + MONUMENT_VS, fragmentShader: LIT.replace(PRECISION, `${PRECISION}#define HUG\n${defines}`) + SNOW_GLSL + OPEN_LIGHT + (s.painted ? PAINTED_FS : BRONZE_FS) });
    });
    const shadow = new RawShaderMaterial({ glslVersion: GLSL3, uniforms, side: DoubleSide, colorWrite: false, vertexShader: PRECISION + '#define CASTER\n' + AIR_GLSL + MONUMENT_VS, fragmentShader: PRECISION + CASTER_FS });
    const shape = (p: Part): BufferGeometry => {
      const g = new BufferGeometry();
      g.setAttribute('aPos', new BufferAttribute(p.pos, 4));
      g.setAttribute('aNor', new BufferAttribute(p.nor, 4, true));
      g.setAttribute('aUv', new BufferAttribute(p.uv, 2));
      if (defines) g.setAttribute('aTint', new BufferAttribute(p.tint ?? new Uint8Array((p.nor.length / 4) * 3).fill(128), 3, true));
      g.setIndex(new BufferAttribute(p.index, 1));
      return g;
    };
    const shapes = model.levels.map((l) => l.map(shape));
    const dense = model.levels.map((l) => l.reduce((n, p) => n + p.index.length / 3, 0) / model.area);
    return (model.stand ?? [[0, 0, 0, 0, 0, 1] as const]).map(([who, x, y, z, turn, scale]) => {
      const mesh = (g: BufferGeometry, m: RawShaderMaterial, to: Group): Mesh => {
        const o = new Mesh(g, m);
        o.position.set(x, y, z);
        o.rotation.y = turn;
        o.scale.setScalar(scale);
        o.frustumCulled = false; // without "position" three.js cannot measure it
        o.renderOrder = 0.4;
        o.visible = false;
        to.add(o);
        return o;
      };
      const own = (l: BufferGeometry[], i: number) => (model.of ? l.filter((_, k) => model.of![i][k] === who) : l);
      return {
        middle: new Vector3(...model.middle).add(s.off).multiplyScalar(scale).applyAxisAngle(new Vector3(0, 1, 0), turn).add(new Vector3(x, y, z)),
        radius: model.radius * scale,
        levels: shapes.map((l, i) => ({ bright: own(l, i).map((g) => mesh(g, paint[i], o.group)), dark: own(l, i).map((g) => mesh(g, shadow, o.caster)), dense: dense[i] })),
      };
    });
  }

  /** 16 bits are enough for its depth: steps of a fifth of a millimetre. */
  private ownMap(side: number): WebGLRenderTarget {
    const { renderer, reversed } = this.engine;
    const depth = new DepthTexture(side, side, UnsignedShortType);
    depth.compareFunction = reversed ? GreaterEqualCompare : LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    const target = new WebGLRenderTarget(side, side, { format: RedFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: depth, generateMipmaps: false });
    renderer.initRenderTarget(target);
    return target;
  }

  private async load(o: Place, priority: RequestPriority): Promise<void> {
    const { anisotropy, statues } = this.engine.quality;
    const all = (name: string) => {
      const have = this.stock.get(name);
      if (have) return have;
      const files = Promise.all([this.read(name, priority), ...['form', 'look'].map((k) => picture(`${this.base}monuments/${name}-${k}.webp`, anisotropy, statues, priority))] as [Promise<Model>, Promise<Texture>, Promise<Texture>]);
      this.stock.set(name, files);
      files.catch(() => this.stock.delete(name));
      return files;
    };
    const data = await Promise.all(o.statues.map((s) => all(s.name)));
    o.statues.forEach((s, i) => {
      const [model, form, look] = data[i];
      s.figures = this.add(o, s, model, '', { uForm: { value: form }, uLook: { value: look } });
    });
    // one place after the other: Safari holds up the next frame until every program that was begun is compiled
    const turn = this.start.then(() => this.engine.upload([o.group], [o.caster]));
    this.start = turn.catch(() => {});
    await turn;
    o.target = this.ownMap(Math.round(o.site.shadow * Math.min(1, statues / 2048)));
    o.uniforms.uFigShadow.value = o.target.depthTexture;
    o.lit.set(0, 0, 0);
    o.ready = true;
  }

  /** Nothing but its far level is left of a place. The programs stay, so that coming back costs no more than the files. */
  private strip(o: Place): void {
    for (const m of o.statues.flatMap((s) => s.figures.flatMap((f) => f.levels.flatMap((l) => [...l.bright, ...l.dark])))) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    for (const s of o.statues) s.figures = [];
    o.hugs.length = o.statues.length; // those of the far levels came first
    o.target?.depthTexture?.dispose();
    o.target?.dispose();
    o.target = null;
    o.uniforms.uFigShadow.value = this.none.own;
    o.ready = false;
  }

  /** The rider has left the town: the memory is given back, and what could not be had is tried again when they return. */
  private leave(): void {
    for (const o of this.places) {
      this.strip(o);
      o.tries = 0;
    }
    this.engine.shared.uNearShadow.value = this.none.near;
    for (const files of this.stock.values()) void files.then(([, form, look]) => { form.dispose(); look.dispose(); });
    this.stock.clear();
  }

  /** Before the shadows are drawn; the camera of this frame already stands. */
  private advance(): void {
    const e = this.engine;
    const { camera: cam, position: p } = e;
    const sun = e.atmosphere.sunDir;
    const sharp = e.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m, cam.coordinateSystem, (cam as unknown as { reversedDepth: boolean }).reversedDepth);
    this.around();
    const near = this.engine.shared.uNearMid.value as Vector4;
    near.w = 0;
    let least = Infinity;
    let nearest = Infinity;
    for (const o of this.places) {
      const { at, heading } = o.site;
      for (const g of [o.group, o.caster]) {
        g.position.set(at[0] - p.x, at[1] - p.y, at[2] - p.z);
        g.rotation.y = (-heading * Math.PI) / 180;
        g.updateMatrixWorld(true);
      }
      const { center } = this.sphere;
      center.copy(o.middle).applyMatrix4(o.group.matrixWorld);
      const far = center.length();
      this.sphere.radius = o.radius + (far * far) / 1.4e7; // it sinks behind the curve of the Earth
      nearest = Math.min(nearest, far);
      if (far < FETCH) this.prepare(o, far);
      const seen = this.begun && far < e.quality.buildings && this.frustum.intersectsSphere(this.sphere);
      const size = sharp / Math.max(far - o.radius, 0.5); // pixels a metre at its nearest point
      for (const s of o.statues) {
        const close = o.ready && (size * size) / s.far.dense > BARE;
        for (const m of s.far.bright) m.visible = seen && !close;
        for (const m of s.far.dark) m.visible = this.begun && far < 3000; // the wide maps of the engine need no more
        for (const { middle, radius, levels } of s.figures) {
          const { center: c } = this.ball.set(middle, radius);
          c.applyMatrix4(o.group.matrixWorld);
          let level = -1;
          if (seen && close && this.frustum.intersectsSphere(this.ball)) {
            const px = sharp / Math.max(c.length() - radius, 0.5);
            level = levels.length - 1;
            while (level > 0 && (px * px) / levels[level].dense > GRAIN) level--;
          }
          levels.forEach((l, i) => l.bright.forEach((m) => (m.visible = i === level)));
        }
      }
      o.uniforms.uNear.value = size > 100 && o.ready ? 2 : 1; // more than 1: clouds are carried on behind its edges (sky/Clouds.ts)
      const on = this.begun && o.ready && size > 12 && sun.y > 0.01; // in view or not: its shade may be
      this.shade(o, on, sun);
      if (on && far < least) {
        // the ground around it takes its shade from the same map (structures.glsl.ts)
        least = far;
        near.set(center.x, center.y, center.z, o.radius);
        (e.shared.uNearSize.value as Vector4).set(o.top, o.size.x, o.size.y, o.size.z);
        (e.shared.uNearMat.value as Matrix4).copy(o.uniforms.uFigMat.value as Matrix4);
        e.shared.uNearShadow.value = o.uniforms.uFigShadow.value;
      }
    }
    if (nearest > KEEP && this.places.some((o) => o.ready || o.tries) && !this.places.some((o) => o.loading)) this.leave();
  }

  /** The lamps of the nearest statue also light what stands around it (structures.glsl.ts). */
  private around(): void {
    const { position: p, shared: u } = this.engine;
    const far = (o: Place): number => Math.hypot(o.site.at[0] - p.x, o.site.at[2] - p.z);
    const lit = this.places.filter((o) => o.site.lamps && o.site.aim);
    const mid = u.uSpotMid.value as Vector4;
    mid.w = 0;
    if (!lit.length || !(u.uNight.value as number)) return;
    const o = lit.reduce((a, b) => (far(b) < far(a) ? b : a));
    const { at, heading, lamps = [], aim = [0, 0], spill = 0, body = [1, 0] } = o.site;
    mid.set(at[0] - p.x, at[1] - p.y, at[2] - p.z, Math.min(1, Math.max(0, (160 - far(o)) / 60)));
    (u.uSpotAim.value as Vector3).set(aim[0], aim[1], spill);
    (u.uSpotBody.value as Vector2).set(body[0], body[1]);
    const [c, s] = [Math.cos((heading * Math.PI) / 180), Math.sin((heading * Math.PI) / 180)];
    (u.uSpots.value as Vector4[]).forEach((v, i) => {
      const [x, y, z, w] = lamps[i] ?? [0, 0, 0, 0];
      v.set(mid.x + x * c - z * s, mid.y + y, mid.z + x * s + z * c, w);
    });
  }

  /** Where the shadow map has its middle along a direction (turned round), and one over half its width there. The fine shape stands out a little from the simple one, and towards the rim the ground takes the shade of the wide maps. */
  private span(o: Place, a: Vector3): [number, number] {
    const m = o.group.matrixWorld.elements;
    const [x, y, z, t] = [0, 4, 8, 12].map((i) => a.x * m[i] + a.y * m[i + 1] + a.z * m[i + 2]);
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = 0; i < o.cloud.length; i += 3) {
      const d = o.cloud[i] * x + o.cloud[i + 1] * y + o.cloud[i + 2] * z;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    return [-(lo + hi) / 2 - t, 1 / ((hi - lo) * 0.545 + 0.06)];
  }

  /** The shade a statue throws on itself. It never moves, so a map lasts until the sun has moved. */
  private shade(o: Place, on: boolean, sun: Vector3): void {
    (o.uniforms.uFigInfo.value as Vector4).set(0, 0, on ? 1 : 0, on ? 1 : 0);
    if (!on) return;
    (o.uniforms.uKey.value as Vector4).set(sun.x, sun.y, sun.z, -1);
    if (o.lit.distanceToSquared(sun) > 1e-7) {
      o.lit.copy(sun);
      const { renderer: r, reversed } = this.engine;
      const L = sun.clone().normalize();
      const X = new Vector3(0, 1, 0).cross(L).normalize();
      const Y = L.clone().cross(X);
      const [[ox, kx], [oy, ky], [oz, r1]] = [X, Y, L].map((a) => this.span(o, a));
      const side = o.target!.width;
      o.size.set(2 / kx, 2 / ky, 2 / (Math.min(kx, ky) * side));
      const texel = Math.max(o.size.z, 0.001);
      for (const { value, stray } of o.hugs) value.set(Math.max(2.2 * texel, 2 * stray), Math.max(1.5 * texel, 1.4 * stray)); // a little more than its texels are wide
      const kz = reversed ? 0.5 * r1 : -r1;
      const clip = new Matrix4().set(X.x * kx, X.y * kx, X.z * kx, ox * kx, Y.x * ky, Y.y * ky, Y.z * ky, oy * ky, L.x * kz, L.y * kz, L.z * kz, oz * kz + (reversed ? 0.5 : 0), 0, 0, 0, 1);
      const [hx, hy, zk] = [0.5 * kx, 0.5 * ky, reversed ? kz : kz * 0.5];
      this.m.set(X.x * hx, X.y * hx, X.z * hx, ox * hx + 0.5, Y.x * hy, Y.y * hy, Y.z * hy, oy * hy + 0.5, L.x * zk, L.y * zk, L.z * zk, oz * zk + 0.5, 0, 0, 0, 1);
      o.map.multiplyMatrices(this.m, o.group.matrixWorld);
      const coarse = o.statues.flatMap((s) => s.far.dark);
      const fine = o.statues.flatMap((s) => s.figures.flatMap((f) => f.levels[0].dark));
      const were = coarse.map((m) => m.visible);
      for (const m of coarse) m.visible = false;
      for (const m of fine) m.visible = true;
      const auto = r.autoClear;
      r.autoClear = false;
      this.vp.value = clip;
      r.setRenderTarget(o.target);
      r.clear(true, true, false);
      r.render(o.caster, this.cam);
      r.setRenderTarget(null);
      this.vp.value = this.engine.objects.vp;
      r.autoClear = auto;
      for (const m of fine) m.visible = false;
      coarse.forEach((m, i) => (m.visible = were[i]));
    }
    (o.uniforms.uFigMat.value as Matrix4).multiplyMatrices(o.map, this.m.copy(o.group.matrixWorld).invert());
  }
}
