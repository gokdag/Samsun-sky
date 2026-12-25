import { Vector4 } from 'three';
import type { Engine } from '../engine.ts';
import { lonLatToWorld } from '../core/geo.ts';
import { Flight, STEP } from '../flight/Flight.ts';
import type { WorldEnv } from '../flight/WorldEnv.ts';
import { Rig } from '../flight/Rig.ts';
import { applyView } from '../flight/view.ts';
import { Accumulator } from '../gfx/Accumulator.ts';
import { Autopilot, Route } from './Autopilot.ts';
import { airPose, DISSOLVE, gazeAt, NEUTRAL, SHOTS, type Shot } from './film.ts';
import { drawTitles, loadTitleFonts } from './Titles.ts';

const RAD = Math.PI / 180;

/** Plays the short film with the running engine: live in the app, or picture by picture for tools/film.mjs. */
export class Director {
  index = -1;
  t = 0;
  speed = 0;
  ready = false;
  done = false;
  private flight: Flight;
  private readonly rig = new Rig();
  private auto: Autopilot | null = null;
  private acc: Accumulator | null = null;
  private readonly v = new Vector4();
  private ticket = 0;

  constructor(private readonly engine: Engine, private readonly env: WorldEnv) {
    this.flight = new Flight(env);
  }

  get shot(): Shot {
    return SHOTS[this.index];
  }

  /** Go to a moment of the current shot. Rides are flown again from their start, so they always look the same. */
  seek(t: number): void {
    const { ride } = this.shot;
    this.t = 0;
    if (ride) {
      const pre = ride.pre ?? 3;
      const route = new Route(ride.way.map(([lon, lat]) => ({ ...lonLatToWorld(lon, lat), y: 0 })), 10);
      this.auto = new Autopilot(route, ride.lead ?? 2, { env: this.env, agl: ride.agl });
      const a = route.at(0);
      this.flight = new Flight(this.env);
      Object.assign(this.rig.settings, { fov: ride.fov ?? 62, tilt: ride.tilt ?? 0.7, sway: ride.sway ?? 0.8 });
      this.rig.reset();
      this.flight.place(a.x, this.env.ground(a.x, a.z) + ride.agl, a.z, route.heading(0), ride.speed);
      this.t = -pre;
      this.place(0);
      while (this.t < t - 1e-6) this.place(Math.min(STEP, t - this.t));
    } else {
      this.t = t;
      this.place(0);
    }
  }

