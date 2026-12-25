/**
 * How a player sits, looks, strikes and cheers: the pose of the skeleton for one moment, worked out from what the match
 * says (Game.ts). Everything is in the frame of the body: x right, y up, z back, origin in the saddle. The skeleton is
 * bent from the riding pose the figures are modelled in (pipeline/match/pose.py); bones are numbered as in body.py.
 */
import { Euler, Matrix4, Quaternion, Vector3, Vector4 } from 'three';
import { random } from '../yelkovan/Yelkovan.ts';
import type { Person } from './figures.ts';
import type { Game, Player, Swing } from './Game.ts';
import { clamp, ease, inward, mix, sub } from './vec.ts';

export const BONE = { pelvis: 0, waist: 1, back: 2, chest: 3, neck: 4, head: 5, collarR: 6, armR: 7, foreR: 8, handR: 9, collarL: 10, armL: 11, foreL: 12, handL: 13, thighR: 14, calfR: 15, footR: 16, thighL: 17, calfL: 18, footL: 19, broom: 20, stick: 21, eyeR: 22, eyeL: 23, hair: 24 } as const;
const PARENT = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 0, 17, 18];
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const [X, Y, Z] = [V(1, 0, 0), V(0, 1, 0), V(0, 0, 1)];
/** Points along each loose end of the sash. */
export const LINKS = 10;

/** A rotation that turns old into now, both given by the way a bone points and the axis its joint bends about. */
function between(out: Quaternion, y0: Vector3, x0: Vector3, y1: Vector3, x1: Vector3): Quaternion {
  basis(M0, y0, x0);
  basis(M1, y1, x1);
  return out.setFromRotationMatrix(M1.multiply(M0.transpose()));
}
const [M0, M1] = [new Matrix4(), new Matrix4()];
const [bx, by, bz] = [V(), V(), V()];
function basis(m: Matrix4, y: Vector3, x: Vector3): Matrix4 {
  by.copy(y).normalize();
  bx.copy(x).addScaledVector(by, -x.dot(by));
  if (bx.lengthSq() < 1e-8) bx.set(by.z, by.x, by.y).addScaledVector(by, -(by.z * by.x + by.x * by.y + by.y * by.z));
  bx.normalize();
  bz.crossVectors(bx, by);
  return m.makeBasis(bx, by, bz);
}

/** Grip, direction and opening of the stick. */
interface Hold {
  g: Vector3;
  a: Vector3;
  b: Vector3;
}
const hold = (): Hold => ({ g: V(), a: V(0, 1, 0), b: V(0, 0, -1) });

/** A cord of points that hangs, trails and swings (in the frame of the pitch). */
class Cord {
  readonly p: Vector3[];
  private readonly o: Vector3[];
  private first = true;
  constructor(n: number, readonly link: number) {
    this.p = Array.from({ length: n }, () => V());
    this.o = Array.from({ length: n }, () => V());
  }
  reset(): void {
    this.first = true;
  }
  /** root: where it is tied, way: which way it leaves there; air: seconds until it moves with the air; stiff: 0..1 keeps to `way`. */
  step(dt: number, root: Vector3, way: Vector3, air: number, weight: number, stiff: number, seed: number, time: number, keep: (p: Vector3) => void): void {
    const { p, o, link } = this;
    if (this.first) {
      p.forEach((q, i) => o[i].copy(q.copy(root).addScaledVector(way, link * i)));
      this.first = false;
    }
    const parts = Math.max(1, Math.ceil(dt * 120));
    const h = dt / parts;
    const slow = Math.exp(-h / air);
    for (let s = 0; s < parts; s++) {
      for (let i = 1; i < p.length; i++) {
        const q = p[i];
        T1.copy(q).sub(o[i]).multiplyScalar(slow);
        o[i].copy(q);
        // gusts that run along the cord
        const w = 0.9 * Math.sin(time * 11.3 - i * 1.7 + seed) + 0.6 * Math.sin(time * 17.9 - i * 2.9 + seed * 2.3);
        q.add(T1);
        q.y -= weight * h * h;
        q.x += w * h * h * 9;
        q.y += Math.cos(time * 13.1 - i * 2.1 + seed * 1.7) * h * h * 8;
        if (stiff > 0 && i < 4) q.lerp(T1.copy(root).addScaledVector(way, link * i), stiff * (1 - i / 4));
      }
      for (let n = 0; n < 6; n++) {
        p[0].copy(root);
        for (let i = 1; i < p.length; i++) {
          T1.copy(p[i]).sub(p[i - 1]);
          const l = T1.length() || 1e-6;
          const k = (l - link) / l;
          if (i === 1) p[i].addScaledVector(T1, -k);
          else {
            p[i].addScaledVector(T1, -k * 0.5);
            p[i - 1].addScaledVector(T1, k * 0.5);
          }
        }
        for (let i = 1; i < p.length; i++) keep(p[i]);
      }
    }
  }
}

