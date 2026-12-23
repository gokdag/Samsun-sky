import type { FlightEnv, FlightInput, FlightState } from '../flight/Flight.ts';
import { wrap } from '../flight/Flight.ts';

export interface Waypoint {
  x: number;
  y: number;
  z: number;
}

/** Smooth path through waypoints (centripetal Catmull-Rom), sampled every few metres of arc length. */
export class Route {
  readonly points: Waypoint[] = [];
  readonly step: number;
  readonly length: number;

  constructor(way: Waypoint[], step = 10, readonly closed = false) {
    this.step = step;
    const n = way.length;
    const at = (i: number): Waypoint => {
      if (closed) return way[((i % n) + n) % n];
      if (i < 0) return { x: 2 * way[0].x - way[1].x, y: 2 * way[0].y - way[1].y, z: 2 * way[0].z - way[1].z };
      if (i >= n) return { x: 2 * way[n - 1].x - way[n - 2].x, y: 2 * way[n - 1].y - way[n - 2].y, z: 2 * way[n - 1].z - way[n - 2].z };
      return way[i];
    };
    const d = (a: Waypoint, b: Waypoint) => Math.max(1e-3, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
    const lerp = (a: Waypoint, b: Waypoint, t: number): Waypoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
    let last: Waypoint = { ...way[0] };
    let left = step;
    this.points.push({ ...last });
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const t1 = Math.sqrt(d(p0, p1));
      const t2 = t1 + Math.sqrt(d(p1, p2));
      const t3 = t2 + Math.sqrt(d(p2, p3));
      const m = Math.max(4, Math.ceil(d(p1, p2) / (step * 0.5)));
      for (let k = 1; k <= m; k++) {
        const t = t1 + ((t2 - t1) * k) / m;
        const a1 = lerp(p0, p1, t / t1);
        const a2 = lerp(p1, p2, (t - t1) / (t2 - t1));
        const a3 = lerp(p2, p3, (t - t2) / (t3 - t2));
        const b1 = lerp(a1, a2, t / t2);
        const b2 = lerp(a2, a3, (t - t1) / (t3 - t1));
        const c = lerp(b1, b2, (t - t1) / (t2 - t1));
        let s = d(last, c);
        while (s >= left) {
          last = lerp(last, c, left / s);
          this.points.push(last);
          s -= left;
          left = step;
        }
        left -= s;
        last = c;
      }
    }
    this.length = (this.points.length - 1) * step;
  }

  /** Point at a distance along the route; runs straight on past the end. */
  at(s: number): Waypoint {
    const p = this.points;
    const n = p.length;
    let i = s / this.step;
    if (this.closed) i = ((i % (n - 1)) + (n - 1)) % (n - 1);
    if (i <= 0) i = 0;
    const k = Math.min(n - 2, Math.floor(i));
    const f = i - k;
    const a = p[k];
    const b = p[k + 1];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
  }

  heading(s: number): number {
    const a = this.at(s);
    const b = this.at(s + this.step);
    return Math.atan2(b.x - a.x, -(b.z - a.z));
  }
}

/** Flies the real flight model along a route, the way a rider would: by looking where it goes next. */
export class Autopilot {
  s = 0;
  private height: number | null = null;
  /** With `follow` the route's own heights are ignored and the ground is followed at a set distance. */
  constructor(readonly route: Route, public lead = 2.4, private readonly follow: { env: FlightEnv; agl: number } | null = null) {}

  get done(): boolean {
    return !this.route.closed && this.s >= this.route.length - this.route.step;
  }

  input(f: FlightState, dt = 1 / 60): FlightInput {
    // advance the nearest point monotonically
    const near = (s: number) => {
      const p = this.route.at(s);
      return (p.x - f.x) ** 2 + (p.z - f.z) ** 2;
    };
    let best = near(this.s);
    for (let i = 0; i < 60; i++) {
      const d = near(this.s + this.route.step);
      if (d > best) break;
      best = d;
      this.s += this.route.step;
    }
    const v = Math.hypot(f.vx, f.vy, f.vz);
    const l = Math.max(35, v * this.lead);
    const t = this.route.at(this.s + l);
    const dx = t.x - f.x;
    const dz = t.z - f.z;
    let y = t.y;
    let run = Math.max(20, Math.hypot(dx, dz));
    if (this.follow) {
      // the highest ground of the next seconds counts most, so the path rises before a ridge and not on it
      let top = 0;
      let sum = 0;
      for (let i = 0; i < 9; i++) {
        const p = this.route.at(this.s + v * i * 0.85);
        const g = this.follow.env.ground(p.x, p.z);
        top = Math.max(top, g);
        sum += g / 9;
      }
      const want = top * 0.65 + sum * 0.35 + this.follow.agl;
      this.height = this.height === null ? want : this.height + (want - this.height) * (1 - Math.exp(-dt / 1.6));
      y = this.height;
      run = Math.max(60, v * 3.2);
    }
    return { steer: 0, climb: 0, throttle: 0, boost: false, brake: false, aim: { heading: wrap(Math.atan2(dx, -dz)), pitch: Math.atan2(y - f.y, run) } };
  }
}