  /** Advance by dt and put the camera there. */
  place(dt: number): void {
    this.t += dt;
    const e = this.engine;
    const { ride, air } = this.shot;
    if (ride && this.auto) {
      if (dt > 0) this.flight.update(dt, this.auto.input(this.flight.state, dt));
      const g = ride.gaze ? gazeAt(ride.gaze, this.t) : { yaw: 0, pitch: 0 };
      const s = this.flight.sample();
      this.speed = this.flight.info.speed;
      applyView(e, this.rig.update(Math.max(dt, 1e-5), s, null, { yaw: g.yaw * RAD, pitch: g.pitch * RAD }), true);
    } else if (air) {
      const p = airPose(air, this.t);
      const q = airPose(air, this.t + 0.05);
      this.speed = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) / 0.05;
      e.position.set(p.x, p.y, p.z);
      e.look(p.heading, p.pitch, p.roll);
      e.camera.fov = p.fov;
      e.camera.updateProjectionMatrix();
      e.broom.group.visible = false;
    }
  }

  private grade(s: Shot | null): void {
    const g = { ...NEUTRAL, ...s?.grade };
    this.engine.exposureBias = g.exposureBias;
    Object.assign(this.engine.post, { contrast: g.contrast, saturation: g.saturation, warmth: g.warmth, vignette: g.vignette, bloom: g.bloom, fade: 0 });
  }

  private async settle(limit = 20000): Promise<void> {
    const e = this.engine;
    const from = performance.now();
    for (let calm = 0; calm < 3 && performance.now() - from < limit; ) {
      e.expose(0);
      calm = e.store.idle && e.buildings.idle && e.structures.idle && e.monuments.idle ? calm + 1 : 0;
      await new Promise((r) => setTimeout(r, calm ? 0 : 6));
    }
  }

  /** Load everything a shot needs and stand at its first picture. With `whole` its entire path is visited first. */
  async load(i: number, whole = false): Promise<void> {
    const mine = ++this.ticket;
    const e = this.engine;
    this.index = i;
    this.ready = false;
    const s = this.shot;
    await loadTitleFonts();
    e.date = new Date(s.utc);
    e.clouds.enabled = true;
    e.air.fair = s.clouds;
    this.grade(s);
    // rides follow the ground, so the ground has to be there before the path is final
    this.seek(0);
    await this.settle();
    for (const k of whole ? [0.3, 0.6, 1, 0] : [0]) {
      this.seek(k * (s.seconds + DISSOLVE));
      await this.settle();
      if (mine !== this.ticket) return;
    }
    e.shadow.invalidate();
    e.clouds.reset();
    const sync = e.syncAdaptation;
    e.syncAdaptation = true;
    e.adaptation = 1;
    for (let k = 0; k < 24; k++) e.render(0.3);
    e.syncAdaptation = sync;
    e.time = s.sky;
    e.clouds.reset();
    for (let k = 0; k < 12; k++) e.expose(0);
    this.ready = true;
  }

  /** One finished picture made of several moments while the shutter is open (half of the frame time). */
  async picture(n: number, fps: number, moments: number): Promise<void> {
    const e = this.engine;
    const cam = e.camera;
    if (!this.acc) {
      this.acc = new Accumulator(e.renderer, e.width, e.height);
      e.post.smooth = false;
      e.syncAdaptation = true;
    }
    if (!e.store.idle || !e.buildings.idle || !e.structures.idle || !e.monuments.idle) await this.settle();
    const open = 0.5 / fps / moments;
    this.acc.begin();
    let image = null;
    for (let k = 0; k < moments; k++) {
      const dt = k > 0 ? open : n === 0 ? 0 : 1 / fps - open * (moments - 1);
      this.place(dt);
      // every moment looks through a slightly shifted pixel grid, which smooths all edges
      const jx = (((k + 0.5) / moments) * 3) % 1;
      const jy = (k + 0.5) / moments;
      cam.setViewOffset(e.width, e.height, (jx - 0.5) * 1.1, (jy - 0.5) * 1.1, e.width, e.height);
      image = this.acc.add(e.expose(dt));
    }
    cam.clearViewOffset();
    e.develop(image!);
  }

  titles(c: CanvasRenderingContext2D, w: number, h: number): void {
    const e = this.engine;
    drawTitles(c, w, h, this.shot, this.t, (lon, lat, alt) => {
      const p = lonLatToWorld(lon, lat);
      const [dx, dz] = [p.x - e.position.x, p.z - e.position.z];
      const drop = (dx * dx + dz * dz) * (e.terrain.uniforms.uCurv.value as number);
      this.v.set(dx, alt - e.position.y - drop, dz, 1).applyMatrix4(e.camera.matrixWorldInverse).applyMatrix4(e.camera.projectionMatrix);
      if (this.v.w <= 0 || Math.abs(this.v.x) > this.v.w || Math.abs(this.v.y) > this.v.w) return null;
      return { x: (this.v.x / this.v.w / 2 + 0.5) * w, y: (0.5 - this.v.y / this.v.w / 2) * h };
    });
  }

  /** Leave the engine as the app expects it. */
  release(): void {
    this.ticket++;
    this.index = -1;
    this.grade(null);
    this.engine.post.smooth = true;
    this.engine.syncAdaptation = false;
    this.acc?.dispose();
    this.acc = null;
  }
}