const [T1, T2, T3, T4, T5, T6] = [V(), V(), V(), V(), V(), V()];
const [Q1, Q2, Q3] = [new Quaternion(), new Quaternion(), new Quaternion()];
const E1 = new Euler();
const around = (q: Quaternion, axis: Vector3, angle: number) => q.setFromAxisAngle(axis, angle);
/** A rotation given by its axis times its angle. */
function byVector(q: Quaternion, v: Vector3, k: number): Quaternion {
  const l = v.length();
  return l < 1e-6 ? q.identity() : q.setFromAxisAngle(T6.copy(v).divideScalar(l), l * k);
}

export class Body {
  /** Rotation and translation of every bone as dual quaternions, two vectors each. */
  readonly bones = Array.from({ length: 56 }, () => new Vector4());
  readonly tails = Array.from({ length: LINKS * 2 }, () => new Vector4());
  /** Blink, shout, joy, effort. */
  readonly face = new Vector4();
  /** For the shaders: phase and strength of the flapping, speed, shaking of the broom's tail. */
  readonly gust = new Vector4();
  /** Seat in the frame of the pitch, and the turn of the body there. */
  readonly place = V();
  readonly turn = new Quaternion();
  /** Stick in the frame of the body: its origin is the grip, y along it, x the way the crook is open. */
  readonly stick = new Matrix4();
  /** Middle of the crook or of the scoop in the frame of the body. */
  readonly crook = V();
  readonly joints: Vector3[];
  /** Places of the bones now. */
  readonly now: Vector3[];
  private readonly turns = Array.from({ length: 28 }, () => new Quaternion());
  private readonly now_ = hold();
  private readonly steady = hold();
  private readonly swung = hold();
  private readonly spine = V();
  private readonly nod = { yaw: 0, pitch: 0, vy: 0, vp: 0 };
  private readonly eyes = { yaw: 0, pitch: 0, next: 0, jy: 0, jp: 0 };
  private blink = 0;
  private wait = 1;
  private readonly rnd: () => number;
  private readonly chain: Vector3[] | null;
  private readonly hair: Cord | null;
  private readonly ends = [new Cord(LINKS, 0.088), new Cord(LINKS, 0.072)];
  private readonly knot: Vector3;
  private readonly line: Vector3;
  private readonly keeper: boolean;
  private age = 0;
  private lean = 0;
  private rise = 0;
  private free = 0;
  /** How far the rider bends down so that the left hand keeps hold of the shaft. */
  private bow = 0;

  constructor(readonly who: Person, line: readonly number[], private readonly reach: number, keeper: boolean, seed: number) {
    this.joints = who.joints.map((j) => V(...j));
    this.now = this.joints.map((j) => j.clone());
    this.rnd = random(seed * 977 + 5);
    this.line = V(line[0], line[1], line[2]);
    this.keeper = keeper;
    this.knot = V(...who.knot);
    this.chain = who.chain ? who.chain.map((c) => V(...c)) : null;
    this.hair = this.chain ? new Cord(5, this.chain[4].distanceTo(this.chain[0]) / 4) : null;
    this.age = seed * 3.1;
    this.now_.g.copy(this.joints[BONE.stick]);
    this.now_.a.copy(this.line);
  }

  /** Forget where hair and cloth were, after a jump. */
  reset(): void {
    this.hair?.reset();
    for (const e of this.ends) e.reset();
  }

  /** The body follows its parent bone. */
  private follow(i: number): void {
    const p = PARENT[i];
    this.now[i].copy(this.joints[i]).sub(this.joints[p]).applyQuaternion(this.turns[p]).add(this.now[p]);
  }

