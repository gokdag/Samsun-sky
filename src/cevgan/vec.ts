import type { Vec } from './rules.ts';

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const vec = (x = 0, y = 0, z = 0): Vec => ({ x, y, z });
export const set = (a: Vec, x: number, y: number, z: number): Vec => ((a.x = x), (a.y = y), (a.z = z), a);
export const copy = (a: Vec, b: Vec): Vec => set(a, b.x, b.y, b.z);
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const len = (a: Vec) => Math.hypot(a.x, a.y, a.z);
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
export const sub = (a: Vec, b: Vec): Vec => vec(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec, k: number): Vec => vec(a.x * k, a.y * k, a.z * k);
export const add = (a: Vec, b: Vec, k = 1): Vec => vec(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
export const cross = (a: Vec, b: Vec): Vec => vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const unit = (a: Vec, or: Vec = vec(0, 0, -1)): Vec => {
  const l = len(a);
  return l > 1e-6 ? scale(a, 1 / l) : { ...or };
};
/** Turn a vector of the body (x right, y up, z back) into the frame its heading, pitch and bank are given in, and back. */
export function outward(heading: number, pitch: number, bank: number, a: Vec): Vec {
  const [cb, sb, cp, sp, ch, sh] = [Math.cos(bank), Math.sin(bank), Math.cos(pitch), Math.sin(pitch), Math.cos(heading), Math.sin(heading)];
  const x = cb * a.x + sb * a.y;
  const y = cb * a.y - sb * a.x;
  const up = cp * y - sp * a.z;
  const back = sp * y + cp * a.z;
  return vec(ch * x - sh * back, up, sh * x + ch * back);
}
export function inward(heading: number, pitch: number, bank: number, a: Vec): Vec {
  const [cb, sb, cp, sp, ch, sh] = [Math.cos(bank), Math.sin(bank), Math.cos(pitch), Math.sin(pitch), Math.cos(heading), Math.sin(heading)];
  const x = ch * a.x + sh * a.z;
  const back = ch * a.z - sh * a.x;
  const y = cp * a.y + sp * back;
  const z = cp * back - sp * a.y;
  return vec(cb * x - sb * y, sb * x + cb * y, z);
}
