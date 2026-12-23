/// <reference lib="webworker" />
/** Unpacks one tile of modelled structures (pipeline/mesh.py, export). */
export interface StructureRequest {
  id: number;
  url: string;
}
export interface StructureTile {
  position: Float32Array;
  /** nx, ny, nz (x127), kind + HUG */
  normal: Int8Array;
  /** 2 cm units */
  uv: Int16Array;
  /** r, g, b, open sky */
  color: Uint8Array;
  /** First what is always drawn, then what is drawn near by only, then railings and fences. */
  index: Uint32Array;
  coarse: number;
  fences: number;
  /** Triangles on the terrain where it is cut open. */
  cover: Float32Array;
  /** x, z, u, ax, az, w, bottom, top, slope along u */
  boxes: Float32Array;
  /** x, z, u, ax, az, w, floor, slope along u, height inside, top, kind, run of the bank per metre of height */
  zones: Float32Array;
}
export type StructureResult = { id: number; ok: true; tile: StructureTile } | { id: number; ok: false; error: string };

export const MAGIC = 0x31525453;
const STRIDE = 24;

export function readStructures(buf: ArrayBuffer): StructureTile {
  const head = new Uint32Array(buf, 0, 8);
  const [magic, vertices, indices, coarse, covers, boxes, zones, fences] = head;
  if (magic !== MAGIC) throw new Error('not a structure tile');
  const position = new Float32Array(vertices * 3);
  const normal = new Int8Array(vertices * 4);
  const uv = new Int16Array(vertices * 2);
  const color = new Uint8Array(vertices * 4);
  const f = new Float32Array(buf, 32, vertices * 6);
  const b = new Int8Array(buf, 32, vertices * STRIDE);
  const s = new Int16Array(buf, 32, vertices * 12);
  const c = new Uint8Array(buf, 32, vertices * STRIDE);
  for (let i = 0; i < vertices; i++) {
    for (let k = 0; k < 3; k++) position[i * 3 + k] = f[i * 6 + k];
    for (let k = 0; k < 4; k++) {
      normal[i * 4 + k] = b[i * STRIDE + 12 + k];
      color[i * 4 + k] = c[i * STRIDE + 20 + k];
    }
    uv[i * 2] = s[i * 12 + 8];
    uv[i * 2 + 1] = s[i * 12 + 9];
  }
  let o = 32 + vertices * STRIDE;
  const index = new Uint32Array(buf, o, indices).slice();
  o += indices * 4;
  const cover = new Float32Array(buf, o, covers * 3).slice();
  o += covers * 12;
  const box = new Float32Array(buf, o, boxes * 9).slice();
  o += boxes * 36;
  const zone = new Float32Array(buf, o, zones * 12).slice();
  return { position, normal, uv, color, index, coarse, fences, cover, boxes: box, zones: zone };
}

if (typeof self !== 'undefined' && 'postMessage' in self && typeof (globalThis as { document?: unknown }).document === 'undefined') {
  self.onmessage = async (e: MessageEvent<StructureRequest>) => {
    const post = (self as unknown as DedicatedWorkerGlobalScope).postMessage.bind(self);
    try {
      const res = await fetch(e.data.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const tile = readStructures(await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
      post({ id: e.data.id, ok: true, tile } satisfies StructureResult, [tile.position, tile.normal, tile.uv, tile.color, tile.index, tile.cover, tile.boxes, tile.zones].map((a) => a.buffer as ArrayBuffer));
    } catch (err) {
      post({ id: e.data.id, ok: false, error: String(err) } satisfies StructureResult);
    }
  };
}