  /** Bend a limb so that its end comes to `end`; the middle joint points towards hint. */
  private limb(a: number, b: number, c: number, end: Vector3, hint: Vector3): void {
    const { joints: J, now: P, turns: D } = this;
    const l1 = J[a].distanceTo(J[b]);
    const l2 = J[b].distanceTo(J[c]);
    const d = T1.copy(end).sub(P[a]);
    const l = clamp(d.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.998);
    d.normalize();
    const x = (l1 * l1 - l2 * l2 + l * l) / (2 * l);
    const side = T2.copy(hint).addScaledVector(d, -hint.dot(d)).normalize();
    P[b].copy(P[a]).addScaledVector(d, x).addScaledVector(side, Math.sqrt(Math.max(0, l1 * l1 - x * x)));
    P[c].copy(P[a]).addScaledVector(d, l);
    // the axis the joint bends about, before and now
    const was = T3.copy(J[c]).sub(J[a]).normalize();
    const off = T4.copy(J[b]).sub(J[a]);
    off.addScaledVector(was, -off.dot(was));
    const x0 = T5.crossVectors(was, off).normalize().clone();
    const x1 = T3.crossVectors(d, side).normalize().clone();
    between(D[a], T1.copy(J[b]).sub(J[a]), x0, T2.copy(P[b]).sub(P[a]), x1);
    between(D[b], T1.copy(J[c]).sub(J[b]), x0, T2.copy(P[c]).sub(P[b]), x1);
  }

  /** Trunk, neck and shoulders for a turn of the spine (axis times angle) and a lift of the hips. */
  private trunk(spine: Vector3, lift: number, slide: number): void {
    const { joints: J, now: P, turns: D } = this;
    P[0].copy(J[0]);
    P[0].y += lift;
    P[0].z += slide;
    P[0].x += spine.z * -0.05;
    [0.12, 0.42, 0.74, 1].forEach((k, i) => byVector(D[i], spine, k));
    for (const i of [1, 2, 3, 4, 6, 10]) this.follow(i);
  }

  /** Where the left hand holds the shaft: the closer to the seat the more upright the rider sits. Returns how far the arm is too short. */
  private grasp(at: Vector3): number {
    const { joints: J, now: P } = this;
    const S = P[11];
    const arm = (J[11].distanceTo(J[12]) + J[12].distanceTo(J[13])) * 0.99;
    at.copy(J[13]);
    const [x, y, z] = [at.x - S.x, at.y - S.y, at.z - S.z];
    at.z += clamp(-z - Math.sqrt(Math.max(0, arm * arm - x * x - y * y)), 0, 0.3);
    return at.distanceTo(S) - arm;
  }

  update(dt: number, p: Player, game: Game): void {
    const { now: P, turns: D } = this;
    const me = p.between(game.share);
    const speed = Math.hypot(me.v.x, me.v.y, me.v.z);
    this.age += dt;
    this.place.set(me.p.x, me.p.y, me.p.z);
    this.turn.setFromEuler(E1.set(me.pitch, -me.heading, -me.bank - me.roll, 'YXZ')).multiply(around(Q1, Y, me.spin));
    const s = p.swing;
    const local = (v: { x: number; y: number; z: number }) => inward(me.heading, me.pitch, me.bank, v);

    // how the rider sits: low when fast, up and back when braking, in the stirrups for a hard strike
    const acc = local(me.a);
    const fast = ease(3, 24, speed);
    const work = s ? s.power * ease(0, 0.6, me.t / s.hit) * (1 - ease(0.4, 1, (me.t - s.hit) / (s.end - s.hit))) : 0;
    const wantLean = mix(-0.34, 0.16, fast) + clamp(acc.z * 0.012, -0.28, 0.12) + 0.16 * p.sad - 0.30 * p.cheer * (1 - 0.6 * fast) + (me.roll ? 0.25 : 0) + (me.spin ? 0.3 : 0);
    const soft = 1 - Math.exp(-dt * 7);
    this.lean += (wantLean - this.lean) * soft;
    this.rise += (0.015 + 0.03 * fast + 0.06 * work + 0.05 * p.cheer - this.rise) * soft;
    const breath = 0.012 * Math.sin(this.age * (1.6 + 1.4 * p.tired) * 2);
    const base = T1.set(-this.lean + breath, 0.05 * Math.sin(this.age * 0.7) - 0.02 * acc.x, clamp(-acc.x * 0.006, -0.12, 0.12)).clone();
    if (p.shaken > 0.05) base.add(T2.set(Math.sin(this.age * 31), Math.sin(this.age * 27 + 1), Math.sin(this.age * 37 + 2)).multiplyScalar(0.10 * p.shaken));

    // no farther back than the hand on the shaft allows
    this.bow *= Math.exp(-dt * 2.5);
    base.x -= this.bow;
    for (let i = 0; i < 5; i++) {
      this.trunk(this.spine.copy(base), this.rise, 0);
      this.raise(0);
      const short = p.cheer > 0.3 ? 0 : this.grasp(T1) * (1 - p.cheer / 0.3);
      if (short < 0.002) break;
      const more = Math.min(0.2, short * 2.4, 0.9 - this.bow);
      this.bow += more;
      base.x -= more;
    }

    // the swing first: the trunk turns with it
    const shoulder = P[BONE.armR].clone();
    const ball = local(sub(game.now(game.ball), me.p));
    this.rest(p, game, shoulder, ball, fast);
    let w = 0;
    if (s && s.kind !== 'tail') w = this.strike(s, me.t, game.share, shoulder, base);
    if (this.spine.distanceToSquared(base) > 1e-8) {
      this.trunk(this.spine, this.rise, 0);
      this.raise(0);
    }
    this.legs(acc);

    // from the steady pose into the swing and back
    const h = this.now_;
    const quick = 1 - Math.exp(-dt * (s ? 34 : game.holder === p ? 26 : 9));
    const { g, a, b } = this.steady;
    T1.copy(g).lerp(this.swung.g, w);
    T2.copy(a).lerp(this.swung.a, w).normalize();
    T3.copy(b).lerp(this.swung.b, w).normalize();
    const k = Math.max(quick, w * w * w);
    h.g.lerp(T1, k);
    h.a.lerp(T2, k).normalize();
    h.b.lerp(T3, k).normalize();
    this.arms(p, h);
    this.look(dt, p, local);
    this.mimic(dt, p, s, me.t);

    // cloth and hair
    this.gust.x = (this.gust.x + dt * (9 + 1.5 * speed)) % (Math.PI * 2000);
    this.gust.y = 0.22 + 0.050 * speed + 0.4 * p.shaken;
    this.gust.z = speed / 27;
    this.gust.w = 0.25 + 0.05 * speed + 1.5 * p.shaken;
    this.cords(dt);
    D[BONE.broom].identity();
    P[BONE.broom].set(0, 0, 0);
    this.write();
  }

