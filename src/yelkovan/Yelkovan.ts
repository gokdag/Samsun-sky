/**
 * Yelkovan, the wind chaser: a rider in a cape cut like the wings of the shearwater the name belongs to.
 * Turns up now and then, is hard to keep up with, and returns a greeting from close by.
 *
 * Pure state + maths like the flight model, so tests can chase in Node. Yelkovan flies the same physics as the
 * player with a deeper bank and a quicker hand: every manoeuvre is one that can be followed.
 */
import { Flight, wrap, type FlightEnv, type FlightInput, type FlightState } from '../flight/Flight.ts';

/** The rider, as Yelkovan sees them. */
export type Rider = Pick<FlightState, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'heading'>;

/**
 * away: not there. pass: sweeps by from behind. roam: flies ahead, unaware. play: dodges.
 * calm: lets the rider come alongside. greet: answers the greeting. leave: off into the distance.
 */
export type Mood = 'away' | 'pass' | 'roam' | 'play' | 'calm' | 'greet' | 'leave';
export type Sign = 'came' | 'passed' | 'startled' | 'dodged' | 'tamed' | 'greeted' | 'left' | 'gone';

/** Close enough to greet: metres, and how much faster or slower than Yelkovan. Rushing past is not flying together. */
export const REACH = 45;
export const TOGETHER = 30;
/** Length of the answer to a greeting, in seconds, and when its parts begin. */
export const GREETING = { bow: 1.7, open: 3.3, over: 4.7, end: 6.9 };
/** Where Yelkovan stops to greet, seen from the rider: left of the raised right hand. Metres to the right, up, ahead. */
const SEAT = { x: -2.9, y: 0.5, z: 6.4 };
const FACING = Math.atan2(-SEAT.x, -SEAT.z);

const RAD = Math.PI / 180;
/**
 * How hard it is, set with simulated riders (tests/unit/yelkovan.test.ts): holding the boost and pointing at
 * Yelkovan fails almost always, slowing down for the turns and cutting corners takes about half a minute, and
 * whoever is new to the broom but keeps at it gets there in a good minute.
 */
const FAST = 95; // m/s with the rider close behind
const STAMINA = 75; // seconds of dodging until tired
const WEARY = 0.5; // share of the speed that is lost by then
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Repeatable random numbers. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Part of a manoeuvre: which way to turn (-1..1), where to point the nose, for how long. */
interface Leg {
  side: number;
  pitch: number;
  time: number;
}

/** How the body is held; angles in radians. */
export interface Pose {
  /** 0 gliding .. 1 beating the wings, and where in the beat. */
  flap: number;
  beat: number;
  /** 0 wings spread .. 1 swept back for speed. */
  sweep: number;
  /** Where the head looks, relative to the direction of flight. */
  lookYaw: number;
  lookPitch: number;
  /** Sitting up, bowing with a hand on the heart, and opening arm and wings, all 0..1. */
  turn: number;
  bow: number;
  open: number;
}

