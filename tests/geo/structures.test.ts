import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SPOTS } from '../../src/app/spots.ts';
import { lonLatToWorld } from '../../src/core/geo.ts';
import { Flight, wrap, type Box, type FlightInput } from '../../src/flight/Flight.ts';
import { readModel } from '../../src/world/monument.ts';
import { HUG, KIND } from '../../src/world/structures.glsl.ts';
import { built, DATA, field, near, solids, structureIndex, structureTile } from '../world.ts';

const idle: FlightInput = { steer: 0, climb: 0, throttle: 0, boost: false, brake: false, aim: null };
type P = [number, number, number];
interface Way { way: number; name: string; mouths: [number, number]; oneway: boolean; points: P[] }
interface Bridge { way: number; name: string; deep: number; width: number; points: number[][] }
const { tunnels, bridges } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'passages.json'), 'utf8')) as { tunnels: Way[]; bridges: Bridge[] };
const STEP = 1 / 60;

/** A rider who looks along the road about a second ahead and flies where they look. */
function ride(way: Way, speed: number, height: number) {
  const p = way.points;
  const s = [0];
  for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][2] - p[i - 1][2]));
  const at = (q: number): P => {
    let i = 1;
    while (i < p.length - 1 && s[i] < q) i++;
    const k = (q - s[i - 1]) / (s[i] - s[i - 1]);
    return [0, 1, 2].map((c) => p[i - 1][c] + (p[i][c] - p[i - 1][c]) * k) as P;
  };
  near(p[0][0], p[0][2], 4000);
  const env = built();
  const f = new Flight(env);
  const [a, b] = [at(0), at(20)];
  f.place(a[0], Math.max(a[1], env.ground(a[0], a[2])) + height, a[2], Math.atan2(b[0] - a[0], -(b[2] - a[2])), speed);
  let q = 0;
  const r = { inside: 0, low: Infinity, high: -Infinity, off: 0, slow: Infinity, contacts: 0, done: 0 };
  for (let t = 0; t < 120 && q < s[s.length - 1] - 60; t += STEP) {
    const o = f.state;
    for (let k = 0; k < 40; k++) { // how far along the road the rider is
      const c = at(q);
      const d = at(q + 1);
      if ((o.x - c[0]) * (d[0] - c[0]) + (o.z - c[2]) * (d[2] - c[2]) <= 0.5) break;
      q += 0.5;
    }
    const g = at(q + Math.max(14, Math.hypot(o.vx, o.vz) * 0.8));
    f.update(STEP, { ...idle, aim: { heading: Math.atan2(g[0] - o.x, -(g[2] - o.z)), pitch: Math.atan2(g[1] + 3 - o.y, Math.hypot(g[0] - o.x, g[2] - o.z)) } });
    const n = f.state;
    if (env.inside!(n.x, n.z, n.y) !== 2) continue;
    const c = at(q);
    r.inside += Math.hypot(n.vx, n.vz) * STEP;
    r.low = Math.min(r.low, n.y - env.ground(n.x, n.z, n.y));
    r.high = Math.max(r.high, n.y - env.ground(n.x, n.z, n.y));
    r.off = Math.max(r.off, Math.hypot(n.x - c[0], n.z - c[2]));
    r.slow = Math.min(r.slow, f.info.speed);
  }
  r.contacts = f.info.contacts;
  r.done = q / s[s.length - 1];
  return r;
}