  /** The shoulders lift with the arms. */
  private raise(left: number): void {
    const { turns: D, now: P } = this;
    const up = clamp((this.now_.g.y - P[BONE.chest].y - 0.25) * 0.5, -0.12, 0.42);
    D[BONE.collarR].copy(D[3]).multiply(around(Q1, Z, up));
    D[BONE.collarL].copy(D[3]).multiply(around(Q1, Z, -0.42 * left));
    this.follow(BONE.armR);
    this.follow(BONE.armL);
  }

  private legs(acc: { x: number; y: number; z: number }): void {
    const { joints: J, now: P, turns: D } = this;
    for (const [t, c, f, side] of [[14, 15, 16, 1], [17, 18, 19, -1]] as const) {
      this.follow(t);
      const foot = J[f].clone();
      foot.z += clamp(-acc.z * 0.0035, -0.07, 0.05);
      foot.x += side * clamp(Math.abs(acc.x) * 0.0008, 0, 0.03);
      const hint = J[c].clone().sub(J[t]).lerp(T4.set(side * 0.5, 0.2, -1), 0.3).clone();
      this.limb(t, c, f, foot, hint);
      around(D[f], X, clamp(-acc.z * 0.006, -0.12, 0.2));
      P[f].copy(foot);
    }
  }

  /** Where the stick is while nothing is struck. */
  private rest(p: Player, game: Game, shoulder: Vector3, ball: { x: number; y: number; z: number }, fast: number): void {
    const { g, a, b } = this.steady;
    const t = this.age;
    if (game.holder === p) {
      if (this.keeper) {
        a.set(0.16, 0.95, -0.24).normalize();
        b.crossVectors(a, T1.set(-0.2, 0.5, -0.85)).normalize();
      } else {
        // the ball lies on the crook, held forward like a lantern
        a.set(ball.x - 0.31, ball.y - 0.16, ball.z + 0.02).normalize();
        b.set(-0.15, 1, 0.1).addScaledVector(a, -(a.y - 0.15 * a.x + 0.1 * a.z)).normalize();
      }
      g.set(ball.x, ball.y, ball.z).addScaledVector(a, -this.reach);
      return;
    }
    if (this.keeper) {
      // the scoop between the ball and the kite
      const d = T1.set(ball.x, ball.y - 0.6, ball.z).normalize().clone();
      a.set(0.20 + 0.45 * d.x, 0.80 + 0.35 * d.y, -0.45).normalize();
      b.crossVectors(a, d).normalize();
      g.set(0.18, -0.20, -0.27).add(shoulder);
      return;
    }
    // upright and forward near the ball; laid back along the broom on a run
    const near = 1 - ease(9, 17, Math.hypot(ball.x, ball.y, ball.z));
    const back = ease(0.55, 0.9, fast) * (1 - near);
    a.set(0.34, 0.82 + 0.03 * Math.sin(t * 1.3), -0.46).lerp(T1.set(0.42, -0.05, 0.92), back).normalize();
    if (back > 0.01 && back < 0.99) a.x += 0.7 * Math.sin(Math.PI * back); // round the outside, not through the rider
    a.normalize();
    b.set(-0.2, 0.1, -1).lerp(T1.set(0, 1, 0), back);
    b.addScaledVector(a, -a.dot(b)).normalize();
    g.set(0.19, -0.26, -0.27).lerp(T1.set(0.30, -0.40, 0.02), back).add(shoulder);
    g.y += 0.012 * Math.sin(t * 2.1);
    if (p.sad > 0.05) a.lerp(T1.set(0.4, -0.7, -0.4), p.sad * 0.8).normalize();
    if (p.cheer > 0.02) {
      const pump = 0.5 + 0.5 * Math.sin(t * 9);
      a.lerp(T1.set(0.12, 1, -0.05 + 0.35 * Math.sin(t * 4.5)), p.cheer).normalize();
      g.lerp(T1.set(0.16, 0.28 + 0.16 * pump, -0.12).add(shoulder), p.cheer);
      b.addScaledVector(a, -a.dot(b)).normalize();
    }
  }

