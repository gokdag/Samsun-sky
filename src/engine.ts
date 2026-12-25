import { DataTexture, DepthTexture, FloatType, Frustum, HalfFloatType, LinearFilter, Matrix4, NoToneMapping, PerspectiveCamera, RedFormat, RGBAFormat, Scene, SRGBColorSpace, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, type InstancedBufferGeometry, type IUniform, type Mesh, type Object3D, type RawShaderMaterial, type Texture } from 'three';
import { QUALITY, type Quality, type QualityName } from './core/quality.ts';
import { gridConvergence, worldToLonLat } from './core/geo.ts';
import { TileStore, type Manifest } from './data/TileStore.ts';
import { makeNoiseTexture } from './gfx/noise.ts';
import { makeWaveTexture } from './gfx/waves.ts';
import { Post } from './gfx/Post.ts';
import { Air } from './sky/Air.ts';
import { Atmosphere } from './sky/Atmosphere.ts';
import { Clouds } from './sky/Clouds.ts';
import { createSky } from './sky/Sky.ts';
import { sunPosition } from './sky/sun.ts';
import { ObjectShadow } from './sky/ObjectShadow.ts';
import { TerrainShadow } from './sky/TerrainShadow.ts';
import { Buildings } from './world/Buildings.ts';
import { HeightField } from './world/HeightField.ts';
import { loadGround } from './world/ground.ts';
import { AXIS } from './cevgan/pitch.ts';
import { Broom } from './flight/Broom.ts';
import { Lightning } from './weather/Lightning.ts';
import { Precipitation } from './weather/Precipitation.ts';
import { Forest } from './world/Forest.ts';
import { Lamps } from './world/Lamps.ts';
import { Monuments } from './world/Monuments.ts';
import { LAMPS } from './world/monuments.glsl.ts';
import { Movers } from './world/Movers.ts';
import { Structures } from './world/Structures.ts';
import { Terrain } from './world/Terrain.ts';
import { Undergrowth } from './world/Undergrowth.ts';

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  base: string;
  quality: QualityName;
  /** Fixed output size; otherwise the canvas follows its CSS size. */
  size?: [number, number];
  pixelRatio?: number;
}

/** Renderer, streamed world and light. The camera always sits at the render-space origin. */
export class Engine {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(64, 16 / 9, 0.08, 600000);
  readonly position = new Vector3(28000, 900, -2000); // world metres (doubles on the CPU)
  readonly scene = new Scene();
  /** Fine things in the air, drawn after the clouds: a cloud far behind them must not cover them. */
  readonly overlay = new Scene();
  readonly quality: Quality;
  readonly store: TileStore;
  readonly terrain: Terrain;
  readonly heights: HeightField;
  readonly atmosphere: Atmosphere;
  /** Clouds, rain, haze, wind and snow over the region. */
  readonly air = new Air(0.36);
  readonly lightning = new Lightning();
  readonly shadow: TerrainShadow;
  readonly post: Post;
  readonly forest: Forest;
  readonly buildings: Buildings;
  /** Bridges, tunnels, the airport and landmarks. */
  readonly structures: Structures;
  /** Statues that are looked at from close by. */
  readonly monuments: Monuments;
  /** Lights that are seen from afar as points. */
  readonly lamps: Lamps;
  /** Flags, cable car, birds, animals, wind turbines. */
  readonly movers: Movers;
  readonly undergrowth: Undergrowth;
  readonly objects: ObjectShadow;
  readonly clouds: Clouds;
  readonly broom: Broom;
  readonly precipitation: Precipitation;
  private readonly forward = new Vector3();
  readonly shared: Record<string, IUniform>;
  readonly reversed: boolean;
  time = 0;
  date = new Date(Date.UTC(2026, 6, 28, 5, 10));
  sunElevation = 0;
  sunAzimuth = 0;
  autoExposure = 1;
  /** Slow correction from what the rider actually sees, e.g. in the shade of a cloud. */
  adaptation = 1;
  /** Read the image brightness back immediately; needed for frame-exact offline rendering. */
  syncAdaptation = false;
  exposureBias = 1;
  /** Resolution factor on top of the pixel ratio, lowered by the app when the GPU falls behind. */
  scale = 1;
  width = 0;
  height = 0;
  frameId = 0;
  /** Called before anything is drawn: move what throws shadows here. */
  readonly onAdvance: ((dt: number) => void)[] = [];
  readonly onRender: ((dt: number) => void)[] = [];
  private target!: WebGLRenderTarget;
  private readonly frustum = new Frustum();
  private readonly m = new Matrix4();
  private sunKey = '';
  /** Light of the sun on level ground and of the open sky. */
  private daylight: [number, number] = [6, 1.5];
  /** Walls and roofs hide the whole landscape in this direction (cevgan/Arena.ts). */
  enclosed = false;
  /** Daylight that reaches the ground here, clouds included, in the units of the sun. */
  brightness = 12;
  /** How much further the eye opens because of the clouds. */
  private gloom = 1;

