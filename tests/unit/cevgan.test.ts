import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Director } from '../../src/cevgan/Director.ts';
import { Escort } from '../../src/cevgan/Escort.ts';
import { readFigures, readSpectators } from '../../src/cevgan/figures.ts';
import { lit } from '../../src/cevgan/Floodlights.ts';
import { Game, TICK } from '../../src/cevgan/Game.ts';
import { hall, walls } from '../../src/cevgan/hall.ts';
import { MAT } from '../../src/cevgan/kit.glsl.ts';
import { ARENA, ARENA_GLSL, intoPitch, outOfPitch, toPitch, toWorld } from '../../src/cevgan/pitch.ts';
import { Body } from '../../src/cevgan/rig.ts';
import { KITE, ROOM, TEAMS } from '../../src/cevgan/rules.ts';
import { seat, SEATS, type Bowl } from '../../src/cevgan/stands.ts';
import { add, dist, inward, len, outward } from '../../src/cevgan/vec.ts';
import { rotate } from '../../src/flight/Rig.ts';
import { wrap, type FlightState } from '../../src/flight/Flight.ts';

const DATA = join(import.meta.dirname, '..', '..', 'public', 'data', 'match');
const data = existsSync(join(DATA, 'figures.bin'));
const unpack = (name: string): ArrayBuffer => {
  const b = inflateSync(readFileSync(join(DATA, name)));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const part = (list: number[], k: number) => [...list].sort((a, b) => a - b)[Math.floor(k * (list.length - 1))];

describe('the match', () => {
  /** Whole matches, watched from outside. */
  const matches = [1, 2, 3, 4, 5, 6].map((seed) => {
    const g = new Game(seed);
    const m = { goals: 0, shots: 0, saves: 0, passes: 0, arrived: 0, bumps: 0, still: 0, fastest: 0, gap: 99, high: 0, ball: 99, close: 0, looks: 0, broken: false, seconds: 0 };
    let still = 0;
    for (let i = 0; g.phase !== 'end' && i < 60 * 1500; i++) {
      g.update(TICK * 1.0001);
      const events = g.take();
      m.seconds += TICK;
      if (g.phase === 'play') m.still = Math.max(m.still, (still = events.some((h) => h.kind === 'hit' || h.kind === 'trap' || h.kind === 'save') ? 0 : still + TICK));
      if (g.phase === 'play') m.ball = Math.min(m.ball, walls(g.ball.p).gap);
      for (const p of g.players) m.gap = Math.min(m.gap, walls(p.p).gap);
      if (i % 20) continue;
      m.looks++;
      for (const p of g.players) {
        m.fastest = Math.max(m.fastest, len(p.v));
        m.broken ||= !Number.isFinite(p.p.x + p.p.y + p.p.z + p.heading + p.pitch + p.bank + p.roll);
        m.high = Math.max(m.high, p.p.y);
        for (const q of g.players) if (q.id > p.id && dist(p.p, q.p) < 0.7) m.close++;
      }
    }
    Object.assign(m, { goals: g.score[0] + g.score[1], shots: g.stats.shots, saves: g.stats.saves, passes: g.stats.passes, arrived: g.stats.arrived, bumps: g.stats.bumps });
    return { g, ...m };
  });
  const mean = (k: 'goals' | 'shots' | 'saves' | 'passes' | 'arrived' | 'bumps') => matches.reduce((s, m) => s + m[k], 0) / matches.length;

  it('comes to its end, every time', () => {
    for (const m of matches) {
      expect(m.g.phase).toBe('end');
      expect(m.seconds).toBeGreaterThan(480);
      expect(m.seconds).toBeLessThan(900);
    }
  });

  it('never stands still', () => {
    for (const m of matches) expect(m.still).toBeLessThan(9);
  });

  it('is worth watching: goals, saves, passes that arrive', () => {
    expect(mean('goals')).toBeGreaterThan(2);
    expect(mean('goals')).toBeLessThan(8);
    expect(mean('shots')).toBeGreaterThan(25);
    expect(mean('saves')).toBeGreaterThan(5);
    expect(mean('arrived') / mean('passes')).toBeGreaterThan(0.55);
    expect(mean('bumps')).toBeLessThan(45);
  });

  it('stays between the stands, and the players keep apart', () => {
    for (const m of matches) {
      expect(m.broken).toBe(false);
      expect(m.fastest).toBeLessThan(33);
      expect(m.gap).toBeGreaterThan(1.3);
      expect(m.ball).toBeGreaterThan(0.6);
      expect(m.high).toBeLessThan(ROOM.high + 2);
      expect(m.close / m.looks).toBeLessThan(0.02);
    }
  });

  it('begins again by itself', () => {
    const { g } = matches[0];
    for (let i = 0; i < 60 * 40 && g.phase === 'end'; i++) g.update(TICK);
    expect(g.phase).not.toBe('end');
    expect(g.score).toEqual([0, 0]);
    for (let i = 0; i < 60 * 30; i++) g.update(TICK);
    expect(g.phase).toBe('play');
  });

  it('goes the same way for the same seed', () => {
    const [a, b] = [new Game(9), new Game(9)];
    for (let i = 0; i < 60 * 60; i++) a.update(TICK), b.update(TICK);
    expect(a.ball.p).toEqual(b.ball.p);
    expect(a.players.map((p) => p.p)).toEqual(b.players.map((p) => p.p));
  });

  it('has two teams of five with names and numbers of their own', () => {
    const all = TEAMS.flatMap((t) => t.people);
    expect(TEAMS.map((t) => t.people.length)).toEqual([5, 5]);
    expect(new Set(all.map((p) => p.name)).size).toBe(10);
    for (const t of TEAMS) expect(new Set(t.people.map((p) => p.number)).size).toBe(5);
  });

  it('flies round a rider in the middle of the pitch', () => {
    const g = new Game(5);
    const near: number[] = [];
    for (let i = 0; i < 60 * 120; i++) {
      g.guest = { p: { x: 4 * Math.sin(i / 400), y: 12, z: 10 * Math.sin(i / 700) }, v: { x: 0, y: 0, z: 0 }, beside: null };
      g.update(TICK);
      if (i > 300) near.push(Math.min(...g.players.map((p) => dist(p.p, g.guest!.p))));
    }
    expect(part(near, 0)).toBeGreaterThan(1);
    expect(part(near, 0.02)).toBeGreaterThan(2);
    expect(g.stats.hits).toBeGreaterThan(20); // and the match goes on
  });
});

describe('the pitch', () => {
  it('leads into the world and back', () => {
    const p = { x: 12, y: 8, z: -31 };
    const back = toPitch(toWorld(p));
    for (const k of ['x', 'y', 'z'] as const) expect(back[k]).toBeCloseTo(p[k], 6);
    const v = intoPitch(outOfPitch(p));
    for (const k of ['x', 'y', 'z'] as const) expect(v[k]).toBeCloseTo(p[k], 6);
  });

  it('turns bodies the way the broom of the rider turns', () => {
    for (const [h, p, b] of [[0.4, 0.2, -0.7], [2.9, -0.5, 1.1], [-1.7, 0.9, 0.3]]) {
      const v = { x: 0.3, y: -0.8, z: 1.4 };
      const [x, y, z] = rotate(h, p, b, v.x, v.y, v.z);
      const o = outward(h, p, b, v);
      expect(o.x).toBeCloseTo(x, 6);
      expect(o.y).toBeCloseTo(y, 6);
      expect(o.z).toBeCloseTo(z, 6);
      const i = inward(h, p, b, o);
      for (const k of ['x', 'y', 'z'] as const) expect(i[k]).toBeCloseTo(v[k], 6);
    }
  });

  it('knows how far the stands, the roof and the kites are', () => {
    const at = (x: number, y: number, z: number) => {
      const p = toWorld({ x, y, z });
      return hall(p.x, p.y, p.z);
    };
    expect(at(0, 10, 0)!.gap).toBeCloseTo(10, 3); // the grass is nearest
    expect(at(0, 25, 0)!.gap).toBeGreaterThan(20);
    expect(at(0, KITE.y, -KITE.z)!.gap).toBeLessThan(0.5);
    // towards the east stand it gets narrower, and the way out points back to the pitch
    const [a, b] = [at(38, 9, 0)!.gap, at(41, 3, 0)!];
    expect(b.gap).toBeLessThan(a);
    expect(intoPitch({ x: b.nx, y: b.ny, z: b.nz }).x).toBeLessThan(-0.2);
    // the corners are round: what is open along the sides lies among the spectators there
    expect(walls({ x: 40, y: 3, z: 0 }).gap).toBeGreaterThan(2);
    expect(walls({ x: 40, y: 3, z: 60 }).gap).toBeLessThan(0);
    // nothing in the open air above
    expect(at(0, 60, 0)).toBeNull();
    expect(at(400, 10, 0)).toBeNull();
  });

  it('switches the banks of lamps on one after another, in the picture as in the light on the grass', () => {
    expect(ARENA_GLSL).toMatch(/0\.22/);
    expect(ARENA_GLSL).toMatch(/0\.34/);
    for (const k of [0, 1, 2, 3]) {
      expect(lit(k, 0)).toBe(0);
      expect(lit(k, 1)).toBe(1);
    }
    expect(lit(0, 0.3)).toBeGreaterThan(lit(1, 0.3));
    expect(lit(1, 0.5)).toBeGreaterThan(lit(3, 0.5));
  });
});

describe('flying beside a player', () => {
  it.each([2, 4, 6, 8])('keeps to player %i without turning the head too fast', (who) => {
    const g = new Game(who + 3);
    for (let i = 0; i < 60 * 14; i++) g.update(TICK);
    const p = g.players[who];
    const s = toWorld({ x: p.p.x * 0.5, y: 12, z: p.p.z * 0.5 });
    let o = { x: s.x, y: s.y, z: s.z, vx: 0, vy: 0, vz: 0, heading: 0, pitch: 0, bank: 0, target: 12 } as FlightState;
    const e = new Escort();
    e.begin(p, o, 0, 0);
    const [far, turn, off]: number[][] = [[], [], []];
    let last = 0;
    const hits = g.stats.hits;
    for (let i = 0; i < 60 * 45; i++) {
      g.guest = { p: toPitch(o), v: intoPitch({ x: o.vx, y: o.vy, z: o.vz }), beside: p };
      g.update(TICK);
      o = e.move(o, g, TICK);
      const eye = e.gaze(o, g, TICK);
      if (i > 240) {
        const q = toPitch(o);
        far.push(dist(q, p.p));
        turn.push((Math.abs(wrap(eye.heading - last)) / TICK) * 57.3);
        const to = outOfPitch({ x: p.p.x - q.x, y: p.p.y - q.y, z: p.p.z - q.z });
        off.push(Math.abs(wrap(Math.atan2(to.x, -to.z) - eye.heading)) * 57.3);
        expect(hall(o.x, o.y, o.z)!.gap).toBeGreaterThan(0.2);
      }
      last = eye.heading;
    }
    expect(part(far, 0.5)).toBeLessThan(4.5);
    expect(part(far, 0.9)).toBeLessThan(8); // more only on the way round a kite
    expect(part(far, 1)).toBeLessThan(25);
    expect(part(far, 0)).toBeGreaterThan(1.2);
    expect(part(turn, 0.5)).toBeLessThan(45);
    expect(part(turn, 0.95)).toBeLessThan(110);
    expect(part(off, 0.95)).toBeLessThan(35); // still in the picture
    expect(g.stats.hits).toBeGreaterThan(hits + 5);
  });

  it('takes the player the rider looks at', () => {
    const g = new Game(3);
    for (let i = 0; i < 60 * 12; i++) g.update(TICK);
    const o = { ...toWorld({ x: 0, y: 12, z: 0 }), vx: 0, vy: 0, vz: 0, heading: 0, pitch: 0, bank: 0, target: 0 } as FlightState;
    for (const p of g.players) {
      const to = outOfPitch({ x: p.p.x, y: p.p.y - 12, z: p.p.z });
      const heading = Math.atan2(to.x, -to.z);
      const pitch = Math.atan2(to.y, Math.hypot(to.x, to.z));
      const q = new Escort().pick(g, o, heading, pitch, 200, null)!;
      const angle = (r: typeof p) => Math.acos(Math.min(1, (r.p.x * p.p.x + (r.p.y - 12) * (p.p.y - 12) + r.p.z * p.p.z) / Math.hypot(r.p.x, r.p.y - 12, r.p.z) / Math.hypot(p.p.x, p.p.y - 12, p.p.z)));
      expect(angle(q)).toBeLessThan(0.35);
    }
  });
});

describe('the match camera', () => {
  it.each([1, 4])('follows match %i with what matters in the picture', (seed) => {
    const g = new Game(seed);
    const d = new Director();
    const [seen, turn]: number[][] = [[], []];
    let slow = 0;
    let close = 99;
    let [was, cuts] = [0, 0];
    const kinds = new Set<string>();
    for (let i = 0; i < 60 * 180; i++) {
      g.update(TICK * d.pace);
      for (const h of g.take()) d.hear(h, g);
      d.update(TICK, g);
      const v = d.view;
      kinds.add(d.shot);
      if (d.pace < 0.5) slow++;
      expect(Number.isFinite(v.x + v.y + v.z + v.heading + v.pitch + v.roll + v.fov)).toBe(true);
      const hero = (d as unknown as { hero: { p: typeof g.ball.p } }).hero;
      const s = toWorld(d.shot === 'cheer' ? g.scorer!.p : d.shot === 'chase' ? hero.p : g.ball.p);
      const [x, y, z] = [s.x - v.x, s.y - v.y, s.z - v.z];
      const c = (x * Math.sin(v.heading) * Math.cos(v.pitch) + y * Math.sin(v.pitch) - z * Math.cos(v.heading) * Math.cos(v.pitch)) / Math.hypot(x, y, z);
      seen.push((Math.acos(Math.min(1, c)) * 180) / Math.PI < v.fov * 0.62 ? 1 : 0);
      close = Math.min(close, hall(v.x, v.y, v.z)?.gap ?? 99);
      if (cuts === d.cuts) turn.push((Math.abs(wrap(v.heading - was)) / TICK) * 57.3);
      [cuts, was] = [d.cuts, v.heading];
    }
    expect(seen.reduce((a, b) => a + b, 0) / seen.length).toBeGreaterThan(0.88);
    expect(close).toBeGreaterThan(0.5);
    expect(part(turn, 0.98)).toBeLessThan(170);
    expect(d.cuts).toBeGreaterThan(15);
    expect(d.cuts).toBeLessThan(90);
    expect(slow / 60).toBeGreaterThan(5); // slow motion for the shots
    expect(kinds.size).toBeGreaterThanOrEqual(3);
  });
});

describe.runIf(data)('the figures', () => {
  const f = data ? readFigures(unpack('figures.bin')) : null!;

  it('are ten people with bodies of their own', () => {
    expect(f.people).toHaveLength(10);
    const tall = f.people.map((p) => p.joints[4][1]);
    expect(new Set(tall.map((v) => v.toFixed(2))).size).toBeGreaterThan(5);
  });

  it('keep hold of the broom with the left hand', () => {
    const g = new Game(4);
    const bodies = g.players.map((p, i) => new Body(f.people[i], f.line, f.crook, p.who.role === 'agci', i));
    let [off, all] = [0, 0];
    for (let i = 0; i < 60 * 60; i++) {
      g.update(TICK);
      bodies.forEach((b, k) => {
        const p = g.players[k];
        b.update(TICK, p, g);
        for (const v of b.bones) if (!Number.isFinite(v.x + v.y + v.z + v.w)) throw new Error(`${p.who.name} is out of joint after ${i} pictures`);
        if (i < 120 || p.swing || p.cheer > 0.02 || (b as unknown as { free: number }).free > 0.05) return;
        const [h, j] = [b.now[13], b.joints[13]];
        all++;
        if (Math.hypot(h.x - j.x, h.y - j.y, Math.min(0, h.z - j.z)) > 0.02 || h.z - j.z > 0.31) off++;
      });
    }
    expect(all).toBeGreaterThan(10000);
    expect(off / all).toBeLessThan(0.01);
  });

  it('strike the ball with the crook of the stick, without a jerk in slow motion', () => {
    const g = new Game(4);
    const bodies = g.players.map((p, i) => new Body(f.people[i], f.line, f.crook, p.who.role === 'agci', i));
    const [miss, step, hop]: number[][] = [[], [], []];
    const last = bodies.map(() => ({ x: 0, y: 0, z: 0 }));
    let past = g.now(g.ball);
    const dt = 0.3 / 60;
    for (let i = 0; i < 60 * 330; i++) {
      g.update(dt);
      const hits = g.take().filter((h) => h.kind === 'hit' && (h.stroke === 'shot' || h.stroke === 'pass'));
      const ball = g.now(g.ball);
      if (g.phase === 'play') hop.push(dist(ball, past));
      past = ball;
      bodies.forEach((b, k) => {
        const p = g.players[k];
        b.update(dt, p, g);
        const m = p.between(g.share);
        if (p.swing?.kind === 'shot' && m.t > 0.2 && m.t < 0.5) step.push(dist(b.crook, last[k]));
        Object.assign(last[k], { x: b.crook.x, y: b.crook.y, z: b.crook.z });
        for (const h of hits) if (h.player === p) {
          miss.push(dist(add(outward(m.heading, m.pitch, m.bank, b.crook), m.p), h.at));
          expect(dist(ball, h.at)).toBeLessThan(0.35); // the ball leaves from there in the same picture
        }
      });
    }
    expect(miss.length).toBeGreaterThan(20);
    expect(part(miss, 0.5)).toBeLessThan(0.1);
    expect(part(miss, 0.9)).toBeLessThan(0.3);
    expect(step.filter((s) => s < 0.004).length / step.length).toBeLessThan(0.05);
    expect(part(step, 0.98)).toBeLessThan(0.25);
    expect(part(hop, 1)).toBeLessThan(0.5);
  });

  it('wear what the shaders think they wear', () => {
    const py = readFileSync(join(import.meta.dirname, '..', '..', 'pipeline', 'match', 'props.py'), 'utf8');
    const list = /^MAT = dict\((.+)\)/m.exec(py)![1].split(', ').map((s) => s.split('='));
    expect(Object.fromEntries(list.map(([k, v]) => [k, Number(v)]))).toEqual(MAT);
  });
});

describe.runIf(data)('the crowd', () => {
  const bowl = data ? (JSON.parse(readFileSync(join(DATA, 'bowl.json'), 'utf8')) as Bowl) : null!;

  it('fills 33,919 seats with 20,167 people, none of them in the air', () => {
    const { blocks, people } = seat(bowl);
    expect(people).toBe(20167);
    expect(SEATS).toBeGreaterThanOrEqual(33919);
    expect(blocks.reduce((n, b) => n + b.seats.length / 4, 0)).toBe(33919);
    for (const b of blocks) for (let i = 0; i < b.count; i++) if (!(b.place[i * 4 + 1] > -2 && b.place[i * 4 + 1] < 27)) throw new Error('somebody sits in the air');
  });

  it('has bodies to draw', () => {
    const s = readSpectators(unpack('crowd.bin'));
    expect(s.levels.length).toBeGreaterThanOrEqual(2);
    for (const l of s.levels) expect(l.index.length % 3).toBe(0);
  });
});

it('the stadium stands where the match is played', () => {
  const p = toWorld({ x: 0, y: 0, z: 0 });
  expect(p).toMatchObject({ x: ARENA.x, y: ARENA.y, z: ARENA.z });
});