  /** The course of a swing at this moment, into `swung`; returns how much of it shows. Adds the turn of the trunk to `spine`. */
  private strike(s: Swing, t: number, share: number, shoulder: Vector3, base: Vector3): number {
    const { g, a, b } = this.swung;
    const after = (t - s.hit) / (s.end - s.hit);
    const k = t / s.hit;
    if (k <= 0) return 0;
    const gentle = s.kind === 'trap' || s.kind === 'catch';
    const w = after <= 0 ? ease(0, gentle ? 0.7 : 0.42, k) : 1 - ease(gentle ? 0.05 : 0.45, 1, after);
    const at = new Vector3(s.from.x, s.from.y, s.from.z).lerp(T1.set(s.at.x, s.at.y, s.at.z), share);
    const out = T2.set(s.out.x, s.out.y, s.out.z).normalize().clone();
    if (gentle && after > 0) at.addScaledVector(out, 0.22 * Math.sin(Math.min(1, after * 2) * Math.PI * 0.5));
    const arm = this.joints[BONE.armR].distanceTo(this.joints[BONE.foreR]) + this.joints[BONE.foreR].distanceTo(this.joints[BONE.handR]) + 0.07;

    // the plane of the swing: through the shoulder and the ball, along the way the ball will go
    const u = T3.copy(at).sub(shoulder).normalize().clone();
    const n = T4.crossVectors(u, out).clone();
    if (n.lengthSq() < 0.02) n.set(0, u.z < 0 ? 1 : -1, 0.2);
    n.normalize();
    // angle about it: back, then faster and faster into the ball, and on
    const wide = s.kind === 'throw' ? 1.5 : gentle ? 0.38 : s.kind === 'hook' ? 0.95 : 1.05 + 1.25 * s.power;
    const pace = (2 * wide) / (0.55 * s.hit);
    const through = gentle ? 0.12 : s.kind === 'hook' ? 0.5 : 0.95 + 1.0 * s.power;
    let turn: number;
    let whip = 0;
    if (after <= 0) {
      const back = ease(0, 0.45, k);
      const down = clamp((k - 0.45) / 0.55, 0, 1);
      turn = k < 0.45 ? -wide * back : -wide * (1 - down * down);
      whip = -0.55 * Math.sin(Math.PI * Math.min(1, k * 1.05)) * (gentle ? 0.2 : 1);
    } else {
      const e = Math.max(1.2, (pace * (s.end - s.hit)) / through);
      turn = through * (1 - (1 - Math.min(1, after)) ** e);
      whip = 0.5 * Math.min(1, after * 3) * (gentle ? 0.2 : 1);
    }

    // the trunk turns with the arm and leans to reach
    this.spine.copy(base).addScaledVector(n, clamp(turn * (gentle ? 0.2 : 0.30), -0.62, 0.62) * w);
    const far = at.distanceTo(shoulder) - (arm * 0.95 + this.reach);
    if (far > 0) {
      const axis = T5.copy(shoulder).sub(this.now[1]).cross(u);
      if (axis.lengthSq() > 1e-6) this.spine.addScaledVector(axis.normalize(), Math.min(0.75, far / 0.46) * w * (after <= 0 ? ease(0.2, 1, k) : 1));
    }
    this.trunk(this.spine, this.rise + 0.04 * s.power * w, 0);
    this.raise(0);
    const S = this.now[BONE.armR];

    // arm and stick make a triangle with the way from shoulder to ball; the arm leads
    u.copy(at).sub(S);
    const d = clamp(u.length(), 0.75, arm * 0.97 + this.reach - 0.01);
    u.normalize();
    const l = clamp(d - this.reach * 0.9, 0.34, arm * 0.97);
    const lead = Math.acos(clamp((l * l + d * d - this.reach ** 2) / (2 * l * d), -1, 1));
    const lag = Math.acos(clamp((this.reach ** 2 + d * d - l * l) / (2 * this.reach * d), -1, 1));
    const bent = after <= 0 ? mix(0.80, 1, ease(0.45, 0.95, k)) : mix(1, 0.86, Math.min(1, after));
    g.copy(u).applyQuaternion(around(Q1, n, turn * 0.8 + lead)).multiplyScalar(l * bent).add(S);
    a.copy(u).applyQuaternion(around(Q1, n, turn * 1.15 - lag + whip)).normalize();
    // not through the rider or the broom
    if (g.x < 0.27 && g.z > -0.45 && g.y < S.y) g.x += (0.27 - g.x) * 0.8;
    if (s.kind === 'catch' || s.kind === 'throw') b.crossVectors(a, s.kind === 'catch' ? T5.copy(out).negate() : T5.copy(out)).normalize();
    else if (s.kind === 'trap') b.copy(out).negate();
    else b.crossVectors(n, a);
    b.addScaledVector(a, -a.dot(b)).normalize();
    return w;
  }

