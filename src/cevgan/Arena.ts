import { Frustum, Group, Matrix4, Vector3, type Vector4 } from 'three';
import type { Engine } from '../engine.ts';
import { Athletes, loadPictures, picture, type Stage } from './Athletes.ts';
import { readSpectators, type Figures } from './figures.ts';
import { Board } from './Board.ts';
import { Crowd } from './Crowd.ts';
import { Effects } from './Effects.ts';
import { Floodlights } from './Floodlights.ts';
import { Game, type Happening } from './Game.ts';
import { Kites } from './Kites.ts';
import { ARENA, EDGE, horizon, toPitch, toWorld } from './pitch.ts';
import type { Bowl } from './stands.ts';

/** Metres within which players, crowd and boards are drawn, and within which the lamps show at night. */
const SEEN = 1200;
export const BEACON = 45000;

/** A moment of the match for a picture (tools/shot.mjs). near: number of a player, -1 for the ball. */
export interface Scene {
  seed?: number;
  time?: number;
  flood?: number;
  near?: number;
  from?: [number, number, number];
  at?: [number, number, number];
}

/** The match in the stadium: players, ball, kites, crowd, lights. An invented sport, see rules.ts. */
export class Arena {
  /** The pitch relative to the camera. */
  readonly root = new Group();
  /** All of it but the lamps, which are seen from much farther away. */
  private readonly inner = new Group();
  private readonly casters = new Group();
  game = new Game(1);
  athletes: Athletes | null = null;
  private kites: Kites | null = null;
  private crowd: Crowd | null = null;
  private board: Board | null = null;
  private lights: Floodlights | null = null;
  private effects: Effects | null = null;
  /** Told of everything that happens in the match. */
  readonly onHappening: ((h: Happening) => void)[] = [];
  /** How far the floodlights are switched on, 0..1, and whether they should be; null: by the daylight. */
  flood = 0;
  floods: boolean | null = null;
  private wanted = false;
  /** Stands still for pictures. */
  frozen = false;
  /** Somebody else calls run() and decides how fast the match goes. */
  driven = false;
  pace = 1;
  /** Everything is loaded and can be shown without a stutter. */
  ready = false;
  private loading: Promise<void> | null = null;
  private lighting: Promise<Bowl> | null = null;
  private shown = '';
  private readonly stage: Stage;
  private readonly frustum = new Frustum();
  private readonly m = new Matrix4();
  private readonly way = new Vector3();
  private bowl: Bowl | null = null;

  constructor(private readonly engine: Engine, private readonly base: string) {
    const e = engine;
    this.stage = { noShadow: { value: null }, renderer: e.renderer, shared: e.shared, vp: e.objects.vp, reversed: e.reversed, samples: e.quality.samples, anisotropy: e.quality.anisotropy, crowd: e.quality.crowd };
    this.root.visible = this.casters.visible = false;
    this.root.add(this.inner);
    e.scene.add(this.root);
    e.objects.add(this.casters);
    e.onAdvance.push((dt) => this.advance(dt));
  }

  /** Fetch and build everything; the flight goes on meanwhile. */
  prepare(): Promise<void> {
    return (this.loading ??= this.load());
  }

  /** Only the lamps, to be seen from far away. */
  beacon(): Promise<Bowl> {
    return (this.lighting ??= this.light());
  }

  private async light(): Promise<Bowl> {
    const bowl = await fetch(`${this.base}match/bowl.json`).then((r) => r.json() as Promise<Bowl>);
    const lights = new Floodlights(this.stage, bowl);
    this.root.add(lights.group);
    lights.over.visible = false;
    this.engine.overlay.add(lights.over);
    await this.engine.warm([lights.group], [lights.over]);
    this.lights = lights;
    return (this.bowl = bowl);
  }