  static async create(o: EngineOptions): Promise<Engine> {
    const res = await fetch(`${o.base}manifest.json`);
    if (!res.ok) throw new Error(`World data is missing (${res.status}). Run: npm run data`);
    const manifest = (await res.json()) as Manifest;
    const e = new Engine(o, manifest);
    e.terrain.uniforms.uGround.value = await loadGround(o.base, e.quality.anisotropy);
    await Promise.all([e.buildings.init(), e.structures.init(), e.lamps.init(o.base), e.movers.init(), e.monuments.init()]);
    return e;
  }

  private constructor(private readonly options: EngineOptions, readonly manifest: Manifest) {
    this.quality = { ...QUALITY[options.quality] };
    const r = new WebGLRenderer({ canvas: options.canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
    this.renderer = r;
    r.toneMapping = NoToneMapping;
    r.outputColorSpace = SRGBColorSpace;
    r.autoClear = false;
    r.info.autoReset = false;
    r.setPixelRatio(1);
    this.reversed = (r.capabilities as unknown as { reversedDepthBuffer: boolean }).reversedDepthBuffer;
    this.atmosphere = new Atmosphere(r);
    this.store = new TileStore(r, options.base, manifest, this.quality);
    this.shadow = new TerrainShadow(r, this.store, this.quality.shadowSize);
    this.store.onHeight = () => this.shadow.invalidate();
    const white = new DataTexture(new Uint8Array([255]), 1, 1, RedFormat, UnsignedByteType);
    white.needsUpdate = true;
    this.objects = new ObjectShadow(r, this.quality.objectShadow, this.reversed);
    this.shared = {
      ...this.atmosphere.uniforms,
      ...this.shadow.uniforms,
      ...this.objects.uniforms,
      ...this.air.uniforms,
      ...this.lightning.uniforms,
      uNight: { value: 0 },
      uNoise: { value: makeNoiseTexture(512) },
      uWaves: { value: makeWaveTexture() },
      uTime: { value: 0 },
      uWind: { value: new Vector2(0.55, 0.35) },
      uCloudShadow: { value: white },
      uCloudWin: { value: new Vector4(0, 0, 1e-5, 0) },
      uCirrusTex: { value: null },
      uGround: { value: null },
      uArena: { value: new Vector4(1e6, 1e6, 0, 0) },
      uArenaAxis: { value: new Vector2(...AXIS) },
      uSpots: { value: Array.from({ length: LAMPS }, () => new Vector4()) },
      uSpotMid: { value: new Vector4() },
      uSpotAim: { value: new Vector3() },
      uSpotBody: { value: new Vector2(1, 1) },
      uNearShadow: { value: this.objects.uniforms.uObjShadow.value }, // any depth map will do until a statue has drawn its own
      uNearMat: { value: new Matrix4() },
      uNearMid: { value: new Vector4() },
      uNearSize: { value: new Vector4(1, 1, 1, 1) },
    };
    this.terrain = new Terrain(this.store, this.shared);
    this.shared.uCam = this.terrain.uniforms.uCam;
    this.shared.uCurv = this.terrain.uniforms.uCurv;
    this.scene.add(this.terrain.mesh);
    this.clouds = new Clouds(r, this.shared, this.air, { steps: this.quality.cloudSteps, scale: this.quality.cloudScale }, this.shadow.far.height.texture, this.shadow.uniforms.uShadowWinF as IUniform<Vector4>);
    this.shared.uCloudShadow.value = this.clouds.shadowTexture;
    this.shared.uCirrusTex.value = this.clouds.cirrusTexture;
    const sky = createSky(this.shared, this.reversed);
    sky.renderOrder = 1000;
    this.scene.add(sky);
    this.heights = new HeightField(this.store);
    this.forest = new Forest(r, this.store, this.shared, this.heights, this.quality, this.reversed, this.objects);
    this.buildings = new Buildings(options.base, this.shared, this.quality.buildings, this.objects.vp);
    this.scene.add(this.buildings.group);
    this.structures = new Structures(options.base, this.shared, this.quality.buildings, this.objects.vp);
    this.scene.add(this.structures.group);
    this.lamps = new Lamps(this.shared);
    this.scene.add(this.lamps.mesh);
    this.movers = new Movers(options.base, this.shared, this.objects.vp);
    this.scene.add(this.movers.group);
    this.objects.add(this.forest.shadowGroup);
    this.objects.add(this.buildings.shadowGroup);
    this.objects.add(this.structures.shadowGroup);
    this.objects.add(this.movers.shadowGroup);
    this.monuments = new Monuments(this, options.base);
    this.store.onEvict = (t) => this.forest.evict(t);
    this.scene.add(this.forest.group);
    this.undergrowth = new Undergrowth(this.store, this.shared, this.quality.undergrowth, this.quality.samples > 0);
    this.scene.add(this.undergrowth.group);
    this.broom = new Broom(this.shared);
    this.broom.group.visible = false;
    this.scene.add(this.broom.group);
    this.precipitation = new Precipitation(this.shared, this.quality.drops);
    this.overlay.add(this.precipitation.mesh);
    this.post = new Post(r);
    this.camera.rotation.order = 'YXZ';
    this.resize();
  }

  resize(): void {
    const c = this.options.canvas;
    const pr = this.options.pixelRatio ?? Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio) * this.scale;
    const w = this.options.size?.[0] ?? Math.max(2, Math.round(c.clientWidth * pr));
    const h = this.options.size?.[1] ?? Math.max(2, Math.round(c.clientHeight * pr));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    const depth = new DepthTexture(w, h, FloatType);
    this.target = new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, samples: this.quality.samples, depthTexture: depth, generateMipmaps: false });
    this.post.resize(w, h);
    this.clouds.resize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Depth of the current picture, for things drawn after it. */
  get depth(): DepthTexture {
    return this.target.depthTexture!;
  }