  private arms(p: Player, h: Hold): void {
    const { joints: J, now: P, turns: D } = this;
    const letGo = p.cheer * (1 - 0.7 * ease(8, 16, p.speed));
    this.raise(letGo);
    h.b.addScaledVector(h.a, -h.a.dot(h.b)).normalize();

    // right hand: the fist closes round the stick, its back in line with the forearm
    const hole = T1.copy(J[BONE.stick]).sub(J[BONE.handR]).clone();
    const S = P[BONE.armR];
    const aim = T2.copy(h.g).sub(S).normalize().clone();
    const arm = J[7].distanceTo(J[8]) + J[8].distanceTo(J[9]);
    const elbow = T3.set(0.85, -0.55, 0.45).addScaledVector(Y, clamp((h.g.y - S.y) * 0.9, -0.2, 0.8)).normalize().clone();
    const wrist = V();
    for (let i = 0; i < 3; i++) {
      between(D[9], this.line, hole, h.a, aim);
      wrist.copy(hole).applyQuaternion(D[9]).negate().add(h.g);
      const d = T4.copy(wrist).sub(S);
      if (d.length() > arm * 0.996) wrist.copy(S).addScaledVector(d.normalize(), arm * 0.996);
      this.limb(7, 8, 9, wrist, elbow);
      aim.copy(P[9]).sub(P[8]).normalize().lerp(T5.copy(h.g).sub(S).normalize(), 0.25).normalize();
    }
    this.untwist(8, 9);
    // where the stick really is, now that the arm has its say
    const grip = T1.copy(J[BONE.stick]).sub(J[9]).applyQuaternion(D[9]).add(P[9]);
    basis(this.stick, h.a, h.b).setPosition(grip);
    this.crook.copy(grip).addScaledVector(h.a, this.reach);
    P[BONE.stick].copy(grip);

    // left hand on the shaft, or a fist in the air
    this.free += (letGo - this.free) * 0.12;
    const hold_ = V();
    this.grasp(hold_);
    const shaft = hold_.clone();
    D[13].identity();
    if (this.free > 0.01) {
      const up = T1.set(-0.16, 0.50 + 0.07 * Math.sin(this.age * 9 + 1), -0.16).add(P[11]);
      hold_.lerp(up, this.free);
      D[13].slerp(Q1.setFromEuler(E1.set(1.5, 0.3, 0.4)), this.free);
    }
    this.limb(11, 12, 13, hold_, T3.set(-0.8, -0.35, 0.35).clone());
    if (this.free < 0.02 && P[13].distanceTo(shaft) < 0.03) P[13].copy(shaft);
    this.untwist(12, 13);
  }

