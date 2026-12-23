/** Naive surface nets: turns a signed distance function into a smooth indexed mesh with gradient normals. */
export interface NetMesh {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
}

export function surfaceNets(sdf: (x: number, y: number, z: number) => number, min: [number, number, number], max: [number, number, number], cell: number): NetMesh {
  const n = [0, 1, 2].map((k) => Math.ceil((max[k] - min[k]) / cell) + 1);
  const [nx, ny, nz] = n;
  const field = new Float32Array(nx * ny * nz);
  const id = (x: number, y: number, z: number) => x + nx * (y + ny * z);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) field[id(x, y, z)] = sdf(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell);
  const vert = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const nor: number[] = [];
  const h = cell * 0.25;
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) if (field[id(x + (c & 1), y + ((c >> 1) & 1), z + (c >> 2))] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let k = 0;
        for (let a = 0; a < 8; a++)
          for (const bit of [1, 2, 4]) {
            if (a & bit) continue;
            const b = a | bit;
            if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
            const fa = field[id(x + (a & 1), y + ((a >> 1) & 1), z + (a >> 2))];
            const fb = field[id(x + (b & 1), y + ((b >> 1) & 1), z + (b >> 2))];
            const t = fa / (fa - fb);
            sx += (a & 1) + (bit === 1 ? t : 0);
            sy += ((a >> 1) & 1) + (bit === 2 ? t : 0);
            sz += (a >> 2) + (bit === 4 ? t : 0);
            k++;
          }
        const px = min[0] + (x + sx / k) * cell;
        const py = min[1] + (y + sy / k) * cell;
        const pz = min[2] + (z + sz / k) * cell;
        vert[id(x, y, z)] = pos.length / 3;
        pos.push(px, py, pz);
        const gx = sdf(px + h, py, pz) - sdf(px - h, py, pz);
        const gy = sdf(px, py + h, pz) - sdf(px, py - h, pz);
        const gz = sdf(px, py, pz + h) - sdf(px, py, pz - h);
        const m = 1 / (Math.hypot(gx, gy, gz) || 1);
        nor.push(gx * m, gy * m, gz * m);
      }
  const index: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const s = field[id(x, y, z)] < 0;
        if (s !== field[id(x + 1, y, z)] < 0) quad(vert[id(x, y - 1, z - 1)], vert[id(x, y, z - 1)], vert[id(x, y, z)], vert[id(x, y - 1, z)], !s);
        if (s !== field[id(x, y + 1, z)] < 0) quad(vert[id(x - 1, y, z - 1)], vert[id(x - 1, y, z)], vert[id(x, y, z)], vert[id(x, y, z - 1)], !s);
        if (s !== field[id(x, y, z + 1)] < 0) quad(vert[id(x - 1, y - 1, z)], vert[id(x, y - 1, z)], vert[id(x, y, z)], vert[id(x - 1, y, z)], !s);
      }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), index: new Uint32Array(index) };
}

/** Distance to a capsule whose radius changes from ra at a to rb at b. */
export function capsule(x: number, y: number, z: number, a: readonly number[], b: readonly number[], ra: number, rb = ra): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t, z - a[2] - dz * t) - (ra + (rb - ra) * t);
}
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
