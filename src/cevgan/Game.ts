/**
 * A match of Gök Çevganı, played by itself: pure state + maths in the frame of the pitch (rules.ts), so tests can
 * play whole matches in Node. The picture, the sound and the scoreboard only read what is here.
 *
 * A player takes the ball with the crook of the stick, carries it for a few breaths and strikes it on, or strikes it
 * straight out of the air. Whoever flies close enough may hook it off the stick. A strike is decided a third of a second
 * before it lands, so that the arm can swing back in time.
 */
import { random } from '../yelkovan/Yelkovan.ts';
import { wrap } from '../flight/Flight.ts';
import { walls } from './hall.ts';
import { BALL, HALF, HALVES, KITE, ROOM, SAIL, TEAMS, TIMES, type Person, type Vec } from './rules.ts';
import { add, clamp, copy, dist, dot, ease, inward, len, mix, outward, scale, set, sub, unit, vec } from './vec.ts';

export const TICK = 1 / 60;
/** Seconds between two decisions of a player. */
const THINK = 1 / 10;
/** A stick reaches this far from the right shoulder; where that sits in the body, from the seat on the broom. */
export const REACH = 1.95;
export const SHOULDER: Vec = { x: 0.2, y: 0.5, z: -0.12 };
/** Where a rider likes to meet the ball, where it is carried on the crook, and where a keeper holds it in the scoop. */
const SWEET: Vec = { x: 0.95, y: 0.1, z: -0.75 };
export const CARRY: Vec = { x: 0.62, y: 0.5, z: -1.0 };
export const HOLD: Vec = { x: 0.64, y: 1.25, z: -0.55 };
/** Length of a broom from the seat to the middle of its tail. */
export const TAIL = 1.35;
/** Longest time a player may carry the ball: three breaths. */
export const BREATHS = 3.4;
/** Seconds from the decision to the strike, and from the strike until the stick is back. */
export const SWING = { pass: [0.3, 0.42], shot: [0.42, 0.62], clear: [0.38, 0.55], tail: [0.52, 0.5], trap: [0.24, 0.24], hook: [0.26, 0.36], catch: [0.26, 0.3], throw: [0.5, 0.45] } as const;
export type Stroke = keyof typeof SWING;

export interface Swing {
  kind: Stroke;
  /** Seconds since it began (below 0: about to), when it lands, when it is over. */
  t: number;
  hit: number;
  end: number;
  /** Where the stick meets the ball and which way it goes on, in the frame of the body. Follows the ball until it lands. */
  at: Vec;
  /** The same one tick ago. */
  from: Vec;
  out: Vec;
  /** 0..1 */
  power: number;
  /** The ball was there. */
  met: boolean;
}
interface Plan {
  kind: Stroke;
  /** Unit direction in the frame of the pitch, speed after the strike. */
  dir: Vec;
  speed: number;
  to: Player | null;
  value: number;
}
export type Phase = 'warmup' | 'kickoff' | 'play' | 'goal' | 'pause' | 'end';
export interface Happening {
  kind: 'hit' | 'trap' | 'hook' | 'miss' | 'save' | 'parry' | 'goal' | 'frame' | 'bounce' | 'horn' | 'launch' | 'steal' | 'bump' | 'guest' | 'near';
  at: Vec;
  /** Seconds of the match. */
  when: number;
  /** 0..1 how hard, or how exciting. */
  force: number;
  player?: Player;
  stroke?: Stroke;
}

/** A rider between two ticks, as the picture shows them. */
export interface Shown {
  p: Vec;
  v: Vec;
  a: Vec;
  heading: number;
  pitch: number;
  bank: number;
  roll: number;
  spin: number;
  /** Seconds since the swing began. */
  t: number;
}
const TURNS = ['heading', 'pitch', 'bank', 'roll', 'spin'] as const;
const place = (): Shown => ({ p: vec(), v: vec(), a: vec(), heading: 0, pitch: 0, bank: 0, roll: 0, spin: 0, t: 0 });

export class Player {
  readonly p = vec();
  readonly v = vec();
  /** Acceleration, smoothed: riders do not jerk. */
  readonly a = vec();
  /** One tick ago. */
  readonly from = place();
  private readonly seen = place();
  heading = 0;
  pitch = 0;
  bank = 0;
  /** Turn round the long axis on top of the bank while dodging, radians, and round the upright axis in a tail strike. */
  roll = 0;
  spin = 0;
  private rolling = 0;
  /** Velocity the rider wants, and which way to face when slow. */
  readonly want = vec();
  face = 0;
  swing: Swing | null = null;
  plan: Plan | null = null;
  /** Where the eyes are: a point in the frame of the pitch. */
  readonly look = vec();
  /** 0..1: arms up after a goal; hanging head after one conceded; effort in the face. */
  cheer = 0;
  sad = 0;
  effort = 0;
  /** Shaken by a collision, 1 fading to 0. */
  shaken = 0;
  /** 0 fresh .. 1: hangs back for a moment after a hard run. */
  tired = 0;
  think = 0;
  /** Private weather of the mind: where in the circling and wandering this rider is. */
  phase = 0;
  /** Seconds until this rider may strike again. */
  rest = 0;
  goals = 0;
  constructor(readonly id: number, readonly team: 0 | 1, readonly who: Person) {
    this.phase = id * 1.7;
  }
  get speed(): number {
    return len(this.v);
  }
  /** Remember this moment before the next tick. */
  keep(): void {
    const { from } = this;
    for (const k of ['p', 'v', 'a'] as const) copy(from[k], this[k]);
    for (const k of TURNS) from[k] = this[k];
  }
  /** The rider a share of the last tick (0..1) after the moment before it. The answer is reused. */
  between(share: number): Shown {
    const { from, seen } = this;
    for (const k of ['p', 'v', 'a'] as const) set(seen[k], mix(from[k].x, this[k].x, share), mix(from[k].y, this[k].y, share), mix(from[k].z, this[k].z, share));
    for (const k of TURNS) seen[k] = from[k] + wrap(this[k] - from[k]) * share;
    seen.t = this.swing ? this.swing.t - (1 - share) * TICK : 0;
    return seen;
  }
  /** A point of the body in the frame of the pitch, without the turns of a trick. */
  point(b: Vec): Vec {
    return add(outward(this.heading, this.pitch, this.bank, b), this.p);
  }
  /** Roll out of the way. */
  dodge(side: number): void {
    if (!this.rolling && !this.swing) this.rolling = side;
  }
  get dodging(): number {
    return this.rolling;
  }

  fly(dt: number): void {
    const { v, a, want, who } = this;
    const g = who.skill.agile * (1 - 0.18 * this.tired);
    const s = len(v);
    const dir = s > 0.5 ? scale(v, 1 / s) : vec(Math.sin(this.heading), 0, -Math.cos(this.heading));
    let w = scale(sub(want, v), 3.4);
    // what a broom can do: push, brake, and much more to the side
    const along = clamp(dot(w, dir), -17 * g, 12.5 * g);
    let side = add(w, dir, -dot(w, dir));
    const l = len(side);
    const most = (who.role === 'agci' ? 34 : 23) * g;
    if (l > most) side = scale(side, most / l);
    w = add(side, dir, along);
    const k = 1 - Math.exp(-dt / 0.085);
    set(a, a.x + (w.x - a.x) * k, a.y + (w.y - a.y) * k, a.z + (w.z - a.z) * k);
    set(v, v.x + a.x * dt, v.y + a.y * dt, v.z + a.z * dt);
    const fast = len(v);
    if (fast > who.skill.speed * 1.08) copy(v, scale(v, (who.skill.speed * 1.08) / fast));
    set(this.p, this.p.x + v.x * dt, this.p.y + v.y * dt, this.p.z + v.z * dt);

    // the nose follows the path; a slow rider turns to what they watch
    const flat = Math.hypot(v.x, v.z);
    const course = flat > 0.4 ? Math.atan2(v.x, -v.z) : this.face;
    const goal = course + wrap(this.face - course) * (1 - ease(3.5, 9, flat));
    const rate = clamp(wrap(goal - this.heading) * 8.5, -6.5, 6.5);
    this.heading = wrap(this.heading + rate * dt);
    const [c, sn] = [Math.cos(this.heading), Math.sin(this.heading)];
    const right = a.x * c + a.z * sn;
    const push = a.x * sn - a.z * c;
    const q = 1 - Math.exp(-dt / 0.11);
    this.bank += (clamp(Math.atan2(right * 0.95, 11 + 0.4 * a.y), -1.35, 1.35) - this.bank) * q;
    this.pitch += (clamp(Math.atan2(v.y, Math.max(flat, 5)) * 0.85 + (push < 0 ? -push * 0.022 : -push * 0.008), -1.0, 1.0) - this.pitch) * q;
    if (this.rolling) {
      this.roll += this.rolling * dt * 9.5;
      if (Math.abs(this.roll) >= 2 * Math.PI) this.roll = this.rolling = 0;
    }
    this.phase += dt;
    this.rest = Math.max(0, this.rest - dt);
    this.shaken = Math.max(0, this.shaken - dt * 1.8);
    this.tired = clamp(this.tired + dt * (s > 17 ? 0.05 : -0.09), 0, 1);
  }
}

