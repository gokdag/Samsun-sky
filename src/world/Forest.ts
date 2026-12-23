import { AddEquation, BufferAttribute, DoubleSide, DynamicDrawUsage, GLSL3, Group, InstancedBufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, NoBlending, OrthographicCamera, RawShaderMaterial, RGBAFormat, Scene, Sphere, UnsignedByteType, Vector3, Vector4, WebGLRenderTarget, type Frustum, type IUniform, type WebGLRenderer } from 'three';
import type { Quality } from '../core/quality.ts';
import type { Tile, TileStore } from '../data/TileStore.ts';
import { CELLS, keepAt, RANKS } from '../data/trees.ts';
import { Pass, PRECISION } from '../gfx/fullscreen.ts';
import { TileArray } from '../gfx/TileArray.ts';
import { AIR_GLSL, SNOW_GLSL } from '../sky/air.glsl.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { BAKE_FS, BAKE_VS, CANOPY_SHADOW, IMPOSTOR_CAST_FS, IMPOSTOR_CAST_VS, IMPOSTOR_COMMON, IMPOSTOR_FS, IMPOSTOR_VS, TREE_FS, TREE_VS } from './forest.glsl.ts';
import type { HeightField } from './HeightField.ts';
import { HEIGHT_GLSL } from './terrain.glsl.ts';
import { leafTexture, treeGeometry, VARIANTS } from './treeModels.ts';

const FRAMES = 8;
const ATLAS = 1024;
/** Height / crown radius used while baking; instances rescale both axes. */
export const ASPECT = [3.4, 4.4, 3.0, 2.2, 5.2, 4.4, 9.5];
const STRIDE = 16;
/** Culling is done per tile here; three.js only needs a finite sorting centre. */
const EVERYWHERE = new Sphere(new Vector3(), 1e9);

interface Entry {
  tile: Tile;
  mesh: Mesh<InstancedBufferGeometry, RawShaderMaterial>;
  cast: Mesh<InstancedBufferGeometry, RawShaderMaterial>;
  ground: Float32Array;
  hgt: Vector4;
  col: Vector4;
  det: Vector4;
  dist: number;
}

function frameDir(i: number, j: number): Vector3 {
  const px = (i / (FRAMES - 1)) * 2 - 1;
  const py = (j / (FRAMES - 1)) * 2 - 1;
  const ex = (px + py) / 2;
  const ey = (px - py) / 2;
  return new Vector3(ex, 1 - Math.abs(ex) - Math.abs(ey), ey).normalize();
}

