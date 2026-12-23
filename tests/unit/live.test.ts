import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Weather } from '../../src/weather/collect.ts';
import { CHANNELS, Field, GRID } from '../../src/weather/field.ts';
import { Live, pack, unpack, type Outside } from '../../src/weather/Live.ts';

const MINUTE = 60_000;
const START = Date.parse('2026-12-16T12:10:00Z');
const weather = (time: number, low = 0.5): Weather => {
  const f = new Field();
  f.each((_, c) => CHANNELS.forEach((k, i) => (f.data[c * CHANNELS.length + i] = k === 'low' ? low : k === 'base' ? 500 + c : -i)));
  return { data: f.data, model: time, satellite: time - 20 * MINUTE, airports: [{ id: 'LTFH', time: time - 10 * MINUTE }] };
};

/** The outside world under control: a clock, a storage and services that answer when told to. */
class World implements Outside {
  time = START;
  store: string | null = null;
  waiting: { done(w: Weather): void; fail(e: Error): void }[] = [];
  asked = 0;
  ask = () => {
    this.asked++;
    return new Promise<Weather>((done, fail) => this.waiting.push({ done, fail }));
  };
  now = () => this.time;
  random = () => 0.5;
  read = () => this.store;
  write = (t: string) => void (this.store = t);
  async answer(w: Weather | Error): Promise<void> {
    const q = this.waiting.shift()!;
    if (w instanceof Error) q.fail(w);
    else q.done(w);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
}

const setup = (world = new World()) => {
  const shown: [Field | null, number][] = [];
  let resets = 0;
  const live = new Live({ air: { show: (f, s) => void shown.push([f, s]) }, clouds: { reset: () => void resets++ } }, world);
  return { world, live, shown, resets: () => resets };
};

beforeEach(() => void vi.spyOn(console, 'info').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

describe('live weather', () => {
  it('asks once, shows the answer slowly and asks again after a quarter of an hour', async () => {
    const { world, live, shown } = setup();
    live.on = true;
    expect(live.state).toBe('wait');
    live.tick(true);
    live.tick(true);
    expect(world.asked).toBe(1);
    await world.answer(weather(START));
    expect(live.state).toBe('live');
    expect(shown).toHaveLength(1);
    expect(shown[0][1]).toBeGreaterThan(5); // seconds: nothing jumps during the flight
    world.time += 14 * MINUTE;
    live.tick(true);
    expect(world.asked).toBe(1);
    world.time += 5 * MINUTE;
    live.tick(true);
    expect(world.asked).toBe(2);
    await world.answer(weather(world.time, 0.9));
    expect(shown[1][0]!.at(0, 0).low).toBeCloseTo(0.9, 5);
    expect(shown[1][1]).toBeGreaterThan(30);
  });

  it('changes at once while nobody flies', async () => {
    const { world, live, shown, resets } = setup();
    live.still = () => true;
    live.on = true;
    live.tick(true);
    await world.answer(weather(START));
    expect([shown[0][1], resets()]).toEqual([0, 1]);
  });

  it('does not ask for a page that nobody sees', () => {
    const { world, live } = setup();
    live.on = true;
    live.tick(false);
    expect(world.asked).toBe(0);
    live.tick(true);
    expect(world.asked).toBe(1);
  });

  it('is patient with silent services: 2, 5, 15 and again 15 minutes', async () => {
    const { world, live, shown } = setup();
    live.on = true;
    live.tick(true);
    for (const [i, pause] of [2, 5, 15, 15].entries()) {
      await world.answer(new Error('no answer'));
      expect(live.state).toBe('none');
      world.time += pause * MINUTE - 1000;
      live.tick(true);
      expect(world.asked).toBe(i + 1);
      world.time += 1000;
      live.tick(true);
      expect(world.asked).toBe(i + 2);
    }
    expect(shown).toHaveLength(0); // the rider's own clouds stay
    await world.answer(weather(world.time));
    expect(live.state).toBe('live');
  });

  it('keeps the last weather for two hours when the services fall silent, not longer', async () => {
    const { world, live, shown } = setup();
    live.on = true;
    live.tick(true);
    await world.answer(weather(START));
    world.time += 20 * MINUTE;
    live.tick(true);
    await world.answer(new Error('no answer'));
    expect(live.state).toBe('live');
    world.time = START + 119 * MINUTE;
    live.tick(false);
    expect(live.state).toBe('live');
    world.time = START + 121 * MINUTE;
    live.tick(false);
    expect(live.state).toBe('wait');
    expect(live.field).toBeNull();
    expect(shown.at(-1)![0]).toBeNull();
  });

  it('starts with what the last visit left, if that is fresh', async () => {
    const world = new World();
    world.store = pack(weather(START - 10 * MINUTE));
    const { live, shown } = setup(world);
    live.on = true;
    expect(live.state).toBe('live');
    expect(shown).toHaveLength(1);
    live.tick(true);
    expect(world.asked).toBe(0); // and leaves the services alone until it is a quarter of an hour old
    world.time += 6 * MINUTE;
    live.tick(true);
    expect(world.asked).toBe(1);

    for (const old of [pack(weather(START - 125 * MINUTE)), pack(weather(START + 5 * 60 * MINUTE)), 'nonsense', '']) {
      const w = new World();
      w.store = old;
      const later = setup(w);
      later.live.on = true;
      expect(later.live.state).toBe('wait');
      later.live.tick(true);
      expect(w.asked).toBe(1);
    }
  });

  it('gives the sky back to the rider when switched off, even if an answer is still on its way', async () => {
    const { world, live, shown } = setup();
    live.on = true;
    live.tick(true);
    live.on = false;
    expect(live.state).toBe('off');
    expect(shown.at(-1)![0]).toBeNull();
    await world.answer(weather(START));
    expect(live.state).toBe('off');
    expect(shown.at(-1)![0]).toBeNull();
    world.time += 60 * MINUTE;
    live.tick(true);
    expect(world.asked).toBe(1);
  });
});

describe('the kept copy', () => {
  it('returns every value nearly unchanged', () => {
    const w = weather(START);
    const back = unpack(pack(w))!;
    expect({ ...back, data: null }).toEqual({ ...w, data: null });
    const range = GRID.w * GRID.h; // of the base, the widest one
    let worst = 0;
    w.data.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - back.data[i]))));
    expect(worst).toBeLessThan(range / 65535);
  });

  it('is not used if it is damaged or from another version', () => {
    const text = pack(weather(START));
    const o = JSON.parse(text) as Record<string, unknown>;
    for (const bad of [text.slice(0, -50), JSON.stringify({ ...o, grid: '0,0,1,1,1' }), JSON.stringify({ ...o, channels: 'low' }), JSON.stringify({ ...o, data: 'AAAA' }), JSON.stringify({ ...o, airports: null }), 'null', '{}']) expect(unpack(bad)).toBeNull();
  });
});
