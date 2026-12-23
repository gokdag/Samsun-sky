import { describe, expect, it } from 'vitest';
import { Autopilot, Route } from '../../src/cinematic/Autopilot.ts';
import { Flight, STEP, type FlightEnv } from '../../src/flight/Flight.ts';

const hills: FlightEnv = { ground: (x, z) => 220 + 200 * Math.sin(x / 900) * Math.cos(z / 1100), canopy: () => 0, boxes: () => {}, bounds: { x0: -1e6, z0: -1e6, x1: 1e6, z1: 1e6 } };

describe('route', () => {
  const r = new Route([{ x: 0, y: 0, z: 0 }, { x: 1000, y: 0, z: -400 }, { x: 2000, y: 100, z: 300 }, { x: 3200, y: 0, z: 0 }], 10);
  it('passes through its waypoints with even spacing', () => {
    for (const w of [[0, 0], [1000, -400], [2000, 300]]) expect(Math.min(...r.points.map((p) => Math.hypot(p.x - w[0], p.z - w[1])))).toBeLessThan(6);
    for (let i = 1; i < r.points.length; i++) expect(Math.hypot(r.points[i].x - r.points[i - 1].x, r.points[i].y - r.points[i - 1].y, r.points[i].z - r.points[i - 1].z)).toBeCloseTo(10, 0);
  });
  it('never kinks', () => {
    for (let s = 20; s < r.length - 20; s += 10) expect(Math.abs(((r.heading(s + 10) - r.heading(s) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)).toBeLessThan(0.12);
  });
});

describe('autopilot', () => {
  it('flies the real flight model along a route over hills without touching them', () => {
    const r = new Route([{ x: 0, y: 0, z: 0 }, { x: 2500, y: 0, z: -900 }, { x: 5000, y: 0, z: 500 }, { x: 8000, y: 0, z: 0 }], 20);
    const f = new Flight(hills);
    const a = new Autopilot(r, 2.4, { env: hills, agl: 120 });
    f.place(0, hills.ground(0, 0) + 120, 0, r.heading(0), 60);
    f.state.target = 60;
    let low = Infinity;
    let off = 0;
    for (let i = 0; i < 180 / STEP && !a.done; i++) {
      f.update(STEP, a.input(f.state, STEP));
      low = Math.min(low, f.state.y - hills.ground(f.state.x, f.state.z));
      const p = r.at(a.s);
      off = Math.max(off, Math.hypot(p.x - f.state.x, p.z - f.state.z));
    }
    expect(a.done).toBe(true);
    expect(low).toBeGreaterThan(45);
    expect(off).toBeLessThan(140);
  });
});
