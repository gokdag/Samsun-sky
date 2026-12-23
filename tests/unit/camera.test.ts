import { describe, expect, it } from 'vitest';
import { worldToLonLat } from '../../src/core/geo.ts';
import type { FlightState } from '../../src/flight/Flight.ts';
import { Rig, type ViewState } from '../../src/flight/Rig.ts';
import { airPose, DISSOLVE, FILM_SECONDS, gazeAt, SHOTS } from '../../src/cinematic/film.ts';

const FPS = 60;
const free = { yaw: 0, pitch: 0 };
const rider = (o: Partial<FlightState> = {}) => ({ x: 0, y: 300, z: 0, vx: 0, vy: 0, vz: -50, heading: 0, pitch: 0, bank: 0, yawRate: 0, target: 50, ...o }) as FlightState;

/** The rider suddenly looks 60 degrees to the right and leans into the curve. */
function turn(film: boolean): ViewState[] {
  const rig = new Rig();
  Object.assign(rig.settings, { film });
  const out: ViewState[] = [];
  for (let i = 0; i < 1.5 * FPS; i++) out.push(rig.update(1 / FPS, rider(), { heading: 0, pitch: 0 }, free));
  for (let i = 0; i < 6 * FPS; i++) out.push(rig.update(1 / FPS, rider({ bank: 0.8 }), { heading: Math.PI / 3, pitch: 0 }, free));
  return out;
}
const fastest = (v: ViewState[], k: 'heading' | 'roll') => Math.max(...v.slice(1).map((s, i) => Math.abs(s[k] - v[i][k]) * FPS));

describe('cinematic camera', () => {
  const normal = turn(false);
  const film = turn(true);

  it('glides after the broom instead of snapping, and still arrives', () => {
    expect(fastest(film, 'heading')).toBeLessThan(fastest(normal, 'heading') / 4);
    expect(fastest(film, 'roll')).toBeLessThan(fastest(normal, 'roll') / 3);
    expect(film[film.length - 1].heading).toBeCloseTo(Math.PI / 3, 3);
  });

  it('uses a longer lens and keeps the horizon calmer', () => {
    const a = film[film.length - 1];
    const b = normal[normal.length - 1];
    expect(a.fov).toBeLessThan(b.fov - 10);
    expect(Math.abs(a.roll)).toBeLessThan(Math.abs(b.roll));
  });

  it('holds perfectly still when nothing moves', () => {
    const rig = new Rig();
    rig.settings.film = true;
    const v = Array.from({ length: 300 }, () => rig.update(1 / FPS, rider({ vz: 0 }), null, free));
    const spread = (k: 'heading' | 'pitch' | 'roll' | 'fov') => Math.max(...v.map((s) => s[k])) - Math.min(...v.map((s) => s[k]));
    for (const k of ['heading', 'pitch', 'roll', 'fov'] as const) expect(spread(k)).toBeLessThan(1e-9);
  });

  it('changes over without a jump', () => {
    const rig = new Rig();
    let before = rig.update(1 / FPS, rider({ bank: 0.5 }), null, free);
    for (let i = 0; i < 120; i++) before = rig.update(1 / FPS, rider({ bank: 0.5 }), null, free);
    rig.settings.film = true;
    const after = rig.update(1 / FPS, rider({ bank: 0.5 }), null, free);
    expect(Math.abs(after.fov - before.fov)).toBeLessThan(0.2);
    expect(Math.abs(after.roll - before.roll)).toBeLessThan(0.02);
  });
});

describe('film', () => {
  it('is between 15 and 30 seconds long', () => {
    expect(FILM_SECONDS).toBeGreaterThan(15);
    expect(FILM_SECONDS).toBeLessThan(30);
  });

  it('is shot inside the modelled area on the day of the satellite image', () => {
    for (const s of SHOTS) {
      expect(s.utc.startsWith('2026-07-28T')).toBe(true);
      expect(Boolean(s.air) !== Boolean(s.ride), `${s.id} has one camera`).toBe(true);
      for (const [lon, lat] of s.air ? s.air.map((p) => [p.lon, p.lat]) : s.ride!.way) {
        expect(lon).toBeGreaterThan(34.8);
        expect(lon).toBeLessThan(37.2);
        expect(lat).toBeGreaterThan(40.75);
        expect(lat).toBeLessThan(41.85);
      }
    }
  });

  it('moves free cameras through their stations without jolts', () => {
    for (const s of SHOTS.filter((x) => x.air)) {
      const path = s.air!;
      for (const p of path) {
        const at = airPose(path, p.t);
        const w = worldToLonLat(at.x, at.z);
        expect(w.lon).toBeCloseTo(p.lon, 6);
        expect(w.lat).toBeCloseTo(p.lat, 6);
        expect(at.y).toBeCloseTo(p.alt, 6);
      }
      expect(path[path.length - 1].t, `${s.id} covers its dissolve`).toBeGreaterThanOrEqual(s.seconds + DISSOLVE - 1e-6);
      const v: number[] = [];
      for (let t = 1 / FPS; t <= s.seconds + DISSOLVE; t += 1 / FPS) {
        const [a, b] = [airPose(path, t - 1 / FPS), airPose(path, t)];
        v.push(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * FPS);
      }
      for (let i = 1; i < v.length; i++) expect(Math.abs(v[i] - v[i - 1]) * FPS, `${s.id} acceleration`).toBeLessThan(60);
    }
  });

  it('eases the rider’s glance between directions', () => {
    const g: [number, number, number][] = [[0, 0, 0], [2, 40, -10]];
    expect(gazeAt(g, -1)).toEqual({ yaw: 0, pitch: 0 });
    expect(gazeAt(g, 1)).toEqual({ yaw: 20, pitch: -5 });
    expect(gazeAt(g, 9)).toEqual({ yaw: 40, pitch: -10 });
  });
});
