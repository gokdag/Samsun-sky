/**
 * Broom flight model. Pure state + maths: no rendering, no DOM, so tests can fly it in Node.
 *
 * World axes: x east, y up, z south, metres. Heading is measured clockwise from north, so the
 * horizontal direction of a heading h is (sin h, -cos h). Positive bank lowers the right side.
 *
 * What is modelled:
 *  - thrust towards a chosen speed, limited acceleration, and speed traded for height;
 *  - coordinated turns: steering commands a bank, the bank bends the path (yaw rate = g tan(bank) / v);
 *  - momentum: the velocity vector follows the nose with a lag, so the broom slides a little in turns;
 *  - terrain awareness: the path ahead is sampled and the nose is lifted in time, unless the rider
 *    is heading for the room under a bridge or for the mouth of a tunnel;
 *  - contact: ground, water, roofs, walls, the undersides of bridges and tunnel linings can never be crossed.
 */
export const G = 9.81;
const RAD = Math.PI / 180;

export interface FlightInput {
  /** -1 left .. 1 right */
  steer: number;
  /** -1 dive .. 1 climb */
  climb: number;
  /** -1 slow down .. 1 speed up (changes the chosen speed) */
  throttle: number;
  boost: boolean;
  /** Stop and hover while held. */
  brake: boolean;
  /** Direction the rider looks at and wants to fly to; null when steering with keys only. */
  aim: { heading: number; pitch: number } | null;
}

/** Oriented box in world metres: centre x, z; half length u along (ax, az); half width w; bottom; top. */
export interface Box {
  x: number;
  z: number;
  u: number;
  ax: number;
  az: number;
  w: number;
  bottom: number;
  top: number;
  /** Rise per metre along (ax, az); bottom and top hold at the centre. */
  slope?: number;
}

/** A way through that the rider is heading for: the mouth of a tunnel, or the room under a bridge. */
export interface Opening {
  /** Metres along the heading. */
  distance: number;
  tunnel: boolean;
  /** Height of its upper edge where the path enters it. */
  top: number;
}

/** A room that is open above, such as a stadium: the nearest thing around a place in it. */
export interface Hall {
  /** Metres to it, negative inside. */
  gap: number;
  /** Away from it. */
  nx: number;
  ny: number;
  nz: number;
  /** Speed at which the room can be flown about in, m/s. */
  pace: number;
}

export interface FlightEnv {
  /** Ground or water surface in metres above sea level; for someone at height y it is the road when they are in a tunnel. */
  ground(x: number, z: number, y?: number): number;
  /** Lining of the tunnel around someone at height y, Infinity under the open sky. */
  ceiling?(x: number, z: number, y: number): number;
  /** 0 in the open, 1 in a cutting below the surface of the land, 2 in a tunnel. */
  inside?(x: number, z: number, y: number): number;
  /** First opening along the unit vector (dx, dz) that a path rising by low..high per metre leads into. The one with its edge at `held` may be missed by `slack` metres. */
  opening?(x: number, y: number, z: number, dx: number, dz: number, low: number, high: number, reach: number, held?: number, slack?: number): Opening | null;
  /** The room around a place, null in the open. The answer is reused by the next call. */
  hall?(x: number, y: number, z: number): Hall | null;
  /** Height of tree crowns above the ground, 0 in the open. */
  canopy(x: number, z: number): number;
  /** Buildings whose footprint may touch the circle. */
  boxes(x: number, z: number, radius: number, out: Box[]): void;
  /** Usable world rectangle. */
  bounds: { x0: number; z0: number; x1: number; z1: number };
}

export interface FlightConfig {
  minSpeed: number;
  maxSpeed: number;
  cruise: number;
  boostFactor: number;
  acceleration: number;
  braking: number;
  maxBank: number;
  maxPitch: number;
  /** Load factor available for turns and pull-ups. */
  maxG: number;
  /** Rider's eye height above the surface that counts as touching it. */
  clearance: number;
  /** Lift the nose before rising ground. */
  assist: boolean;
  /** Height above ground, trees and roofs the assist tries to keep. */
  assistHeight: number;
  ceiling: number;
}

export const DEFAULT_FLIGHT: FlightConfig = {
  minSpeed: 0,
  maxSpeed: 320,
  cruise: 42,
  boostFactor: 2.4,
  acceleration: 13,
  braking: 20,
  maxBank: 62 * RAD,
  maxPitch: 58 * RAD,
  maxG: 3.2,
  clearance: 1.7,
  assist: true,
  assistHeight: 9,
  ceiling: 9000,
};