/** Millions of measured trees: view-dependent billboards far away, leaf-card meshes close up. */
export class Forest {
  readonly group = new Group();
  readonly uniforms: Record<string, IUniform>;
  drawn = 0;
  near = 0;
  private readonly entries = new Map<number, Entry>();
  private readonly material: RawShaderMaterial;
  private readonly meshMaterial: RawShaderMaterial;
  private readonly caster: RawShaderMaterial;
  readonly shadowGroup = new Group();
  private readonly atlasA: TileArray;
  private readonly atlasB: TileArray;
  private readonly quad = new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2);
  private readonly quadIndex = new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1);
  private readonly pools: { buf: InstancedInterleavedBuffer; geo: InstancedBufferGeometry; n: number; cap: number }[][] = [];
  private readonly sphere = new Sphere();

  constructor(private readonly renderer: WebGLRenderer, private readonly store: TileStore, shared: Record<string, IUniform>, private readonly heights: HeightField, private readonly quality: Quality, reversed: boolean, shadow: { vp: Matrix4; focus: Vector4 }) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const spec = { size: ATLAS, layers: VARIANTS, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, mips: 5, linear: true };
    this.atlasA = new TileArray(renderer, spec);
    this.atlasB = new TileArray(renderer, spec);
    const leaves = leafTexture();
    this.uniforms = {
      ...shared,
      uHeight: { value: store.arrays.height.texture },
      uSlope: { value: store.arrays.slope.texture },
      uColor: { value: store.arrays.color.texture },
      uDetail: { value: store.arrays.detail.texture },
      uColorScale: { value: 0.5 },
      uLeaves: { value: leaves },
      uAtlasA: { value: this.atlasA.texture },
      uAtlasB: { value: this.atlasB.texture },
      uAspect: { value: ASPECT },
      uTile: { value: new Vector4() },
      uHgt: { value: new Vector4() },
      uCol: { value: new Vector4() },
      uDet: { value: new Vector4() },
      uDetTexel: { value: 2.5 },
      uNear: { value: quality.treeMesh },
      uFar: { value: quality.treeImpostor },
      uShadowVP: { value: shadow.vp },
      uFocus: { value: shadow.focus },
    };
    this.bake(leaves, reversed);
    const lib = PRECISION + 'precision highp usampler2D;\n' + ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + AIR_GLSL + SNOW_GLSL;
    const vs = (s: string) => '#define VERTEX_STAGE\n' + lib + HEIGHT_GLSL + IMPOSTOR_COMMON + s.replace('uniform sampler2D uNoise;', 'uniform sampler2D uNoise;\n' + CANOPY_SHADOW);
    this.material = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: this.uniforms, vertexShader: vs(IMPOSTOR_VS), fragmentShader: lib + IMPOSTOR_FS, side: DoubleSide, alphaToCoverage: quality.samples > 0, blending: NoBlending });
    this.meshMaterial = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: this.uniforms, vertexShader: vs(TREE_VS), fragmentShader: lib + TREE_FS, side: DoubleSide, alphaToCoverage: quality.samples > 0, blending: NoBlending });
    this.caster = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: this.uniforms, vertexShader: PRECISION + HEIGHT_GLSL + IMPOSTOR_COMMON + IMPOSTOR_CAST_VS, fragmentShader: PRECISION + IMPOSTOR_CAST_FS, side: DoubleSide, colorWrite: false });
    for (let v = 0; v < VARIANTS; v++) {
      this.pools[v] = ([1, 0] as const).map((detail, lod) => {
        const cap = lod ? 6000 : 1200;
        const src = treeGeometry(v, detail);
        const geo = new InstancedBufferGeometry();
        for (const k of ['position', 'normal', 'uv', 'aux']) geo.setAttribute(k, src.getAttribute(k));
        geo.setIndex(src.getIndex());
        const buf = new InstancedInterleavedBuffer(new Float32Array(cap * STRIDE), STRIDE, 1);
        buf.setUsage(DynamicDrawUsage);
        ['iPos', 'iInfo', 'iCol', 'iDet'].forEach((n, i) => geo.setAttribute(n, new InterleavedBufferAttribute(buf, 4, i * 4)));
        geo.instanceCount = 0;
        geo.boundingSphere = EVERYWHERE;
        const m = new Mesh(geo, this.meshMaterial);
        m.frustumCulled = false;
        m.renderOrder = -1;
        this.group.add(m);
        return { buf, geo, n: 0, cap };
      });
    }
    store.onTree = (t) => this.add(t);
    void AddEquation;
  }

  /** Photograph every model from 64 directions of the upper hemisphere. */
  private bake(leaves: IUniform['value'], reversed: boolean): void {
    const r = this.renderer;
    const big = new WebGLRenderTarget(ATLAS * 2, ATLAS * 2, { type: UnsignedByteType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true, generateMipmaps: false });
    const small = new WebGLRenderTarget(ATLAS, ATLAS, { type: UnsignedByteType, format: RGBAFormat, depthBuffer: false, generateMipmaps: false });
    const vp = new Matrix4();
    const mat = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: PRECISION + BAKE_VS, fragmentShader: PRECISION + BAKE_FS, side: DoubleSide, uniforms: { uLeaves: { value: leaves }, uMode: { value: 0 }, uFrameVP: { value: vp }, uInvAspect: { value: 1 } } });
    const down = new Pass(
      /* glsl */ `
uniform sampler2D uSrc; uniform int uMode;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2; vec4 s = vec4(0.0); float w = 0.0;
  for (int k = 0; k < 4; k++) { vec4 t = texelFetch(uSrc, p + ivec2(k & 1, k >> 1), 0); float c = step(0.05, t.a); s += vec4(t.rgb, uMode == 0 ? 1.0 : t.a) * c; w += c; }
  if (uMode == 0) fragColor = w > 0.0 ? vec4(s.rgb / w, w * 0.25) : vec4(0.5, 0.5, 0.5, 0.0);
  else fragColor = w > 0.0 ? s / w : vec4(0.5, 0.95, 0.5, 0.7);
}`,
      { uSrc: { value: big.texture }, uMode: { value: 0 } },
    );
    const scene = new Scene();
    const cam = new OrthographicCamera();
    const auto = r.autoClear;
    r.autoClear = false;
    const px = (ATLAS * 2) / FRAMES;
    for (let v = 0; v < VARIANTS; v++) {
      const g = treeGeometry(v, 2);
      const mesh = new Mesh(g, mat);
      mesh.frustumCulled = false;
      scene.add(mesh);
      const inv = 1 / ASPECT[v];
      mat.uniforms.uInvAspect.value = inv;
      const S = 1.07 * Math.sqrt(0.25 + inv * inv);
      for (const mode of [0, 1]) {
        mat.uniforms.uMode.value = down.uniforms.uMode.value = mode;
        big.viewport.set(0, 0, ATLAS * 2, ATLAS * 2);
        big.scissorTest = false;
        r.setRenderTarget(big);
        r.setClearColor(0x000000, 0);
        r.clear(true, true, false);
        for (let j = 0; j < FRAMES; j++)
          for (let i = 0; i < FRAMES; i++) {
            const d = frameDir(i, j);
            const R = Math.abs(d.y) > 0.999 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0).cross(d).normalize();
            const U = d.clone().cross(R);
            const k = 0.97 / S;
            const z = reversed ? 0.5 / (S * 1.3) : -1 / (S * 1.3);
            // model centre is (0, 0.5, 0)
            vp.set(R.x * k, R.y * k, R.z * k, -0.5 * R.y * k, U.x * k, U.y * k, U.z * k, -0.5 * U.y * k, d.x * z, d.y * z, d.z * z, -0.5 * d.y * z + (reversed ? 0.5 : 0), 0, 0, 0, 1);
            big.viewport.set(i * px, j * px, px, px);
            big.scissor.set(i * px, j * px, px, px);
            big.scissorTest = true;
            r.setRenderTarget(big);
            mat.uniformsNeedUpdate = true;
            r.render(scene, cam);
          }
        down.render(r, small);
        (mode ? this.atlasB : this.atlasA).copyFromFramebuffer(v);
      }
      scene.remove(mesh);
      g.dispose();
    }
    this.atlasA.generateMipmaps();
    this.atlasB.generateMipmaps();
    r.setRenderTarget(null);
    r.autoClear = auto;
    big.dispose();
    small.dispose();
    down.dispose();
    void LinearMipmapLinearFilter;
  }

  private add(t: Tile): void {
    const n = t.trees!.data.length / 2;
    if (!n) return;
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', this.quad);
    g.setIndex(this.quadIndex);
    g.setAttribute('iTree', new InstancedBufferAttribute(t.trees!.ranked, 2));
    g.instanceCount = n;
    g.boundingSphere = EVERYWHERE;
    const mesh = new Mesh(g, this.material);
    const cast = new Mesh(g, this.caster);
    cast.frustumCulled = false;
    cast.matrixAutoUpdate = false;
    const e: Entry = { tile: t, mesh, cast, ground: new Float32Array(n).fill(NaN), hgt: new Vector4(0, 0, 0, -1), col: new Vector4(0, 0, 0, -1), det: new Vector4(0, 0, 0, -1), dist: 0 };
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.onBeforeRender = (_r, _s, _c, _g, m) => {
      const u = this.uniforms;
      const p = this.cam;
      (u.uTile.value as Vector4).set(t.x - p.x, t.z - p.z, t.size, 0);
      (u.uHgt.value as Vector4).copy(e.hgt);
      (u.uCol.value as Vector4).copy(e.col);
      (u.uDet.value as Vector4).copy(e.det);
      (m as RawShaderMaterial).uniformsNeedUpdate = true;
    };
    cast.onBeforeRender = mesh.onBeforeRender;
    this.entries.set(t.key, e);
    this.group.add(mesh);
    this.shadowGroup.add(cast);
  }

  private remove(e: Entry): void {
    this.group.remove(e.mesh);
    this.shadowGroup.remove(e.cast);
    // The quad is shared: detach it so that disposing the tile only frees the instance buffer.
    e.mesh.geometry.deleteAttribute('position');
    e.mesh.geometry.setIndex(null);
    e.mesh.geometry.dispose();
    this.entries.delete(e.tile.key);
  }

  evict(t: Tile): void {
    const e = this.entries.get(t.key);
    if (e) this.remove(e);
  }

  private cam = new Vector3();

  update(cam: Vector3, forward: Vector3, frustum: Frustum): void {
    this.cam.copy(cam);
    const far = this.quality.treeImpostor;
    const near = this.quality.treeMesh;
    const lod = Math.min(55, near * 0.4);
    this.drawn = 0;
    for (const p of this.pools) for (const q of p) q.n = 0;
    const win = (v: Vector4, kind: 'height' | 'color', t: Tile) => {
      const s = this.store.resident(kind, 7, t.ix >> 2, t.iy >> 2);
      if (!s) v.set(0, 0, 0, -1);
      else v.set((t.x - s.x) / s.size, (t.z - s.z) / s.size, t.size / s.size, s.layer[kind]);
    };
    for (const e of this.entries.values()) {
      const t = e.tile;
      const dx = Math.max(t.x - cam.x, 0, cam.x - t.x - t.size);
      const dz = Math.max(t.z - cam.z, 0, cam.z - t.z - t.size);
      e.dist = Math.hypot(dx, dz);
      let on = e.dist < far;
      if (on) {
        this.sphere.center.set(t.x + t.size / 2 - cam.x, (t.min || 0) - cam.y, t.z + t.size / 2 - cam.z);
        const h = this.store.resident('height', 7, t.ix >> 2, t.iy >> 2);
        this.sphere.center.y = (h ? (h.min + h.max) / 2 : 0) - cam.y;
        this.sphere.radius = Math.hypot(t.size * 0.71, h ? (h.max - h.min) / 2 + 40 : 400);
        on = frustum.intersectsSphere(this.sphere);
      }
      e.mesh.visible = on;
      if (e.dist < 4000) win(e.hgt, 'height', t);
      // the nearest edge of the tile decides how many of its trees can pass the thinning in the shader
      e.mesh.geometry.instanceCount = t.trees!.steps[Math.min(RANKS, Math.ceil(keepAt(e.dist, far) * RANKS))];
      if (!on) continue;
      win(e.hgt, 'height', t);
      win(e.col, 'color', t);
      e.det.set(0, 0, 1, t.layer.detail);
      e.mesh.renderOrder = 1 + e.dist / 1000;
      this.drawn += e.mesh.geometry.instanceCount;
      if (e.dist < near) this.gather(e, cam, forward, near, lod);
    }
    this.near = 0;
    for (const p of this.pools)
      for (const q of p) {
        q.geo.instanceCount = q.n;
        this.near += q.n;
        if (!q.n) continue;
        q.buf.clearUpdateRanges();
        q.buf.addUpdateRange(0, q.n * STRIDE);
        q.buf.needsUpdate = true;
      }
  }

  prepareShadow(x: number, z: number, radius: number): void {
    for (const e of this.entries.values()) {
      const t = e.tile;
      e.cast.visible = Math.hypot(Math.max(t.x - x, 0, x - t.x - t.size), Math.max(t.z - z, 0, z - t.z - t.size)) < radius;
    }
  }

  /** Copy trees within mesh range into the per-model instance buffers. */
  private gather(e: Entry, cam: Vector3, fwd: Vector3, near: number, lod: number): void {
    const t = e.tile;
    const { data, cells } = t.trees!;
    const cs = t.size / CELLS;
    const k = t.size / 65535;
    for (let c = 0; c < CELLS * CELLS; c++) {
      const cx = t.x + (c % CELLS) * cs;
      const cz = t.z + ((c / CELLS) | 0) * cs;
      if (Math.hypot(Math.max(cx - cam.x, 0, cam.x - cx - cs), Math.max(cz - cam.z, 0, cam.z - cz - cs)) > near) continue;
      for (let i = cells[c]; i < cells[c + 1]; i++) {
        const a = data[i * 2];
        const b = data[i * 2 + 1];
        const u = (a & 65535) * k;
        const v = (a >>> 16) * k;
        const x = t.x + u - cam.x;
        const z = t.z + v - cam.z;
        const d2 = x * x + z * z;
        if (d2 > near * near) continue;
        let g = e.ground[i];
        if (Number.isNaN(g)) g = e.ground[i] = this.heights.height(t.x + u, t.z + v);
        const y = g - cam.y;
        const h = (b & 255) * 0.25;
        const d = Math.sqrt(d2 + (y + h / 2) ** 2);
        if (d >= near * (0.8 + 0.2 * ((b >>> 24) / 255)) || (x * fwd.x + y * fwd.y + z * fwd.z < -h && d > 30)) continue;
        const pool = this.pools[(b >>> 16) & 255][d < lod ? 0 : 1];
        if (pool.n >= pool.cap) continue;
        const o = pool.n++ * STRIDE;
        const w = pool.buf.array as Float32Array;
        w[o] = x;
        w[o + 1] = y;
        w[o + 2] = z;
        w[o + 3] = h;
        w[o + 4] = ((b >>> 8) & 255) * 0.05;
        w[o + 5] = (b >>> 24) / 255;
        w[o + 6] = 1;
        w[o + 7] = g;
        w[o + 8] = e.col.x + (u / t.size) * e.col.z;
        w[o + 9] = e.col.y + (v / t.size) * e.col.z;
        w[o + 10] = e.col.w;
        w[o + 11] = 0;
        w[o + 12] = u / t.size;
        w[o + 13] = v / t.size;
        w[o + 14] = t.layer.detail;
        w[o + 15] = t.size / 512;
      }
    }
  }
}
