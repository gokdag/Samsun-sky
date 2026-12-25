import type { Game, Happening, Player } from './Game.ts';
import { hall } from './hall.ts';
import { ARENA, intoPitch, toWorld } from './pitch.ts';
import { KITE, type Vec } from './rules.ts';
import { add, clamp, copy, len, mix, scale, sub, unit, vec } from './vec.ts';

/** From the stand, behind the one with the ball, from behind the kite, beside a ball on its way to the kite, round the scorer. */
export type Shot = 'stand' | 'chase' | 'kite' | 'ball' | 'cheer';

/** Longest time of each view in seconds, and how quickly eye and aim follow (seconds; 0 = tied to the player). */
const LONG: Record<Shot, number> = { stand: 9, chase: 7, kite: 5, ball: 4, cheer: 6.5 };
const LAG: Record<Shot, [number, number]> = { stand: [0.9, 0.2], chase: [0, 0], kite: [0.8, 0.12], ball: [0.07, 0.1], cheer: [0, 0] };
/** How fast time runs while a shot is on its way. */
const SLOW = 0.26;

/** Chooses where the match is watched from, and slows it down for the moments that matter. Pure; the frame is that of the pitch. */
export class Director {
  shot: Shot = 'stand';
  /** How fast the match should run, 1 = as it is. */
  pace = 1;
  /** World metres and radians, degrees for the lens. */
  readonly view = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, fov: 40 };
  cuts = 0;
  private age = 0;
  private side = -1;
  private hero: Player | null = null;
  private readonly eye = vec();
  private readonly aim = vec();
  /** The way of the player who is followed, without the jerks. */
  private readonly way = vec();
  private lens = 40;
  private turn = 0;
  /** Seconds until time runs on normally, -1 while the ball is on its way. */
  private slow = 0;
  private fresh = true;

  reset(): void {
    this.fresh = true;
    this.pace = 1;
    this.slow = 0;
    this.shot = 'stand';
    this.age = 0;
  }

  private cut(shot: Shot, hero: Player | null = null): void {
    this.shot = shot;
    this.hero = hero;
    this.age = 0;
    this.fresh = true;
    this.cuts++;
  }

  hear(h: Happening, game: Game): void {
    if (h.kind === 'hit' && (h.stroke === 'shot' || h.stroke === 'tail') && h.player) {
      const side = game.way(h.player.team);
      // only what comes fast and from not too far is worth it
      if (Math.abs(side * KITE.z - h.at.z) > 26 || len(game.ball.v) < 17) return;
      this.cut('ball', h.player);
      this.slow = -1;
    } else if (this.shot === 'ball' && ['save', 'parry', 'goal', 'frame', 'trap', 'hook', 'bounce'].includes(h.kind)) {
      if (this.slow < 0) this.slow = h.kind === 'goal' ? 1.5 : 1.1;
      if (h.player && h.kind !== 'goal') this.hero = h.player;
    }
  }

  /** dt: seconds of the audience, not of the match. */
  update(dt: number, game: Game): void {
    this.age += dt;
    const { ball, phase } = game;
    // time
    if (this.shot === 'ball' && this.slow < 0 && this.age > 3) this.slow = 0.2; // past the kite
    if (this.slow > 0) this.slow = Math.max(0, this.slow - dt);
    const want = this.slow === 0 ? 1 : SLOW;
    this.pace += (want - this.pace) * (1 - Math.exp(-dt / (want < this.pace ? 0.05 : 0.22)));
    // the next view
    const scored = phase === 'goal' && game.scorer;
    const held = game.holder && phase === 'play' && game.held > 0.35;
    const near = Math.abs(ball.p.z) > KITE.z - 21 && phase === 'play';
    if (this.shot === 'ball') {
      if (this.slow === 0) scored ? this.cut('cheer', game.scorer) : this.cut('stand');
    } else if (scored && this.shot !== 'cheer' && game.since < 1.5) this.cut('cheer', game.scorer);
    else if (this.age > LONG[this.shot] || (this.shot === 'cheer' && phase !== 'goal') || (this.shot === 'chase' && this.age > 1.6 && (!this.hero || game.last?.team !== this.hero.team || phase !== 'play'))) {
      if (this.shot !== 'stand') {
        this.side = -this.side;
        this.cut('stand');
      } else if (near) this.cut('kite');
      else if (held) this.cut('chase', game.holder);
    } else if (this.shot === 'stand' && this.age > 5 && held && !near) this.cut('chase', game.holder);

    // where to stand, what to look at
    const now = game.now(ball);
    let eye: Vec;
    let at: Vec;
    let lens: number;
    if (this.shot === 'chase') {
      const p = this.hero!;
      const place = game.now(p);
      const course = unit(vec(p.v.x, p.v.y * 0.5, p.v.z), vec(Math.sin(p.heading), 0, -Math.cos(p.heading)));
      copy(this.way, this.fresh ? course : unit(add(this.way, sub(course, this.way), 1 - Math.exp(-dt / 0.4)), course));
      eye = add(add(place, this.way, -4.4), vec(0, 1.35, 0));
      at = add(add(place, this.way, 3), vec(0, 0.3, 0));
      lens = 58;
    } else if (this.shot === 'kite') {
      const s = Math.sign(now.z) || 1;
      eye = vec(6.4 * this.side, KITE.y + 3.4, s * (KITE.z + 5.5));
      at = now;
      lens = 46;
    } else if (this.shot === 'ball') {
      const s = Math.sign(ball.v.z) || 1;
      const way = unit(ball.v, vec(0, 0, s));
      const right = unit(vec(-way.z, 0, way.x), vec(1, 0, 0));
      if (this.slow < 0) {
        eye = add(add(add(now, way, -3.4), right, 1.25 * this.side), vec(0, 0.55, 0));
        at = add(now, way, 4);
      } else (eye = { ...this.eye }), (at = this.hero && phase === 'play' ? add(game.now(this.hero), vec(0, 0.3, 0)) : now);
      lens = 52;
    } else if (this.shot === 'cheer') {
      const p = this.hero!;
      const place = game.now(p);
      this.turn += dt * 0.42 * this.side;
      const b = p.heading + this.turn;
      eye = add(place, vec(3.1 * Math.sin(b), 0.75, -3.1 * Math.cos(b)));
      at = add(place, vec(0, 0.42, 0));
      lens = 46;
    } else {
      const calm = phase !== 'play' && phase !== 'kickoff';
      eye = vec(40.5 * this.side, 12.5, clamp(now.z * 0.6, -38, 38));
      at = calm ? vec(0, 11, 0) : add(scale(now, 0.94), vec(0, 12 * 0.06, 0));
      lens = calm ? 62 : clamp((2 * Math.atan(7.6 / Math.max(8, len(sub(at, eye)))) * 180) / Math.PI, 17, 58);
    }
    if (this.fresh) {
      if (this.shot === 'cheer') this.turn = -0.4 * this.side;
      copy(this.eye, eye);
      copy(this.aim, at);
      this.lens = lens;
      this.fresh = false;
    }
    const [le, la] = LAG[this.shot];
    const k = (lag: number) => (lag ? 1 - Math.exp((-dt * Math.max(this.pace, 0.4)) / lag) : 1);
    const [ke, ka] = [k(le), k(la)];
    copy(this.eye, add(this.eye, sub(eye, this.eye), ke));
    copy(this.aim, add(this.aim, sub(at, this.aim), ka));
    this.lens = mix(this.lens, lens, 1 - Math.exp(-dt / 0.8));
    // not into the stands or the kites
    for (let i = 0; i < 3; i++) {
      const w = toWorld(this.eye);
      const h = hall(w.x, w.y, w.z);
      if (h && h.gap < 0.9) copy(this.eye, add(this.eye, intoPitch(vec(h.nx, h.ny, h.nz)), 0.9 - h.gap));
    }
    const w = toWorld(this.eye);
    const d = sub(this.aim, this.eye);
    Object.assign(this.view, { ...w, heading: Math.atan2(d.x, -d.z) + ARENA.turn, pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)), fov: this.lens });
  }
}