export class Yelkovan {
  readonly flight: Flight;
  mood: Mood = 'away';
  /** What happened, for sound and messages. */
  onSign: (s: Sign) => void = () => {};
  /** Where Yelkovan is right now, between two steps of the physics. */
  at: FlightState;
  readonly pose: Pose = { flap: 0, beat: 0, sweep: 0, lookYaw: 0, lookPitch: 0, turn: 0, bow: 0, open: 0 };
  /** Metres to the rider, and the speed between the two. */
  gap = Infinity;
  drift = 0;
  /** Trust, 0..1: grows while the rider keeps close. At 1 Yelkovan stops dodging. */
  trust = 0;
  /** 0 fresh .. 1 tired of dodging. */
  tired = 0;
  /** Seconds in this mood, and since the arrival. */
  since = 0;
  stay = 0;
  /** Still behind on the way in: heard, but not seen yet. */
  behind = false;
  private side = 1;
  private legs: Leg[] = [];
  private rest = 2;
  private alone = 0;
  private wave = 0;
  private height = 90;
  private readonly slot = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, yaw: 0, pitch: 0, roll: 0 };

  constructor(private readonly env: FlightEnv, private readonly rnd: () => number = Math.random) {
    this.flight = new Flight(env, { maxBank: 73 * RAD, maxG: 5, acceleration: 20, braking: 24, assistHeight: 16 });
    this.at = this.flight.state;
  }

  /** How much vapour the tips of the cape draw out: a little in level flight, more the harder the turn. */
  get vapour(): number {
    if (this.mood === 'away') return 0;
    if (this.mood === 'greet') return this.since > GREETING.over ? 0.8 : 0.15;
    return clamp(0.3 + (this.flight.info.loadFactor - 1.6) * 0.18 + (this.mood === 'leave' ? 0.4 : 0), 0.3, 1);
  }
  get here(): boolean {
    return this.mood !== 'away';
  }
  /** The rider may greet now. */
  get near(): boolean {
    return this.gap < REACH && this.drift < TOGETHER && (this.mood === 'roam' || this.mood === 'play' || this.mood === 'calm');
  }

  private turn(m: Mood, s?: Sign): void {
    this.mood = m;
    this.since = 0;
    this.alone = 0;
    if (s) this.onSign(s);
  }

  /** Arrive: slow riders are overtaken from behind, fast ones find Yelkovan ahead, still a speck. */
  come(o: Rider): void {
    const r = this.rnd;
    const v = Math.hypot(o.vx, o.vz);
    const [fx, fz] = [Math.sin(o.heading), -Math.cos(o.heading)];
    this.side = r() < 0.5 ? -1 : 1;
    this.trust = this.tired = this.stay = 0;
    this.legs = [];
    this.rest = 1.5;
    this.height = 80 + r() * 60;
    this.wave = r() * 6;
    const fast = v > 150;
    const along = fast ? Math.max(1300, v * 5.5) : -520;
    const across = this.side * (fast ? 240 : 190);
    const x = o.x + fx * along - fz * across;
    const z = o.z + fz * along + fx * across;
    const y = Math.max(this.env.ground(x, z) + 60, o.y + (fast ? 0 : 35));
    this.flight.place(x, y, z, o.heading, fast ? 80 : Math.max(75, v + 55));
    this.at = this.flight.state;
    this.gap = Math.hypot(x - o.x, y - o.y, z - o.z);
    this.behind = !fast;
    this.turn(fast ? 'roam' : 'pass', 'came');
  }

  /** Gone at once, without a farewell. */
  vanish(): void {
    if (this.mood === 'away') return;
    this.gap = Infinity;
    this.turn('away', 'gone');
  }

  /** The rider greets. Returns whether Yelkovan is close enough to answer. */
  greet(o: Rider): boolean {
    if (!this.near) return false;
    const s = this.at;
    const h = o.heading;
    const d = this.slot;
    // from here on Yelkovan moves in the rider's frame: right, up, ahead
    const [dx, dy, dz] = [s.x - o.x, s.y - o.y, s.z - o.z];
    const [ux, uy, uz] = [s.vx - o.vx, s.vy - o.vy, s.vz - o.vz];
    d.x = dx * Math.cos(h) + dz * Math.sin(h);
    d.y = dy;
    d.z = dx * Math.sin(h) - dz * Math.cos(h);
    d.vx = ux * Math.cos(h) + uz * Math.sin(h);
    d.vy = uy;
    d.vz = ux * Math.sin(h) - uz * Math.cos(h);
    d.heading = h;
    d.yaw = wrap(s.heading - h);
    d.pitch = s.pitch;
    d.roll = s.bank;
    this.trust = 1;
    this.turn('greet', 'greeted');
    return true;
  }

  /** Advance by real time. */
  update(dt: number, o: Rider): void {
    if (this.mood === 'away' || dt <= 0) return;
    // outrun before anyone saw: once more, to suit the new speed
    if (this.mood === 'pass' && this.behind && (this.since > 18 || this.gap > 1500)) this.come(o);
    this.since += dt;
    this.stay += dt;
    this.wave += dt;
    if (this.mood === 'greet') this.dance(dt, o);
    else {
      this.flight.update(dt, this.decide(dt, o));
      this.at = this.flight.sample();
    }
    const s = this.at;
    this.gap = Math.hypot(s.x - o.x, s.y - o.y, s.z - o.z);
    this.drift = Math.hypot(s.vx - o.vx, s.vy - o.vy, s.vz - o.vz);
    this.hold(dt, o);
    if (this.gap > (this.mood === 'leave' ? 2600 : 4500) || (this.mood === 'leave' && this.since > 20)) this.vanish();
  }

  // --- the mind -------------------------------------------------------------------------------------------------

  private decide(dt: number, o: Rider): FlightInput {
    const s = this.flight.state;
    const v = Math.hypot(o.vx, o.vy, o.vz);
    const [fx, fz] = [Math.sin(o.heading), -Math.cos(o.heading)];
    const [dx, dz] = [s.x - o.x, s.z - o.z];
    const ahead = dx * fx + dz * fz;
    const right = -dx * fz + dz * fx;
    const gap = Math.hypot(dx, s.y - o.y, dz);
    const to = (x: number, z: number) => Math.atan2(x - s.x, -(z - s.z));
    /** Nose angle that brings the broom to a height above ground within the next seconds. */
    const level = (agl: number, limit = 0.32) => clamp((this.env.ground(s.x + s.vx * 2, s.z + s.vz * 2) + agl - s.y) / Math.max(70, this.flight.info.speed * 3), -limit, limit);
    const weave = Math.sin(this.wave * 0.9) * 0.16 + Math.sin(this.wave * 0.37 + 1) * 0.12;

    switch (this.mood) {
      case 'pass': {
        const w = 46;
        const t = ahead + 260;
        if (this.behind && ahead > 4) {
          this.behind = false;
          this.onSign('passed');
        }
        this.flight.state.target = clamp(v + 62, 78, 230);
        if (ahead > 350 || this.since > 18) this.turn('roam');
        const x = o.x + fx * t - fz * this.side * w;
        const z = o.z + fz * t + fx * this.side * w;
        return aim(to(x, z), clamp((o.y + 14 - s.y) / 160, -0.3, 0.3));
      }
      case 'roam': {
        // stays a few hundred metres ahead of the rider, a little to the side, and drifts down towards the land
        const x = o.x + fx * 480 - fz * this.side * 130;
        const z = o.z + fz * 480 + fx * this.side * 130;
        const far = Math.hypot(x - s.x, z - s.z);
        this.flight.state.target = clamp(Math.min(v, 60) + (420 - ahead) * 0.05, 32, 76);
        const h = far > 260 ? to(x, z) : mix(s.heading, s.heading + wrap(o.heading - s.heading), 0.5);
        const wish = mix(o.y + 10, this.env.ground(s.x, s.z) + this.height, clamp(this.since / 40, 0, 1));
        if (gap < 280 && this.since > 0.6) {
          this.rest = 0.5 + this.rnd() * 0.8;
          this.turn('play', 'startled');
        } else if (this.since > 80) this.go();
        return aim(h + weave, clamp((wish - s.y) / 260, -0.28, 0.28));
      }
      case 'play': {
        this.tired = clamp(this.tired + (gap < 260 ? dt / STAMINA : -dt / 240), 0, 1);
        const grow = this.drift > 50 ? 0 : gap < 85 ? 1 / 3.4 : gap < 175 ? 1 / 20 : gap > 320 ? -1 / 45 : 0;
        this.trust = clamp(this.trust + grow * dt, 0, 1);
        this.alone = gap > 620 ? this.alone + dt : 0;
        if (this.trust >= 1) this.turn('calm', 'tamed');
        else if (this.alone > 10) this.turn('roam');
        else if (this.since > 170) this.go();
        // hurries when the rider is close, dawdles when they fall behind
        const pace = gap < 60 ? FAST : gap < 150 ? mix(FAST, FAST * 0.9, (gap - 60) / 90) : gap < 320 ? mix(FAST * 0.9, 62, (gap - 150) / 170) : mix(62, 40, clamp((gap - 320) / 300, 0, 1));
        this.flight.state.target = pace * (1 - WEARY * this.tired);
        const leg = this.legs[0];
        if (leg) {
          leg.time -= dt;
          if (leg.time <= 0) {
            this.legs.shift();
            if (!this.legs.length) this.rest = (1.8 + this.rnd() * 1.1) * (1 + 1.6 * this.tired);
          }
          return aim(s.heading + leg.side * (1 - 0.4 * this.tired) * 0.62, leg.pitch);
        }
        this.rest -= dt;
        if (this.rest <= 0 && gap < 240) this.dodge(right, o, gap);
        const away = gap > 330 ? to(o.x + fx * 380, o.z + fz * 380) : s.heading;
        return aim(away + weave * 1.2, level(this.height, 0.22));
      }
      case 'calm': {
        // straight and steady; slows down until the rider is alongside
        this.flight.state.target = gap > REACH ? clamp(v * 0.72, 30, 58) : clamp(v * 0.98, 26, 120);
        if (this.since > 32) this.go();
        const far = gap > 420 ? to(o.x + fx * 300, o.z + fz * 300) : s.heading;
        return aim(far + weave * 0.35, level(Math.max(this.height, 70), 0.16));
      }
      default: {
        this.flight.state.target = Math.min(270, 90 + this.since * 60);
        return aim(o.heading + this.side * 0.42, 0.36);
      }
    }
  }

  /** Leave for good. */
  private go(): void {
    this.legs = [];
    this.turn('leave', 'left');
  }

  private dodge(right: number, o: Rider, gap: number): void {
    const s = this.flight.state;
    const r = this.rnd;
    const agl = s.y - this.env.ground(s.x, s.z);
    // Turning towards the pursuer is what makes them overshoot; now and then the other way, so that it stays a guess.
    const back = wrap(Math.atan2(o.x - s.x, -(o.z - s.z)) - s.heading);
    let side = r() < 0.7 ? Math.sign(back) || 1 : -(Math.sign(back) || 1);
    const rise = (k: number) => this.env.ground(s.x + Math.sin(s.heading + k * 0.9) * 260, s.z - Math.cos(s.heading + k * 0.9) * 260) - s.y;
    if (rise(side) > 40 && rise(-side) < rise(side)) side = -side;
    const p = r();
    const hard = gap < 130 ? 1.15 : 1;
    if (p < 0.44) this.legs = [{ side, pitch: 0.05 + r() * 0.1, time: (1.5 + r() * 1.1) * hard }];
    else if (p < 0.64) this.legs = [{ side, pitch: 0.04, time: 1.1 + r() * 0.3 }, { side: -side, pitch: 0.08, time: (1.6 + r() * 0.7) * hard }];
    else if (p < 0.84 && agl > 130) this.legs = [{ side: side * 0.45, pitch: -0.62, time: Math.min(2.6, 1.1 + agl / 260) }, { side: -side * 0.5, pitch: 0.12, time: 0.9 }];
    else this.legs = [{ side: side * 0.4, pitch: 0.74, time: 1.5 + r() * 0.8 }, { side: side * 0.8, pitch: -0.2, time: 1.2 }];
    this.side = Math.sign(right) || 1;
    this.onSign('dodged');
  }

  // --- the greeting ----------------------------------------------------------------------------------------------

  /**
   * Comes alongside, turns round and flies backwards to face the rider, bows with a hand on the heart, opens the
   * wings, then rolls over the rider's head and flies on. Moves in the rider's frame.
   */
  private dance(dt: number, o: Rider): void {
    const d = this.slot;
    const t = this.since;
    const { bow, over, end } = GREETING;
    d.heading += wrap(o.heading - d.heading) * (1 - Math.exp(-dt * 3.2));
    // left of the rider, whose right hand is up; then in an arc over their head to the other side
    const k = ease(over, end, t);
    const a = Math.PI * k;
    const path = clamp(Math.atan2(o.vy, Math.max(12, Math.hypot(o.vx, o.vz))), -0.6, 0.6);
    const want = { x: SEAT.x * Math.cos(a), y: SEAT.y + 3.6 * Math.sin(a), z: SEAT.z + 2.6 * Math.sin(a) + 9 * ease(over + 1, end, t) };
    want.y += want.z * Math.tan(path); // in front of a rider who climbs or dives
    const w = mix(2.4, 7, ease(0, bow, t));
    for (const c of ['x', 'y', 'z'] as const) {
      // critically damped spring, exact for any time step
      const v = `v${c}` as const;
      const e = Math.exp(-w * dt);
      const q = d[c] - want[c];
      const m = (d[v] + w * q) * dt;
      d[c] = want[c] + (q + m) * e;
      d[v] = (d[v] - w * m) * e;
    }
    // never through the rider's face
    const near = Math.hypot(d.x, d.y, d.z);
    if (near < 5) {
      const f = 5 / Math.max(near, 0.1);
      d.x *= f;
      d.y = d.y * f + (near < 0.1 ? 5 : 0);
      d.z *= f;
    }
    const [ch, sh] = [Math.cos(d.heading), Math.sin(d.heading)];
    const x = o.x + d.x * ch + d.z * sh;
    const z = o.z + d.x * sh - d.z * ch;
    const y = Math.max(o.y + d.y, this.env.ground(x, z) + 2.2);
    const face = ease(0.45, bow - 0.15, t) * (1 - ease(over - 0.15, over + 0.75, t));
    const g = 1 - Math.exp(-dt * 4);
    d.yaw += (FACING * face - d.yaw) * (1 - Math.exp(-dt * 9));
    d.pitch += (path * 0.8 * Math.cos(d.yaw) - d.pitch) * g;
    d.roll += (clamp(d.vx * 0.09, -0.7, 0.7) * (1 - k) - d.roll) * g;
    const spin = 2 * Math.PI * ease(over, end - 0.35, t);
    const p = this.at;
    this.at = {
      x, y, z,
      vx: (x - p.x) / dt, vy: (y - p.y) / dt, vz: (z - p.z) / dt,
      heading: wrap(d.heading + d.yaw), pitch: d.pitch, bank: d.roll + spin, bankRate: 0, pitchRate: 0, yawRate: 0, target: 0,
    };
    if (t < end) return;
    const v = Math.max(30, Math.hypot(o.vx, o.vz) + 14);
    this.flight.place(x, y, z, d.heading, v, clamp(d.pitch, -0.3, 0.3));
    this.at = this.flight.state;
    this.side = 1;
    this.go();
  }

  /** The body follows the mind: wing beats, swept wings, a glance over the shoulder. */
  private hold(dt: number, o: Rider): void {
    const p = this.pose;
    const s = this.at;
    const v = Math.hypot(s.vx, s.vy, s.vz);
    const t = this.since;
    const greet = this.mood === 'greet';
    const to = (from: number, goal: number, rate: number) => from + (goal - from) * (1 - Math.exp(-dt * rate));
    // a few quick beats, then a long glide; more work when climbing or slow
    const work = clamp((s.pitch - 0.08) * 2.2 + (34 - v) / 22, 0, 1);
    const pulse = this.wave % 4.2 < 1.4 ? 0.75 : 0;
    p.flap = to(p.flap, greet && t > GREETING.over ? 0.15 : Math.max(work, pulse * (1 - clamp((v - 80) / 40, 0, 1))), 4);
    p.beat = (p.beat + dt * (1.5 + 0.9 * p.flap)) % 1;
    p.sweep = to(p.sweep, greet ? 0 : clamp((v - 74) / 46 - s.pitch * 0.5, 0, 1), 3);
    const [dx, dy, dz] = [o.x - s.x, o.y + 0.3 - s.y, o.z - s.z];
    const yaw = wrap(Math.atan2(dx, -dz) - s.heading);
    const aware = greet ? 1 : this.mood === 'calm' ? 0.9 : this.mood === 'play' && this.wave % 5 < 1.5 ? 0.85 : 0;
    const cos = Math.cos(s.bank);
    p.lookYaw = to(p.lookYaw, clamp(yaw, -2.1, 2.1) * aware * Math.max(0, cos), 6);
    p.lookPitch = to(p.lookPitch, clamp(Math.atan2(dy, Math.hypot(dx, dz)) - s.pitch, -0.7, 0.7) * aware * Math.max(0, cos), 6);
    const g = GREETING;
    p.turn = greet ? ease(0.5, g.bow, t) * (1 - ease(g.over - 0.3, g.over + 0.3, t)) : to(p.turn, 0, 5);
    p.bow = greet ? ease(g.bow - 0.4, g.bow + 0.35, t) * (1 - ease(g.open - 0.3, g.open + 0.3, t)) : to(p.bow, 0, 5);
    p.open = greet ? ease(g.open - 0.2, g.open + 0.45, t) * (1 - ease(g.over - 0.2, g.over + 0.5, t)) : to(p.open, 0, 5);
  }
}

const aim = (heading: number, pitch: number): FlightInput => ({ steer: 0, climb: 0, throttle: 0, boost: false, brake: false, aim: { heading, pitch } });
