import { Stadium, type Ear } from '../audio/Stadium.ts';
import type { Wind } from '../audio/Wind.ts';
import { Arena, BEACON } from '../cevgan/Arena.ts';
import { Director } from '../cevgan/Director.ts';
import { Escort } from '../cevgan/Escort.ts';
import { Game, type Happening } from '../cevgan/Game.ts';
import { ARENA, intoPitch, toPitch } from '../cevgan/pitch.ts';
import { TEAMS, type Vec } from '../cevgan/rules.ts';
import { dist } from '../cevgan/vec.ts';
import type { Engine } from '../engine.ts';
import { wrap, type FlightState } from '../flight/Flight.ts';
import type { Hud } from '../ui/Hud.ts';
import type { Settings } from './settings.ts';
import { t } from './strings.ts';

/** Metres to the stadium at which the players are fetched, and at which score and keys are shown. */
const FETCH = 7000;
const NEAR = 420;

export interface MatchHost {
  engine: Engine;
  hud: Hud;
  wind: Wind;
  settings: Settings;
}

/** The match in the stadium as the rider meets it: when it is fetched, flying along, the match camera, sound and score. */
export class Matchday {
  readonly arena: Arena;
  readonly escort = new Escort();
  readonly director = new Director();
  readonly sound: Stadium;
  /** The match camera is on. */
  watching = false;
  private readonly thumbs = matchMedia('(pointer: coarse)').matches;
  private failed = false;
  private seen = 0;
  private far = Infinity;

  constructor(private readonly host: MatchHost, base: string) {
    this.arena = new Arena(host.engine, base);
    this.arena.driven = true;
    this.arena.game = new Game(1 + ((Math.random() * 1e6) | 0));
    this.arena.game.join();
    this.sound = new Stadium(host.wind);
    this.arena.onHappening.push((h) => this.hear(h));
  }

  private gap(x: number, z: number): number {
    return Math.hypot(x - ARENA.x, z - ARENA.z);
  }

  /** Close enough to see the score and to use the keys of the match. */
  get near(): boolean {
    return this.arena.ready && this.far < NEAR;
  }

  /** For the loading screen: whether everything that will be seen at a place is there. */
  settled(x: number, z: number): boolean {
    if (!this.host.settings.match || this.failed || this.arena.ready || this.gap(x, z) > 1500) return true;
    this.prepare();
    return false;
  }

  private prepare(): void {
    this.arena.prepare().catch((e: unknown) => {
      if (!this.failed) console.error('The match could not be prepared', e);
      this.failed = true;
    });
  }

  private hear(h: Happening): void {
    if (this.watching) this.director.hear(h, this.arena.game);
    const { p, heading } = this.ear();
    const [x, y, z] = [h.at.x - p.x, h.at.y - p.y, h.at.z - p.z];
    this.sound.tell(h.kind, h.stroke, h.force, Math.hypot(x, y, z), Math.sin(wrap(Math.atan2(x, -z) - heading)), this.arena.pace);
  }

  /** The rider's ears, or those of the camera, in the frame of the pitch. */
  private ear(): { p: Vec; heading: number } {
    const e = this.host.engine;
    return { p: toPitch(e.position), heading: this.seen - ARENA.turn };
  }

  // --- what the rider can do ---------------------------------------------------------------------------------------

  /** Fly beside the player the rider looks at; again: beside another one, or on alone. */
  accompany(o: FlightState, heading: number, pitch: number): void {
    if (!this.near) return;
    const { escort, arena } = this;
    const was = escort.player;
    this.leave();
    const p = escort.pick(arena.game, o, heading, pitch, was ? 60 : 260, was);
    if (!p) return;
    // from one to the next only when the rider clearly looks at them
    if (was && !escort.looksAt(p, o, heading, pitch)) {
      this.release();
      return;
    }
    escort.begin(p, o, heading, pitch);
    this.host.hud.toast(t(this.thumbs ? 'besideTouch' : 'besideOn').replace('{name}', p.who.name), 5);
  }