/** Someone who came to watch from close by. */
export interface Guest {
  p: Vec;
  v: Vec;
  /** The player they fly beside, who does not shy away from them. */
  beside: Player | null;
}

const [A, B, C, D] = [vec(), vec(), vec(), vec()];
/** Which way a team plays: -1 towards the north end. They change ends at half time. */
const facing = (team: number, half: number): number => ((team + half) % 2 ? 1 : -1);
/** Seconds a ball that starts at that speed takes for a distance. */
const flight = (d: number, speed: number): number => (Math.exp(BALL.drag * d) - 1) / (BALL.drag * speed);

export class Game {
  readonly players: Player[] = [];
  readonly ball = {
    p: vec(0, 0.4, 0), v: vec(), /** 0..1 glow of the core after a strike */ glow: 0, /** axis it turns about */ axis: vec(1, 0, 0),
    from: { p: vec(0, 0.4, 0) }, /** where it went another way within the last tick, and what share of the tick had passed */ turn: { at: vec(), k: 1 },
  };
  phase: Phase = 'warmup';
  /** Seconds in this phase; seconds played in this half. */
  since = 0;
  clock = 0;
  half = 0;
  time = 0;
  readonly score: [number, number] = [0, 0];
  /** Who has the ball on the crook or in the scoop, for how long, and where in the body they took it. */
  holder: Player | null = null;
  held = 0;
  private readonly taken = vec();
  /** The ball hangs in the net of a kite. */
  caught: { side: number; t: number } | null = null;
  /** Last to touch the ball, and the one it was meant for. */
  last: Player | null = null;
  target: Player | null = null;
  scorer: Player | null = null;
  /** What was seen and heard since the last call of take(). */
  private happened: Happening[] = [];
  /** 0..1 tension in the stands. */
  heat = 0.2;
  guest: Guest | null = null;
  /** Each kite: how far its cloth is pushed in and where, and the shaking of its frame. */
  readonly kites = [{ push: 0, shake: 0, x: 0, y: 0 }, { push: 0, shake: 0, x: 0, y: 0 }];
  readonly stats = { hits: 0, traps: 0, misses: 0, passes: 0, arrived: 0, shots: 0, saves: 0, hooks: 0, steals: 0, bumps: 0, frames: 0, near: 0 };
  private readonly rnd: () => number;
  /** The way of the ball over the next seconds, every tenth of a second. */
  private readonly path: Vec[] = Array.from({ length: 34 }, () => vec());
  private pathAge = 0;
  /** The ball goes another way than foreseen. */
  private stale = true;
  /** Seconds since the ball was last struck: others need a moment to see where it goes. */
  private news = 9;
  private readonly chaser: (Player | null)[] = [null, null];
  private acc = 0;
  /** Since when a shot has been on its way, or -1. */
  private danger = -1;
  private shotFrom: Player | null = null;

  constructor(seed = 1) {
    this.rnd = random(seed);
    TEAMS.forEach((t, i) => t.people.forEach((who) => this.players.push(new Player(this.players.length, i as 0 | 1, who))));
    for (const p of this.players) {
      copy(p.p, this.home(p));
      p.heading = p.face = facing(p.team, 0) < 0 ? 0 : Math.PI;
      p.keep();
    }
    for (const q of this.path) copy(q, this.ball.p);
  }

  /** Come in while a match is on: some minutes played, some goals scored. */
  join(): void {
    this.half = this.rnd() < 0.5 ? 0 : 1;
    this.clock = 20 + this.rnd() * (HALF - 60);
    const played = this.half * HALF + this.clock;
    for (const team of [0, 1] as const) for (let t = 0; t < played; t += 20) if (this.rnd() < 0.15) this.score[team]++;
    for (const p of this.players) {
      copy(p.p, this.home(p));
      p.heading = p.face = this.way(p.team) < 0 ? 0 : Math.PI;
    }
    this.restart();
    for (let i = 0; i < 60 * 12; i++) this.tick(TICK);
    this.happened = [];
  }

  /** What the picture has come to since the last call. */
  take(): Happening[] {
    if (!this.happened.length) return [];
    const now = this.time - TICK + this.acc + 1e-9;
    const h = this.happened.filter((e) => e.when <= now);
    if (h.length) this.happened = this.happened.filter((e) => e.when > now);
    return h;
  }
  private tell(kind: Happening['kind'], at: Vec, force: number, player?: Player, stroke?: Stroke, late = 0): void {
    if (this.happened.length < 64) this.happened.push({ kind, at: { ...at }, when: this.time - late, force, player, stroke });
  }

  /** Which way a team plays now: the sign of z of the kite it attacks. */
  way(team: number): number {
    return facing(team, this.half);
  }
  /** Who guards the kite on a side of the pitch (-1 north, 1 south). */
  guard(side: number): 0 | 1 {
    return this.way(0) === side ? 1 : 0;
  }