export interface FlightState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  /** Nose pitch above the horizon. */
  pitch: number;
  bank: number;
  bankRate: number;
  pitchRate: number;
  yawRate: number;
  /** Speed the rider asked for. */
  target: number;
}

export interface FlightInfo {
  speed: number;
  agl: number;
  ground: number;
  /** 0..1 how hard the terrain assist is working. */
  assist: number;
  /** Number of contacts since the start, and the impact speed of the last one. */
  contacts: number;
  impact: number;
  loadFactor: number;
  boosting: boolean;
  atEdge: boolean;
  /** In a hall. */
  hall: boolean;
}

export const wrap = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const approach = (from: number, to: number, tau: number, dt: number) => to + (from - to) * Math.exp(-dt / tau);

/** Physics runs at a fixed rate so that behaviour does not depend on the display. */
export const STEP = 1 / 120;
const LOOK = [0.35, 0.7, 1.1, 1.6, 2.2, 3, 4, 5.2];
/** Room kept between the rider's eye and anything above it. */
const HEAD = 0.9;
/** Distance the assist keeps below the upper edge of an opening. */
const BELOW = 1.8;
/** A rider who wants to climb more steeply than this does not want to pass below, radians. */
const PULL_UP = 0.12;
/** Times ahead at which a rider in a hall watches the walls, and the gap they keep when they stand still. */
const WATCH = [0.25, 0.55, 0.95, 1.4];
const ELBOW = 2.2;
/** Least height under a bridge that the rider can pass. */
export const ROOM = 3.4;

export class Flight {
  readonly config: FlightConfig;
  state: FlightState;
  prev: FlightState;
  readonly info: FlightInfo = { speed: 0, agl: 0, ground: 0, assist: 0, contacts: 0, impact: 0, loadFactor: 1, boosting: false, atEdge: false, hall: false };
  private acc = 0;
  private assistPitch = -Infinity;
  private touching = false;
  /** Seconds since the last contact. */
  private calm = 1;
  private readonly found: Box[] = [];
  private way: Opening | null = null;
  private steps = 0;
  /** What surrounds the rider, see FlightEnv.inside. */
  private inside = 0;
  /** Largest speed that suits the hall the rider is in or about to enter. */
  private pace = Infinity;

  constructor(readonly env: FlightEnv, config: Partial<FlightConfig> = {}) {
    this.config = { ...DEFAULT_FLIGHT, ...config };
    this.state = { x: 0, y: 500, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, pitch: 0, bank: 0, bankRate: 0, pitchRate: 0, yawRate: 0, target: this.config.cruise };
    this.prev = { ...this.state };
  }

  /** Put the broom somewhere, flying straight at the given speed. */
  place(x: number, y: number, z: number, heading: number, speed = this.config.cruise, pitch = 0): void {
    const c = Math.cos(pitch);
    this.state = { x, y, z, vx: Math.sin(heading) * c * speed, vy: Math.sin(pitch) * speed, vz: -Math.cos(heading) * c * speed, heading: wrap(heading), pitch, bank: 0, bankRate: 0, pitchRate: 0, yawRate: 0, target: speed };
    this.prev = { ...this.state };
    this.acc = 0;
    this.touching = false;
    this.way = null;
    this.steps = 0;
    this.measure();
  }

  /** Moved by something else than this model, such as company in the air. The chosen speed stays. */
  carry(s: FlightState): void {
    this.prev = this.state = { ...s, target: this.state.target };
    this.acc = 0;
    this.info.assist = 0;
    this.info.boosting = false;
    this.measure();
  }

