import { describe, expect, it } from 'vitest';
import { Flight, G, wrap, type Box, type FlightEnv, type FlightInput } from '../../src/flight/Flight.ts';

const RAD = Math.PI / 180;
const idle: FlightInput = { steer: 0, climb: 0, throttle: 0, boost: false, brake: false, aim: null };
const flat = (ground: FlightEnv['ground'] = () => 0, extra: Partial<FlightEnv> = {}): FlightEnv => ({
  ground,
  canopy: () => 0,
  boxes: () => {},
  bounds: { x0: -1e6, z0: -1e6, x1: 1e6, z1: 1e6 },
  ...extra,
});
const fly = (f: Flight, seconds: number, input: Partial<FlightInput> = {}, each?: (t: number) => void, fps = 60) => {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    f.update(1 / fps, { ...idle, ...input });
    each?.((i + 1) / fps);
  }
};
const speed = (f: Flight) => Math.hypot(f.state.vx, f.state.vy, f.state.vz);

describe('speed', () => {
  it('accelerates smoothly to the chosen speed without overshoot', () => {
    const f = new Flight(flat());
    f.place(0, 500, 0, 0, 0);
    f.state.target = 42;
    let last = 0;
    let maxA = 0;
    let peak = 0;
    fly(f, 14, {}, () => {
      const v = speed(f);
      maxA = Math.max(maxA, (v - last) * 60);
      expect(v).toBeGreaterThanOrEqual(last - 0.05);
      last = v;
      peak = Math.max(peak, v);
    });
    expect(last).toBeGreaterThan(41);
    expect(peak).toBeLessThan(42.6);
    expect(maxA).toBeLessThan(2.2 * G); // comfortable, no jerk into full speed
  });

  it('brakes to a hover and stays there', () => {
    const f = new Flight(flat());
    f.place(0, 300, 0, 90 * RAD, 60);
    fly(f, 10, { brake: true });
    expect(speed(f)).toBeLessThan(0.3);
    const { x, y } = f.state;
    fly(f, 3, { brake: true });
    expect(Math.hypot(f.state.x - x, f.state.y - y)).toBeLessThan(1);
  });

  it('gains speed in a dive and loses it in a climb', () => {
    const dive = new Flight(flat(() => 0));
    dive.place(0, 3000, 0, 0, 42);
    fly(dive, 5, { climb: -1 });
    const climb = new Flight(flat());
    climb.place(0, 3000, 0, 0, 42);
    fly(climb, 5, { climb: 1 });
    expect(speed(dive)).toBeGreaterThan(44);
    expect(speed(climb)).toBeLessThan(40);
  });

  it('respects the configurable limits', () => {
    const f = new Flight(flat(), { maxSpeed: 90 });
    f.place(0, 1000, 0, 0, 40);
    fly(f, 20, { throttle: 1 });
    expect(f.state.target).toBe(90);
    expect(speed(f)).toBeLessThan(91);
    fly(f, 20, { throttle: -1 });
    expect(f.state.target).toBe(0);
  });
});