  /**
   * Prepare new objects for their first appearance, so that the flight does not stutter when they show up.
   * late: those drawn after the clouds.
   */
  async warm(objects: Object3D[], late: Object3D[]): Promise<void> {
    const r = this.renderer;
    const all = [...objects.map((o) => [o, false] as const), ...late.map((o) => [o, true] as const)];
    const shown = <T>(o: Object3D, over: boolean, use: () => T): T => {
      const was = o.visible;
      o.visible = true;
      r.setRenderTarget(over && this.clouds.drawn ? this.clouds.drawn : this.target);
      const result = use();
      r.setRenderTarget(null);
      o.visible = was;
      return result;
    };
    // One at a time: Safari holds up the next picture until everything that was begun is compiled.
    for (const [o, over] of all) {
      await shown(o, over, () => r.compileAsync(o, this.camera, this.scene));
      // The driver finishes its work at the first use. Spend that time on a picture that is cleared before anyone sees it.
      await new Promise(requestAnimationFrame);
      shown(o, over, () => r.render(o, this.camera));
    }
  }

  /**
   * The same for something large, with all its levels of detail, whether shown or not: every program, picture and shape goes to the
   * graphics card, a little with each frame. casters: what is drawn into the shadow maps.
   */
  async upload(objects: Object3D[], casters: Object3D[]): Promise<void> {
    const r = this.renderer;
    const next = () => new Promise(requestAnimationFrame);
    const list = (from: Object3D[]) => from.flatMap((o) => {
      const out: Mesh[] = [];
      o.traverse((m) => (m as Mesh).isMesh && out.push(m as Mesh));
      return out;
    });
    const all = [...list(objects).map((m) => [m, false] as const), ...list(casters).map((m) => [m, true] as const)];
    const known = new Set<string>();
    const pictures = new Set<Texture>();
    for (const [m, dark] of all) {
      const paint = m.material as RawShaderMaterial;
      for (const { value } of Object.values(paint.uniforms)) if ((value as Texture | null)?.isTexture && !(value as Texture).isRenderTargetTexture && !(value as DepthTexture).isDepthTexture) pictures.add(value as Texture);
      const key = `${paint.vertexShader}${paint.fragmentShader}${paint.side}${paint.transparent}${paint.alphaToCoverage}${dark}`;
      if (known.has(key)) continue;
      known.add(key);
      // one at a time: Safari holds up the next picture until everything that was begun is compiled
      r.setRenderTarget(this.target);
      const compiled = r.compileAsync(m, this.camera, this.scene);
      r.setRenderTarget(null);
      await compiled;
      await next();
    }
    for (const t of pictures) {
      const { textures } = r.info.memory;
      r.initTexture(t);
      if (r.info.memory.textures > textures) await next();
    }
    let since = performance.now();
    let many = 0;
    for (const [m, dark] of all) {
      const g = m.geometry as InstancedBufferGeometry;
      const [was, count] = [m.visible, g.instanceCount];
      m.visible = true;
      if (count === 0) g.instanceCount = 1;
      if (dark) this.objects.touch(m);
      else {
        r.setRenderTarget(this.target);
        r.render(m, this.camera);
        r.setRenderTarget(null);
      }
      m.visible = was;
      if (count === 0) g.instanceCount = 0;
      if (++many < 8 && performance.now() - since < 4) continue;
      await next();
      since = performance.now();
      many = 0;
    }
  }