  /** Advance by real time; returns the interpolation fraction between prev and state. */
  update(dt: number, input: FlightInput): number {
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= STEP) {
      this.prev = this.state;
      this.state = { ...this.state };
      this.step(STEP, input);
      this.acc -= STEP;
    }
    return this.acc / STEP;
  }

  /** State between the last two physics steps, for smooth drawing at any refresh rate. */
  sample(k = this.acc / STEP): FlightState {
    const a = this.prev;
    const b = this.state;
    const l = (p: number, q: number) => p + (q - p) * k;
    return {
      x: l(a.x, b.x), y: l(a.y, b.y), z: l(a.z, b.z), vx: l(a.vx, b.vx), vy: l(a.vy, b.vy), vz: l(a.vz, b.vz),
      heading: a.heading + wrap(b.heading - a.heading) * k, pitch: l(a.pitch, b.pitch), bank: l(a.bank, b.bank),
      bankRate: l(a.bankRate, b.bankRate), pitchRate: l(a.pitchRate, b.pitchRate), yawRate: l(a.yawRate, b.yawRate), target: b.target,
    };
  }

  private measure(): void {
    const s = this.state;
    this.info.speed = Math.hypot(s.vx, s.vy, s.vz);
    this.info.ground = this.env.ground(s.x, s.z, s.y);
    this.inside = this.env.inside?.(s.x, s.z, s.y) ?? 0;
    this.info.agl = s.y - this.info.ground;
    this.info.hall = !!this.env.hall?.(s.x, s.y, s.z);
  }

  private step(dt: number, i: FlightInput): void {
    const s = this.state;
    const c = this.config;
    let v = Math.hypot(s.vx, s.vy, s.vz);

    // --- chosen speed -----------------------------------------------------------------------------
    if (i.throttle) s.target = clamp(s.target + i.throttle * (8 + s.target * 0.55) * dt, c.minSpeed, c.maxSpeed);
    let want = i.brake ? 0 : Math.min(s.target, this.pace) * (i.boost ? c.boostFactor : 1);
    this.info.boosting = i.boost && !i.brake;

    // --- what the rider asks the nose to do ---------------------------------------------------------
    let steer = clamp(i.steer, -1, 1);
    let climbPitch: number | null = i.climb ? clamp(s.pitch + clamp(i.climb, -1, 1) * 0.55, -c.maxPitch, c.maxPitch) : null;
    if (i.aim) {
      const dh = wrap(i.aim.heading - s.heading);
      steer = clamp(steer + clamp(dh * 2.6 - s.yawRate * 0.45, -1, 1), -1, 1);
      climbPitch ??= clamp(i.aim.pitch, -c.maxPitch, c.maxPitch);
    }
    // hands off: settle into level flight, or follow the road in a tunnel
    let pitchWant = climbPitch ?? approach(s.pitch, this.inside === 2 ? this.gradient() : 0, 1.6, 0.35);

    // --- terrain awareness --------------------------------------------------------------------------
    this.pace = Infinity;
    if (this.info.hall) {
      const way = this.indoors(v, i.aim ? i.aim.heading : s.heading + steer * 0.7, pitchWant);
      this.assistPitch = -Infinity;
      this.way = null;
      if (way) {
        steer = clamp(steer + clamp(way.turn * 2.6 - (i.aim ? 0 : s.yawRate * 0.45), -2, 2), -1, 1);
        pitchWant = way.pitch;
        want *= way.ease;
      }
    } else this.lookAhead(v, i.aim ? i.aim.heading : s.heading, pitchWant);
    this.info.assist = 0;
    if (c.assist && this.way && this.inside !== 2 && pitchWant < PULL_UP) // down to the opening, if the broom is too high for it
      pitchWant = Math.min(pitchWant, Math.atan2(this.way.top - BELOW - s.y, Math.max(this.way.distance - v * 0.3, 12)));
    if (c.assist && this.assistPitch > pitchWant) {
      this.info.assist = clamp((this.assistPitch - pitchWant) * 3, 0, 1);
      pitchWant = Math.min(this.assistPitch, 80 * RAD);
    }
    if (s.y > c.ceiling - 400) pitchWant = Math.min(pitchWant, clamp((c.ceiling - s.y) / 900, -0.3, c.maxPitch));

    // --- bank follows steering like a heavy, well damped pendulum -------------------------------------
    const grip = clamp(v / 16, 0, 1);
    const bankWant = steer * c.maxBank * (0.3 + 0.7 * grip) * (i.brake ? 0.5 : 1);
    const wn = 5.2;
    s.bankRate += ((bankWant - s.bank) * wn * wn - s.bankRate * 2 * 0.92 * wn) * dt;
    s.bankRate = clamp(s.bankRate, -2.7, 2.7);
    s.bank += s.bankRate * dt;

    // --- turn: real coordinated turn, with extra agility at high speed so valleys stay flyable ---------
    const turn = (G * this.agility(v) * Math.tan(s.bank)) / Math.max(v, 11);
    const pivot = steer * 1.15 * (1 - grip); // hovering: turn on the spot
    s.yawRate = clamp(turn * grip + pivot, -1.7, 1.7);
    s.heading = wrap(s.heading + s.yawRate * dt);

    // --- pitch: rate limited by the load factor --------------------------------------------------------
    const pull = this.pull(v) * (this.info.assist > 0.5 ? 1.6 : 1);
    const rate = clamp((pitchWant - s.pitch) * 3.4, -pull, pull);
    s.pitchRate = approach(s.pitchRate, rate, 0.11, dt);
    s.pitch = clamp(s.pitch + s.pitchRate * dt, -80 * RAD, 80 * RAD);

    // --- speed: thrust, braking and the exchange with height ---------------------------------------------
    const a = c.acceleration * (1 + clamp(want / 90, 0, 3.5)) * (i.boost ? 1.5 : 1);
    const b = c.braking * (1 + clamp(v / 90, 0, 3));
    const steep = this.info.assist > 0.3 ? 0.25 : 0.5;
    const thrust = clamp((want - v) * 1.1, -b, a);
    const dv = thrust - G * Math.sin(s.pitch) * steep * clamp(v / 12, 0, 1);
    const along = Math.max(0, v + dv * dt);

    // --- momentum: the path swings towards the nose, it does not snap --------------------------------------
    const cp = Math.cos(s.pitch);
    const nx = Math.sin(s.heading) * cp;
    const ny = Math.sin(s.pitch);
    const nz = -Math.cos(s.heading) * cp;
    const lag = 0.2 + clamp(v / 700, 0, 0.25);
    const ox = s.vx;
    const oy = s.vy;
    const oz = s.vz;
    // Only the direction lags; speed was settled above. Below walking pace the two are the same thing.
    const f = v > 0.5 ? Math.exp(-dt / lag) : 0;
    const w = v > 0.5 ? 1 / v : 0;
    let dx = nx + (ox * w - nx) * f;
    let dy = ny + (oy * w - ny) * f;
    let dz = nz + (oz * w - nz) * f;
    const m = along / Math.max(1e-6, Math.hypot(dx, dy, dz));
    s.vx = dx *= m;
    s.vy = dy *= m;
    s.vz = dz *= m;
    this.info.loadFactor = Math.hypot((s.vx - ox) / dt, (s.vy - oy) / dt + G, (s.vz - oz) / dt) / G;

    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.z += s.vz * dt;
    this.contact(dt);
    this.edges(dt);
    this.measure();
    v = this.info.speed;
  }

  /** Extra agility at high speed keeps valleys flyable. */
  private agility(v: number): number {
    return 1 + clamp((v - 40) / 80, 0, 5);
  }

  /** Largest pitch rate the load factor allows (rad/s); the assist may pull 1.6 times harder. */
  private pull(v: number): number {
    return clamp(((this.config.maxG - 1) * G * this.agility(v)) / Math.max(v, 9), 0.25, 1.5);
  }

  /** Slope of the road in a tunnel, along the heading. */
  private gradient(): number {
    const s = this.state;
    const dx = Math.sin(s.heading) * 5;
    const dz = -Math.cos(s.heading) * 5;
    const rise = (this.env.ground(s.x + dx, s.z + dz, s.y) - this.env.ground(s.x - dx, s.z - dz, s.y)) / 10;
    return Math.abs(rise) < 0.2 ? Math.atan(rise) : 0;
  }

  /** Between stands: slide along what is near instead of flying into it, and come to rest in front of what is straight ahead. */
  private indoors(v: number, heading: number, pitch: number): { turn: number; pitch: number; ease: number } | null {
    const s = this.state;
    const cp = Math.cos(pitch);
    let [ux, uy, uz] = [Math.sin(heading) * cp, Math.sin(pitch), -Math.cos(heading) * cp];
    const from = [ux, uy, uz];
    const margin = ELBOW + v * 0.13;
    let near = false;
    // two rounds, because in a corner there are two things to mind
    for (let round = 0; round < 2; round++)
      for (const t of WATCH) {
        const h = this.env.hall!(s.x + s.vx * t, s.y + s.vy * t, s.z + s.vz * t);
        if (!h) break; // out over the roof
        this.pace = h.pace;
        if (h.gap >= margin) continue;
        const into = -(ux * h.nx + uy * h.ny + uz * h.nz);
        if (into <= 0) continue;
        const k = Math.min(1.15, (margin - h.gap) / (margin * 0.6)) * (1 - t * 0.25);
        (ux += h.nx * into * k), (uy += h.ny * into * k), (uz += h.nz * into * k);
        near = true;
      }
    if (!near) return null;
    const l = Math.hypot(ux, uy, uz);
    const flat = Math.hypot(ux, uz);
    // straight at a wall nothing is left to slide along: hover and look
    const ease = clamp((l - 0.12) / 0.7, 0, 1);
    const turn = flat > 0.15 ? wrap(Math.atan2(ux, -uz) - Math.atan2(from[0], -from[2])) : 0;
    return { turn, pitch: Math.atan2(uy, Math.max(flat, 0.2)), ease };
  }

  /** Steepest climb needed to clear what lies ahead on the current path. */
  private lookAhead(v: number, toward: number, pitchWant: number): void {
    const s = this.state;
    const c = this.config;
    this.assistPitch = -Infinity;
    if (!c.assist || this.inside === 2) return;
    const hv = Math.hypot(s.vx, s.vz);
    // The rider may be aiming at an opening. Then the assist does not lift the broom over the bridge or the hill.
    if (this.steps++ % 4 === 0) {
      const lim = 75 * RAD;
      const low = Math.tan(clamp(Math.min(s.pitch, pitchWant), -lim, lim));
      const high = Math.tan(clamp(s.pitch, -lim, lim));
      // Once found it is kept until the rider pulls up, even if the assist has lifted the broom a little above the line.
      const slack = this.way && pitchWant < PULL_UP ? clamp((this.way.distance / Math.max(hv, 1) - 0.4) * 2.5, 0, 2.5) : 0;
      this.way = this.env.opening?.(s.x, s.y, s.z, Math.sin(toward), -Math.cos(toward), low, high, clamp(hv * LOOK[LOOK.length - 1], 30, 900), this.way?.top, slack) ?? null;
    }
    const way = this.way;
    const left = way ? way.distance / Math.max(hv, 1) : Infinity;
    // Never up to the edge of the bridge that the rider wants to pass below.
    const room = way ? way.top - BELOW - s.y : Infinity;
    const near = this.inside ? 0 : way ? clamp(way.tunnel ? (left - 3) / 2 : (left - 1.2) / 1.5, 0, 1) : 1;
    // Slow flight may go down into clearings; fast flight keeps a margin over crowns and roofs.
    const fast = clamp((v - 9) / 16, 0, 1);
    const here = this.env.ground(s.x, s.z);
    // Coming out of a dive costs height: a quarter of a circle at the largest pull, plus the time to get it going.
    const sink = Math.asin(clamp(-s.vy / Math.max(v, 1), 0, 1));
    const lose = (v / (this.pull(v) * 1.6 * 0.75)) * (1 - Math.cos(sink)) + v * Math.sin(sink) * 0.45;
    for (const t of LOOK) {
      const d = Math.max(hv * t, 2);
      if (way?.tunnel && (d > way.distance - 4 || (near < 1 && t > 1.7))) break;
      // down into a hall: what lies behind the way in is no obstacle, but it is time to slow down
      const hall = s.vy < 0 && this.env.hall?.(s.x + s.vx * t, s.y + s.vy * t, s.z + s.vz * t);
      if (hall && hall.gap > 0) {
        this.pace = hall.pace + t * c.braking * 0.8;
        break;
      }
      // follow the turn, not just the tangent
      const h = s.heading + s.yawRate * t * 0.5;
      const k = hv > 1 ? 1 : 0;
      const x = s.x + Math.sin(h) * d * k;
      const z = s.z - Math.cos(h) * d * k;
      const g = this.env.ground(x, z);
      // on the way into an opening the walls beside it are no obstacles
      const things = near < 1 && (way?.tunnel || this.inside) ? 0 : Math.max(this.env.canopy(x, z) * (near < 1 ? 0 : 1), this.roof(x, z, g, way ? Math.min(s.y, way.top - BELOW) : s.y + (s.vy / Math.max(hv, 1)) * d));
      const top = g + things * fast;
      // what rises behind a bridge can wait until it is passed
      const later = way && !way.tunnel ? Math.max(0, d - way.distance - 20) * 0.45 : 0;
      const least = lose + top + c.clearance - s.y - later;
      const spare = Math.max(1.2, (c.assistHeight + v * 0.035) * near) * fast * Math.min(1, 0.35 + t * 0.4);
      const need = Math.max(least, Math.min(least + spare, room));
      if (need > -40) this.assistPitch = Math.max(this.assistPitch, Math.atan2(need, d));
      if (hv <= 1) break;
    }
    if (s.y - here > 1200) this.assistPitch = Math.min(this.assistPitch, 0.2);
  }

  /** Height of the tallest thing above the ground, leaving out bridges with room under them for a path at height y. */
  private roof(x: number, z: number, ground: number, y: number): number {
    this.found.length = 0;
    this.env.boxes(x, z, 4, this.found);
    let top = 0;
    for (const b of this.found) {
      const p = (x - b.x) * b.ax + (z - b.z) * b.az;
      const q = -(x - b.x) * b.az + (z - b.z) * b.ax;
      if (Math.abs(p) >= b.u + 4 || Math.abs(q) >= b.w + 4) continue;
      const lift = (b.slope ?? 0) * clamp(p, -b.u, b.u);
      const under = b.bottom + lift;
      if (under - ground > ROOM && y < under - HEAD) continue;
      top = Math.max(top, b.top + lift - ground);
    }
    return top;
  }

  private contact(dt: number): void {
    const s = this.state;
    const c = this.config;
    let hit = 0;
    const hall = this.env.hall?.(s.x, s.y, s.z);
    if (hall && hall.gap < 1.1) {
      const { nx, ny, nz } = hall;
      const out = Math.min(1.1 - hall.gap, dt * 12);
      s.x += nx * out;
      s.y += ny * out;
      s.z += nz * out;
      const vn = s.vx * nx + s.vy * ny + s.vz * nz;
      if (vn < 0) {
        hit = -vn;
        s.vx -= vn * nx;
        s.vy -= vn * ny;
        s.vz -= vn * nz;
      }
    }
    // walls and roofs
    this.found.length = 0;
    this.env.boxes(s.x, s.z, 2.5, this.found);
    const R = 1.4;
    for (const b of this.found) {
      const p = (s.x - b.x) * b.ax + (s.z - b.z) * b.az;
      const lift = (b.slope ?? 0) * clamp(p, -b.u, b.u);
      const up = b.top + lift + c.clearance - s.y;
      const down = s.y - (b.bottom + lift - HEAD);
      if (up < 0 || down < 0) continue;
      const q = -(s.x - b.x) * b.az + (s.z - b.z) * b.ax;
      const du = b.u + R - Math.abs(p);
      const dw = b.w + R - Math.abs(q);
      if (du <= 0 || dw <= 0) continue;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let d: number;
      const hv = Math.max(1, Math.hypot(s.vx, s.vz));
      const mu = Math.abs(s.vx * b.ax + s.vz * b.az) / hv;
      const mw = Math.abs(s.vz * b.ax - s.vx * b.az) / hv;
      // Somebody whose eye is above a wall only brushes it, and somebody who clips a corner slides past it.
      const over = up < c.clearance - 0.3;
      const clip = du < dw ? dw < 0.9 && mu > 0.8 : du < 0.9 && mw > 0.8;
      if (up <= down && (over || (up < du && up < dw))) (ny = 1), (d = over ? Math.min(up, dt * 20) : up);
      else if (down < du && down < dw && s.y - down > this.env.ground(s.x, s.z, s.y - down) + c.clearance) (ny = -1), (d = down);
      else if (du < dw !== clip) (nx = Math.sign(p) * b.ax), (nz = Math.sign(p) * b.az), (d = clip ? Math.min(du, dt * 30) : du);
      else (nx = -Math.sign(q) * b.az), (nz = Math.sign(q) * b.ax), (d = clip ? Math.min(dw, dt * 30) : dw);
      s.x += nx * d;
      s.y += ny * d;
      s.z += nz * d;
      const vn = s.vx * nx + s.vy * ny + s.vz * nz;
      if (vn < 0) {
        hit = Math.max(hit, -vn);
        s.vx -= vn * nx * 1.15;
        s.vy -= vn * ny * 1.15;
        s.vz -= vn * nz * 1.15;
        if (!ny && this.inside) this.glance(nx, nz, dt);
      }
    }
    // lining of a tunnel
    const lid = (this.env.ceiling?.(s.x, s.z, s.y) ?? Infinity) - HEAD;
    if (s.y > lid - 1.2) {
      s.vy -= Math.max(0, (s.y - lid + 1.2) * 26 + s.vy * 7) * dt;
      if (s.y > lid) {
        s.y = lid;
        if (s.vy > 0) (hit = Math.max(hit, s.vy)), (s.vy = 0);
        if (s.pitch > 0) s.pitch = approach(s.pitch, 0, 0.15, dt);
      }
    }
    // ground and water: a cushion first, then a hard floor along the slope
    const e = 1.5;
    const g = this.env.ground(s.x, s.z, s.y);
    const gx = this.rise(s.x + e, s.z, g) - this.rise(s.x - e, s.z, g);
    const gz = this.rise(s.x, s.z + e, g) - this.rise(s.x, s.z - e, g);
    const floor = g + c.clearance;
    const depth = floor + 2.5 - s.y;
    if (depth > 0) {
      const up = gx * s.vx + gz * s.vz; // climb rate of the surface below
      const rel = s.vy - up;
      s.vy += (depth * 26 - rel * 7) * dt * clamp(depth / 2.5, 0, 1);
    }
    if (s.y < floor) {
      s.y = floor;
      const k = 1 / Math.hypot(gx, 1, gz);
      const nx = -gx * k;
      const nz = -gz * k;
      const vn = s.vx * nx + s.vy * k + s.vz * nz;
      if (vn < 0) {
        hit = Math.max(hit, -vn);
        const f = Math.exp(-dt * 1.2);
        s.vx = (s.vx - vn * nx) * f;
        s.vy = (s.vy - vn * k) * f;
        s.vz = (s.vz - vn * nz) * f;
      }
      const slope = Math.asin(clamp(s.vy / Math.max(1, Math.hypot(s.vx, s.vy, s.vz)), -1, 1));
      if (s.pitch < slope) s.pitch = approach(s.pitch, slope, 0.15, dt);
    }
    if (hit > 0.5) {
      if (!this.touching) this.info.contacts++;
      this.info.impact = hit;
      this.touching = true;
      this.calm = 0;
    } else if ((this.calm += dt) > 0.4 && (depth < 0.5 || s.y > floor + 1)) this.touching = false; // sliding along something is one touch
  }

  /** Half the slope towards a place 1.5 m away; the edge of a cutting is a wall, not a slope. */
  private rise(x: number, z: number, from: number): number {
    const d = this.env.ground(x, z, this.state.y) - from;
    return this.inside && Math.abs(d) > 1.5 ? 0 : d / 3;
  }

  /** Between walls a touch turns the broom along them, so that a tunnel can be flown at speed. */
  private glance(nx: number, nz: number, dt: number): void {
    const s = this.state;
    const into = -(Math.sin(s.heading) * nx - Math.cos(s.heading) * nz);
    if (into <= 0 || into > 0.8) return; // head on is head on
    const side = Math.sin(s.heading) * -nz - Math.cos(s.heading) * nx > 0 ? 1 : -1; // along the wall is (-nz, nx)
    const along = Math.atan2(-nz * side + nx * 0.06, -(nx * side + nz * 0.06));
    s.heading = wrap(s.heading + wrap(along - s.heading) * (1 - Math.exp(-dt * 9)));
  }

  /** Beyond the mapped area the broom is turned back gently instead of hitting a wall. */
  private edges(dt: number): void {
    const s = this.state;
    const { x0, z0, x1, z1 } = this.env.bounds;
    const m = 2500;
    const ex = s.x < x0 + m ? (x0 + m - s.x) / m : s.x > x1 - m ? (x1 - m - s.x) / m : 0;
    const ez = s.z < z0 + m ? (z0 + m - s.z) / m : s.z > z1 - m ? (z1 - m - s.z) / m : 0;
    this.info.atEdge = ex !== 0 || ez !== 0;
    if (this.info.atEdge) {
      const inward = Math.atan2(ex, -ez);
      const f = Math.min(1, Math.hypot(ex, ez));
      s.heading = wrap(s.heading + wrap(inward - s.heading) * Math.min(1, dt * f * f * 3.5));
    }
    s.x = clamp(s.x, x0, x1);
    s.z = clamp(s.z, z0, z1);
    s.y = Math.min(s.y, this.config.ceiling + 200);
  }
}