/** Straight across below a bridge, where there is most room and the piers are far. */
function below(b: Bridge, speed: number) {
  near(b.points[0][0], b.points[0][2], 1500);
  const env = built();
  const out: Box[] = [];
  let best = { score: -Infinity, x: 0, y: 0, z: 0, h: 0, room: 0, deck: 0 };
  for (const [x, y, z, , tx, tz] of b.points) for (const side of [1, -1]) {
    const h = Math.atan2(-tz * side, -tx * side); // at right angles to the bridge
    const [dx, dz] = [Math.sin(h), -Math.cos(h)];
    const line = (d: number) => env.ground(x + dx * d, z + dz * d, y - 3);
    let top = -Infinity;
    for (let d = -90; d <= 60; d += 5) top = Math.max(top, line(d));
    const room = y - b.deep - top;
    const mid = y - b.deep - Math.max(2.2, room * 0.45);
    // walls and piers beside the line at that height
    let gap = 12;
    for (let d = -90; d <= 60; d += 4) {
      out.length = 0;
      env.boxes(x + dx * d, z + dz * d, 12, out);
      for (const q of out) if (q.bottom < mid + 1.5 && q.top > mid - 1.5) {
        const [ex, ez] = [x + dx * d - q.x, z + dz * d - q.z];
        const u = Math.max(0, Math.abs(ex * q.ax + ez * q.az) - q.u);
        const w = Math.max(0, Math.abs(ex * q.az - ez * q.ax) - q.w);
        gap = Math.min(gap, Math.hypot(u, w));
      }
    }
    const score = Math.min(room, 8) + gap;
    if (score > best.score) best = { score, x, y: mid, z, h, room, deck: y - b.deep };
  }
  const f = new Flight(env);
  const [dx, dz] = [Math.sin(best.h), -Math.cos(best.h)];
  f.place(best.x - dx * 85, best.y, best.z - dz * 85, best.h, speed);
  let under = Infinity;
  for (let t = 0; t < 145 / speed; t += STEP) {
    const o = f.state;
    f.update(STEP, { ...idle, aim: { heading: Math.atan2(best.x + dx * 100 - o.x, -(best.z + dz * 100 - o.z)), pitch: Math.atan2(best.y - o.y, 40) } });
    const along = (f.state.x - best.x) * dx + (f.state.z - best.z) * dz;
    if (Math.abs(along) < b.width / 2) under = Math.min(under, best.deck - f.state.y);
  }
  const past = (f.state.x - best.x) * dx + (f.state.z - best.z) * dz;
  return { under, past, contacts: f.info.contacts, room: best.room, gap: best.score - Math.min(best.room, 8), speed: f.info.speed };
}

/** A rider at a height above the road of a bridge who keeps going straight across it. */
function above(b: Bridge, height: number, speed: number) {
  const [x, y, z, , tx, tz] = b.points[b.points.length >> 1];
  near(x, z, 1500);
  const f = new Flight(built());
  const h = Math.atan2(-tz, -tx);
  const [dx, dz] = [Math.sin(h), -Math.cos(h)];
  f.place(x - dx * 90, y + height, z - dz * 90, h, speed);
  let least = Infinity;
  for (let t = 0; t < 230 / speed; t += STEP) {
    f.update(STEP, { ...idle, aim: { heading: h, pitch: 0 } });
    if (Math.abs((f.state.x - x) * dx + (f.state.z - z) * dz) < b.width / 2) least = Math.min(least, f.state.y - y);
  }
  return { least, past: (f.state.x - x) * dx + (f.state.z - z) * dz, contacts: f.info.contacts };
}