describe('turning', () => {
  it('banks into the turn and turns the way it banks', () => {
    for (const dir of [-1, 1]) {
      const f = new Flight(flat());
      f.place(0, 800, 0, 0, 42);
      fly(f, 1.5, { steer: dir });
      expect(Math.sign(f.state.bank)).toBe(dir);
      expect(Math.sign(wrap(f.state.heading))).toBe(dir);
      expect(Math.sign(f.state.x)).toBe(dir); // north-bound: right is east
    }
  });

  it('holds the bank of a coordinated turn', () => {
    const f = new Flight(flat());
    f.place(0, 800, 0, 0, 36);
    fly(f, 6, { steer: 0.6 });
    const v = speed(f);
    expect(f.state.yawRate).toBeCloseTo((G * Math.tan(f.state.bank)) / v, 1);
    expect(f.state.bank).toBeLessThan(62 * RAD);
  });

  it('rolls level again without ringing', () => {
    const f = new Flight(flat());
    f.place(0, 800, 0, 0, 42);
    fly(f, 3, { steer: 1 });
    let minBank = Infinity;
    fly(f, 4, {}, () => (minBank = Math.min(minBank, f.state.bank)));
    expect(Math.abs(f.state.bank)).toBeLessThan(0.5 * RAD);
    expect(minBank).toBeGreaterThan(-3 * RAD);
  });

  it('keeps momentum: the path lags behind the nose', () => {
    const f = new Flight(flat());
    f.place(0, 800, 0, 0, 60);
    fly(f, 1.2, { steer: 1 });
    const path = Math.atan2(f.state.vx, -f.state.vz);
    const slip = wrap(f.state.heading - path);
    expect(slip).toBeGreaterThan(1 * RAD);
    expect(slip).toBeLessThan(25 * RAD);
  });

  it('flies to where the rider looks', () => {
    const f = new Flight(flat());
    f.place(0, 800, 0, 0, 42);
    fly(f, 9, { aim: { heading: 100 * RAD, pitch: 8 * RAD } });
    expect(Math.abs(wrap(f.state.heading - 100 * RAD))).toBeLessThan(2 * RAD);
    expect(f.state.pitch).toBeCloseTo(8 * RAD, 1);
    expect(Math.abs(f.state.bank)).toBeLessThan(4 * RAD);
  });

  it('takes the short way round through north', () => {
    const f = new Flight(flat());
    f.place(0, 800, 0, 170 * RAD, 42);
    fly(f, 1, { aim: { heading: -170 * RAD, pitch: 0 } });
    expect(f.state.bank).toBeGreaterThan(0);
  });
});

describe('altitude', () => {
  it('settles into level flight when released', () => {
    const f = new Flight(flat());
    f.place(0, 800, 0, 0, 42);
    fly(f, 2, { climb: 1 });
    expect(f.state.vy).toBeGreaterThan(5);
    fly(f, 10);
    expect(Math.abs(f.state.vy)).toBeLessThan(0.6);
  });

  it('stops at the ceiling', () => {
    const f = new Flight(flat(), { ceiling: 2000 });
    f.place(0, 1500, 0, 0, 120);
    let top = 0;
    fly(f, 30, { climb: 1 }, () => (top = Math.max(top, f.state.y)));
    expect(top).toBeLessThan(2201);
  });
});

describe('terrain', () => {
  // ridge of 420 m with 35 degree flanks across the flight path
  const ridge = (_x: number, z: number) => Math.max(0, 420 - Math.abs(z + 2500) * 0.7);

  it('lifts over a ridge by itself', () => {
    const f = new Flight(flat(ridge));
    f.place(0, 60, 0, 0, 60);
    let min = Infinity;
    fly(f, 80, {}, () => (min = Math.min(min, f.state.y - ridge(0, f.state.z))));
    expect(f.state.z).toBeLessThan(-3300);
    expect(min).toBeGreaterThan(1.69);
    expect(f.info.contacts).toBe(0);
  });

  it.each([20, 42, 90, 170, 320])('pulls out of a held dive at %i m/s before touching anything', (v) => {
    const hills = (x: number, z: number) => 300 + 120 * Math.sin(x / 700) * Math.cos(z / 900);
    const f = new Flight(flat(hills));
    f.place(0, 520 + v * 4, 0, 0.6, v);
    let low = Infinity;
    fly(f, 40, { climb: -1 }, () => (low = Math.min(low, f.info.agl)));
    expect(f.info.contacts).toBe(0);
    expect(low).toBeGreaterThan(4);
    expect(low, 'but it does go down when asked to').toBeLessThan(120);
  });

  it('never goes below the surface, even in a full-speed dive without assist', () => {
    const hills = (x: number, z: number) => 120 * Math.sin(x / 310) * Math.cos(z / 270) + 40 * Math.sin(x / 47 + z / 61);
    for (const v of [30, 90, 250]) {
      const f = new Flight(flat(hills), { assist: false });
      f.place(0, 900, 0, 30 * RAD, v);
      let min = Infinity;
      fly(f, 25, { climb: -1, boost: true }, () => (min = Math.min(min, f.state.y - hills(f.state.x, f.state.z))));
      expect(min).toBeGreaterThan(1.6);
      expect(f.info.contacts).toBeGreaterThan(0);
    }
  });

  it('survives random stunts over rough ground', () => {
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const g = (x: number, z: number) => 300 * Math.abs(Math.sin(x / 700) * Math.sin(z / 900)) + 60 * Math.sin(x / 80) * Math.sin(z / 70);
    const f = new Flight(flat(g));
    f.place(0, 500, 0, 0, 80);
    let input: FlightInput = idle;
    for (let i = 0; i < 60 * 120; i++) {
      if (i % 40 === 0) input = { steer: rnd() * 2 - 1, climb: rnd() * 2 - 1.3, throttle: rnd() * 2 - 1, boost: rnd() > 0.7, brake: rnd() > 0.93, aim: null };
      f.update(1 / 60, input);
      const st = f.state;
      expect(st.y - g(st.x, st.z)).toBeGreaterThan(1.6);
      for (const k of Object.values(st)) expect(Number.isFinite(k)).toBe(true);
    }
  });

  it('keeps a margin over tree crowns when flying fast', () => {
    const f = new Flight(flat(() => 0, { canopy: (_x, z) => (z < -600 ? 25 : 0) }));
    f.place(0, 12, 0, 0, 50);
    let min = Infinity;
    fly(f, 30, {}, () => {
      if (f.state.z < -620) min = Math.min(min, f.state.y);
    });
    expect(min).toBeGreaterThan(26);
  });
});