  /** heading: degrees clockwise from north, pitch: degrees above the horizon, roll: degrees. */
  look(heading: number, pitch: number, roll = 0): void {
    this.camera.rotation.set((pitch * Math.PI) / 180, (-heading * Math.PI) / 180, (-roll * Math.PI) / 180, 'YXZ');
  }

  private updateSun(): void {
    const p = worldToLonLat(this.position.x, this.position.z);
    const k = `${this.date.getTime()}|${p.lon.toFixed(2)}|${p.lat.toFixed(2)}`;
    if (k === this.sunKey) return;
    this.sunKey = k;
    const s = sunPosition(this.date, p.lat, p.lon);
    const az = s.azimuth - gridConvergence(p.lon, p.lat);
    this.sunElevation = s.elevation;
    this.sunAzimuth = s.azimuth;
    const el = Math.max(s.elevation, -0.12);
    this.atmosphere.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    // Exposure follows the light a horizontal surface receives, with incomplete adaptation at dusk.
    const airmass = 1 / Math.max(0.03, Math.sin(Math.max(el, 0.001)) + 0.15 * (((Math.max(el, 0) * 180) / Math.PI + 3.885) ** -1.253));
    const direct = 12 * Math.exp(-0.2 * Math.min(airmass, 30)) * Math.max(0, Math.sin(el));
    const diffuse = 1.9 * Math.max(0.02, Math.min(1, (el + 0.09) / 0.5));
    this.daylight = [direct, diffuse];
  }

  /** What the weather does to light and wind where the rider is. */
  private weather(dt: number): void {
    const { air } = this;
    air.update(dt, this.position, this.atmosphere.sunDir.y);
    this.lightning.update(dt, this.position, air);
    const [direct, diffuse] = this.daylight;
    const { sun, over, glow } = air.light;
    const light = direct * sun + diffuse * (1 - over) + (direct + diffuse) * over * glow;
    // the eye makes up for only part of what clouds take away: a rainy day stays a dark day
    this.brightness = light;
    this.gloom = ((direct + diffuse) / light) ** 0.6;
    this.autoExposure = (4.3 / (direct + diffuse) ** 0.82) * this.gloom;
    // the air below clouds is lit by them and not by the sun
    (this.atmosphere.uniforms.uShade.value as Vector2).set(1 - over + over * Math.min(1, light / (direct + diffuse)), over * 0.25);
    // Slope of the waves after Cox and Munk (1954): 0.65 is a breeze of 5 m/s.
    const { windE, windN } = air.here;
    const speed = Math.hypot(windE, windN);
    const k = Math.max(0.02, (Math.sqrt((0.003 + 0.00512 * speed) / 0.0286) - 0.55) / 0.7) / Math.max(speed, 0.1);
    (this.shared.uWind.value as Vector2).set(windE * k, -windN * k);
  }

