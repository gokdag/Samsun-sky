/** The rider's gloved right hand and sleeve as distance functions, in metres around the grip. Free of three.js: a worker builds the open hand. */
import { capsule, smin, surfaceNets, type NetMesh } from '../gfx/surfaceNets.ts';

type Field = (x: number, y: number, z: number) => number;
type Box = [[number, number, number], [number, number, number]];
export const HAND_BOX: Box = [[-0.05, -0.045, -0.105], [0.225, 0.095, 0.235]];
export const SLEEVE_BOX: Box = [[0.05, -0.13, 0.06], [0.42, 0.12, 0.6]];

/** Joints of finger i: knuckle, middle joint, end joint, tip. curl 1: closed over the handle .. 0: open. */
function finger(i: number, curl: number): number[][] {
  const w = i - 1.5;
  const zi = w * 0.0215;
  const long = [0.97, 1.05, 1, 0.86][i];
  const k = [-0.004 - 0.004 * long, 0.0385 + 0.002 * Math.cos(w), zi - 0.004];
  if (curl === 1) return [k, [-0.0315 * long, 0.0155, zi * 1.03], [-0.0255 * long, -0.0195, zi], [0.001, -0.0285, zi * 0.96]];
  // the open hand continues the line of the palm, a little spread
  const d = [k[0] - WRIST[0] + 0.012, 0, k[2] - WRIST[2] - w * 0.004 + 0.006];
  const l = Math.hypot(d[0], d[2]);
  const joints = [k];
  let bend = 0.06 + curl * 1.05;
  for (const [n, bone] of [0.037, 0.027, 0.0225].entries()) {
    const p = joints[n];
    joints.push([p[0] + (d[0] / l) * Math.cos(bend) * bone * long, p[1] - Math.sin(bend) * bone * long, p[2] + (d[2] / l) * Math.cos(bend) * bone * long]);
    bend += 0.1 + curl * [1.3, 0.8, 0][n];
  }
  return joints;
}
const WRIST = [0.088, 0.036, 0.066];
const THUMB = [[[0.036, 0.021, -0.034], [0.0265, 0.013, -0.066], [0.0215, 0.006, -0.09]], [[0.05, 0.017, -0.036], [0.0535, 0.009, -0.069], [0.053, 0.002, -0.095]]];

/** Right hand closed over the handle, seen from above: back of the hand, knuckles, thumb along the wood. */
export const gripField: Field = handField(1);
function handField(curl: number): Field {
  const joints = [0, 1, 2, 3].map((i) => finger(i, curl));
  const [t0, t1, t2] = THUMB[0].map((a, i) => a.map((v, c) => v + (THUMB[1][i][c] - v) * (1 - curl)));
  return (x, y, z) => {
    const wrist = WRIST;
    let palm = 1;
    let fingers = 1;
    for (let i = 0; i < 4; i++) {
      const w = i - 1.5;
      const [k, p, q, t] = joints[i];
      palm = smin(palm, capsule(x, y, z, [wrist[0] - 0.012, wrist[1] - 0.002, wrist[2] + w * 0.009 - 0.006], k, 0.0135, 0.0118), 0.014);
      let f = capsule(x, y, z, k, p, 0.0117, 0.0106);
      f = smin(f, capsule(x, y, z, p, q, 0.0104, 0.0098), 0.005);
      f = smin(f, capsule(x, y, z, q, t, 0.0096, 0.0086), 0.005);
      fingers = smin(fingers, f, 0.0035);
    }
    let thumb = capsule(x, y, z, [0.062, 0.026, 0.018], t0, 0.0165, 0.0135);
    thumb = smin(thumb, capsule(x, y, z, t0, t1, 0.0128, 0.0118), 0.006);
    thumb = smin(thumb, capsule(x, y, z, t1, t2, 0.0112, 0.0092), 0.005);
    let d = smin(palm, fingers, 0.007);
    d = smin(d, thumb, 0.012);
    d = smin(d, capsule(x, y, z, wrist, [0.121, 0.034, 0.112], 0.0235, 0.027), 0.02);
    // gauntlet: a flared leather cuff that swallows the end of the sleeve
    const a = [0.106, 0.035, 0.092];
    const b = [0.158, 0.03, 0.166];
    d = smin(d, capsule(x, y, z, a, b, 0.03, 0.047), 0.012);
    // folds where the wrist bends
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const along = ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1]) + (z - a[2]) * (b[2] - a[2])) / l;
    d += 0.0011 * Math.sin(along * 330 + 2 * Math.sin(x * 60 - y * 90)) * Math.exp(-(((along + 0.008) / 0.016) ** 2));
    d = Math.max(d, along - l * 0.98); // clean hem
    // welt around the hem
    d = smin(d, Math.hypot(Math.hypot(x - b[0] + (b[0] - a[0]) * 0.05, y - b[1], z - b[2] + (b[2] - a[2]) * 0.05) - 0.0465, along - l * 0.95) - 0.0028, 0.002);
    // seam over the knuckles
    d += 0.0007 * Math.exp(-(((x - 0.018) / 0.0022) ** 2)) * (y > 0.03 ? 1 : 0);
    return d;
  };
}

export const sleeveField: Field = (x, y, z) => {
  const a = [0.146, 0.031, 0.149];
  const b = [0.245, 0.02, 0.3];
  const c = [0.35, -0.035, 0.52];
  // woollen folds run around the arm and gather at the elbow
  const folds = 0.0021 * Math.sin((x + z) * 33 + 2.2 * Math.sin(y * 21 + x * 9)) + 0.0007 * Math.sin((x * 1.2 - y * 1.7 + z * 1.4) * 71 + 2 * Math.sin(z * 29));
  return smin(capsule(x, y, z, a, b, 0.029, 0.054), capsule(x, y, z, b, c, 0.055, 0.07), 0.035) + folds;
};

/** Shade between and under the fingers. */
export const shade = (_x: number, y: number, _z: number, ny: number): number => 0.45 + 0.55 * Math.min(1, Math.max(0, (y + 0.03) / 0.06)) * (0.75 + 0.25 * ny);

/** The hand on its way from the broom to a greeting. */
export const hand = (curl: number): NetMesh => surfaceNets(handField(curl), [-0.12, -0.075, -0.15], [0.225, 0.095, 0.235], 0.0042);