describe('buildings', () => {
  const box: Box = { x: 0, z: -400, u: 20, ax: Math.SQRT1_2, az: Math.SQRT1_2, w: 12, bottom: 0, top: 30 };
  const city = flat(() => 0, { boxes: (x, z, r, out) => void (Math.hypot(x - box.x, z - box.z) < 25 + r && out.push(box)) });
  const inside = (f: Flight) => {
    const dx = f.state.x - box.x;
    const dz = f.state.z - box.z;
    return Math.abs(dx * box.ax + dz * box.az) < box.u && Math.abs(-dx * box.az + dz * box.ax) < box.w && f.state.y < box.top;
  };
  it('cannot be flown through', () => {
    for (const x of [-15, -6, 0, 5, 14]) {
      const f = new Flight(city, { assist: false });
      f.place(x, 15, 0, 0, 40);
      fly(f, 20, { aim: { heading: 0, pitch: 0 } }, () => expect(inside(f)).toBe(false));
    }
  });
  it('are cleared by the assist', () => {
    const f = new Flight(city);
    f.place(0, 15, 0, 0, 40);
    fly(f, 20, {}, () => expect(inside(f)).toBe(false));
    expect(f.state.z).toBeLessThan(-430);
    expect(f.info.contacts).toBe(0);
  });
});

describe('robustness', () => {
  it('flies the same path at 30, 60 and 144 frames per second', () => {
    const end = [30, 60, 144].map((fps) => {
      const f = new Flight(flat());
      f.place(0, 500, 0, 0, 42);
      fly(f, 4, { steer: 0.7, climb: 0.3 }, undefined, fps);
      fly(f, 4, { steer: -0.4 }, undefined, fps);
      return f.state;
    });
    for (const e of end) expect(Math.hypot(e.x - end[1].x, e.y - end[1].y, e.z - end[1].z)).toBeLessThan(2);
  });

  it('turns back at the edge of the mapped area', () => {
    const f = new Flight(flat(() => 0, { bounds: { x0: -8000, z0: -8000, x1: 8000, z1: 8000 } }));
    f.place(0, 500, 0, 40 * RAD, 200);
    let out = 0;
    fly(f, 240, {}, () => (out = Math.max(out, Math.abs(f.state.x), Math.abs(f.state.z))));
    expect(out).toBeLessThanOrEqual(8000);
  });

  it('interpolates between physics steps', () => {
    const f = new Flight(flat());
    f.place(0, 500, 0, 0, 42);
    f.update(1 / 30, idle); // the first physics steps
    let last = f.sample().z;
    for (let i = 0; i < 200; i++) {
      f.update(1 / 144, idle);
      const z = f.sample().z;
      expect(last - z).toBeGreaterThan(0.24);
      expect(last - z).toBeLessThan(0.35);
      last = z;
    }
  });
});