  /** Half of the turn of a hand about the forearm goes into the forearm. */
  private untwist(fore: number, hand: number): void {
    const { now: P, turns: D } = this;
    const axis = T1.copy(P[hand]).sub(P[fore]).normalize();
    Q1.copy(D[hand]).multiply(Q2.copy(D[fore]).invert());
    const t = 2 * Math.atan2(Q1.x * axis.x + Q1.y * axis.y + Q1.z * axis.z, Q1.w);
    const twist = t > Math.PI ? t - 2 * Math.PI : t < -Math.PI ? t + 2 * Math.PI : t;
    D[fore].premultiply(around(Q2, axis, twist * 0.5));
  }

  /** Head and eyes go to what the rider watches. */
  private look(dt: number, p: Player, local: (v: { x: number; y: number; z: number }) => { x: number; y: number; z: number }): void {
    const { joints: J, now: P, turns: D } = this;
    this.follow(4);
    const head = P[4];
    const t = local(sub(p.look, p.p));
    const d = T1.set(t.x - head.x, t.y - head.y - 0.12, t.z - head.z);
    if (p.spin) d.applyQuaternion(around(Q1, Y, -p.spin));
    const far = Math.hypot(d.x, d.z);
    let yaw = Math.atan2(-d.x, -d.z); // to the left is positive, like a turn about y
    if (Math.abs(yaw) > 2.5) yaw = Math.sign(yaw) * 2.5 * (Math.abs(yaw) > 3 ? 0 : 1);
    let pitch = Math.atan2(d.y, far);
    yaw *= 1 - 0.7 * p.sad;
    pitch = mix(pitch, -0.7, p.sad * 0.8);
    const n = this.nod;
    const hy = clamp(yaw, -1.3, 1.3);
    const hp = clamp(pitch, -0.75, 0.95);
    // critically damped
    const [w, h] = [11, Math.min(dt, 0.05)];
    n.vy += (w * w * (hy - n.yaw) - 2 * w * n.vy) * h;
    n.yaw += n.vy * h;
    n.vp += (w * w * (hp - n.pitch) - 2 * w * n.vp) * h;
    n.pitch += n.vp * h;
    const goal = Q3.setFromEuler(E1.set(n.pitch, n.yaw, clamp(p.bank * 0.35, -0.3, 0.3) - n.yaw * 0.10, 'YXZ'));
    // the neck takes part of the way from chest to head
    D[4].copy(D[3]).slerp(goal, 0.45);
    this.follow(5);
    D[5].copy(goal);
    // eyes: the rest of the way, in little jumps
    const e = this.eyes;
    e.next -= dt;
    if (e.next < 0) {
      e.next = 0.25 + this.rnd() * 1.4;
      e.jy = (this.rnd() - 0.5) * 0.09;
      e.jp = (this.rnd() - 0.5) * 0.05;
    }
    const q = 1 - Math.exp(-dt * 38);
    e.yaw += (clamp(yaw - n.yaw + e.jy, -0.55, 0.55) - e.yaw) * q;
    e.pitch += (clamp(pitch - n.pitch + 0.1 + e.jp, -0.35, 0.3) - e.pitch) * q;
    for (const i of [BONE.eyeR, BONE.eyeL]) {
      P[i].copy(J[i]).sub(J[5]).applyQuaternion(D[5]).add(P[5]);
      D[i].copy(D[5]).multiply(Q1.setFromEuler(E1.set(e.pitch, e.yaw, 0, 'YXZ')));
    }
  }

  private mimic(dt: number, p: Player, s: Swing | null, t: number): void {
    this.wait -= dt;
    if (this.wait < 0) {
      this.wait = 1.4 + this.rnd() * 4;
      this.blink = 1;
    }
    this.blink = Math.max(0, this.blink - dt * 6.5);
    const f = this.face;
    const shut = this.blink > 0 ? Math.sin(Math.min(1, this.blink) * Math.PI) : 0;
    const q = 1 - Math.exp(-dt * 12);
    f.x = Math.max(shut, 0.12 * ease(12, 26, p.speed), 0.22 * p.effort);
    const yell = s && s.power > 0.45 ? s.power * ease(-0.12, 0.02, t - s.hit) * (1 - ease(0.15, 0.45, t - s.hit)) : 0;
    const song = p.cheer * (0.55 + 0.35 * Math.sin(this.age * 5.1) * Math.sin(this.age * 1.7));
    f.y += (Math.max(yell * 0.8, song, 0.10 * p.tired) - f.y) * q;
    f.z += (Math.max(0, p.cheer - 0.35 * f.y) - f.z) * q;
    f.w += (clamp(p.effort * 1.05 + 0.5 * p.sad + 0.8 * p.shaken, 0, 1) * (1 - p.cheer) - f.w) * q;
  }

