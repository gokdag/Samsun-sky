import { wrap, type FlightState } from '../flight/Flight.ts';
import type { Game, Player } from './Game.ts';
import { hall } from './hall.ts';
import { intoPitch, outOfPitch, toPitch, toWorld, ARENA } from './pitch.ts';
import { add, clamp, dot, ease, len, mix, scale, sub, vec } from './vec.ts';
import { KITE, SAIL, type Vec } from './rules.ts';

/** Where the visitor flies: metres from the player and above, and the angle off the player's nose. */
const FAR = 3.3;
const UP = 0.5;
const ANGLE = 1.85;
/** How firmly the place is held (1/s), and the hardest push, m/s². */
const OMEGA = 3.4;
const PUSH = 32;

/** Whether the way from one point to another leads through the sail of a kite, or closely past it. */
function blocked(a: Vec, b: Vec, plane: number): boolean {
  if ((a.z - plane) * (b.z - plane) > 0) return false;
  const k = (plane - a.z) / (b.z - a.z || 1e-6);
  const [x, y] = [mix(a.x, b.x, k), mix(a.y, b.y, k) - KITE.y];
  return Math.abs(x) / (SAIL.w + 2.4) + Math.abs(y) / ((y > 0 ? SAIL.up : SAIL.down) + 2.4) < 1;
}

/** Flies the visitor's broom beside a player, and says where there is something to see. */
export class Escort {
  player: Player | null = null;
  /** Bearing from the player to the visitor, in the frame of the pitch. It turns slowly: when the player swerves, the visitor moves along sideways and keeps them in view. */
  private bearing = 0;
  private spin = 0;
  private readonly eyes = { heading: 0, pitch: 0, vh: 0, vp: 0 };

  /** The player the rider looks at, or else the closest one. o: rider, heading and pitch: of their eyes, in the world. */
  pick(game: Game, o: Vec, heading: number, pitch: number, reach = 75, not: Player | null = null): Player | null {
    const at = toPitch(o);
    const c = Math.cos(pitch);
    const look = intoPitch(vec(Math.sin(heading) * c, Math.sin(pitch), -Math.cos(heading) * c));
    let best: Player | null = null;
    let most = -Infinity;
    for (const p of game.players) {
      if (p === not) continue;
      const d = sub(p.p, at);
      const l = len(d);
      if (l > reach) continue;
      // twenty degrees off the middle weigh as much as forty metres
      const s = -Math.acos(clamp(dot(d, look) / Math.max(l, 0.1), -1, 1)) * 115 - l;
      if (s > most) (most = s), (best = p);
    }
    return best;
  }

  /** Whether the rider looks straight at a player: within about twelve degrees. */
  looksAt(p: Player, o: Vec, heading: number, pitch: number): boolean {
    const d = outOfPitch(sub(p.p, toPitch(o)));
    const c = Math.cos(pitch);
    return (d.x * Math.sin(heading) * c + d.y * Math.sin(pitch) - d.z * Math.cos(heading) * c) / Math.max(len(d), 0.1) > 0.978;
  }

  begin(player: Player, o: Vec, heading: number, pitch: number): void {
    this.player = player;
    const l = sub(toPitch(o), player.p);
    this.bearing = Math.atan2(l.x, -l.z);
    this.spin = 0;
    Object.assign(this.eyes, { heading, pitch, vh: 0, vp: 0 });
  }

  end(): void {
    this.player = null;
  }

