import { BufferAttribute, BufferGeometry, DynamicDrawUsage, FrontSide, GLSL3, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, RawShaderMaterial, Vector2, Vector3, type IUniform } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { AIR_GLSL, SNOW_GLSL } from '../sky/air.glsl.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { CANOPY_SHADOW } from './forest.glsl.ts';
import { REFRACTED_RADIUS } from '../core/geo.ts';
import type { TileStore } from '../data/TileStore.ts';
import { GROUND_GLSL } from './ground.glsl.ts';
import { PATCH_CELLS, PATCH_FLOATS, Quadtree } from './Quadtree.ts';
import { HEIGHT_GLSL, TERRAIN_FS, TERRAIN_VS } from './terrain.glsl.ts';
import { WATER_GLSL } from './water.glsl.ts';

function patchGeometry(): BufferGeometry {
  const n = PATCH_CELLS;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) pos.push(x, z, 0);
  const at = (x: number, z: number) => z * (n + 1) + x;
  // Diagonals alternate so ridges are not biased toward one direction.
  for (let z = 0; z < n; z++)
    for (let x = 0; x < n; x++) {
      const a = at(x, z);
      const b = at(x + 1, z);
      const c = at(x, z + 1);
      const d = at(x + 1, z + 1);
      if ((x + z) & 1) idx.push(a, c, b, b, c, d);
      else idx.push(a, c, d, a, d, b);
    }
  // Skirts close hairline gaps between neighbours that show different data levels.
  const ring: [number, number][] = [];
  for (let x = 0; x < n; x++) ring.push([x, 0]);
  for (let z = 0; z < n; z++) ring.push([n, z]);
  for (let x = n; x > 0; x--) ring.push([x, n]);
  for (let z = n; z > 0; z--) ring.push([0, z]);
  const base = pos.length / 3;
  for (const [x, z] of ring) pos.push(x, z, 1);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const a = at(...ring[i]);
    const b = at(...ring[j]);
    idx.push(a, b, base + i, b, base + j, base + i);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  return g;
}

/** The whole visible landscape: one instanced draw call over GPU tile arrays. */
export class Terrain {
  readonly mesh: Mesh<InstancedBufferGeometry, RawShaderMaterial>;
  readonly quadtree: Quadtree;
  readonly uniforms: Record<string, IUniform>;
  private readonly buffer: InstancedInterleavedBuffer;

  constructor(store: TileStore, shared: Record<string, IUniform>) {
    this.quadtree = new Quadtree(store, store.quality.lodFactor);
    const src = patchGeometry();
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', src.getAttribute('position'));
    g.setIndex(src.getIndex());
    this.buffer = new InstancedInterleavedBuffer(this.quadtree.sorted, PATCH_FLOATS, 1);
    this.buffer.setUsage(DynamicDrawUsage);
    ['iNode', 'iHgt', 'iCol', 'iDet', 'iAux'].forEach((n, i) => g.setAttribute(n, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.uniforms = {
      ...shared,
      uHeight: { value: store.arrays.height.texture },
      uSlope: { value: store.arrays.slope.texture },
      uColor: { value: store.arrays.color.texture },
      uDetail: { value: store.arrays.detail.texture },
      uColorScale: { value: 0.5 },
      uCurv: { value: 1 / (2 * REFRACTED_RADIUS) },
      uCam: { value: new Vector3() },
      uSkirt: { value: 1 },
      uCamMod: { value: new Vector2() },
      uTreeFar: { value: store.quality.treeImpostor },
      uBuildFar: { value: store.quality.buildings },
      uDebug: { value: 0 },
    };
    const fs = TERRAIN_FS.replace('//ATMO', ATMO_MEDIUM + ATMO_SURFACE)
      .replace('//SHADOW', SHADOW_GLSL + OBJECT_SHADOW_GLSL + CANOPY_SHADOW)
      .replace('//WATER', WATER_GLSL)
      .replace('//GROUND', SNOW_GLSL + GROUND_GLSL);
    const material = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: PRECISION + HEIGHT_GLSL + TERRAIN_VS.replace('//AIR', AIR_GLSL).replaceAll('PATCH', PATCH_CELLS.toFixed(1)), fragmentShader: PRECISION + fs, uniforms: this.uniforms, side: FrontSide });
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    // Last of the solid things: crowns, roofs and grass hide much of the ground, which then needs no shading.
    this.mesh.renderOrder = 500;
    this.mesh.matrixAutoUpdate = false;
  }

  sync(): void {
    const n = this.quadtree.count;
    this.mesh.geometry.instanceCount = n;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, n * PATCH_FLOATS);
    this.buffer.needsUpdate = true;
  }
}
