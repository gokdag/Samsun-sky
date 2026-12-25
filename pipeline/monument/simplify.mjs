/**
 * Makes a mesh coarser: node pipeline/monument/simplify.mjs in.raw out.raw triangles error [weight of the attributes] [prune]
 * A .raw file: three numbers (vertices, triangles, attributes a vertex) as u32, then positions f32, triangles u32, attributes f32.
 * It stops at the wanted number of triangles or when the surface would move by more than error (metres), whichever comes first.
 * Attributes (places in a texture) pull at the result with the weight given as fifth argument, so that seams stay where they are.
 * With prune, bodies that are smaller than the error may vanish as a whole.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier as M } from 'meshoptimizer';

const [from, to, count, error, weight = '0', prune = ''] = process.argv.slice(2);
const b = readFileSync(from);
const [nv, nf, na] = new Uint32Array(b.buffer, b.byteOffset, 3);
let at = b.byteOffset + 12;
const take = (T, n) => ((at += n * 4), new T(b.buffer.slice(at - n * 4, at)));
const pos = take(Float32Array, nv * 3), index = take(Uint32Array, nf * 3), attr = take(Float32Array, nv * na);
await M.ready;
const flags = ['ErrorAbsolute', ...(na ? [] : ['Regularize']), ...(prune ? ['Prune'] : [])];
const [out, e] = na && +weight
  ? M.simplifyWithAttributes(index, pos, 3, attr, na, Array(na).fill(+weight), null, count * 3, +error, flags)
  : M.simplify(index, pos, 3, count * 3, +error, flags);
// only the vertices that are left
const map = new Int32Array(nv).fill(-1);
const keep = [];
const idx = out.map((i) => (map[i] < 0 ? (keep.push(i), (map[i] = keep.length - 1)) : map[i]));
const pick = (a, w) => { const r = new Float32Array(keep.length * w); keep.forEach((k, i) => { for (let c = 0; c < w; c++) r[i * w + c] = a[k * w + c]; }); return r; };
writeFileSync(to, Buffer.concat([new Uint32Array([keep.length, idx.length / 3, na]), pick(pos, 3), Uint32Array.from(idx), pick(attr, na), Uint32Array.from(keep)].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
console.log(JSON.stringify({ vertices: keep.length, triangles: idx.length / 3, error: +e.toFixed(6) }));