  private async load(): Promise<void> {
    const worker = new Worker(new URL('./figures.worker.ts', import.meta.url), { type: 'module' });
    const figures = await new Promise<Figures>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<Figures | { error: string }>) => ('error' in e.data ? reject(new Error(e.data.error)) : resolve(e.data));
      worker.onerror = (e) => reject(new Error(e.message));
      worker.postMessage(new URL(`${this.base}match/figures.bin`, location.href).href);
    });
    worker.terminate();
    const [pictures, bowl, spectators, faces] = await Promise.all([
      loadPictures(this.base, figures.people, this.stage.anisotropy),
      this.beacon(),
      fetch(`${this.base}match/crowd.bin`).then(async (r) => readSpectators(await new Response(r.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())),
      picture(`${this.base}match/crowd.webp`, 4),
    ]);
    this.athletes = new Athletes(this.stage, figures, pictures, this.game);
    this.kites = new Kites(this.stage);
    this.crowd = new Crowd(this.stage, bowl, spectators, faces);
    this.board = new Board(this.stage, bowl);
    this.effects = new Effects(this.stage);
    this.inner.add(this.athletes.group, this.kites.group, this.crowd.group, this.board.group, this.effects.group);
    this.casters.add(this.athletes.casters, this.kites.casters);
    await this.engine.upload(this.inner.children, this.casters.children);
    this.crowd.settle(this.game);
    this.ready = true;
  }

  /** One step of the match, in seconds of the audience. */
  run(dt: number): void {
    if (!this.frozen) this.play(dt * this.pace, this.game);
  }

  /** Switches of its parts, to see what each costs. */
  parts(): Record<string, [() => void, () => void]> {
    const part = (k: 'athletes' | 'kites' | 'crowd' | 'board' | 'effects'): [() => void, () => void] => [() => (this[k]!.group.visible = false), () => (this[k]!.group.visible = true)];
    return { athletes: part('athletes'), kites: part('kites'), crowd: part('crowd'), board: part('board'), effects: part('effects') };
  }

  /** Whether the stands and the roof cover every hill in the picture. p: camera in the frame of the pitch. */
  private closed(p: { x: number; y: number; z: number }): boolean {
    const { roof, wall } = this.bowl!;
    const n = roof.length / 2 - 1;
    const cam = this.engine.camera;
    const d = cam.getWorldDirection(this.way);
    const heading = Math.atan2(d.x, -d.z) - ARENA.turn;
    // half the picture, corner to corner, and all round when it looks steeply up or down
    const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * Math.hypot(1, cam.aspect));
    const wide = Math.abs(d.y) + Math.sin(Math.min(half, 1.5)) > 0.96 ? Math.PI : Math.min(Math.PI, half / Math.sqrt(1 - d.y * d.y));
    if (p.y > EDGE - 3 || p.y < 0.2) return false;
    for (let i = 0; i < n; i += 2) {
      // inside the walls at all?
      if ((wall[i * 2 + 2] - wall[i * 2]) * (p.z - wall[i * 2 + 1]) - (wall[i * 2 + 3] - wall[i * 2 + 1]) * (p.x - wall[i * 2]) < 0) return false;
      const [x, z] = [roof[i * 2] - p.x, roof[i * 2 + 1] - p.z];
      const b = Math.atan2(x, -z);
      const off = Math.abs(((b - heading + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      if (off > wide + 0.12) continue;
      if (EDGE - p.y < horizon(b + ARENA.turn) * Math.hypot(x, z)) return false;
    }
    return true;
  }

  /** Before the shadows are drawn. */
  hidden = false;
  private advance(dt: number): void {
    const e = this.engine;
    const p = e.position;
    const u = e.shared.uArena.value as Vector4;
    const [x, y, z] = [ARENA.x - p.x, ARENA.y - p.y, ARENA.z - p.z];
    // the lamps go on when the daylight on the ground has fallen to a tenth, and off again a little later in the morning
    const day = e.brightness;
    this.wanted = this.floods ?? (this.wanted ? day < 2.1 : day < 1.5);
    if (!this.frozen) this.flood = Math.min(1, Math.max(0, this.flood + (this.wanted ? dt / 6 : -dt / 2.5)));
    u.set(x, z, y, this.hidden ? 0 : this.flood);
    const far = Math.hypot(x, z);
    const on = this.ready && !this.hidden && far < SEEN;
    const dark = e.shared.uNight.value as number;
    this.inner.visible = this.casters.visible = on;
    this.root.visible = on || (!!this.lights && !this.hidden && far < BEACON && this.flood * dark > 0.01);
    if (this.lights) this.lights.over.visible = this.root.visible && this.flood > 0;
    e.enclosed = on && far < 110 && this.closed(toPitch(p));
    if (!this.root.visible) return;
    this.root.position.set(x, y, z);
    this.root.rotation.y = -ARENA.turn;
    this.casters.position.copy(this.root.position);
    this.casters.rotation.copy(this.root.rotation);
    if (this.lights) {
      // light hangs in haze and in falling rain
      const { haze, rain, low, base, top } = e.air.here;
      const above = Math.min(1, Math.max(0, (p.y - base) / Math.max(1, top - base))) * Math.min(1, low * 1.3);
      const { over } = this.lights;
      over.position.copy(this.root.position);
      over.rotation.copy(this.root.rotation);
      this.lights.update(this.flood, dark, e.post.exposure, Math.max(0, haze / 0.036 - 1) * 0.12 + rain * 0.3, Math.exp((-(haze + rain * 0.08) * far) / 1000) * (1 - above), e.depth);
    }
    if (!on) return;
    if (!this.driven) this.run(dt);
    const own = this.frozen ? 0 : dt * this.pace;
    this.root.updateMatrixWorld(true);
    const cam = e.camera;
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m, cam.coordinateSystem, (cam as unknown as { reversedDepth: boolean }).reversedDepth);
    const sharp = e.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    this.athletes!.update(own, this.game, this.root.matrixWorld, this.frustum, e.atmosphere.sunDir, this.flood, sharp);
    // short sleeves above twenty degrees or so, by the live weather or else by the season
    const season = 15.5 - 9 * Math.cos(((e.date.getUTCMonth() + e.date.getUTCDate() / 31 - 1.2) / 12) * 2 * Math.PI);
    this.crowd!.warm.value = Math.min(0.85, Math.max(0, (Math.min(e.air.here.temp, season + 7) - 13) / 13));
    this.crowd!.update(own, this.game, this.root.matrixWorld, this.frustum, sharp, this.flood, e.post.exposure);
    this.kites!.update(own, this.game, Math.hypot(e.air.here.windE, e.air.here.windN), 1 / sharp);
    this.root.updateMatrixWorld(true);
    this.casters.updateMatrixWorld(true);
    this.athletes!.shade(sharp);
    this.board!.update(own, this.game, dark);
    this.effects!.update(own, this.game, e.post.exposure);
  }

  /** One step of the match, and the word spread. */
  private play(dt: number, game: Game): void {
    game.update(dt);
    for (const h of game.take()) {
      this.effects?.tell(h, game);
      if (h.kind === 'hit' && h.player) this.board?.struck(Math.hypot(game.ball.v.x, game.ball.v.y, game.ball.v.z), h.player.who.name);
      for (const f of this.onHappening) f(h);
    }
  }

  /** For pictures: a match after so many seconds, and where to look from. */
  pose(s: Scene): { x: number; y: number; z: number; heading: number; pitch: number } | null {
    const key = `${s.seed ?? 1}|${s.time ?? 0}`;
    this.flood = s.flood ?? this.flood;
    this.frozen = true;
    if (key !== this.shown && this.athletes) {
      this.shown = key;
      const g = new Game(s.seed ?? 1);
      const time = s.time ?? 0;
      // the last seconds also move cloth, hair, wakes and splinters
      const run = (from: number, to: number, each: () => void) => {
        for (let i = Math.round(from * 60); i < Math.round(to * 60); i++) {
          each();
        }
      };
      run(0, Math.max(0, time - 3), () => {
        g.update(1 / 60);
        g.take();
      });
      this.athletes.follow(g);
      this.effects!.reset();
      run(Math.max(0, time - 3), time, () => {
        this.play(1 / 60, g);
        this.athletes!.move(1 / 60, g);
        this.effects!.update(1 / 60, g, 1);
      });
      this.game = g;
      this.crowd!.settle(g);
    }
    if (s.near === undefined) return null;
    // from: right, up and back of the player; at: the point looked at, in the same frame, level with the horizon
    const p = s.near < 0 ? { p: this.game.ball.p, heading: 0 } : this.game.players[s.near];
    const [a, b, c] = s.from ?? [1.4, 0.7, -2.2];
    const [u, v, w] = s.at ?? [0, 0.35, -0.2];
    const h = p.heading;
    const spot = (r: number, up: number, back: number) => toWorld({ x: p.p.x + r * Math.cos(h) - back * Math.sin(h), y: p.p.y + up, z: p.p.z + r * Math.sin(h) + back * Math.cos(h) });
    const from = spot(a, b, c);
    const at = spot(u, v, w);
    const [dx, dy, dz] = [at.x - from.x, at.y - from.y, at.z - from.z];
    return { ...from, heading: (Math.atan2(dx, -dz) * 180) / Math.PI, pitch: (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI };
  }
}
