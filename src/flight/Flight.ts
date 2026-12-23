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
 *  - terrain awareness: the path ahead is sampled and the nose is lifted in time;
 *  - contact: ground, water, roofs and walls can never be crossed.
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
}

export interface FlightEnv {
  /** Ground or water surface in metres above sea level. */
  ground(x: number, z: number): number;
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
}

export const wrap = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const approach = (from: number, to: number, tau: number, dt: number) => to + (from - to) * Math.exp(-dt / tau);

/** Physics runs at a fixed rate so that behaviour does not depend on the display. */
export const STEP = 1 / 120;
const LOOK = [0.35, 0.7, 1.1, 1.6, 2.2, 3, 4, 5.2];

export class Flight {
  readonly config: FlightConfig;
  state: FlightState;
  prev: FlightState;
  readonly info: FlightInfo = { speed: 0, agl: 0, ground: 0, assist: 0, contacts: 0, impact: 0, loadFactor: 1, boosting: false, atEdge: false };
  private acc = 0;
  private assistPitch = -Infinity;
  private touching = false;
  private readonly found: Box[] = [];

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
    this.info.ground = this.env.ground(s.x, s.z);
    this.info.agl = s.y - this.info.ground;
  }

  private step(dt: number, i: FlightInput): void {
    const s = this.state;
    const c = this.config;
    let v = Math.hypot(s.vx, s.vy, s.vz);

    // --- chosen speed -----------------------------------------------------------------------------
    if (i.throttle) s.target = clamp(s.target + i.throttle * (8 + s.target * 0.55) * dt, c.minSpeed, c.maxSpeed);
    const want = i.brake ? 0 : s.target * (i.boost ? c.boostFactor : 1);
    this.info.boosting = i.boost && !i.brake;

    // --- what the rider asks the nose to do ---------------------------------------------------------
    let steer = clamp(i.steer, -1, 1);
    let climbPitch: number | null = i.climb ? clamp(s.pitch + clamp(i.climb, -1, 1) * 0.55, -c.maxPitch, c.maxPitch) : null;
    if (i.aim) {
      const dh = wrap(i.aim.heading - s.heading);
      steer = clamp(steer + clamp(dh * 2.6 - s.yawRate * 0.45, -1, 1), -1, 1);
      climbPitch ??= clamp(i.aim.pitch, -c.maxPitch, c.maxPitch);
    }
    // hands off: settle into level flight
    let pitchWant = climbPitch ?? approach(s.pitch, 0, 1.6, 0.35);

    // --- terrain awareness --------------------------------------------------------------------------
    this.lookAhead(v);
    this.info.assist = 0;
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

  /** Steepest climb needed to clear what lies ahead on the current path. */
  private lookAhead(v: number): void {
    const s = this.state;
    const c = this.config;
    this.assistPitch = -Infinity;
    if (!c.assist) return;
    const hv = Math.hypot(s.vx, s.vz);
    // Slow flight may go down into clearings; fast flight keeps a margin over crowns and roofs.
    const fast = clamp((v - 9) / 16, 0, 1);
    const here = this.env.ground(s.x, s.z);
    // Coming out of a dive costs height: a quarter of a circle at the largest pull, plus the time to get it going.
    const sink = Math.asin(clamp(-s.vy / Math.max(v, 1), 0, 1));
    const lose = (v / (this.pull(v) * 1.6 * 0.75)) * (1 - Math.cos(sink)) + v * Math.sin(sink) * 0.45;
    for (const t of LOOK) {
      const d = Math.max(hv * t, 2);
      // follow the turn, not just the tangent
      const h = s.heading + s.yawRate * t * 0.5;
      const k = hv > 1 ? 1 : 0;
      const x = s.x + Math.sin(h) * d * k;
      const z = s.z - Math.cos(h) * d * k;
      const g = this.env.ground(x, z);
      const top = g + this.env.canopy(x, z) * fast + this.roof(x, z, g) * fast;
      const need = lose + top + c.clearance + (c.assistHeight + v * 0.035) * fast * Math.min(1, 0.35 + t * 0.4) - s.y;
      if (need > -40) this.assistPitch = Math.max(this.assistPitch, Math.atan2(need, d));
      if (hv <= 1) break;
    }
    if (s.y - here > 1200) this.assistPitch = Math.min(this.assistPitch, 0.2);
  }

  private roof(x: number, z: number, ground: number): number {
    this.found.length = 0;
    this.env.boxes(x, z, 4, this.found);
    let top = 0;
    for (const b of this.found) {
      const p = (x - b.x) * b.ax + (z - b.z) * b.az;
      const q = -(x - b.x) * b.az + (z - b.z) * b.ax;
      if (Math.abs(p) < b.u + 4 && Math.abs(q) < b.w + 4) top = Math.max(top, b.top - ground);
    }
    return top;
  }

  private contact(dt: number): void {
    const s = this.state;
    const c = this.config;
    let hit = 0;
    // walls and roofs
    this.found.length = 0;
    this.env.boxes(s.x, s.z, 2.5, this.found);
    const R = 1.4;
    for (const b of this.found) {
      if (s.y > b.top + c.clearance || s.y < b.bottom - 1) continue;
      const p = (s.x - b.x) * b.ax + (s.z - b.z) * b.az;
      const q = -(s.x - b.x) * b.az + (s.z - b.z) * b.ax;
      const du = b.u + R - Math.abs(p);
      const dw = b.w + R - Math.abs(q);
      const dt_ = b.top + c.clearance - s.y;
      if (du <= 0 || dw <= 0) continue;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let d: number;
      if (dt_ < du && dt_ < dw) (ny = 1), (d = dt_);
      else if (du < dw) (nx = Math.sign(p) * b.ax), (nz = Math.sign(p) * b.az), (d = du);
      else (nx = -Math.sign(q) * b.az), (nz = Math.sign(q) * b.ax), (d = dw);
      s.x += nx * d;
      s.y += ny * d;
      s.z += nz * d;
      const vn = s.vx * nx + s.vy * ny + s.vz * nz;
      if (vn < 0) {
        hit = Math.max(hit, -vn);
        s.vx -= vn * nx * 1.15;
        s.vy -= vn * ny * 1.15;
        s.vz -= vn * nz * 1.15;
      }
    }
    // ground and water: a cushion first, then a hard floor along the slope
    const e = 1.5;
    const g = this.env.ground(s.x, s.z);
    const gx = (this.env.ground(s.x + e, s.z) - this.env.ground(s.x - e, s.z)) / (2 * e);
    const gz = (this.env.ground(s.x, s.z + e) - this.env.ground(s.x, s.z - e)) / (2 * e);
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
    } else if (depth < 0.5 || s.y > floor + 1) this.touching = false;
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