  private adapt(dt: number): void {
    const l = this.post.luminance;
    if (this.frameId % (this.syncAdaptation ? 4 : 10) === 0) this.post.measure(this.syncAdaptation);
    if (l <= 0) return;
    // Under closed clouds it opens less, or the sky would burn out over dark woods; and it closes further where the sun gets through.
    const goal = Math.min(1.75 - 0.6 * this.air.light.over, Math.max(0.78 / this.gloom ** 0.8, (0.135 / (l * this.autoExposure)) ** 0.55));
    this.adaptation += (goal - this.adaptation) * (1 - Math.exp(-dt / (goal > this.adaptation ? 1.1 : 0.7)));
  }

  render(dt: number, output: WebGLRenderTarget | null = null): void {
    this.develop(this.expose(dt), output);
  }

  /** Tone curve, bloom and grading; to the canvas by default. */
  develop(image: Texture, output: WebGLRenderTarget | null = null): void {
    this.post.render(image, output, this.frameId);
    this.renderer.setRenderTarget(null);
  }

  /** Advance the world by dt and return the picture in linear light. */
  expose(dt: number): Texture {
    const r = this.renderer;
    const cam = this.camera;
    r.info.reset();
    this.time += dt;
    this.frameId++;
    this.updateSun();
    this.weather(dt);
    cam.position.set(0, 0, 0);
    cam.updateMatrixWorld(true);
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m, cam.coordinateSystem, (cam as unknown as { reversedDepth: boolean }).reversedDepth);
    const p = this.position;
    this.store.beginFrame();
    this.terrain.quadtree.update(p, this.frustum);
    this.store.endFrame();
    this.terrain.sync();
    this.forest.update(p, cam.getWorldDirection(this.forward), this.frustum);
    this.buildings.update(p, this.frustum);
    const ground = Math.max(0, this.heights.height(p.x, p.z));
    this.structures.update(p, this.frustum, dt, ground, this.post.exposure);
    this.lamps.update(this.post.exposure);
    this.movers.update(dt, p, this.air.here, (2 * Math.tan((cam.fov * Math.PI) / 360)) / this.height, (x, z) => this.heights.height(x, z));
    this.terrain.uniforms.uSkirt.value = this.structures.below ? 0 : 1;
    this.undergrowth.update(p, Math.max(0, p.y - ground), this.frustum);
    const u = this.terrain.uniforms;
    (u.uCam.value as Vector3).copy(p);
    const mod = (v: number) => ((v % 8192) + 8192) % 8192;
    (u.uCamMod.value as Vector2).set(mod(p.x), mod(p.z));
    this.shared.uTime.value = this.time % 3600;
    this.atmosphere.update(cam, p.y, this.width, this.height);
    this.shadow.update(p, this.atmosphere.sunDir);
    this.shared.uNight.value = Math.min(1, Math.max(0, (0.03 - this.sunElevation) / 0.12));
    for (const f of this.onAdvance) f(dt);
    this.objects.update(p, this.forward, ground, this.atmosphere.sunDir, (x, z, rad) => {
      this.forest.prepareShadow(x, z, rad);
      this.buildings.prepareShadow(x, z, rad);
      this.structures.prepareShadow(x, z, rad);
    });
    this.clouds.prepare(p, this.time, dt, this.atmosphere.sunDir.y);
    this.broom.update(dt);
    this.precipitation.update(dt, p, this.air, this.depth, Math.min(1, this.structures.dusk * 1.6)); // dry ten metres behind the mouth
    for (const f of this.onRender) f(dt);
    r.setRenderTarget(this.target);
    r.clear(true, true, false);
    // inside the stadium nothing of the landscape is to be seen
    const land = this.enclosed ? [this.terrain.mesh, this.forest.group, this.buildings.group, this.undergrowth.group].filter((o) => o.visible) : [];
    for (const o of land) o.visible = false;
    r.render(this.scene, cam);
    for (const o of land) o.visible = true;
    this.adapt(dt);
    this.post.exposure = this.autoExposure * this.adaptation * this.exposureBias;
    const image = this.clouds.render(cam, p, this.target.texture, this.target.depthTexture!);
    if (this.clouds.drawn && this.overlay.children.some((o) => o.visible)) {
      r.setRenderTarget(this.clouds.drawn);
      r.render(this.overlay, cam);
    }
    r.setRenderTarget(null);
    return image;
  }
}
