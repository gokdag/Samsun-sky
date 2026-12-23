import { BufferAttribute, DataTexture, DoubleSide, GLSL3, Group, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, NoBlending, RawShaderMaterial, RGBAFormat, Sphere, UnsignedByteType, Vector3, Vector4, type Frustum, type IUniform } from 'three';
import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';
import type { TileStore } from '../data/TileStore.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { AIR_GLSL, SNOW_GLSL } from '../sky/air.glsl.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { LEAF_LIGHT } from './forest.glsl.ts';
import { HEIGHT_GLSL } from './terrain.glsl.ts';

/**
 * Reeds, grass and herbs close to the rider. Which plant grows where follows the land-cover raster;
 * colour follows the satellite image. The individual plants are generic, placed on a jittered world grid.
 */
const VS = /* glsl */ `
in vec3 position;                         // x across, y up, plane index
uniform mat4 viewMatrix, projectionMatrix;
uniform vec4 uTile, uHgt, uCol, uDet;     // tile xz relative to camera, size | windows
uniform vec4 uGrid;                       // first cell xz relative to camera, cell size, cells per row
uniform ivec2 uCell;                      // first cell index (hash seed)
uniform vec4 uBand;                       // inner fade start/end, outer fade start/end
uniform float uDetTexel;
uniform vec3 uCam; uniform float uCurv, uTime, uColorScale; uniform vec2 uWind;
uniform sampler2DArray uColor, uDetail; uniform sampler2D uNoise;
out vec2 vUv; out vec3 vRel; flat out vec3 vAlb; flat out float vSun; out float vH; flat out vec3 vN; flat out vec4 vAir;
vec3 satColor(vec3 b) { return max(vec3(dot(b, vec3(0.8883, 0.3373, -0.2256)), dot(b, vec3(-0.0420, 0.8010, 0.2410)), dot(b, vec3(-0.0055, -0.4084, 1.4138))), vec3(0.0015)); }
uint hash(uvec2 p) { uint h = p.x * 374761393u + p.y * 668265263u; h = (h ^ (h >> 13)) * 1274126177u; return h ^ (h >> 16); }
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  int row = int(uGrid.w + 0.5); ivec2 c = ivec2(gl_InstanceID % row, gl_InstanceID / row);
  uint h = hash(uvec2(c + uCell)); vec4 r = vec4(float(h & 255u), float((h >> 8) & 255u), float((h >> 16) & 255u), float(h >> 24)) / 255.0;
  vec2 xz = uGrid.xy + (vec2(c) + 0.1 + 0.8 * r.xy) * uGrid.z, f = (xz - uTile.xy) / uTile.z;
  if (any(lessThan(f, vec2(0.0))) || any(greaterThanEqual(f, vec2(1.0)))) return;
  float d0 = length(xz); if (d0 > uBand.w || d0 < uBand.x) return;
  vec3 uvd = vec3(uDet.xy + f * uDet.z, uDet.w); vec4 det = textureLod(uDetail, uvd, 0.0);
  int cls = int(texelFetch(uDetail, ivec3(ivec2(uvd.xy * 512.0), int(uDet.w + 0.5)), 0).a * 255.0 + 0.5) & 15;
  float us = det.g * 255.0 - 128.0, shore = us * 0.04 * uDetTexel, road = (det.b * 255.0 - 128.0) * 0.04 * uDetTexel, canopy = det.r * 51.0;
  if (road > -0.5 || canopy > 5.0) return;
  // height, width, atlas cell, chance
  vec4 k = cls == 9 ? vec4(2.1, 0.95, 0.0, 1.0) : cls == 4 ? vec4(0.42, 0.85, 1.0, 0.95) : cls == 3 ? vec4(0.9, 0.9, 3.0, 0.7) : cls == 5 ? vec4(0.5, 0.8, 2.0, 0.55) : cls == 14 || cls == 1 || cls == 2 ? vec4(0.35, 0.8, 1.0, 0.5) : cls == 7 ? vec4(0.35, 0.7, 2.0, 0.3) : cls == 12 ? vec4(0.5, 0.7, 2.0, 0.08) : cls == 6 ? vec4(0.28, 0.7, 1.0, 0.28) : vec4(0.0);
  // reed fringe along still and slow water
  if (shore > -9.0 && shore < 0.6 && cls != 12 && cls != 6 && cls != 11 && (cls == 9 || cls == 8 || cls == 10 || cls == 4 || cls == 5)) k = vec4(2.3, 0.95, 0.0, cls == 5 ? 0.35 : 0.8);
  else if (shore > -0.2) return;
  float patch_ = texture(uNoise, vec2(c + uCell) * uGrid.z * (97.0 / 8192.0)).g;
  if (k.x == 0.0 || r.z > k.w * smoothstep(0.30, 0.52, patch_ + 0.12)) return;
  if (cls == 9 && patch_ < 0.47 && shore < -9.0) { k.x = 0.7; k.z = 1.0; }                    // sedge meadow between reed beds
  float size = smoothstep(uBand.x, uBand.y, d0) * (1.0 - smoothstep(uBand.z, uBand.w, d0));
  float H = k.x * (0.65 + 0.7 * r.w) * (0.7 + 0.6 * patch_) * size, W = max(H * k.y, 0.0) * mix(1.0, 1.7, smoothstep(0.5, 2.5, uGrid.z - 1.0));
  if (H < 0.03) return;
  float g = uHgt.w < 0.0 ? 0.0 : heightCubic(uHgt.xy + f * uHgt.z, uHgt.w), white = snowAt(g, air(xz, 3.0).w, patch_ - 0.5);
  H *= 1.0 - 0.75 * white;                                                                       // only the tips stand out of the snow
  float yaw = r.x * 6.2832 + position.z * 1.5708, sway = position.y * position.y * H * (0.05 + 0.05 * sin(uTime * 1.6 + (uCam.x + xz.x) * 0.23 + (uCam.z + xz.y) * 0.17 + r.y * 2.0));
  vec3 base = vec3(xz.x, g - uCam.y - dot(xz, xz) * uCurv - 0.04, xz.y);
  vec3 p = base + vec3(cos(yaw) * position.x * W * 0.5, position.y * H, sin(yaw) * position.x * W * 0.5) + vec3(uWind.x, 0.0, uWind.y) * sway;
  vRel = p; vH = position.y; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  float cell = k.z; bool flip = r.y > 0.5; vUv = vec2((cell + (flip ? 0.5 - position.x * 0.49 : 0.5 + position.x * 0.49)) * 0.25, 0.995 - position.y * 0.985);
  vec3 macro = uCol.w < 0.0 ? vec3(0.06, 0.08, 0.03) : satColor(textureLod(uColor, vec3(uCol.xy + f * uCol.z, uCol.w), 0.0).rgb * uColorScale);
  if (cls == 6 && macro.b > 0.69 * macro.g) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);                // paved, see ground.glsl.ts
  float dry = smoothstep(0.25, 0.8, textureLod(uNoise, vec2(c + uCell) * uGrid.z * (31.0 / 8192.0), 0.0).g + (r.w - 0.5) * 0.35);
  vAlb = macro * (1.15 + 0.5 * r.z) * mix(vec3(0.96, 1.03, 0.82), vec3(1.10, 1.0, 0.78), dry);
  vN = normalize(vec3(cos(yaw + 1.57) * 0.5, 1.0, sin(yaw + 1.57) * 0.5));
  gAir = vAir = airAt(base, g);
  vSun = terrainShadow(base, g) * cloudShadow(base) * objectShadow(base + vec3(0.0, H * 0.7, 0.0), vec3(0.0, 1.0, 0.0));
}`;
const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec2 vUv; in vec3 vRel; flat in vec3 vAlb; flat in float vSun; in float vH; flat in vec3 vN; flat in vec4 vAir;
uniform sampler2D uPlants;
void main() {
  gAir = vAir;
  vec4 t = texture(uPlants, vUv); vec2 g = fwidth(vUv) * vec2(2048.0, 512.0); float lod = log2(max(max(g.x, g.y), 1.0));
  float a = clamp((t.a * (1.0 + lod * 0.3) - 0.38) / max(fwidth(t.a), 0.18) + 0.5, 0.0, 1.0); if (a < 0.13) discard;
  float alt = uCamAlt + vRel.y; vec3 V = normalize(-vRel);
  vec3 c = leafLight(vAlb * t.rgb * 2.0, normalize(vN + vec3(0.0, 0.6, 0.0)), V, mix(0.28, 1.0, vH * vH * 0.4 + vH * 0.6), sunAt(alt) * vSun * mix(0.35, 1.0, vH), skyIrradiance(vec3(0.0, 1.0, 0.0)), skyIrradiance(vN));
  fragColor = vec4(applyAir(c, vRel, alt), a);
}`;

/** Atlas of four plants: reed clump, grass tuft, dry stalks, leafy herb. RGB is a ratio around mid grey. */
function plants(): DataTexture {
  const W = 2048;
  const H = 512;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  let s = 5;
  const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const blade = (x: number, top: number, lean: number, w: number, col: string) => {
    g.fillStyle = col;
    const y0 = H;
    const y1 = H - top;
    const mx = x + lean * 0.35;
    const ex = x + lean;
    g.beginPath();
    g.moveTo(x - w, y0);
    g.quadraticCurveTo(mx - w * 0.8, (y0 + y1) / 2, ex, y1);
    g.quadraticCurveTo(mx + w * 0.8, (y0 + y1) / 2, x + w, y0);
    g.fill();
  };
  const tone = (v: number, warm: number) => `rgb(${Math.min(255, (118 + warm) * v) | 0},${Math.min(255, (130 + warm * 0.3) * v) | 0},${Math.min(255, (92 - warm * 0.8) * v) | 0})`;
  const cell = (i: number, f: (x0: number) => void) => {
    g.save();
    g.beginPath();
    g.rect(i * 512 + 2, 0, 508, H);
    g.clip();
    f(i * 512);
    g.restore();
  };
  cell(0, (x0) => {
    for (let i = 0; i < 46; i++) {
      const x = x0 + 90 + R() * 332;
      const e = Math.abs(x - x0 - 256) / 170;
      const top = (300 + R() * 185) * (1 - 0.45 * e * e);
      const lean = (x - x0 - 256) * 0.3 + (R() - 0.5) * 90;
      const v = 0.6 + 0.6 * R();
      blade(x, top, lean, 3.4, tone(v, 14 * R()));
      for (let k = 0; k < 4; k++) {
        // long drooping leaves
        const t = 0.35 + 0.14 * k + 0.05 * R();
        const px = x + lean * t * t;
        const py = H - top * t;
        const d = (k & 1 ? 1 : -1) * (46 + 40 * R());
        g.strokeStyle = tone(v * (0.85 + 0.3 * R()), 6);
        g.lineWidth = 4.6;
        g.beginPath();
        g.moveTo(px, py);
        g.quadraticCurveTo(px + d * 0.5, py - 44, px + d, py - 6 + 26 * R());
        g.stroke();
      }
      if (R() < 0.55) {
        // plume
        g.strokeStyle = tone(0.85 + 0.35 * R(), 40);
        g.lineWidth = 2;
        for (let k = 0; k < 16; k++) {
          const px = x + lean;
          const py = H - top + k * 3.2;
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(px + (R() - 0.35) * 26, py + 8 + R() * 12);
          g.stroke();
        }
      }
    }
  });
  cell(1, (x0) => {
    for (let i = 0; i < 150; i++) {
      const x = x0 + 60 + R() * 392;
      blade(x, (150 + R() * 330) * (1 - 0.5 * (Math.abs(x - x0 - 256) / 200) ** 2), (x - x0 - 256) * 0.35 + (R() - 0.5) * 150, 2.2 + 1.6 * R(), tone(0.55 + 0.75 * R(), (R() - 0.4) * 30));
    }
  });
  cell(2, (x0) => {
    for (let i = 0; i < 80; i++) {
      const x = x0 + 70 + R() * 372;
      const top = 190 + R() * 280;
      const lean = (R() - 0.5) * 130;
      const v = 0.7 + 0.6 * R();
      blade(x, top, lean, 1.9, tone(v, 24 + 20 * R()));
      g.fillStyle = tone(v * 1.1, 46);
      g.beginPath();
      g.ellipse(x + lean, H - top + 10, 4.6, 17, lean / 260, 0, 6.3);
      g.fill();
    }
  });
  cell(3, (x0) => {
    for (let i = 0; i < 560; i++) {
      const a = R() * 6.283;
      const q = Math.sqrt(R());
      const px = x0 + 256 + Math.cos(a) * q * 205;
      const py = 290 + Math.sin(a) * q * 200;
      const v = 0.45 + 0.75 * (1 - (py - 90) / 420) + (R() - 0.5) * 0.35;
      g.fillStyle = tone(Math.max(0.3, v), (R() - 0.5) * 30);
      g.beginPath();
      g.ellipse(px, py, 15 + 12 * R(), 6 + 5 * R(), R() * 3.14, 0, 6.3);
      g.fill();
    }
    for (let i = 0; i < 14; i++) blade(x0 + 226 + R() * 60, 180 + R() * 150, (R() - 0.5) * 220, 3, tone(0.5, 20));
  });
  const px = new Uint8Array(g.getImageData(0, 0, W, H).data.buffer);
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 20) px.set([112, 122, 82, 0], i);
  const t = new DataTexture(px, W, H, RGBAFormat, UnsignedByteType);
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

interface Slot {
  mesh: Mesh<InstancedBufferGeometry, RawShaderMaterial>;
  tile: Vector4;
  hgt: Vector4;
  col: Vector4;
  det: Vector4;
  grid: Vector4;
  cell: [number, number];
  band: Vector4;
}

export class Undergrowth {
  readonly group = new Group();
  drawn = 0;
  private readonly uniforms: Record<string, IUniform>;
  private readonly slots: Slot[] = [];
  private readonly sphere = new Sphere();
  private readonly rings: { cell: number; band: Vector4 }[];

  constructor(private readonly store: TileStore, shared: Record<string, IUniform>, scale: number, a2c: boolean) {
    this.rings = [
      { cell: 0.95, band: new Vector4(-2, -1, 34 * scale, 52 * scale) },
      { cell: 2.6, band: new Vector4(26 * scale, 44 * scale, 130 * scale, 210 * scale) },
    ];
    this.uniforms = {
      ...shared,
      uHeight: { value: store.arrays.height.texture },
      uColor: { value: store.arrays.color.texture },
      uDetail: { value: store.arrays.detail.texture },
      uColorScale: { value: 0.5 },
      uPlants: { value: plants() },
      uTile: { value: new Vector4() },
      uHgt: { value: new Vector4() },
      uCol: { value: new Vector4() },
      uDet: { value: new Vector4() },
      uGrid: { value: new Vector4() },
      uCell: { value: [0, 0] },
      uBand: { value: new Vector4() },
      uDetTexel: { value: 2.5 },
    };
    const lib = PRECISION + ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + AIR_GLSL + SNOW_GLSL;
    const material = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: this.uniforms, vertexShader: '#define VERTEX_STAGE\n' + lib + HEIGHT_GLSL + VS, fragmentShader: lib + LEAF_LIGHT + FS, side: DoubleSide, alphaToCoverage: a2c, blending: NoBlending });
    const pos = new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0, -1, 0, 1, 1, 0, 1, 1, 1, 1, -1, 1, 1]), 3);
    const idx = new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]), 1);
    for (let i = 0; i < 18; i++) {
      const g = new InstancedBufferGeometry();
      g.setAttribute('position', pos);
      g.setIndex(idx);
      g.instanceCount = 0;
      g.boundingSphere = new Sphere(new Vector3(), 1e9);
      const mesh = new Mesh(g, material);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      mesh.renderOrder = -0.5;
      const s: Slot = { mesh, tile: new Vector4(), hgt: new Vector4(), col: new Vector4(), det: new Vector4(), grid: new Vector4(), cell: [0, 0], band: new Vector4() };
      mesh.onBeforeRender = (_r, _s, _c, _g, m) => {
        const u = this.uniforms;
        for (const [k, v] of [['uTile', s.tile], ['uHgt', s.hgt], ['uCol', s.col], ['uDet', s.det], ['uGrid', s.grid], ['uBand', s.band]] as const) (u[k].value as Vector4).copy(v);
        u.uCell.value = s.cell;
        (m as RawShaderMaterial).uniformsNeedUpdate = true;
      };
      this.group.add(mesh);
      this.slots.push(s);
    }
  }

  update(cam: Vector3, agl: number, frustum: Frustum): void {
    let n = 0;
    this.drawn = 0;
    const T = ROOT_SIZE / 512;
    if (agl < 190)
      for (const ring of this.rings) {
        const R = Math.sqrt(Math.max(0, ring.band.w ** 2 - agl * agl));
        if (R <= 1) continue;
        const x0 = Math.floor((cam.x - R - ROOT_X) / T);
        const x1 = Math.floor((cam.x + R - ROOT_X) / T);
        const z0 = Math.floor((cam.z - R - ROOT_Z) / T);
        const z1 = Math.floor((cam.z + R - ROOT_Z) / T);
        for (let iy = z0; iy <= z1; iy++)
          for (let ix = x0; ix <= x1; ix++) {
            const t = this.store.get(9, ix, iy);
            if (!t || t.state !== 'ready' || t.layer.detail < 0 || n >= this.slots.length) continue;
            const ax = Math.max(t.x, cam.x - R);
            const bx = Math.min(t.x + T, cam.x + R);
            const az = Math.max(t.z, cam.z - R);
            const bz = Math.min(t.z + T, cam.z + R);
            this.sphere.center.set((ax + bx) / 2 - cam.x, -agl, (az + bz) / 2 - cam.z);
            this.sphere.radius = Math.hypot(bx - ax, bz - az) / 2 + 25;
            if (!frustum.intersectsSphere(this.sphere)) continue;
            const s = this.slots[n++];
            const cx = Math.floor(ax / ring.cell);
            const cz = Math.floor(az / ring.cell);
            const w = Math.ceil(bx / ring.cell) - cx;
            const h = Math.ceil(bz / ring.cell) - cz;
            s.tile.set(t.x - cam.x, t.z - cam.z, T, 0);
            for (const [v, kind] of [[s.hgt, 'height'], [s.col, 'color']] as const) {
              const a = this.store.resident(kind, 7, ix >> 2, iy >> 2);
              if (a) v.set((t.x - a.x) / a.size, (t.z - a.z) / a.size, t.size / a.size, a.layer[kind]);
              else v.set(0, 0, 0, -1);
            }
            s.det.set(0, 0, 1, t.layer.detail);
            s.grid.set(cx * ring.cell - cam.x, cz * ring.cell - cam.z, ring.cell, w);
            s.cell = [cx & 0xffff, cz & 0xffff];
            s.band.copy(ring.band);
            s.mesh.geometry.instanceCount = w * h;
            s.mesh.visible = true;
            this.drawn += w * h;
          }
      }
    for (let i = n; i < this.slots.length; i++) this.slots[i].mesh.visible = false;
  }
}