  /** Loose ends of the sash, braids and tails: they hang from the body but live in the air of the pitch. */
  private cords(dt: number): void {
    const { joints: J, now: P, turns: D, place, turn } = this;
    const back = Q3.copy(turn).invert();
    const out = (v: Vector3) => v.applyQuaternion(turn).add(place);
    const h = Math.min(dt, 0.05);
    // tied at the hip
    const knot = T3.copy(this.knot).sub(J[1]).applyQuaternion(Q2.copy(D[0]).slerp(D[1], 0.6)).add(P[1]).clone();
    const keep = (q: Vector3) => {
      const l = T2.copy(q).sub(place).applyQuaternion(back);
      // hips and thighs, and the saddle below
      const [x, y, z] = [l.x / 0.24, (l.y - 0.16) / 0.24, (l.z - 0.0) / 0.27];
      const r = Math.hypot(x, y, z);
      if (r < 1 && r > 1e-4) l.set((x / r) * 0.24, 0.16 + (y / r) * 0.24, (z / r) * 0.27);
      else if (Math.abs(l.x) < 0.10 && Math.abs(l.y) < 0.10 && l.z > 0.2) l.x -= 0.10 - Math.abs(l.x);
      else return;
      q.copy(l.applyQuaternion(turn).add(place));
    };
    this.ends.forEach((c, k) => {
      const root = out(T4.copy(knot).add(T5.set(-0.012 * k, -0.01 * k, 0))).clone();
      const way = T5.set(-0.35 - 0.2 * k, -0.5, 0.8).normalize().applyQuaternion(turn).clone();
      c.step(h, root, way, 0.16, 6.5, 0.10, k * 2.4 + this.age * 0, this.age, keep);
      for (let i = 0; i < LINKS; i++) {
        const l = T1.copy(c.p[i]).sub(place).applyQuaternion(back);
        this.tails[k * LINKS + i].set(l.x, l.y, l.z, 0.5 * Math.sin(this.age * 6.1 - i * 0.7 + k * 2) * (i / LINKS) + (k ? 0.5 : -0.2));
      }
    });
    if (!this.hair || !this.chain) return;
    const C = this.chain;
    const head = T3.copy(P[5]).clone();
    const root = T4.copy(C[0]).sub(J[5]).applyQuaternion(D[5]).add(head).clone();
    const down = T5.copy(C[1]).sub(C[0]).applyQuaternion(D[5]).normalize().applyQuaternion(turn).clone();
    const neck = P[4].clone();
    const chest = P[3].clone();
    this.hair.step(h, out(T1.copy(root)).clone(), down, 0.22, 8, this.who.hair === 'long01' ? 0.10 : 0.03, 5.5, this.age, (q) => {
      const l = T2.copy(q).sub(place).applyQuaternion(back);
      let hit = false;
      // skull, neck and back
      for (const [c, r] of [[head, 0.125], [neck, 0.105], [chest, 0.17]] as const) {
        const d = T6.copy(l).sub(c === head ? T5.copy(head).addScaledVector(Y, 0.055) : c);
        const m = d.length();
        if (m < r && m > 1e-4) {
          l.addScaledVector(d, r / m - 1);
          hit = true;
        }
      }
      if (hit) q.copy(l.applyQuaternion(turn).add(place));
    });
    const N = this.hair.p.map((q) => q.clone().sub(place).applyQuaternion(back));
    for (let i = 0; i < 4; i++) {
      const b = BONE.hair + i;
      J[b].copy(C[i]);
      P[b].copy(N[i]);
      const was = T1.copy(C[i + 1]).sub(C[i]).applyQuaternion(D[5]).normalize();
      D[b].setFromUnitVectors(was, T2.copy(N[i + 1]).sub(N[i]).normalize()).multiply(D[5]);
    }
  }

  /** Bones as dual quaternions: from the pose of the model to the pose of now. */
  private write(): void {
    for (let i = 0; i < 28; i++) {
      const q = this.turns[i];
      const j = T1.copy(this.joints[i]).applyQuaternion(q);
      const t = T2.copy(this.now[i]).sub(j);
      this.bones[i * 2].set(q.x, q.y, q.z, q.w);
      this.bones[i * 2 + 1].set(0.5 * (t.x * q.w + t.y * q.z - t.z * q.y), 0.5 * (t.y * q.w + t.z * q.x - t.x * q.z), 0.5 * (t.z * q.w + t.x * q.y - t.y * q.x), -0.5 * (t.x * q.x + t.y * q.y + t.z * q.z));
    }
  }
}
