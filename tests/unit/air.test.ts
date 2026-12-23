import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Air, covered, fairField, light, threshold } from '../../src/sky/Air.ts';
import { Field, type Air as Values } from '../../src/weather/field.ts';
import { Lightning } from '../../src/weather/Lightning.ts';
import { Precipitation } from '../../src/weather/Precipitation.ts';

const clear: Values = { low: 0, mid: 0, high: 0, base: 900, top: 1700, rain: 0, melt: 2500, haze: 0.05, floor: 0, deep: 900, windE: 3, windN: 0, aloftE: 5, aloftN: 0, temp: 12, snowline: 9000, thunder: 0 };
const field = (v: Partial<Values>) => {
  const f = new Field();
  f.fill({ ...clear, ...v });
  return f;
};
const low = new Vector3(0, 300, 0);
const NOON = 0.8;

describe('light under the clouds', () => {
  const all = (l: { sun: number; over: number; glow: number }) => {
    const direct = 0.86 * (1 - Math.exp(-6 * NOON));
    return direct * l.sun + (1 - direct) * (1 - l.over) + l.over * l.glow;
  };

  it('is all there below a clear sky and fades steadily as it closes', () => {
    expect(light(clear, NOON).below).toEqual({ sun: 1, over: 0, glow: 0 });
    let last = 1.001;
    for (const cover of [0, 0.25, 0.5, 0.75, 1]) {
      const l = light({ ...clear, low: cover }, NOON).below;
      expect(l.sun).toBeCloseTo(1 - cover, 6);
      expect(all(l)).toBeLessThan(last);
      last = all(l);
    }
    // an ordinary overcast lets a fifth to a third of the light through
    expect(last).toBeGreaterThan(0.18);
    expect(last).toBeLessThan(0.36);
  });

  it('is less under thick clouds than under thin ones, and undiminished above them', () => {
    const under = (top: number) => all(light({ ...clear, low: 1, top }, NOON).below);
    expect(under(6500)).toBeLessThan(under(2500));
    expect(under(2500)).toBeLessThan(under(1300));
    expect(all(light({ ...clear, low: 1 }, NOON).above)).toBeCloseTo(1, 2);
  });

  it('keeps shadows under a thin high veil, but not under closed middle clouds', () => {
    expect(light({ ...clear, high: 1 }, NOON).below.sun).toBeGreaterThan(0.5);
    expect(light({ ...clear, mid: 1 }, NOON).below.sun).toBeLessThan(0.01);
  });
});

describe('the state of the air', () => {
  it('turns cover into a threshold and back', () => {
    for (const share of [0.03, 0.1, 0.35, 0.6, 0.85, 0.97]) expect(covered(threshold(share))).toBeCloseTo(share, 6);
    expect(threshold(0)).toBeLessThanOrEqual(-0.5); // not a single cloud
  });

  it('is fair weather after the rider\'s setting without live data', () => {
    const air = new Air(0.36);
    air.update(1, low, NOON);
    expect(air.live).toBe(0);
    expect(air.light).toEqual({ sun: 1, over: 0, glow: expect.any(Number) }); // the light of an open sky
    expect(air.here.low).toBeCloseTo(fairField(0.36).at(0, 0).low, 5);
    air.fair = 0;
    air.update(1, low, NOON);
    expect(air.here.low).toBe(0);
    expect(Precipitation.rate(air, 300)).toBe(0);
  });

  it('changes gradually into the live weather and back', () => {
    const air = new Air(0);
    air.show(field({ low: 1, rain: 4 }), 10);
    const seen: number[] = [];
    for (let i = 0; i < 110; i++) {
      air.update(0.1, low, NOON);
      seen.push(air.here.low);
    }
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
      expect(seen[i] - seen[i - 1]).toBeLessThan(0.05);
    }
    expect([air.here.low, air.live]).toEqual([1, 1]);
    expect(air.light.sun).toBeCloseTo(0, 5);
    air.show(null, 5);
    for (let i = 0; i < 60; i++) air.update(0.1, low, NOON);
    expect([air.here.low, air.live, air.light.sun]).toEqual([0, 0, 1]);
  });

  it('is brighter the higher the rider climbs through the clouds', () => {
    const air = new Air(0);
    air.show(field({ low: 1, mid: 1, high: 0.5 }), 0);
    const at = (y: number) => {
      air.update(0.1, new Vector3(0, y, 0), NOON);
      return air.light.sun;
    };
    const [below, between, above] = [at(300), at(3000), at(6000)];
    expect(below).toBeLessThan(0.01);
    expect(between).toBeLessThan(0.05); // the middle clouds are still overhead
    expect(above).toBeGreaterThan(0.6);
  });

  it('rains below the clouds only', () => {
    const air = new Air(0);
    air.show(field({ low: 1, rain: 4, base: 700, top: 3000 }), 0);
    air.update(0.1, low, NOON);
    expect(Precipitation.rate(air, 300)).toBeCloseTo(4, 5);
    expect(Precipitation.rate(air, 700)).toBeCloseTo(4, 5);
    expect(Precipitation.rate(air, 2800)).toBeLessThan(1.5);
    expect(Precipitation.rate(air, 3100)).toBe(0);
  });
});

describe('lightning', () => {
  const run = (v: Partial<Values>, calm: boolean) => {
    const air = new Air(0);
    air.show(field(v), 0);
    air.update(0.1, low, NOON);
    let s = 5;
    const l = new Lightning(() => (s = (s * 48271) % 2147483647) / 2147483647);
    l.calm = calm;
    const at: number[] = [];
    let time = 0;
    let bright = 0;
    l.onFlash = () => at.push(time);
    for (; time < 1800; time += 1 / 30) {
      l.update(1 / 30, low, air);
      bright = Math.max(bright, l.uniforms.uFlashLight.value as number);
    }
    return { at, bright };
  };

  it('comes with thunderstorms only', () => {
    expect(run({ low: 1, rain: 9 }, false)).toEqual({ at: [], bright: 0 });
    expect(run({ low: 1, rain: 9, thunder: 1 }, false).at.length).toBeGreaterThan(50);
  });

  it('never flickers: at least four seconds between two flashes', () => {
    const { at, bright } = run({ low: 1, rain: 9, thunder: 1 }, false);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThan(3.9);
    expect(bright).toBeGreaterThan(0.1);
  });

  it('stays dark for people who asked for less motion, who still hear the thunder', () => {
    const { at, bright } = run({ low: 1, rain: 9, thunder: 1 }, true);
    expect(at.length).toBeGreaterThan(50);
    expect(bright).toBe(0);
  });
});