  /** On alone. True if the rider was in company. */
  release(): boolean {
    const was = !!this.escort.player;
    this.escort.end();
    if (was) this.host.hud.toast(t('besideOff'), 2.4);
    return was;
  }

  watch(): void {
    if (this.watching) this.leave();
    else if (this.near) {
      this.director.reset();
      this.watching = true;
      this.host.hud.toast(t(this.thumbs ? 'watchTouch' : 'watchOn'), 4);
    }
  }

  /** Back from the match camera to the broom. True if it was on. */
  leave(): boolean {
    const was = this.watching;
    this.watching = false;
    this.arena.pace = 1;
    if (was) this.host.engine.clouds.reset();
    return was;
  }

  /** A jump to another place. */
  interrupt(): void {
    this.leave();
    this.escort.end();
  }

  // --- every picture --------------------------------------------------------------------------------------------------

  /** Before the rider moves: the match goes on. o: the rider. */
  play(dt: number, o: FlightState, inside: boolean): void {
    const { arena, host } = this;
    this.far = this.gap(o.x, o.z);
    arena.hidden = !host.settings.match;
    if (arena.hidden) {
      if (this.watching || this.escort.player) this.interrupt();
      return;
    }
    if (!arena.ready) {
      if (this.failed) return;
      if (this.far < FETCH) this.prepare();
      else if (this.far < BEACON && (host.engine.shared.uNight.value as number) > 0.1) arena.beacon().catch(() => (this.failed = true));
      return;
    }
    if (this.escort.player && this.far > NEAR) this.escort.end();
    const g = arena.game;
    g.guest = inside || this.escort.player ? { p: toPitch(o), v: intoPitch({ x: o.vx, y: o.vy, z: o.vz }), beside: this.escort.player } : null;
    arena.pace = this.watching ? this.director.pace : 1;
    if (dt > 0) arena.run(dt);
  }

  /** The view of the match camera, if it is on. */
  shot(dt: number): Director['view'] | null {
    if (!this.watching) return null;
    const { cuts } = this.director;
    if (dt > 0) this.director.update(dt, this.arena.game);
    if (cuts !== this.director.cuts) this.host.engine.clouds.reset();
    return this.director.view;
  }

  /** After the eye of this picture is known. heading: where it looks. */
  listen(dt: number, heading: number): void {
    this.seen = heading;
    const { arena, sound } = this;
    const { p, heading: own } = this.ear();
    const far = Math.hypot(p.x, p.y, p.z);
    if (!arena.ready || arena.hidden || far > 1500) {
      sound.update(dt, null);
      return;
    }
    const g = arena.game;
    const side = (q: Vec) => Math.sin(wrap(Math.atan2(q.x - p.x, -(q.z - p.z)) - own));
    const drums = { x: -12, y: 12, z: -74 };
    const ear: Ear = {
      far, inside: Math.abs(p.x) < 80 && Math.abs(p.z) < 98 && p.y < 28 && p.y > -2, heat: g.heat, pace: arena.pace, play: g.phase !== 'goal' && g.phase !== 'kickoff',
      brooms: g.players.map((q) => ({ d: dist(q.p, p), side: side(q.p), v: q.speed })).sort((a, b) => a.d - b.d).slice(0, 3),
      ball: { d: dist(g.ball.p, p), side: side(g.ball.p), v: Math.hypot(g.ball.v.x, g.ball.v.y, g.ball.v.z) },
      drums: { d: dist(drums, p), side: side(drums) },
    };
    sound.update(dt, ear);
  }

  /** What the instruments show. */
  get card(): { score: [number, number]; minutes: string; half: number; mate: string | null; watching: boolean } | null {
    if (!this.near || this.arena.hidden) return null;
    const g = this.arena.game;
    const s = Math.floor(g.clock);
    const p = this.escort.player;
    return { score: [g.score[0], g.score[1]], minutes: `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, half: g.half + 1, mate: p && `${p.who.name} ${p.who.number}, ${TEAMS[p.team].name}`, watching: this.watching };
  }
}