describe.skipIf(!structureIndex)('tunnels', () => {
  // 25 m/s is 90 km/h, 42 m/s is 150 km/h
  it.each(tunnels.map((t) => [`${t.name} (${t.way})`, t] as const))('%s can be flown through', (_, t) => {
    const r = ride(t, 25, 8);
    expect(r.inside).toBeGreaterThan((t.mouths[1] - t.mouths[0]) * 0.97);
    expect(r.low).toBeGreaterThan(2);
    expect(r.high).toBeLessThan(5);
    expect(r.slow).toBeGreaterThan(20);
    expect(r.contacts).toBeLessThan(6);
  });
  // The road bends by 30 degrees just before the mouth at Kocakaya; at this speed nobody can follow it.
  it.each(tunnels.filter((t) => t.way !== 100107194).map((t) => [`${t.name} (${t.way})`, t] as const))('%s can be flown through fast', (_, t) => {
    const v = t.name.startsWith('100. Yıl') ? 33 : 42; // a narrow street between walls
    const r = ride(t, v, 12);
    expect(r.inside).toBeGreaterThan((t.mouths[1] - t.mouths[0]) * 0.97);
    expect(r.slow).toBeGreaterThan(v * 0.8);
  });
  it.each(tunnels.map((t) => [`${t.name} (${t.way})`, t] as const))('the hill above %s is whole', (_, t) => {
    const [a, b] = [t.points[0], t.points[t.points.length - 1]];
    near((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, 2500);
    const env = built();
    let covered = 0;
    let s = 0;
    for (let i = 1; i < t.points.length; i++) {
      const [x, y, z] = t.points[i];
      s += Math.hypot(x - t.points[i - 1][0], z - t.points[i - 1][2]);
      if (s < t.mouths[0] + 12 || s > t.mouths[1] - 12) continue;
      const land = field.height(x, z);
      // someone in the air above stands over the land, someone on the road below its lining
      expect(env.ground(x, z)).toBeCloseTo(Math.max(0, land), 3);
      expect(env.inside!(x, z, land + 30)).toBe(0);
      expect(env.inside!(x, z, y + 2)).toBe(2);
      expect(env.ground(x, z, y + 2)).toBeCloseTo(y, 0);
      const room = env.ceiling!(x, z, y + 2) - y;
      expect(room).toBeGreaterThan(4.5);
      expect(room).toBeLessThan(9.5);
      if (land > y + room) covered++;
    }
    expect(covered).toBeGreaterThan(0);
  });
});

describe.skipIf(!structureIndex)('take-off places at roads', () => {
  const from = (id: string) => {
    const s = SPOTS.find((q) => q.id === id)!;
    return { ...s, ...lonLatToWorld(s.lon, s.lat), h: (s.heading * Math.PI) / 180 };
  };
  it('the tunnel lies ahead and swallows a rider who does nothing at all', () => {
    const s = from('tunel');
    near(s.x, s.z, 3000);
    const env = built();
    const f = new Flight(env);
    f.place(s.x, env.ground(s.x, s.z) + s.agl, s.z, s.h, s.speed ?? 0);
    f.state.target = s.speed ?? 0;
    let entered = Infinity;
    for (let t = 0; t < 20 && entered === Infinity; t += STEP) {
      f.update(STEP, idle);
      if (env.inside!(f.state.x, f.state.z, f.state.y) === 2) entered = t;
    }
    expect(entered).toBeLessThan(15);
    expect(f.info.contacts).toBe(0);
  });
  it('the viaduct lies ahead', () => {
    const s = from('viyaduk');
    const road = bridges.find((q) => q.way === 553291151)!.points;
    const ahead = road.filter(([x, , z]) => Math.hypot(x - s.x, z - s.z) < 700 && Math.abs(wrap(Math.atan2(x - s.x, -(z - s.z)) - s.h)) < 0.6);
    expect(ahead.length).toBeGreaterThan(10);
  });
});

describe.skipIf(!structureIndex)('bridges', () => {
  // In the 100. Yıl viaduct the hill and the streets below leave no straight way across.
  const open = bridges.filter((b) => b.way !== 103120728);
  it.each(open.map((b) => [`${b.name} (${b.way})`, b] as const))('%s can be passed below', (_, b) => {
    for (const v of [12, 22, 45, 70]) {
      const r = below(b, v);
      expect(r.room, `${v} m/s`).toBeGreaterThan(4.5);
      expect(r.under, `${v} m/s`).toBeGreaterThan(1);
      expect(r.past, `${v} m/s`).toBeGreaterThan(55);
      expect(r.contacts, `${v} m/s`).toBe(0);
    }
  });
  it.each(open.map((b) => [`${b.name} (${b.way})`, b] as const))('%s can be crossed above', (_, b) => {
    for (const v of [12, 30, 70]) {
      const r = above(b, 7, v);
      expect(r.least, `${v} m/s`).toBeGreaterThan(1.5);
      expect(r.past, `${v} m/s`).toBeGreaterThan(70);
    }
  });
  it.each(open.map((b) => [`${b.name} (${b.way})`, b] as const))('%s carries someone who comes down on it', (_, b) => {
    const [x, y, z, ground, tx, tz] = b.points[b.points.length >> 1];
    near(x, z, 1500);
    const f = new Flight(built());
    f.place(x, y + 6, z, Math.atan2(tx, -tz), 5);
    f.state.target = 5;
    let least = Infinity;
    for (let t = 0; t < 7; t += STEP) {
      f.update(STEP, { ...idle, climb: -0.8 });
      least = Math.min(least, f.state.y - y);
    }
    expect(least).toBeGreaterThan(-1); // the road may fall a little on these 35 m
    expect(least).toBeLessThan(3);
    expect(y - ground).toBeGreaterThan(3);
  });
});

describe('the tiles of modelled structures', () => {
  const size = 2560;
  const names = Object.keys(structureIndex!.tiles);
  const kinds = new Set<number>(Object.values(KIND));
  it('are all sound', () => {
    expect(structureIndex!.level).toBe(8);
    expect(names.length).toBeGreaterThan(500);
    const wrong: string[] = [];
    let triangles = 0;
    for (const name of names) {
      const t = structureTile(name);
      const [low, high, count] = structureIndex!.tiles[name];
      const n = t.position.length / 3;
      const say = (what: string) => wrong.push(`${name}: ${what}`);
      triangles += t.index.length / 3;
      if (t.index.length !== count * 3 || t.index.length % 3 || t.coarse % 3 || t.fences % 3) say('triangle count');
      if (t.coarse + t.fences > t.index.length) say('more coarse triangles and fences than triangles');
      if (t.index.some((i) => i >= n)) say('index beyond the last vertex');
      for (let i = 0; i < n; i++) {
        const [x, y, z] = t.position.subarray(i * 3, i * 3 + 3);
        // a triangle belongs to the tile its middle lies in, so its corners may lie outside
        if (!(x > -400 && x < size + 400 && z > -400 && z < size + 400)) { say(`vertex at ${x} ${z}`); break; }
        if (!(y >= low - 0.1 && y <= high + 0.1)) { say(`height ${y} beyond ${low} to ${high}`); break; }
        const [a, b, c, k] = t.normal.subarray(i * 4, i * 4 + 4);
        const kind = k & 255;
        if (Math.abs(Math.hypot(a, b, c) - 127) > 3) { say(`normal ${a} ${b} ${c}`); break; }
        if (!kinds.has(kind % HUG) || kind >= HUG * 2) { say(`kind ${kind}`); break; }
      }
      if (![...t.cover, ...t.boxes, ...t.zones].every(Number.isFinite)) say('solids or covers are not numbers');
      for (let i = 0; i < t.boxes.length; i += 9) {
        const [, , u, ax, az, w, bottom, top] = t.boxes.subarray(i, i + 9);
        if (!(u > 0 && w > 0 && top > bottom && Math.abs(Math.hypot(ax, az) - 1) < 1e-3)) { say(`solid ${[...t.boxes.subarray(i, i + 9)]}`); break; }
      }
    }
    expect(wrong).toEqual([]);
    expect(triangles).toBeGreaterThan(1_300_000);
  });
});

describe.skipIf(!structureIndex)('the statues', () => {
  interface Site { files: [string, string, number[]?][]; at: number[]; heading: number }
  const { monuments } = JSON.parse(readFileSync(join(DATA, 'landmarks.json'), 'utf8')) as { monuments: Site[] };
  /** Is something solid here? Metres ahead of a statue, to its left, and above its feet. */
  const solid = (file: string, ahead: number, left: number, up: number) => {
    const { at, heading } = monuments.find((m) => m.files.some(([f]) => f === file))!;
    const h = (heading * Math.PI) / 180;
    const [x, y, z] = [at[0] + ahead * Math.sin(h) - left * Math.cos(h), at[1] + up, at[2] - ahead * Math.cos(h) - left * Math.sin(h)];
    near(at[0], at[2], 1000);
    const found: Box[] = [];
    solids.boxes(x, z, 1, found);
    return found.some((b) => {
      const [dx, dz] = [x - b.x, z - b.z];
      return Math.abs(dx * b.ax + dz * b.az) <= b.u && Math.abs(dz * b.ax - dx * b.az) <= b.w && y >= b.bottom && y <= b.top;
    });
  };
  it('are as solid as they look: pedestal, horse and rider', () => {
    for (const [what, ahead, up] of [['pedestal', 0, 2], ['horse', 0, 6.6], ['rider', -0.9, 7.8]] as const) expect(solid('onur-horse', ahead, 0, up), what).toBe(true);
    expect(solid('onur-horse', 0, 3.2, 6.6), 'the air beside the horse').toBe(false);
    expect(solid('onur-horse', 1.8, 0, 5), 'the air below its forelegs').toBe(false);
  });
  it.each(monuments.flatMap((m) => m.files.map(([f, , moved]) => [`${f} at ${m.files[0][0]}`, f, moved ?? [0, 0, 0], m] as const)))('%s: no part of it stands out of its solid bodies by more than a hand', (_, file, moved, { at, heading }) => {
    const b = inflateSync(readFileSync(join(DATA, 'monuments', `${file}-far.bin`)));
    const { levels: [far], unit, middle } = readModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    near(at[0], at[2], 1000);
    const bodies: Box[] = [];
    solids.boxes(at[0], at[2], 14, bodies);
    const h = (heading * Math.PI) / 180;
    let [all, out, worst] = [0, 0, 0];
    for (const { pos } of far) for (let i = 0; i < pos.length; i += 4, all++) {
      const [r, up, back] = [0, 1, 2].map((k) => pos[i + k] * unit + middle[k] + moved[k]);
      const [x, y, z] = [at[0] + r * Math.cos(h) - back * Math.sin(h), at[1] + up, at[2] + r * Math.sin(h) + back * Math.cos(h)];
      const away = Math.min(...bodies.map((q) => {
        const [dx, dz] = [x - q.x, z - q.z];
        return Math.hypot(Math.max(0, Math.abs(dx * q.ax + dz * q.az) - q.u), Math.max(0, Math.abs(dz * q.ax - dx * q.az) - q.w), Math.max(0, q.bottom - y, y - q.top));
      }));
      worst = Math.max(worst, away);
      if (away > 0.12) out++;
    }
    expect(all).toBeGreaterThan(20);
    expect(out / all, `share outside, the furthest ${worst.toFixed(2)} m`).toBeLessThan(0.03);
    expect(worst).toBeLessThan(0.35);
  });
  it('nobody can fly through Atatürk on the ship, or through any of the nineteen on the pier', () => {
    const people = [...readFileSync(join(import.meta.dirname, '..', '..', 'pipeline', 'monument', 'pier.py'), 'utf8').matchAll(/^ {4}\('(\w+)', (?:None|'h\d'), ([-\d.]+), ([-\d.]+), /gm)].map((m) => [m[1], Number(m[2]), Number(m[3])] as const);
    expect(people).toHaveLength(19);
    for (const up of [0.15, 0.9, 1.7]) {
      expect(solid('bandirma', 0, 0, up), `${up} m above the deck`).toBe(true);
      for (const [who, ahead, left] of people) expect(solid('pier', ahead, left, up), `${who} ${ahead} ${left}: ${up} m above the planks`).toBe(true);
    }
    expect(solid('bandirma', 0, 0, 2.4), 'the air above him').toBe(false);
    expect(solid('pier', 2.5, 0, 0.9), 'the planks before them').toBe(false);
  });
});
