import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../../src/core/geo.ts';
import { MAGIC, readStructures } from '../../src/data/structure.worker.ts';
import { Flight, ROOM, type Box, type FlightEnv, type FlightInput } from '../../src/flight/Flight.ts';
import { LAMP_STRIDE } from '../../src/world/Lamps.ts';
import { droop, readMovers } from '../../src/world/Movers.ts';
import { cable, FLEE, flight, RIDE, round, SPEED, WAIT, type Flock, type Spot } from '../../src/world/paths.ts';
import { BANK, CUT, Solids, TUBE } from '../../src/world/Solids.ts';
import { HUG, KIND, STRUCT_FS } from '../../src/world/structures.glsl.ts';

const mesh = readFileSync(join(import.meta.dirname, '..', '..', 'pipeline', 'mesh.py'), 'utf8');
const idle: FlightInput = { steer: 0, climb: 0, throttle: 0, boost: false, brake: false, aim: null };
const STEP = 1 / 60;

describe('the pipeline and the app agree', () => {
  it('on the numbers of the surfaces', () => {
    const list = /KIND = dict\(([^)]*)\)/.exec(mesh)![1];
    const theirs = Object.fromEntries([...list.matchAll(/(\w+)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
    expect(theirs).toEqual({ ...KIND });
    expect(Number(/^HUG = (\d+)/m.exec(mesh)![1])).toBe(HUG);
    expect(STRUCT_FS).toContain(`- ${/^FLOOD = (\d+)/m.exec(mesh)![1]}.0`);
  });
  it('on the layout of tiles and lights', () => {
    expect(mesh).toContain(`"<8I", 0x${MAGIC.toString(16)}`);
    expect(mesh).toContain(`m.lamps, "<f4").reshape(-1, ${LAMP_STRIDE})`);
    expect(/^STRIDE = (\d+)/m.exec(mesh)![1]).toBe('24');
  });
});

/** One corner of the middle of the province: tile and world coordinates of its south-west part. */
const IX = 128;
const IZ = 128;
const S = ROOT_SIZE / 256;
const [X0, Z0] = [ROOT_X + IX * S, ROOT_Z + IZ * S];
type Slab = { x: number; z: number; u: number; w: number; bottom: number; top: number; ax?: number; az?: number; slope?: number };
type Zone = { x: number; z: number; u: number; w: number; floor: number; height?: number; top?: number; kind: number; run?: number; ax?: number; az?: number; slope?: number };
function world(boxes: Slab[], zones: Zone[] = []): Solids {
  const s = new Solids();
  s.put(
    `${IX}_${IZ}`,
    new Float32Array(boxes.flatMap((b) => [b.x, b.z, b.u, b.ax ?? 1, b.az ?? 0, b.w, b.bottom, b.top, b.slope ?? 0])),
    new Float32Array(zones.flatMap((q) => [q.x, q.z, q.u, q.ax ?? 1, q.az ?? 0, q.w, q.floor, q.slope ?? 0, q.height ?? 0, q.top ?? 0, q.kind, q.run ?? 0])),
  );
  return s;
}
const envOf = (s: Solids, land: (x: number, z: number) => number = () => 0): FlightEnv => {
  const ground = (x: number, z: number, y = Infinity) => s.shape(x, y, z, land(x, z)).floor;
  return {
    ground,
    ceiling: (x, z, y) => s.shape(x, y, z, land(x, z)).ceiling,
    inside: (x, z, y) => { const p = s.shape(x, y, z, land(x, z)); return p.tunnel ? 2 : p.inside ? 1 : 0; },
    opening: (x, y, z, dx, dz, low, high, reach, held, slack) => s.opening(x, y, z, dx, dz, low, high, reach, ground, held, slack),
    canopy: () => 0,
    boxes: (x, z, r, out) => s.boxes(x, z, r, out),
    bounds: { x0: -1e6, z0: -1e6, x1: 1e6, z1: 1e6 },
  };
};

describe('a structure tile', () => {
  it('is read as it was written', () => {
    const [vertices, indices, coarse, covers, boxes, zones, fences] = [3, 6, 3, 3, 1, 1, 3];
    const buf = new ArrayBuffer(32 + vertices * 24 + indices * 4 + covers * 12 + boxes * 36 + zones * 48);
    new Uint32Array(buf, 0, 8).set([MAGIC, vertices, indices, coarse, covers, boxes, zones, fences]);
    const v = new DataView(buf);
    for (let i = 0; i < vertices; i++) {
      const o = 32 + i * 24;
      [100.25 + i, -3.5, 7 * i].forEach((q, k) => v.setFloat32(o + k * 4, q, true));
      [0, 127, -64, KIND.ROAD + HUG].forEach((q, k) => v.setInt8(o + 12 + k, q));
      [i * 50, -i * 25].forEach((q, k) => v.setInt16(o + 16 + k * 2, q, true));
      [10, 20, 30, 255 - i].forEach((q, k) => v.setUint8(o + 20 + k, q));
    }
    let o = 32 + vertices * 24;
    new Uint32Array(buf, o, indices).set([0, 1, 2, 2, 1, 0]);
    new Float32Array(buf, (o += indices * 4), covers * 3).set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    new Float32Array(buf, (o += covers * 12), 9).set([1, 2, 3, 1, 0, 6, 7, 8, 0.5]);
    new Float32Array(buf, (o += 36), 12).set([9, 8, 7, 0, 1, 4, 3, 0.25, 6, 5, TUBE, 0]);
    const t = readStructures(buf);
    expect([...t.position]).toEqual([100.25, -3.5, 0, 101.25, -3.5, 7, 102.25, -3.5, 14]);
    expect([...t.normal.slice(4, 8)]).toEqual([0, 127, -64, KIND.ROAD + HUG]);
    expect([...t.uv]).toEqual([0, -0, 50, -25, 100, -50].map((q) => q + 0));
    expect([...t.color.slice(8)]).toEqual([10, 20, 30, 253]);
    expect([...t.index]).toEqual([0, 1, 2, 2, 1, 0]);
    expect([t.coarse, t.fences]).toEqual([3, 3]);
    expect([...t.cover]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect([...t.boxes]).toEqual([1, 2, 3, 1, 0, 6, 7, 8, 0.5]);
    expect([...t.zones]).toEqual([9, 8, 7, 0, 1, 4, 3, 0.25, 6, 5, TUBE, 0]);
  });
  it('is refused when it is something else', () => {
    expect(() => readStructures(new ArrayBuffer(64))).toThrow();
  });
});

describe('the ground at a road', () => {
  const s = world([], [
    { x: 500, z: 500, u: 100, w: 5, floor: 20, kind: CUT, slope: 0.1 },
    { x: 900, z: 500, u: 100, w: 6, floor: 10, height: 7, top: 60, kind: TUBE },
    { x: 1500, z: 500, u: 100, w: 5, floor: 12, kind: BANK, run: 2 },
  ]);
  const at = (x: number, z: number, y: number, land: number) => ({ ...s.shape(X0 + x, y, Z0 + z, land) });

  it('lies below the land in a cutting', () => {
    expect(at(550, 500, 24, 30)).toEqual({ floor: expect.closeTo(25, 4), ceiling: Infinity, inside: true, tunnel: false });
    expect(at(550, 500, 45, 30)).toEqual({ floor: expect.closeTo(25, 4), ceiling: Infinity, inside: false, tunnel: false });
    expect(at(550, 507, 24, 30).floor).toBe(30); // beside it
  });
  it('is the road for someone in a tunnel and the hill for someone above', () => {
    expect(at(900, 500, 12, 50)).toEqual({ floor: 10, ceiling: 17, inside: true, tunnel: true });
    expect(at(900, 500, 55, 50)).toEqual({ floor: 60, ceiling: Infinity, inside: false, tunnel: false });
    expect(at(1001, 500, 12, 50).floor).toBe(50);
  });
  it('rises with an embankment and falls off beside it', () => {
    expect(at(1500, 500, 40, 4).floor).toBe(12);
    expect(at(1500, 509, 40, 4).floor).toBe(10); // 4 m beside the edge, 1 in 2
    expect(at(1500, 540, 40, 4).floor).toBe(4);
  });
  it('is the land where nothing is built', () => {
    expect(at(500, 900, 40, 33)).toEqual({ floor: 33, ceiling: Infinity, inside: false, tunnel: false });
    expect(s.shape(X0 - 10, 40, Z0 + 500, 21).floor).toBe(21); // tile without structures
  });
});

describe('an opening', () => {
  const deck: Slab = { x: 1000, z: 1000, u: 200, w: 6, bottom: 9, top: 10.5 };
  const look = (s: Solids, y: number, low: number, high = low, z = 1100, dz = -1) => {
    const o = s.opening(X0 + 1000, y, Z0 + z, 0, dz, low, high, 300, () => 0);
    return o && { ...o };
  };
  it('is found below a bridge that the path leads under', () => {
    expect(look(world([deck]), 5, 0)).toEqual({ distance: 94, tunnel: false, top: 9 });
  });
  it('is none for somebody who flies over the bridge, or climbs over it', () => {
    expect(look(world([deck]), 14, 0)).toBeNull();
    expect(look(world([deck]), 5, 0.2)).toBeNull();
    expect(look(world([deck]), 5, 0, 0, 1100, 1)).toBeNull(); // looking the other way
  });
  it('is none below the road that the path comes down on', () => {
    // a bridge that falls 1 in 10 away from the rider, who follows it 4 m above
    const falling: Slab = { x: 1000, z: 1000, u: 50, w: 6, bottom: 28.4, top: 30, ax: 0, az: -1, slope: -0.1 };
    const s = world([falling, { ...falling, z: 900, bottom: 18.4, top: 20 }]);
    expect(look(s, 36, -0.1, -0.1, 1020)).toBeNull();
    expect(look(s, 36, -0.16, -0.1, 1020)).toBeNull();
  });
  it('needs room', () => {
    expect(look(world([{ ...deck, bottom: ROOM - 0.5, top: ROOM + 1 }]), 2, 0)).toBeNull();
    expect(look(world([{ ...deck, bottom: 2, top: 10 }]), 5, 0)).toBeNull(); // a wall
  });
  it('is as low as the lowest of the carriageways side by side', () => {
    expect(look(world([deck, { ...deck, z: 985, bottom: 7.5, top: 9 }]), 4, 0)!.top).toBe(7.5);
    expect(look(world([deck, { ...deck, z: 985, bottom: 3, top: 4.5 }]), 4, 0)!.top).toBe(9); // another road far below counts by itself
  });
  it('is a tunnel mouth in front of a hill', () => {
    const tube: Zone = { x: 1000, z: 1000, u: 80, w: 5, floor: 4, height: 7, top: 50, kind: TUBE, ax: 0, az: 1 };
    const s = world([], [tube]);
    const o = s.opening(X0 + 1000, 8, Z0 + 1200, 0, -1, 0, 0, 300, (_x, z) => (z - Z0 > 1081 ? 4 : 50));
    expect(o).toEqual({ distance: 120, tunnel: true, top: 11 });
    // where the hill covers the end there is no mouth
    expect(s.opening(X0 + 1000, 8, Z0 + 1200, 0, -1, 0, 0, 300, () => 50)).toBeNull();
  });
});

describe('flying at a bridge', () => {
  const deck: Slab = { x: 1000, z: 1000, u: 400, w: 8, bottom: 8, top: 9.6 };
  const across = (y: number, v: number, pitch = 0, boxes = [deck]) => {
    const f = new Flight(envOf(world(boxes)));
    f.place(X0 + 1000, y, Z0 + 1150, 0, v);
    const at: number[] = [];
    for (let t = 0; t < 320 / v; t += STEP) {
      f.update(STEP, { ...idle, aim: { heading: 0, pitch } });
      if (Math.abs(f.state.z - Z0 - 1000) < 8) at.push(f.state.y);
    }
    return { low: Math.min(...at), high: Math.max(...at), contacts: f.info.contacts, z: f.state.z - Z0 };
  };
  it.each([12, 22, 35, 60])('leads under it at %i m/s when the path does', (v) => {
    const r = across(4, v);
    expect(r.high).toBeLessThan(7.2);
    expect(r.contacts).toBe(0);
    expect(r.z).toBeLessThan(900);
  });
  it.each([22, 35, 60])('leads over it at %i m/s when the path would end at the deck', (v) => {
    const r = across(8.8, v);
    expect(r.low).toBeGreaterThan(9.6);
    expect(r.contacts).toBe(0);
    expect(r.z).toBeLessThan(900);
  });
  it('lets the rider stand on it', () => {
    const f = new Flight(envOf(world([deck])));
    f.place(X0 + 700, 16, Z0 + 1000, Math.PI / 2, 8);
    f.state.target = 8;
    for (let t = 0; t < 14; t += STEP) (f.update(STEP, { ...idle, climb: -0.6 }), expect(f.state.y).toBeGreaterThan(9.6));
    expect(f.state.y).toBeLessThan(13);
  });
  it('cannot be flown through from below', () => {
    const f = new Flight(envOf(world([deck])), { assist: false });
    f.place(X0 + 700, 4, Z0 + 1000, Math.PI / 2, 20);
    let high = 0;
    for (let t = 0; t < 20; t += STEP) {
      f.update(STEP, { ...idle, climb: 0.7 });
      if (f.state.x - X0 < 1390) high = Math.max(high, f.state.y);
    }
    expect(high).toBeLessThan(8);
  });
});

describe('flying through a tunnel', () => {
  // a hill of 60 m with a road on level ground through it, 400 m long
  const hill = (_x: number, z: number) => 60 * Math.max(0, 1 - Math.pow((z - Z0 - 1200) / 210, 4));
  const tube: Zone = { x: 1000, z: 1200, u: 200, w: 5, floor: 0, height: 6.5, top: 0, kind: TUBE, ax: 0, az: 1 };
  const cut = (z: number): Zone => ({ x: 1000, z, u: 25, w: 7, floor: 0, kind: CUT, ax: 0, az: 1 });
  const s = world([], [tube, cut(1425), cut(975)]);
  it.each([15, 25, 42, 70])('works at %i m/s', (v) => {
    const f = new Flight(envOf(s, hill));
    f.place(X0 + 1001, 6, Z0 + 1700, 0, v);
    let inside = 0;
    for (let t = 0; t < 950 / v; t += STEP) {
      f.update(STEP, { ...idle, aim: { heading: 0, pitch: 0 } });
      if (envOf(s, hill).inside!(f.state.x, f.state.z, f.state.y) === 2) (inside += (v * STEP) / 400), expect(f.state.y).toBeGreaterThan(0.8), expect(f.state.y).toBeLessThan(5.8);
    }
    expect(inside).toBeGreaterThan(0.95);
    expect(f.state.z).toBeLessThan(Z0 + 900);
  });
  it('leaves the hill passable for those who come higher', () => {
    const f = new Flight(envOf(s, hill));
    f.place(X0 + 1001, 45, Z0 + 1700, 0, 30);
    let least = Infinity;
    for (let t = 0; t < 30; t += STEP) {
      f.update(STEP, { ...idle, aim: { heading: 0, pitch: 0 } });
      least = Math.min(least, f.state.y - hill(0, f.state.z));
    }
    expect(least).toBeGreaterThan(1.5);
    expect(f.info.contacts).toBe(0);
  });
});

describe('moving things', () => {
  it('are read from one file', () => {
    const head = new TextEncoder().encode(JSON.stringify({ a: { v: 1, i: 3, at: 0 }, b: { v: 2, i: 3, at: 28 } }));
    const n = Math.ceil((head.length + 4) / 4) * 4 - 4; // padded with blanks, so that what follows is aligned
    const buf = new ArrayBuffer(4 + n + 28 + 48);
    new DataView(buf).setUint32(0, n, true);
    new Uint8Array(buf, 4, n).fill(32).set(head);
    new Float32Array(buf, 4 + n, 3).set([1, 2, 3]);
    new Float32Array(buf, 4 + n + 28, 6).set([4, 5, 6, 7, 8, 9]);
    const m = readMovers(buf);
    expect(Object.keys(m)).toEqual(['a', 'b']);
    expect([...m.a.position]).toEqual([1, 2, 3]);
    expect([...m.b.position]).toEqual([4, 5, 6, 7, 8, 9]);
  });

  it('a flag hangs in still air and flies in a storm', () => {
    const angle = (v: number) => (droop(v, 2.3, 0.09) * 180) / Math.PI;
    expect(angle(0)).toBeCloseTo(90, 3);
    expect(angle(3)).toBeGreaterThan(65);
    expect(angle(20)).toBeLessThan(12);
    for (let v = 1; v < 30; v++) expect(angle(v)).toBeLessThan(angle(v - 1));
  });

  const flock = (kind: number, more: Partial<Flock> = {}): Flock => ({ x: 100, z: -200, y: 3, kind, n: 6, radius: 90, height: 20, seed: 5, birds: null, since: -1, side: 1, away: 0, ...more });
  const spot = (): Spot => ({ x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0, beat: 0, phase: 0 });
  const raft = Array.from({ length: 6 }, (_, i) => [i * 2, i % 3]);

  it.each([['storks', 0], ['ducks', 1], ['herons', 2], ['gulls', 3], ['pelicans', 4]] as const)('%s fly about as fast as they do in nature, head first', (_name, kind) => {
    const f = flock(kind, kind === 0 ? { height: 80 } : [1, 4].includes(kind) ? { birds: raft, radius: 120 } : {});
    const [a, b] = [spot(), spot()];
    for (let i = 0; i < 6; i++) for (let t = 8; t < 24; t += 1.7) {
      const time = f.birds ? 1000 : t;
      f.since = f.birds ? t : -1;
      flight(f, i, time, a);
      f.since = f.birds ? t + 0.05 : -1;
      flight(f, i, time + 0.05, b);
      const v = Math.hypot(b.x - a.x, b.z - a.z) / 0.05;
      expect(v).toBeGreaterThan(SPEED[kind] * 0.3);
      expect(v).toBeLessThan(SPEED[kind] * 1.75);
      const off = Math.abs(((Math.atan2(b.x - a.x, -(b.z - a.z)) - a.heading + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      expect(off).toBeLessThan(0.2);
      expect(Math.abs(a.bank)).toBeLessThanOrEqual(0.9);
      expect(a.y).toBeGreaterThan(3);
    }
  });

  it.each([['ducks', 1], ['pelicans', 4]] as const)('%s rest on the water, take wing and come back to their place', (_name, kind) => {
    expect(FLEE[kind]).toBeGreaterThan(30);
    const f = flock(kind, { birds: raft, radius: 120 });
    const s = spot();
    flight(f, 4, 50, s);
    expect(Math.hypot(s.x - f.x - 8, s.z - f.z - 1)).toBeLessThan(1.3);
    expect(s.y).toBeCloseTo(3.03, 1);
    expect(s.beat).toBe(-1);
    let top = 0;
    let last: [number, number, number] | null = null;
    for (let t = 0; t < round(f); t += 0.05) {
      f.since = t;
      flight(f, 4, 50 + t, s);
      top = Math.max(top, s.y);
      expect(s.y).toBeGreaterThan(2.9);
      if (last && t > 4) expect(Math.hypot(s.x - last[0], s.y - last[1], s.z - last[2])).toBeLessThan(SPEED[kind] * 0.05 * 2); // no jumps
      last = [s.x, s.y, s.z];
    }
    expect(top).toBeGreaterThan(3 + f.height * 0.5);
    f.since = -1;
    flight(f, 4, 50 + round(f), s);
    expect(Math.hypot(s.x - last![0], s.y - last![1], s.z - last![2])).toBeLessThan(2.5);
  });

  it('cabins of the cable car stay between the stations, three on either side', () => {
    const line = [0, 0, 60, 300, -100, 80, 6, 2.5];
    const L = Math.hypot(300, 100);
    let least = Infinity;
    for (let t = 0; t < 2 * (RIDE + WAIT); t += 0.5) {
      const six = cable(line, t);
      expect(six).toHaveLength(6);
      for (const [i, c] of six.entries()) {
        const m = (c.x * 300 - c.z * 100) / L;
        const side = (c.x * 100 + c.z * 300) / L;
        expect(m).toBeGreaterThan(4);
        expect(m).toBeLessThan(L - 4);
        expect(Math.abs(side)).toBeCloseTo(2.5, 5);
        expect(Math.sign(side)).toBe(i < 3 ? 1 : -1);
        least = Math.min(least, 60 + (20 * m) / L - c.y);
      }
      const next = cable(line, t + 0.1);
      for (let i = 0; i < 6; i++) expect(Math.hypot(next[i].x - six[i].x, next[i].z - six[i].z)).toBeLessThan(0.6); // 5 m/s at most
    }
    expect(least).toBeGreaterThanOrEqual(0); // the rope sags, it never rises
    // up and down take turns
    const [a, b] = [cable(line, 0), cable(line, RIDE + WAIT)];
    expect(a[0].x).toBeLessThan(20);
    expect(b[0].x).toBeGreaterThan(260);
  });
});

/** Keeps the list of boxes honest: what is near is returned, in world coordinates. */
it('solids near a place come in world coordinates', () => {
  const out: Box[] = [];
  const s = world([{ x: 100, z: 200, u: 10, w: 2, bottom: 1, top: 2, ax: 0, az: 1, slope: 0.1 }, { x: 900, z: 900, u: 10, w: 2, bottom: 1, top: 2 }]);
  s.boxes(X0 + 104, Z0 + 205, 5, out);
  expect(out).toEqual([{ x: X0 + 100, z: Z0 + 200, u: 10, ax: 0, az: 1, w: 2, bottom: 1, top: 2, slope: expect.closeTo(0.1, 5) }]);
  s.drop(`${IX}_${IZ}`);
  out.length = 0;
  s.boxes(X0 + 104, Z0 + 205, 5, out);
  expect(out).toEqual([]);
});
