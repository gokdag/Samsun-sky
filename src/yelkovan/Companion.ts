import { Vector3 } from 'three';
import type { Engine } from '../engine.ts';
import type { FlightState } from '../flight/Flight.ts';
import { rotate } from '../flight/Rig.ts';
import { Figure } from './Figure.ts';
import { SPAN } from './model.ts';
import type { Shapes } from './model.worker.ts';
import { Threads } from './Threads.ts';
import type { Pose, Yelkovan } from './Yelkovan.ts';

const RAD = Math.PI / 180;
const REST: Pose = { flap: 0, beat: 0, sweep: 0, lookYaw: 0, lookPitch: 0, turn: 0, bow: 0, open: 0 };

/** Brings Yelkovan into the picture. The shapes are made on demand, away from the main thread. */
export class Companion {
  figure: Figure | null = null;
  threads: Threads | null = null;
  private making: Promise<void> | null = null;
  private readonly tips: [Vector3, Vector3] = [new Vector3(), new Vector3()];

  constructor(private readonly engine: Engine) {}

  /** Build the shapes and shaders ahead of time. Safe to call more than once. */
  prepare(): Promise<void> {
    return (this.making ??= this.make());
  }

  private async make(): Promise<void> {
    const w = new Worker(new URL('./model.worker.ts', import.meta.url), { type: 'module' });
    const shapes = await new Promise<Shapes>((ok, no) => {
      w.onmessage = (e: MessageEvent<Shapes>) => ok(e.data);
      w.onerror = (e) => no(new Error(e.message));
    });
    w.terminate();
    const e = this.engine;
    e.broom.openHands(shapes.hands);
    const figure = new Figure(e.shared, shapes);
    const threads = new Threads(e.shared);
    e.scene.add(figure.group, threads.plain);
    e.overlay.add(threads.over);
    figure.group.visible = true;
    await e.warm([...figure.group.children, threads.plain], [threads.over]);
    figure.group.visible = false;
    this.figure = figure;
    this.threads = threads;
  }

  /** Draw Yelkovan where the flight has brought them. */
  update(dt: number, y: Yelkovan): void {
    this.draw(dt, y.here ? y.at : null, y.pose, y.vapour);
  }

  private draw(dt: number, s: FlightState | null, pose: Pose, vapour: number): void {
    const { figure, threads, engine: e } = this;
    if (!figure || !threads) return;
    figure.group.visible = !!s;
    if (s) {
      figure.update(dt, s, pose, e.position, e.atmosphere.sunDir);
      const reach = SPAN * (1 - 0.35 * pose.sweep);
      for (const side of [0, 1]) {
        const o = rotate(s.heading, s.pitch, s.bank, (side ? 1 : -1) * reach, 0.62, 0.15 + pose.sweep);
        this.tips[side].set(s.x + o[0], s.y + o[1], s.z + o[2]);
      }
    }
    threads.update(dt, s && vapour > 0.01 ? this.tips : null, vapour, e.position, e.clouds.enabled && e.clouds.settings.coverage > 0.01, e.depth);
  }

  /** For still pictures: stand beside the camera. */
  show(v: { right: number; up: number; ahead: number; heading: number; yaw?: number; pitch?: number; bank?: number; pose?: Partial<Pose>; t?: number } | null): void {
    if (!this.figure) return;
    this.figure.group.visible = !!v;
    if (!v) return;
    const { position: p } = this.engine;
    const h = v.heading * RAD;
    const [x, z] = [p.x + Math.cos(h) * v.right + Math.sin(h) * v.ahead, p.z + Math.sin(h) * v.right - Math.cos(h) * v.ahead];
    const s: FlightState = { x, y: p.y + v.up, z, vx: 60, vy: 0, vz: 0, heading: h + (v.yaw ?? 0) * RAD, pitch: (v.pitch ?? 0) * RAD, bank: (v.bank ?? 0) * RAD, bankRate: 0, pitchRate: 0, yawRate: 0, target: 60 };
    this.figure.update(1 / 60, s, { ...REST, ...v.pose }, p, this.engine.atmosphere.sunDir);
  }
}