  /** One step beside the player. The broom may turn and push as hard as theirs, which the free flight does not allow. */
  move(o: FlightState, game: Game, dt: number): FlightState {
    const p = this.player!;
    const place = game.now(p);
    const x = toPitch(o);
    const v = intoPitch(vec(o.vx, o.vy, o.vz));
    // on the side that is nearer, unless the stands leave no room there
    const flown = Math.hypot(p.v.x, p.v.z) > 3 ? Math.atan2(p.v.x, -p.v.z) : p.heading;
    const cost = (c: number) => Math.abs(wrap(c - this.bearing)) + 0.35 * Math.max(0, Math.abs(p.p.x + 5 * Math.sin(c)) - 33, Math.abs(p.p.z - 5 * Math.cos(c)) - 53);
    const [r, l] = [flown + ANGLE, flown - ANGLE];
    const goal = wrap((cost(r) < cost(l) ? r : l) - this.bearing);
    this.spin += (clamp(goal * 0.8, -0.75, 0.75) - this.spin) * (1 - Math.exp(-dt / 0.5));
    this.bearing = wrap(this.bearing + this.spin * dt);
    let to = vec(place.x + FAR * Math.sin(this.bearing), Math.max(2.2, place.y + UP), place.z - FAR * Math.cos(this.bearing));
    let lead: Vec = p.v;
    // round the kites, on the side that is nearer
    const plane = (Math.sign(x.z) || 1) * KITE.z;
    if (blocked(x, to, plane) || blocked(x, add(x, v, 0.6), plane)) {
      to = vec((Math.sign(x.x) || 1) * (SAIL.w + 3.4), mix(x.y, to.y, 0.5), Math.abs(x.x) > SAIL.w + 1.6 ? to.z : x.z);
      lead = vec(0, p.v.y * 0.3, 0);
    }
    const off = sub(to, x);
    // a critically damped spring to the place, with a limit on the speed of approach
    const pull = Math.min(OMEGA / 2, 20 / Math.max(len(off), 0.1));
    let a = scale(sub(add(lead, off, pull), v), 2 * OMEGA);
    const hard = len(a);
    if (hard > PUSH) a = scale(a, PUSH / hard);
    const w = add(v, a, dt);
    const q = add(x, w, dt);

    const flat = Math.hypot(w.x, w.z);
    const own = wrap(o.heading - ARENA.turn);
    const aim = p.heading + wrap(Math.atan2(w.x, -w.z) - p.heading) * ease(2, 7, flat);
    const rate = clamp(wrap(aim - own) * 6, -4.5, 4.5);
    const heading = own + rate * dt;
    const right = a.x * Math.cos(heading) + a.z * Math.sin(heading);
    const k = 1 - Math.exp(-dt / 0.16);
    const bank = o.bank + (clamp(Math.atan2(right * 0.8, 11), -1.1, 1.1) - o.bank) * k;
    const pitch = o.pitch + (clamp(Math.atan2(w.y, Math.max(flat, 5)) * 0.85, -0.9, 0.9) - o.pitch) * k;
    const [at, go] = [toWorld(q), outOfPitch(w)];
    // never into the stands
    const h = hall(at.x, at.y, at.z);
    if (h && h.gap < 1.2) {
      const [out, into] = [Math.min(1.2 - h.gap, dt * 14), Math.min(0, go.x * h.nx + go.y * h.ny + go.z * h.nz)];
      (at.x += h.nx * out), (at.y += h.ny * out), (at.z += h.nz * out);
      (go.x -= h.nx * into), (go.y -= h.ny * into), (go.z -= h.nz * into);
    }
    return { ...o, ...at, vx: go.x, vy: go.y, vz: go.z, heading: wrap(heading + ARENA.turn), pitch, bank, yawRate: rate, bankRate: 0, pitchRate: 0 };
  }

  /** For the eyes: a head that looks sideways does not roll with the broom. */
  eased(o: FlightState): FlightState {
    return { ...o, bank: o.bank * 0.45 * Math.max(0, Math.cos(this.eyes.heading - o.heading)) };
  }

  /** Where to look: at the player, and a little towards the ball. */
  gaze(f: Vec, game: Game, dt: number): { heading: number; pitch: number } {
    const p = this.player!;
    const at = toPitch(f);
    const dir = (q: Vec) => {
      const d = sub(q, at);
      return scale(d, 1 / Math.max(len(d), 0.3));
    };
    const mate = dir(add(game.now(p), vec(0, 0.35, 0)));
    const ball = dir(game.now(game.ball));
    // the ball draws the eye as far as the player stays in the picture
    const k = clamp((dot(mate, ball) - 0.1) / 0.9, 0, 1) * 0.3;
    const d = outOfPitch(add(scale(mate, 1 - k), ball, k));
    const heading = Math.atan2(d.x, -d.z);
    const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    // a heavy head: a critically damped spring
    const { eyes: e } = this;
    const w = 4.5;
    e.vh += (wrap(heading - e.heading) * w * w - 2 * w * e.vh) * dt;
    e.vp += ((pitch - e.pitch) * w * w - 2 * w * e.vp) * dt;
    e.heading = wrap(e.heading + e.vh * dt);
    e.pitch += e.vp * dt;
    return this.eyes;
  }
}