  update(dt: number): void {
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= TICK) {
      this.acc -= TICK;
      this.tick(TICK);
    }
  }
  /** Pictures show the match one tick late, so that every moment between two ticks is known: the share of the last tick they have come to. */
  get share(): number {
    return this.acc / TICK;
  }
  /** Where the ball or a player is in the picture. */
  now(o: { p: Vec; from: { p: Vec }; turn?: { at: Vec; k: number } }): Vec {
    const k = this.share;
    const [a, b, t] = [o.from.p, o.p, o.turn];
    if (dist(a, b) > 4) return { ...b };
    const [from, to, s] = !t || t.k >= 1 ? [a, b, k] : k < t.k ? [a, t.at, k / t.k] : [t.at, b, (k - t.k) / (1 - t.k)];
    return vec(mix(from.x, to.x, s), mix(from.y, to.y, s), mix(from.z, to.z, s));
  }

  private go(phase: Phase): void {
    this.phase = phase;
    this.since = 0;
  }

  private tick(dt: number): void {
    this.time += dt;
    this.since += dt;
    this.news += dt;
    for (const p of this.players) p.keep();
    copy(this.ball.from.p, this.ball.p);
    this.ball.turn.k = 1;
    this.umpire(dt);
    this.foresee(dt);
    this.pick();
    for (const p of this.players) {
      p.think -= dt;
      if (p.think <= 0) {
        p.think += THINK;
        this.mind(p);
      }
      this.steer(p);
      this.keepClear(p);
      p.fly(dt);
      this.stroke(p, dt);
      this.mood(p, dt);
    }
    this.collide();
    this.flyBall(dt);
    for (const k of this.kites) {
      k.push = Math.max(0, k.push - dt * (this.caught ? 0.1 : 1.2));
      k.shake = Math.max(0, k.shake - dt * 1.1);
    }
    const near = 1 - clamp((KITE.z - Math.abs(this.ball.p.z)) / 26, 0, 1);
    const goal = this.phase === 'goal' ? 1 - 0.5 * clamp(this.since / TIMES.goal, 0, 1) : 0;
    const wish = Math.max(goal, this.phase === 'play' ? 0.22 + 0.5 * near * near + (this.danger >= 0 ? 0.35 : 0) : this.phase === 'end' ? 0.8 : 0.18);
    this.heat += (wish - this.heat) * (1 - Math.exp(-dt / (wish > this.heat ? 0.35 : 2.2)));
  }

  // --- the course of the match ---------------------------------------------------------------------------------------

  private umpire(dt: number): void {
    const { ball } = this;
    if (this.phase === 'play') {
      this.clock += dt;
      if (this.clock >= HALF && this.danger < 0 && !this.caught) {
        this.tell('horn', ball.p, 1);
        this.clear();
        this.go(this.half + 1 < HALVES ? 'pause' : 'end');
      }
      return;
    }
    if (this.phase === 'warmup' && this.since > 9) this.go('kickoff');
    else if (this.phase === 'kickoff') {
      if (this.since < TIMES.launch) {
        set(ball.p, 0, 0.4, 0);
        set(ball.v, 0, 0, 0);
      } else if (ball.v.y === 0) {
        // up it goes, from a tube in the grass
        set(ball.v, (this.rnd() - 0.5) * 1.6, 17.5, (this.rnd() - 0.5) * 1.6);
        ball.glow = 1;
        this.tell('launch', ball.p, 1);
        this.tell('horn', ball.p, 0.5);
        this.stale = true;
        this.go('play');
      }
    } else if (this.phase === 'goal' && this.since > TIMES.goal) this.restart();
    else if (this.phase === 'pause' && this.since > TIMES.pause) {
      this.half++;
      this.clock = 0;
      this.restart();
    } else if (this.phase === 'end' && this.since > TIMES.end) {
      this.half = 0;
      this.clock = 0;
      this.score[0] = this.score[1] = 0;
      for (const p of this.players) p.goals = 0;
      this.restart();
      this.go('warmup');
    }
  }
  private clear(): void {
    this.holder = this.caught = this.last = this.target = this.shotFrom = null;
    this.danger = -1;
    for (const p of this.players) p.plan = null;
  }
  private restart(): void {
    this.clear();
    set(this.ball.p, 0, 0.4, 0);
    set(this.ball.v, 0, 0, 0);
    this.ball.glow = 0;
    this.stale = true;
    this.go('kickoff');
  }

  // --- the ball ----------------------------------------------------------------------------------------------------------

  /** One step of the free ball; true when it bounced off the grass. */
  private static drift(p: Vec, v: Vec, dt: number): boolean {
    const s = len(v);
    const k = Math.exp(-BALL.drag * s * dt);
    const slow = 1 - ease(4, 15, s);
    const lift = slow * (1 + (BALL.rest - p.y) * 0.22);
    v.x *= k;
    v.y = v.y * k - BALL.weight * (1 - lift) * dt;
    v.z *= k;
    if (slow > 0) v.y *= Math.exp(-dt * 0.8 * slow);
    // what flies off towards the stands is drawn back by the core
    const w = walls(p);
    const close = 4.2 - w.gap;
    if (close > 0) {
      const into = Math.min(0, v.x * w.x + v.y * w.y + v.z * w.z);
      const f = (close * 34 - into * 3) * dt;
      v.x += w.x * f;
      v.y += w.y * f;
      v.z += w.z * f;
    }
    if (w.d > ROOM.deep) {
      const f = ((w.d - ROOM.deep) * 26 + Math.max(0, v.x * w.ox + v.z * w.oz) * 3) * dt;
      v.x -= w.ox * f;
      v.z -= w.oz * f;
    }
    const oy = p.y > ROOM.high ? p.y - ROOM.high : 0;
    if (oy) v.y -= (oy * 26 + (v.y > 0 ? v.y * 3 : 0)) * dt;
    p.x += v.x * dt;
    p.y += v.y * dt;
    p.z += v.z * dt;
    if (p.y < BALL.radius && v.y < 0) {
      p.y = BALL.radius;
      v.y *= -0.62;
      v.x *= 0.9;
      v.z *= 0.9;
      return true;
    }
    return false;
  }

  /** Distance of a point of the goal plane from the edge of the mouth: negative inside. */
  private static mouth(x: number, y: number): number {
    const l = Math.hypot(1 / KITE.w, 1 / KITE.h);
    return (Math.abs(x) / KITE.w + Math.abs(y - KITE.y) / KITE.h - 1) / l;
  }
  private static sail(x: number, y: number): boolean {
    const h = y - KITE.y;
    return Math.abs(x) / SAIL.w + Math.abs(h) / (h > 0 ? SAIL.up : SAIL.down) < 1;
  }

  /** Where the ball sits in the body of its holder: taken onto the crook, carried, tossed up for the strike. */
  private onStick(h: Player): Vec {
    const rest = h.who.role === 'agci' ? HOLD : CARRY;
    const k = ease(0, 0.28, this.held);
    const at = set(vec(), mix(this.taken.x, rest.x, k), mix(this.taken.y, rest.y, k), mix(this.taken.z, rest.z, k));
    const s = h.swing;
    if (!s || !h.plan || s.t >= s.hit) return at;
    const u = s.t / s.hit;
    if (s.kind === 'throw') return copy(at, s.at);
    const e = ease(0, 0.95, u);
    return set(at, mix(at.x, s.at.x, e), mix(at.y, s.at.y, e) + 1.1 * u * (1 - u), mix(at.z, s.at.z, e));
  }

  private flyBall(dt: number): void {
    const { ball } = this;
    ball.glow = Math.max(0, ball.glow - dt * 0.75);
    if (this.holder) {
      this.held += dt;
      copy(ball.p, this.holder.point(this.onStick(this.holder)));
      copy(ball.v, this.holder.v);
      return;
    }
    if (this.caught) {
      // hangs in the net of the kite
      const c = this.caught;
      c.t += dt;
      ball.p.x += (0.25 * Math.sin(c.t * 2) - ball.p.x) * (1 - Math.exp(-dt * 2));
      ball.p.y += (KITE.y - 1.1 + 0.12 * Math.sin(c.t * 5) * Math.exp(-c.t) - ball.p.y) * (1 - Math.exp(-dt * 3));
      ball.p.z += (c.side * (KITE.z + 1.5) - ball.p.z) * (1 - Math.exp(-dt * 7));
      set(ball.v, 0, 0, 0);
      return;
    }
    if (this.phase === 'kickoff') return;
    const [x0, y0, z0] = [ball.p.x, ball.p.y, ball.p.z];
    if (Game.drift(ball.p, ball.v, dt) && len(ball.v) > 2) this.tell('bounce', ball.p, clamp(Math.abs(ball.v.y) / 14, 0, 1));
    if (this.danger >= 0 && this.time - this.danger > 2.2) this.danger = -1;
    // through the plane of a kite?
    const side = Math.sign(ball.p.z) || 1;
    if ((z0 * side - KITE.z) * (ball.p.z * side - KITE.z) <= 0 && z0 !== ball.p.z) {
      const k = (side * KITE.z - z0) / (ball.p.z - z0);
      const [x, y] = [mix(x0, ball.p.x, k), mix(y0, ball.p.y, k)];
      const edge = Game.mouth(x, y);
      const kite = this.kites[side < 0 ? 0 : 1];
      const s = len(ball.v);
      const rim = Math.abs(edge) < 0.17;
      const back = vec(x, y, side * KITE.z - Math.sign(ball.p.z - z0) * BALL.radius);
      if (rim || (edge > 0 && Game.sail(x, y))) {
        // the rim is a taut rope, the sail around it gives a little
        ball.v.z *= rim ? -0.72 : -0.42;
        ball.v.x = ball.v.x * 0.8 + (this.rnd() - 0.5) * 3;
        ball.v.y = ball.v.y * 0.8 + (this.rnd() - 0.3) * 3;
        this.deflect(back, k, dt);
        kite.shake = Math.max(kite.shake, clamp(s / 34, 0.2, 1));
        if (this.phase === 'play' && s > 9) {
          this.stats.frames++;
          this.tell('frame', back, clamp(s / 36, 0, 1), undefined, undefined, (1 - k) * dt);
        }
      } else if (edge < 0 && (ball.p.z - z0) * side > 0 && this.phase === 'play') this.goal(side, x, y, s);
      else if (edge < 0) {
        // from behind nothing passes the net
        ball.v.z *= -0.35;
        this.deflect(back, k, dt);
        kite.shake = Math.max(kite.shake, 0.3);
      } else if (edge < 2.6 && s > 16 && this.danger >= 0 && this.phase === 'play') {
        this.stats.near++;
        this.tell('near', ball.p, 1 - edge / 2.6);
      }
    }
    this.bodies();
  }

  /** The ball went another way at a place, a share k into this tick, and has its new velocity already. */
  private deflect(at: Vec, k: number, dt: number): void {
    const { ball } = this;
    copy(ball.turn.at, at);
    ball.turn.k = k;
    copy(ball.p, add(at, ball.v, (1 - k) * dt));
    this.stale = true;
  }

  private goal(side: number, x: number, y: number, s: number): void {
    const team = this.way(0) === side ? 0 : 1;
    this.score[team]++;
    this.caught = { side, t: 0 };
    const kite = this.kites[side < 0 ? 0 : 1];
    kite.push = 1;
    kite.shake = 1;
    kite.x = x;
    kite.y = y - KITE.y;
    const p = this.last?.team === team ? this.last : this.shotFrom?.team === team ? this.shotFrom : null;
    this.scorer = p;
    if (p) p.goals++;
    this.danger = -1;
    this.target = this.holder = null;
    for (const q of this.players) q.plan = null;
    this.tell('goal', this.ball.p, clamp(s / 40, 0.4, 1), p ?? undefined);
    this.go('goal');
  }

  /** Brooms and riders in the way of the ball. */
  private bodies(): void {
    const { ball } = this;
    if (this.phase !== 'play') return;
    for (const p of this.players) {
      if ((p === this.last && p.rest > 0) || (p.swing && p.swing.t < p.swing.hit)) continue;
      if (Math.abs(ball.p.x - p.p.x) > 1.4 || Math.abs(ball.p.y - p.p.y) > 1.4 || Math.abs(ball.p.z - p.p.z) > 1.4) continue;
      const l = inward(p.heading, p.pitch, p.bank, sub(ball.p, p.p));
      // a body sitting on a broom: a capsule along the broom and one upright
      const along = vec(l.x, l.y - 0.05, l.z - clamp(l.z, -0.9, 1.1));
      const up = vec(l.x, l.y - clamp(l.y, 0.1, 0.75), l.z + 0.05);
      const [a, b] = [len(along) - 0.2, len(up) - 0.3];
      if (Math.min(a, b) > BALL.radius) continue;
      const n = unit(outward(p.heading, p.pitch, p.bank, a < b ? along : up), vec(0, 1, 0));
      const s = dot(sub(ball.v, p.v), n);
      if (s > 0) continue;
      copy(ball.v, add(scale(add(ball.v, n, -1.45 * s), 0.75), p.v, 0.25));
      p.shaken = Math.max(p.shaken, clamp(-s / 30, 0, 0.8));
      this.tell('bounce', ball.p, clamp(-s / 30, 0, 1), p);
      this.touch(p);
    }
    const g = this.guest;
    if (g && dist(g.p, ball.p) < 1.15) {
      const n = unit(sub(ball.p, g.p), vec(0, 1, 0));
      const s = dot(sub(ball.v, g.v), n);
      if (s < 0) {
        copy(ball.v, add(ball.v, n, -1.7 * s));
        const l = len(ball.v);
        if (l > 45) copy(ball.v, scale(ball.v, 45 / l));
        ball.glow = 1;
        this.last = this.target = null;
        this.danger = -1;
        this.stale = true;
        this.news = 0;
        this.tell('guest', ball.p, clamp(-s / 30, 0.2, 1));
      }
    }
  }

  /** The ball has a new owner, if any. */
  private touch(p: Player): void {
    if (this.last && this.last.team !== p.team) {
      this.stats.steals++;
      this.tell('steal', this.ball.p, 0.4, p);
    } else if (this.target === p) this.stats.arrived++;
    this.last = p;
    this.target = null;
    this.danger = -1;
    this.stale = true;
    this.news = 0;
  }
  private hold(p: Player, at: Vec): void {
    this.touch(p);
    this.holder = p;
    this.held = 0;
    copy(this.taken, at);
  }
  /** Knocked off the stick, or slipped from it. */
  private loose(v: Vec): void {
    this.holder = null;
    copy(this.ball.v, v);
    this.stale = true;
    this.news = 0;
  }

  private foresee(dt: number): void {
    this.pathAge += dt;
    if ((!this.stale && this.pathAge < 0.1) || (this.phase !== 'play' && this.phase !== 'kickoff')) return;
    // it starts from the last tick, and is asked for from this one
    this.pathAge = dt;
    this.stale = false;
    const p = copy(vec(), this.ball.p);
    const v = copy(vec(), this.ball.v);
    const h = this.holder;
    this.path.forEach((q, i) => {
      copy(q, p);
      if (h) {
        // carried: on its way, turning as it turns now, for a moment
        const k = 0.1 * Math.exp(-i * 0.12);
        set(v, v.x + h.a.x * k, v.y + (h.a.y - v.y) * k, v.z + h.a.z * k);
        set(p, p.x + v.x * 0.1, p.y + v.y * 0.1, p.z + v.z * 0.1);
      } else for (let j = 0; j < 4; j++) Game.drift(p, v, 0.025);
    });
  }
  private foreseen(t: number, out = vec()): Vec {
    const i = clamp((t + this.pathAge) * 10, 0, this.path.length - 1.001);
    const j = i | 0;
    const [a, b] = [this.path[j], this.path[j + 1]];
    return set(out, mix(a.x, b.x, i - j), mix(a.y, b.y, i - j), mix(a.z, b.z, i - j));
  }

  // --- who does what -------------------------------------------------------------------------------------------------------

  /** Whether a rider can have a point within reach in t seconds: what flying on would miss it by has to be made up by pushing and turning. */
  private can(p: Player, q: Vec, t: number, reach = 1.1): boolean {
    const { p: a, v } = p;
    const { speed, agile } = p.who.skill;
    const [dx, dy, dz] = [q.x - a.x, q.y - a.y, q.z - a.z];
    if (Math.hypot(dx, dy, dz) - reach > speed * 1.06 * t) return false;
    const [mx, my, mz] = [dx - v.x * t, dy - v.y * t, dz - v.z * t];
    const m = Math.hypot(mx, my, mz);
    if (m <= reach) return true;
    const f = (m - reach) / m;
    const s = Math.hypot(v.x, v.y, v.z);
    const along = s > 1 ? (f * (mx * v.x + my * v.y + mz * v.z)) / s : 0;
    const across = Math.sqrt(Math.max(0, m * m * f * f - along * along));
    const k = Math.max(0.05, t - 0.09);
    return 2 * Math.hypot(along / (along > 0 ? 11.5 : 16), across / (s > 1 ? 21.5 : 12)) <= agile * k * k;
  }
  /** Seconds a rider needs to have a point within reach. */
  private needs(p: Player, q: Vec, reach = 1.1): number {
    let t = 0;
    while (t < 4.5 && !this.can(p, q, t, reach)) t += t < 1.2 ? 0.08 : 0.2;
    return t;
  }
  /** When and where a rider can be at the ball. */
  private meet(p: Player, out: Vec): number {
    for (let i = 0; i < this.path.length; i++) {
      const t = i / 10 - this.pathAge;
      if (t >= 0 && this.can(p, this.path[i], t)) return copy(out, this.path[i]), t;
    }
    copy(out, this.path[this.path.length - 1]);
    return 3.3 + this.needs(p, out);
  }

  /** One rider of each team goes for the ball. */
  private pick(): void {
    if (this.phase !== 'play' && this.phase !== 'kickoff') return;
    for (const team of [0, 1]) {
      if (this.holder) {
        if (this.holder.team === team) {
          this.chaser[team] = this.holder;
          continue;
        }
        if (this.holder.who.role === 'agci') {
          this.chaser[team] = null;
          continue;
        }
      }
      if (this.target?.team === team) {
        this.chaser[team] = this.target;
        continue;
      }
      // whoever did not strike it needs a moment to see where it goes
      if (this.news < 0.24 && this.last && this.last.team !== team && this.chaser[team]) continue;
      let best: Player | null = null;
      let least = Infinity;
      for (const p of this.players) {
        if (p.team !== team || p.who.role === 'agci') continue;
        if (this.phase === 'kickoff' && p.who.role !== 'orta') continue;
        const t = this.meet(p, A) - (p === this.chaser[team] ? 0.35 : 0) + p.rest * 0.5;
        if (t < least) (least = t), (best = p);
      }
      this.chaser[team] = best;
    }
  }

  /** Where a rider stands when a half begins, and where the wings wait. */
  private home(p: Player): Vec {
    const d = this.way(p.team);
    const { role, side } = p.who;
    if (role === 'agci') return vec(0, KITE.y - 0.4, -d * (KITE.z - 3.2));
    if (role === 'bek') return vec(3 * d, 11, -d * 24);
    if (role === 'orta') return vec(-d * 3.5, 9.5, -d * 5.5);
    return vec(side * 17, 12, -d * 11);
  }

  /** The team that has the ball, or -1. */
  owner(): number {
    if (this.holder) return this.holder.team;
    if (this.target) return this.target.team;
    const [a, b] = this.chaser;
    if (a && b) {
      const [ta, tb] = [this.meet(a, C), this.meet(b, D)];
      if (Math.abs(ta - tb) > 0.5) return ta < tb ? 0 : 1;
    }
    return this.last ? this.last.team : -1;
  }
  private forward(team: number): Player | null {
    const d = this.way(team);
    let best: Player | null = null;
    for (const p of this.players) if (p.team === team && p.who.role !== 'agci' && p !== this.chaser[team] && (!best || p.p.z * d > best.p.z * d)) best = p;
    return best;
  }

  /** Decide where to fly. */
  private mind(p: Player): void {
    const { ball } = this;
    const d = this.way(p.team);
    const { role, skill } = p.who;
    copy(p.look, ball.p);
    p.face = Math.atan2(ball.p.x - p.p.x, -(ball.p.z - p.p.z));
    if (this.phase === 'warmup' || this.phase === 'pause') return this.circle(p);
    if (this.phase === 'goal' || this.phase === 'end') return this.celebrate(p);
    if (role === 'agci') return this.keep(p, d);
    if (this.phase === 'kickoff') return this.towards(p, this.home(p), 13);
    if (p === this.holder) return this.run(p, d);
    if (p === this.chaser[p.team]) return; // see steer()

    const mine = this.owner() === p.team;
    const s = ball.p.z * d; // how far the ball is towards the goal we attack
    const goal = d * KITE.z;
    const wave = (k: number, a: number) => Math.sin(p.phase * k + p.id * 2.1) * a;
    const q = vec();
    if (mine) {
      if (role === 'bek') set(q, ball.p.x * 0.35 + wave(0.7, 4), 10.5 + wave(0.9, 2), clamp(s - 19, -34, 18) * d);
      else if (role === 'orta') set(q, ball.p.x * 0.45 - Math.sign(ball.p.x || 1) * 6 + wave(0.8, 4), ball.p.y * 0.4 + 7.5 + wave(1.1, 2.5), clamp(s - 8, -36, 32) * d);
      else {
        const far = Math.sign(ball.p.x) !== p.who.side;
        const deep = ease(8, 30, s);
        const x = mix(19, far ? 5.5 : 13, deep) * p.who.side + wave(0.6, 3.5);
        const z = clamp(s + mix(15, 9, deep), -24, KITE.z - (far ? 6.5 : 11));
        set(q, x, mix(12, KITE.y, deep) + wave(1.0, 3.2), z * d);
      }
    } else if (role === 'bek' || role === 'orta') {
      // between the ball, or whoever waits for it in front of our goal, and the kite
      const foe = role === 'bek' ? this.forward(1 - p.team) : null;
      const t = role === 'bek' ? 0.34 : 0.62;
      const f = foe ? set(B, mix(ball.p.x, foe.p.x, 0.55), mix(ball.p.y, foe.p.y, 0.55), mix(ball.p.z, foe.p.z, 0.55)) : ball.p;
      set(q, mix(0, f.x, t) + wave(0.8, 2), mix(KITE.y, f.y, t) + wave(1.0, 1.5), mix(-goal, f.z, t));
      if (role === 'bek') q.z = clamp(q.z * d, -KITE.z + 8, 6) * d;
    } else {
      const foe = this.players.find((o) => o.team !== p.team && o.who.role === 'kanat' && o.who.side === p.who.side)!;
      const back = ease(-6, 26, -s);
      set(q, mix(17 * p.who.side, foe.p.x * 0.85, 0.35 + 0.5 * back) + wave(0.7, 3), mix(12, foe.p.y, 0.5) + wave(1.1, 2), mix(clamp(s - 4, -26, 22) * d, foe.p.z - d * 2.5, 0.3 + 0.6 * back));
    }
    // look for room: away from the nearest opponent when we have the ball
    if (mine) {
      let near = 9;
      let foe: Player | null = null;
      for (const o of this.players) if (o.team !== p.team && dist(o.p, q) < near) (near = dist(o.p, q)), (foe = o);
      if (foe) copy(q, add(q, unit(sub(q, foe.p), vec(p.who.side, 0, 0)), (9 - near) * 0.6));
    }
    this.towards(p, q, skill.speed);
  }

  /** Fly to a point and circle there: a broom that stands still is no fun, and slow to start. */
  private towards(p: Player, q: Vec, fast: number): void {
    const r = sub(q, p.p);
    const l = len(r);
    const circle = 5 + (p.id % 3) * 0.9;
    if (l > circle * 1.6) copy(p.want, scale(r, Math.min(fast, 9 + l * 1.15) / l));
    else {
      const a = p.phase * 2.1 * (p.id % 2 ? 1 : -1);
      const t = add(q, vec(Math.cos(a) * circle, Math.sin(a * 0.63) * 1.2, Math.sin(a) * circle));
      const w = sub(t, p.p);
      copy(p.want, scale(w, Math.min(12.5, 3 + len(w) * 1.7) / Math.max(len(w), 0.3)));
    }
  }

  /** The way of whoever has the ball: towards the kite, where there is room. */
  private run(p: Player, d: number): void {
    const goal = vec(0, KITE.y, d * (KITE.z - 5));
    const base = Math.atan2(goal.x - p.p.x, -(goal.z - p.p.z));
    const course = Math.atan2(p.v.x, -p.v.z);
    const rise = clamp((KITE.y - p.p.y) / 24, -0.35, 0.35);
    let best = -Infinity;
    for (const a of [0, -0.45, 0.45, -0.95, 0.95, -1.6, 1.6]) for (const c of [0, -0.38, 0.38]) {
      const [h, e] = [base + a, rise + c];
      const n = vec(Math.sin(h) * Math.cos(e), Math.sin(e), -Math.cos(h) * Math.cos(e));
      const [near, far] = [add(p.p, n, 5), add(p.p, n, 11)];
      let room = 11;
      for (const o of this.players) if (o.team !== p.team && o.who.role !== 'agci') room = Math.min(room, dist(add(o.p, o.v, 0.45), far), dist(add(o.p, o.v, 0.22), near) + 2);
      const edge = Math.max(0, Math.abs(far.x) - ROOM.x + 4) + Math.max(0, Math.abs(far.z) - KITE.z + 5) + Math.max(0, 4 - far.y) + Math.max(0, far.y - ROOM.high + 3);
      const v = 0.06 * room - 0.2 * Math.abs(a) - 0.12 * Math.abs(c) - 0.1 * Math.abs(wrap(h - course)) - 0.07 * edge + this.rnd() * 0.03;
      if (v > best) (best = v), copy(p.want, scale(n, p.who.skill.speed * 0.95));
    }
    copy(p.look, add(p.p, p.want, 1.2));
  }

  /**
   * Fly to meet the ball, with the constant push that gets there just in time. The ball is wanted beside the broom,
   * where the arm can reach it.
   */
  private steer(p: Player): void {
    if (this.phase !== 'play' || this.holder?.team === p.team) return;
    const s = p.swing;
    let left = 0;
    if (s && s.t < s.hit) left = Math.max(0.05, s.hit - s.t);
    else if (p === this.chaser[p.team]) left = Math.max(0.3, this.meet(p, A));
    if (!left) return;
    const q = left < 3.2 ? this.foreseen(left, C) : A;
    const slot = p.who.role === 'agci' ? vec(0.5, 0.75, -0.7) : s && s.at.x < -0.1 ? vec(-0.7, 0.35, -0.75) : SWEET;
    const goal = sub(q, left < 0.5 ? outward(p.heading, p.pitch, p.bank, slot) : outward(Math.atan2(p.v.x, -p.v.z), 0, 0, slot));
    const k = 2 / (left * left * 3.4);
    const w = set(p.want, p.v.x + (goal.x - p.p.x - p.v.x * left) * k, p.v.y + (goal.y - p.p.y - p.v.y * left) * k, p.v.z + (goal.z - p.p.z - p.v.z * left) * k);
    const l = len(w);
    const most = p.who.skill.speed * 1.3;
    if (l > most) copy(w, scale(w, most / l));
  }

  private circle(p: Player): void {
    const last = this.phase === 'pause' ? TIMES.pause : 9;
    if (this.since > last - 4.5) return this.towards(p, this.home(p), 14);
    // a round in formation along the stands
    const slot = p.id % 5;
    const a = this.time * 0.42 * (p.team ? -1 : 1) - slot * 0.17 + p.team * Math.PI;
    const q = vec(Math.cos(a) * (25 + (slot % 2) * 3), 12 + p.team * 4 + Math.sin(a * 3 + slot) * 1.2, Math.sin(a) * 38);
    const w = sub(q, p.p);
    copy(p.want, scale(w, Math.min(15.5, 5 + len(w)) / Math.max(len(w), 0.2)));
    set(p.look, p.p.x * 1.6, p.p.y + 3, p.p.z * 1.6);
  }

  private celebrate(p: Player): void {
    const end = this.phase === 'end';
    const team = this.caught ? (this.way(0) === this.caught.side ? 0 : 1) : -1;
    const won = end ? this.score[p.team] > this.score[1 - p.team] : p.team === team;
    if (!won) {
      if (!end && this.since > 2.5) return this.towards(p, this.home(p), 11);
      copy(p.want, scale(p.v, 0.55));
      if (len(p.want) < 5) set(p.want, Math.sin(p.heading) * 5, 0, -Math.cos(p.heading) * 5);
      return;
    }
    if (!end && this.since > TIMES.goal - 3.6) return this.towards(p, this.home(p), 15);
    // the scorer sweeps along the stands, the others gather behind
    const lead = this.scorer?.team === p.team && !end ? this.scorer : this.players[p.team * 5 + 2];
    if (p.who.role === 'agci' && !end) return this.towards(p, this.home(p), 8);
    if (p === lead || p.who.role === 'agci') {
      const turn = p.p.x * p.v.z - p.p.z * p.v.x >= 0 ? 0.42 : -0.42;
      const a = Math.atan2(p.p.z / 46, p.p.x / 29) + turn;
      const w = sub(vec(Math.cos(a) * 29, 11 + 5 * Math.sin(this.since * 1.3), Math.sin(a) * 46), p.p);
      copy(p.want, scale(w, 17 / Math.max(len(w), 0.5)));
      if (p === lead && this.since > 0.9 && this.since < 1.05) p.dodge(1);
    } else {
      const k = p.id % 5;
      const back = outward(lead.heading, 0, 0, vec((k - 1.8) * 2.4, 0.6 * (k % 2), 3.2 + k * 1.1));
      const w = add(sub(add(lead.p, back), p.p), lead.v, 0.35);
      copy(p.want, scale(w, Math.min(p.who.skill.speed, 3 + len(w) * 1.6) / Math.max(len(w), 0.3)));
      copy(p.look, lead.p);
    }
  }

  // --- the goalkeeper ---------------------------------------------------------------------------------------------------------

  private keep(p: Player, d: number): void {
    const { ball } = this;
    const z = -d * KITE.z;
    const gap = (ball.p.z - z) * d;
    if (this.holder === p) return this.towards(p, vec(clamp(p.p.x, -4, 4), KITE.y + 1, z + d * 6), 7);
    // where will it cross?
    let hit = -1;
    if (!this.holder && ball.v.z * d < -6) for (let i = 1; i < 20; i++) if ((this.path[i].z - z) * d < 1.3) { hit = i; break; }
    const c = hit > 0 ? this.path[hit] : null;
    const seen = this.danger < 0 || this.time - this.danger > 0.19 + 0.15 * (1 - p.who.skill.aim);
    if (c && seen && Math.abs(c.x) < KITE.w + 1.6 && Math.abs(c.y - KITE.y) < KITE.h + 1.6) {
      // throw oneself in the way: the arm makes up for the last metre and a half
      const t = Math.max(0.08, hit / 10 - this.pathAge);
      const w = scale(sub(vec(clamp(c.x, -KITE.w, KITE.w), clamp(c.y, KITE.y - KITE.h, KITE.y + KITE.h) - 0.5, z + d * 1.5), p.p), 1 / t);
      const s = len(w);
      copy(p.want, s > p.who.skill.speed ? scale(w, p.who.skill.speed / s) : w);
      return;
    }
    // a loose ball in front of the kite is the keeper's
    if (gap < 13 && !this.holder && this.owner() !== p.team && this.meet(p, A) + 0.25 < Math.min(...this.players.filter((o) => o.team !== p.team).map((o) => this.meet(o, B)))) {
      const r = sub(A, p.p);
      copy(p.want, scale(r, p.who.skill.speed / Math.max(len(r), 1)));
      return;
    }
    // on the line between ball and kite, further out the further the ball
    const n = unit(sub(ball.p, vec(0, KITE.y, z)));
    const out = mix(2.0, 4.6, ease(8, 34, gap));
    const q = vec(clamp(n.x * out * 1.15, -2.7, 2.7), KITE.y - 0.45 + clamp(n.y * out, -1.5, 1.5) + 0.25 * Math.sin(p.phase * 2.3), z + d * Math.max(1.3, Math.abs(n.z) * out));
    const w = sub(q, p.p);
    const l = len(w);
    copy(p.want, scale(w, Math.min(p.who.skill.speed, l * 3.2) / Math.max(l, 0.05)));
  }

  // --- striking ------------------------------------------------------------------------------------------------------------------

  /** How free the line from a to b is for a ball of that speed: 0 blocked .. 1. */
  private free(a: Vec, b: Vec, speed: number, team: number, skip: Player | null = null): number {
    const d = dist(a, b);
    let least = 1;
    for (const o of this.players) {
      if (o.team === team || o === skip) continue;
      for (const f of [0.15, 0.32, 0.5, 0.68, 0.84, 1]) {
        const t = flight(d * f, speed) + 0.08; // they also move while the arm swings
        const q = set(D, mix(a.x, b.x, f), mix(a.y, b.y, f), mix(a.z, b.z, f));
        if (this.can(o, q, t, 1.7)) {
          // sure to be there, or only just?
          least = Math.min(least, this.can(o, q, t - 0.18, 1.5) ? 0 : 0.45);
          if (!least) return 0;
        }
      }
    }
    return least;
  }
  /** Direction for a ball from a to b, with a little height for its weight. */
  private aim(a: Vec, b: Vec, speed: number, slack: number): Vec {
    const t = flight(dist(a, b), speed);
    const n = unit(vec(b.x - a.x, b.y - a.y + 0.5 * BALL.weight * t * t * ease(8, 20, speed), b.z - a.z));
    const e = () => (this.rnd() + this.rnd() + this.rnd() - 1.5) * slack;
    return unit(add(n, vec(e(), e(), e())));
  }

  /** The best thing to do with a ball that will be at `at` when the stick lands. */
  private decide(p: Player, at: Vec): Plan {
    const d = this.way(p.team);
    const { skill } = p.who;
    const j = () => (this.rnd() - 0.5) * 0.14;
    const slack = (1.15 - skill.aim) * 0.22;
    const goal = vec(0, KITE.y, d * KITE.z);
    const far = dist(at, goal);
    const front = (goal.z - at.z) * d;
    let press = 30;
    for (const o of this.players) if (o.team !== p.team && o.who.role !== 'agci') press = Math.min(press, dist(o.p, at));

    let best: Plan = { kind: 'clear', dir: unit(vec(0.45 * Math.sign(at.x || 1), 0.22, d)), speed: skill.power * 0.9, to: null, value: at.z * d < -KITE.z + 19 && press < 5 ? 0.42 : 0.05 };
    const offer = (value: number, plan: () => Omit<Plan, 'value'>) => {
      if (value > best.value) best = { ...plan(), value };
    };
    // a shot, away from the keeper
    if (front > 3 && far < 34) {
      const keeper = this.players[(1 - p.team) * 5];
      const angle = front / far;
      let spot = goal;
      let room = -1;
      for (const [x, y] of [[-0.62, 0], [0.62, 0], [0, 0.6], [0, -0.6], [-0.33, 0.33], [0.33, -0.33], [0.33, 0.33], [-0.33, -0.33]]) {
        const q = vec(x * KITE.w, KITE.y + y * KITE.h, goal.z);
        const r = Math.hypot(q.x - keeper.p.x, q.y - keeper.p.y - 0.5) + this.rnd() * 1.3;
        if (r > room) (room = r), (spot = q);
      }
      const open = this.free(at, spot, skill.power, p.team, keeper);
      const v = clamp(1.2 - far / 30, 0, 1) * angle ** 1.2 * (0.3 + 0.7 * open);
      offer(v * 1.6 + j(), () => ({ kind: 'shot', dir: this.aim(at, spot, skill.power, slack * (press < 3 ? 1.35 : 1)), speed: skill.power * (0.9 + 0.1 * this.rnd()), to: null }));
    }
    // a pass into the way of a team mate
    for (const m of this.players) {
      if (m.team !== p.team || m === p || m.who.role === 'agci') continue;
      let t = 0.8;
      const q = vec();
      for (let i = 0; i < 2; i++) {
        copy(q, add(add(m.p, m.v, t * 0.85), vec(0, 0, d * 3.5)));
        t = flight(dist(at, q), 25) + 0.3;
      }
      set(q, clamp(q.x, -ROOM.x + 3, ROOM.x - 3), clamp(q.y, 4, ROOM.high - 3), clamp(q.z, -KITE.z + 3, KITE.z - 3));
      const l = dist(at, q);
      if (l < 7 || l > 46) continue;
      const speed = clamp(16.5 * Math.exp(BALL.drag * l) + l * 0.14, 18, skill.power * 0.95);
      if (!this.can(m, q, flight(l, speed) + 0.25, 1.4)) continue;
      const ok = this.free(at, q, speed, p.team);
      const gain = ((q.z - at.z) * d) / 45;
      let space = 14;
      for (const o of this.players) if (o.team !== p.team) space = Math.min(space, dist(o.p, q));
      const near = clamp(1.05 - dist(q, goal) / 34, 0, 1);
      offer(ok * (0.26 + 0.5 * gain + 0.02 * space + 0.4 * near) - (1 - ok) * 0.5 + (press < 5 ? 0.16 : 0) + j(), () => ({ kind: 'pass', dir: this.aim(at, q, speed, slack * 0.35), speed, to: m }));
    }
    return best;
  }

  private swing(kind: Stroke): Swing {
    const [hit, back] = SWING[kind];
    return { kind, t: 0, hit, end: hit + back, at: { ...SWEET }, from: { ...SWEET }, out: vec(0, 0, -1), power: 0.3, met: false };
  }
  /** Where the stick meets a ball that its owner has tossed up, for a strike in direction `o` of the body. */
  private static spot(o: Vec, tail: boolean): Vec {
    // in a steep turn the way on may lead straight up or down in the frame of the body
    const l = Math.max(Math.hypot(o.x, o.z), tail ? 1e-3 : 0.5);
    const [x, z] = [o.x / l, o.z / l];
    if (tail) return vec(-z * TAIL, 0.08, x * TAIL);
    return vec(0.92 + 0.08 * Math.max(x, 0) - 0.6 * Math.max(-x, 0), 0.14, -0.72 - 0.48 * Math.max(-x, 0) + 0.27 * Math.max(x, 0) + 0.6 * Math.max(z, 0));
  }

  private stroke(p: Player, dt: number): void {
    if (!p.swing) {
      if (this.phase === 'play') this.start(p);
      if (!p.swing) return;
    }
    const s = p.swing;
    const before = s.t < s.hit;
    s.t += dt;
    copy(s.from, s.at);
    if (before) {
      const left = Math.max(0, s.hit - s.t);
      if (p.plan) this.point(p, s, p.plan);
      if (this.holder === p) {
        // the keeper's throw goes back over the shoulder and forward again; the others toss the ball up
        const k = s.t / s.hit;
        copy(s.at, s.kind === 'throw' ? vec(mix(HOLD.x, 0.5, k), HOLD.y + 0.25 * Math.sin(k * Math.PI), k < 0.45 ? mix(HOLD.z, 0.55, ease(0, 0.45, k)) : mix(0.55, -1.1, ease(0.45, 1, k))) : Game.spot(s.out, s.kind === 'tail'));
      } else {
        // aim the stick at where the ball will be
        const me = add(add(p.p, p.v, left), p.a, 0.3 * left * left);
        copy(s.at, inward(p.heading, p.pitch, p.bank, sub(this.foreseen(left, B), me)));
        if (!p.plan) copy(s.out, unit(inward(p.heading, p.pitch, p.bank, sub(this.ball.v, p.v))));
      }
      if (s.t >= s.hit) this.land(p, s, dt);
    }
    if (s.kind === 'tail') {
      // the tail comes round and meets the ball on the way
      const l = Math.hypot(s.out.x, s.out.z) || 1;
      const h = wrap(Math.atan2(-s.out.z / l, s.out.x / l) - 0.2) + 0.2;
      const phi = h < 0.2 ? h + 2 * Math.PI : h;
      const k = (s.t - s.hit) / (s.end - s.hit);
      p.spin = s.t < s.hit ? phi * (s.t / s.hit) ** 1.8 : phi + (2 * Math.PI - phi) * (1 - (1 - clamp(k, 0, 1)) ** 1.9);
    }
    if (s.t >= s.end) {
      p.swing = null;
      p.spin = 0;
    }
  }

  /** Which way the ball is to go on, seen from the body. The tail can strike to the sides only. */
  private point(p: Player, s: Swing, plan: Plan): void {
    const o = inward(p.heading, p.pitch, p.bank, plan.dir);
    if (s.kind !== 'tail' || Math.hypot(o.x, o.z) > 0.5) copy(s.out, o);
  }

  /** Begin a swing if there is something to strike, to catch or to hook. */
  private start(p: Player): void {
    if (p.dodging) return;
    if (this.holder === p) return p.who.role === 'agci' ? this.serve(p) : this.carry(p);
    if (this.caught || p.rest > 0) return;
    const foe = this.holder && this.holder.team !== p.team && this.holder.who.role !== 'agci' ? this.holder : null;
    if (this.holder && !foe) return;
    if (dist(p.p, this.ball.p) > 24) return;
    const keeper = p.who.role === 'agci';
    if (!keeper && p !== this.chaser[p.team] && (this.last?.team === p.team || dist(p.p, this.ball.p) > 8)) return;
    // closest approach within the time a swing takes
    let least = Infinity;
    let when = 0;
    const [lo, hi] = keeper ? [0.06, 0.34] : [0.14, 0.44];
    for (let t = lo; t <= hi; t += 0.035) {
      const me = add(add(p.p, p.v, t), p.a, 0.3 * t * t);
      const l = inward(p.heading, p.pitch, p.bank, sub(this.foreseen(t, A), me));
      const r = Math.hypot(l.x - SHOULDER.x, l.y - SHOULDER.y, l.z - SHOULDER.z);
      if (r < least) (least = r), (when = t);
    }
    if (least > (keeper ? 2.15 : REACH * 0.95)) return;
    if (when > hi - 0.04 && least > REACH * 0.65) return; // it is still coming closer
    const at = this.foreseen(when, vec());
    p.plan = null;
    if (keeper) {
      if (this.last?.team === p.team && this.danger < 0 && dist(at, vec(0, KITE.y, -this.way(p.team) * KITE.z)) > 7) return;
      p.swing = this.swing('catch');
    } else if (foe) p.swing = this.swing('hook');
    else {
      // straight out of the air when that is promising, otherwise onto the crook
      const rel = len(sub(this.ball.v, p.v));
      const plan = rel < 34 && when > 0.26 ? this.decide(p, at) : null;
      if (plan && plan.kind !== 'clear' && plan.value > 0.5 + 0.5 * this.rnd()) {
        p.plan = plan;
        p.swing = this.swing(plan.kind);
        p.swing.power = clamp((plan.speed - 10) / 32, 0.1, 1);
      } else p.swing = this.swing('trap');
    }
    // a hurried swing starts later in its course, one with time to spare waits (below 0)
    p.swing.t = p.swing.hit - when;
    copy(p.swing.at, inward(p.heading, p.pitch, p.bank, sub(at, add(add(p.p, p.v, when), p.a, 0.3 * when * when))));
    copy(p.swing.from, p.swing.at);
  }

  /** With the ball on the crook: strike it on when that is better than to keep it. */
  private carry(p: Player): void {
    if (this.held < 0.32 || p.think > 0.011) return;
    const { ball } = this;
    const at = add(p.point(SWEET), p.v, 0.32);
    const plan = this.decide(p, at);
    let press = 20;
    for (const o of this.players) if (o.team !== p.team && o.who.role !== 'agci') press = Math.min(press, dist(o.p, ball.p));
    const keep = 0.7 + 0.022 * Math.min(press, 12) - 0.35 * (this.held / BREATHS) ** 2 - (press < 3 ? 0.1 : 0);
    if (plan.value < keep && this.held < BREATHS) return;
    const out = inward(p.heading, p.pitch, p.bank, plan.dir);
    if (plan.kind === 'shot' && Math.hypot(out.x, out.z) > 0.75 && dist(at, vec(0, KITE.y, this.way(p.team) * KITE.z)) < 21 && this.rnd() < 0.24) plan.kind = 'tail';
    p.plan = plan;
    p.swing = this.swing(plan.kind);
    p.swing.power = clamp((plan.speed - 10) / 32, 0.1, 1);
    p.swing.out = out;
    p.swing.at = Game.spot(out, plan.kind === 'tail');
    copy(p.swing.from, p.swing.at);
  }

  /** The keeper looks for someone to throw to. */
  private serve(p: Player): void {
    if (this.held < 1.1 || p.think > 0.011) return;
    const d = this.way(p.team);
    const at = p.point(vec(0.5, 1.1, -1));
    let best: Plan | null = null;
    for (const m of this.players) {
      if (m.team !== p.team || m === p) continue;
      const q = add(m.p, m.v, 0.8);
      const l = dist(at, q);
      if (l < 8 || l > 46) continue;
      const speed = clamp(16 * Math.exp(BALL.drag * l) + l * 0.14, 17, 33);
      const value = this.free(at, q, speed, p.team) + ((q.z - at.z) * d) / 120 + this.rnd() * 0.15;
      if (value > (best?.value ?? 0.4)) best = { kind: 'throw', dir: this.aim(at, q, speed, 0.02), speed, to: m, value };
    }
    if (!best && this.held < 3) return;
    p.plan = best ?? { kind: 'throw', dir: unit(vec(0.6 * (this.rnd() - 0.5), 0.2, d)), speed: 29, to: null, value: 0 };
    p.swing = this.swing('throw');
  }

  /** The stick arrives. */
  private land(p: Player, s: Swing, dt: number): void {
    const { ball, stats } = this;
    if (this.phase !== 'play') return;
    const plan = p.plan;
    p.plan = null;
    // the moment itself lies between the last tick, where the ball still is, and this one, which the rider has come to
    const late = s.t - s.hit;
    const me = add(p.p, p.v, -late);
    const at = this.holder === p ? add(p.point(s.at), p.v, -late) : add(ball.p, ball.v, dt - late);
    const told = (kind: Happening['kind'], force: number, stroke?: Stroke) => this.tell(kind, at, force, p, stroke, late);
    // the ball has its new velocity: put it where the step of this tick takes it to the right place
    const away = () => {
      copy(ball.turn.at, at);
      ball.turn.k = 1 - late / dt;
      copy(ball.p, add(at, ball.v, late - dt));
    };
    if (this.holder === p) {
      if (plan) this.send(p, s, plan, away, told);
      return;
    }
    if (this.caught) return;
    const l = inward(p.heading, p.pitch, p.bank, sub(at, me));
    const r = Math.hypot(l.x - SHOULDER.x, l.y - SHOULDER.y, l.z - SHOULDER.z);
    const rel = len(sub(ball.v, p.v));
    if (s.kind === 'hook') {
      p.rest = 0.75;
      const h = this.holder;
      if (!h || h.team === p.team || h.who.role === 'agci' || r > REACH + 0.2) return;
      copy(s.at, l);
      told('hook', 0.5, 'hook');
      if (this.rnd() > (h.dodging ? 0.12 : 0.44) * (h.swing ? 0.6 : 1)) return;
      s.met = true;
      stats.hooks++;
      h.rest = 0.55;
      h.plan = null;
      const off = unit(vec(this.rnd() - 0.5, (this.rnd() - 0.4) * 0.8, this.rnd() - 0.5));
      this.loose(add(add(scale(h.v, 0.45), p.v, 0.25), off, 7));
      away();
      told('steal', 0.6);
      return;
    }
    if (this.holder) return;
    if (s.kind === 'catch') {
      if (r > 2.35) return;
      const v = len(ball.v);
      const sure = 0.94 - 0.55 * (r / 2.2) ** 1.8 - clamp((v - 18) / 40, 0, 0.45);
      const luck = this.rnd();
      copy(s.at, l);
      if (luck < sure) {
        s.met = true;
        stats.saves++;
        told('save', clamp(v / 38, 0.2, 1));
        this.hold(p, l);
      } else if (luck < sure + 0.24) {
        // got a touch: it flies off somewhere
        s.met = true;
        const n = unit(vec((this.rnd() - 0.5) * 2, this.rnd() * 1.4 - 0.4, this.way(p.team) * (0.2 + this.rnd() * 0.7)));
        p.rest = 0.5;
        told('parry', clamp(v / 38, 0.2, 1));
        this.touch(p);
        copy(ball.v, scale(n, v * 0.45));
        away();
      }
      return;
    }
    if (r > REACH * 1.6) {
      // someone else was faster: the swing goes through the air
      p.rest = 0.12;
      return;
    }
    if (s.kind === 'trap') {
      const sure = 0.99 - clamp((rel - 16) / 60, 0, 0.3) - 0.5 * ease(REACH, REACH + 0.6, r);
      copy(s.at, l);
      if (this.rnd() < sure) {
        s.met = true;
        stats.traps++;
        told('trap', clamp(rel / 32, 0.1, 1), 'trap');
        this.hold(p, l);
      } else if (r < REACH + 0.2) {
        // slips off the crook
        this.touch(p);
        copy(ball.v, add(add(scale(ball.v, 0.4), p.v, 0.3), vec(this.rnd() - 0.5, this.rnd() - 0.3, this.rnd() - 0.5), 8));
        away();
        p.rest = 0.35;
        told('hit', 0.15, 'trap');
      } else {
        stats.misses++;
        p.rest = 0.25;
        this.tell('miss', p.point(s.at), 0.2, p, s.kind);
      }
      return;
    }
    // a fast ball at the end of the arm is easily missed
    if (!plan || r > REACH + 0.25 || this.rnd() < clamp((rel - 24) / 60, 0, 0.3) + (r > REACH ? 0.35 : 0)) {
      stats.misses++;
      p.rest = 0.25;
      this.tell('miss', p.point(s.at), 0.3, p, s.kind);
      return;
    }
    copy(s.at, l);
    this.send(p, s, plan, away, told);
  }

  private send(p: Player, s: Swing, plan: Plan, away: () => void, told: (kind: Happening['kind'], force: number, stroke?: Stroke) => void): void {
    const { ball, stats } = this;
    s.met = true;
    this.point(p, s, plan);
    this.holder = null;
    this.touch(p);
    copy(ball.v, scale(plan.dir, plan.speed));
    away();
    ball.axis = unit(vec(plan.dir.z, 0.2, -plan.dir.x));
    stats.hits++;
    const force = clamp((plan.speed - 8) / 34, 0.06, 1);
    ball.glow = Math.max(ball.glow, force);
    p.rest = 0.55;
    this.target = plan.to;
    if (plan.to) stats.passes++;
    if (plan.kind === 'shot' || plan.kind === 'tail') {
      stats.shots++;
      this.danger = this.time;
      this.shotFrom = p;
    }
    told('hit', force, plan.kind);
  }

  // --- keeping apart ------------------------------------------------------------------------------------------------------------------

  /** Bend the wanted way around others, the kites, the visitor and the edge of the room. */
  private keepClear(p: Player): void {
    const w = p.want;
    const avoid = (q: Vec, v: Vec, r: number, k: number) => {
      const [dx, dy, dz] = [p.p.x - q.x, p.p.y - q.y, p.p.z - q.z];
      if (Math.abs(dx) > 16 || Math.abs(dy) > 16 || Math.abs(dz) > 16) return;
      const [vx, vy, vz] = [p.v.x - v.x, p.v.y - v.y, p.v.z - v.z];
      const vv = vx * vx + vy * vy + vz * vz;
      const t = clamp(-(dx * vx + dy * vy + dz * vz) / Math.max(vv, 0.5), 0, 0.9);
      const [cx, cy, cz] = [dx + vx * t, dy + vy * t, dz + vz * t];
      const c = Math.hypot(cx, cy, cz);
      if (c >= r) return;
      const f = (k * (r - c) * (1 - t * 0.7)) / Math.max(c, 0.15);
      w.x += cx * f;
      w.y += (Math.abs(cy) < 0.2 ? 0.2 * (p.id % 2 ? 1 : -1) : cy) * f * 1.3;
      w.z += cz * f;
    };
    const busy = p === this.chaser[p.team] || p.who.role === 'agci';
    for (const o of this.players) if (o !== p) avoid(o.p, o.v, busy ? 2.4 : 3.1, busy ? 3 : 4.2);
    if (this.guest) this.guest.beside === p ? avoid(this.guest.p, this.guest.v, 2, 2) : avoid(this.guest.p, this.guest.v, 5.5, 4.5);
    // round the kites and not through them
    const side = Math.sign(p.p.z) || 1;
    if (!(p.who.role === 'agci' && this.guard(side) === p.team)) {
      const z = side * KITE.z;
      const t = (z - p.p.z) / (p.v.z || 1e-6);
      if (Math.abs(p.p.z - z) < 1.6 || (t > 0 && t < 0.9)) {
        const [x, y] = [p.p.x + p.v.x * clamp(t, 0, 0.9), p.p.y + p.v.y * clamp(t, 0, 0.9) - KITE.y];
        const inside = 1 - (Math.abs(x) / (SAIL.w + 1.8) + Math.abs(y) / (SAIL.up + 2.4));
        if (inside > 0) {
          w.x += (Math.sign(x) || 1) * 26 * inside;
          w.y += (y > 0 ? 1 : -0.6) * 12 * inside;
          w.z -= side * 14 * inside * Math.sign(t > 0 ? 1 : (p.p.z - z) * -side);
        }
      }
    }
    // the room between the stands
    const at = add(p.p, p.v, 0.75);
    const y = at.y;
    const n = walls(at);
    const close = (p.swing && p.swing.t < p.swing.hit && p.who.role !== 'agci' ? 1.6 : 4.4) - n.gap;
    if (close > 0) {
      const f = Math.min(close, 9) * 3.6;
      w.x += n.x * f;
      w.y += n.y * f;
      w.z += n.z * f;
    }
    if (n.d > ROOM.deep) {
      const f = Math.min(n.d - ROOM.deep, 9) * 3.6;
      w.x -= n.ox * f;
      w.z -= n.oz * f;
    }
    if (y < ROOM.low) w.y += (ROOM.low - y) * 4;
    if (y > ROOM.high - 1) w.y -= (y - ROOM.high + 1) * 5;
  }

  /** Nobody passes through anybody. */
  private collide(): void {
    const { players } = this;
    for (let i = 0; i < players.length; i++) {
      const a = players[i];
      for (let j = i + 1; j < players.length; j++) {
        const b = players[j];
        const [dx, dy, dz] = [b.p.x - a.p.x, b.p.y - a.p.y, b.p.z - a.p.z];
        if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5 || Math.abs(dz) > 1.5) continue;
        const d = Math.hypot(dx, dy, dz) || 0.01;
        // dodge rolls: only between opponents who fly fast
        if (d < 1.5) {
          const n = vec(dx / d, dy / d, dz / d);
          const push = (1.5 - d) / 2;
          copy(a.p, add(a.p, n, -push));
          copy(b.p, add(b.p, n, push));
          const s = dot(sub(b.v, a.v), n);
          if (s < 0) {
            copy(a.v, add(a.v, n, s * 0.62));
            copy(b.v, add(b.v, n, -s * 0.62));
            if (s < -5) {
              a.shaken = b.shaken = clamp(-s / 14, 0.25, 1);
              this.stats.bumps++;
              this.tell('bump', add(a.p, n, d / 2), clamp(-s / 16, 0, 1), a);
            }
          }
        }
      }
      const g = this.guest;
      if (g) {
        const d = dist(g.p, a.p);
        if (d < 2.4) {
          const n = unit(sub(a.p, g.p), vec(0, 1, 0));
          copy(a.p, add(a.p, n, (2.4 - d) * 0.35));
          const s = dot(sub(a.v, g.v), n);
          if (s < 0) copy(a.v, add(a.v, n, -s));
        }
      }
      a.p.y = Math.max(a.p.y, 1.2);
      // whatever happens, nobody ends up among the spectators
      const w = walls(a.p);
      if (w.gap < 1.7) {
        copy(a.p, add(a.p, w, (1.7 - w.gap) * 0.2));
        const s = dot(a.v, w);
        if (s < 0) copy(a.v, add(a.v, w, -s * 0.35));
      }
    }
    // someone about to be tackled rolls away now and then
    const p = this.last;
    if (this.phase !== 'play' || !p || p.swing || p.dodging || p.who.role === 'agci' || p.speed < 11) return;
    for (const o of players) {
      if (o.team === p.team) continue;
      const d = dist(o.p, p.p);
      if (d < 4.2 && d > 2 && dot(sub(o.v, p.v), sub(p.p, o.p)) > 0 && this.rnd() < 0.02) {
        const l = inward(p.heading, 0, 0, sub(o.p, p.p));
        p.dodge(l.x > 0 ? -1 : 1);
      }
    }
  }

  private mood(p: Player, dt: number): void {
    const k = 1 - Math.exp(-dt * 3);
    const winner = this.phase === 'goal' ? this.scorer?.team ?? -1 : this.phase === 'end' ? (this.score[0] === this.score[1] ? -1 : this.score[0] > this.score[1] ? 0 : 1) : -1;
    const happy = winner === p.team ? (p === this.scorer ? 1 : 0.8) * (1 - ease(TIMES.goal - 3.5, TIMES.goal - 2, this.phase === 'goal' ? this.since : 0)) : 0;
    p.cheer += (happy - p.cheer) * k;
    p.sad += ((winner >= 0 && winner !== p.team ? 1 - ease(4, 7, this.since) : 0) - p.sad) * k;
    const work = clamp(len(p.a) / 30, 0, 0.6) + (p.swing ? 0.3 + 0.4 * p.swing.power : 0);
    p.effort += (work - p.effort) * (1 - Math.exp(-dt * 6));
  }
}
