import { describe, expect, it } from 'vitest';
import { Pacer } from '../../src/core/Pacer.ts';
import { FLOOR, Sharpness } from '../../src/core/Sharpness.ts';

/** When the browser asks for the next picture: when the last one is done (Safari), at the next whole beat of the display, or at every beat unless two pictures are waiting (Chrome). */
type Manner = 'follow' | 'whole' | 'queue';

/** A computer without a GPU timer. A picture costs `base + area * scale²` ms, `brake` is anything else that slows it down, and the clock counts whole milliseconds, as in Safari. */
class Computer {
  readonly pacer = new Pacer();
  readonly sharp = new Sharpness();
  gaps: number[] = [];
  scales: number[] = [];
  brake: () => number = () => 0;
  private t = 0;
  private free = 0;
  private shown = 0;

  constructor(readonly manner: Manner, public refresh: number, public base: number, public area: number) {}

  run(seconds: number): this {
    this.gaps = [];
    this.scales = [];
    const end = this.t + seconds * 1000;
    while (this.t < end) {
      const cost = Math.max(this.base + this.area * this.sharp.scale ** 2, this.brake());
      if (this.manner === 'queue') {
        this.t += this.refresh;
        if (this.free - this.t > cost) continue;
      } else this.t += this.manner === 'follow' ? Math.max(this.refresh, cost) : Math.ceil(cost / this.refresh) * this.refresh;
      if (!this.pacer.tick(Math.round(this.t), this.sharp.scale, 0)) continue;
      this.free = Math.max(this.free, this.t) + cost;
      this.gaps.push(this.t - this.shown);
      this.scales.push(this.sharp.scale);
      this.shown = this.t;
      this.sharp.byRhythm(this.pacer);
    }
    return this;
  }
  get rate(): number {
    return (1000 * this.gaps.length) / this.gaps.reduce((a, b) => a + b, 0);
  }
  /** Seconds in which the picture was softer than it could be. */
  get soft(): number {
    return this.gaps.reduce((s, g, i) => s + (this.scales[i] < 1 ? g : 0), 0) / 1000;
  }
}
const HZ60 = 1000 / 60;

describe('sharpness without a GPU timer', () => {
  it('stays at full resolution while the pictures come in time', () => {
    for (const manner of ['follow', 'whole', 'queue'] as const) {
      const c = new Computer(manner, HZ60, 3, 9).run(120);
      expect(c.soft, manner).toBe(0);
      expect(c.rate, manner).toBeCloseTo(60, 0);
    }
  });

  it('gives up sharpness when the GPU is steadily too slow, however the browser shows it', () => {
    for (const [manner, area] of [['follow', 38], ['follow', 17], ['whole', 38], ['whole', 22], ['queue', 38], ['queue', 21]] as const) {
      const c = new Computer(manner, HZ60, 3, area);
      const before = c.run(1).rate;
      c.run(11);
      expect(c.run(10).rate, `${manner}, ${3 + area} ms, before: ${before.toFixed(0)} per second`).toBeGreaterThan(57);
      // not softer than about two steps below what the GPU could do
      expect(c.sharp.scale, `${manner}, ${3 + area} ms`).toBeGreaterThanOrEqual(Math.max(FLOOR, 0.75 * Math.min(1, Math.sqrt((HZ60 - 3) / area))));
    }
  });

  it('helps even a computer that manages only eight pictures a second', () => {
    const c = new Computer('follow', HZ60, 5, 115);
    expect(c.run(2).rate).toBeLessThan(9);
    expect(c.run(30).sharp.scale).toBe(FLOOR);
    expect(c.rate).toBeGreaterThan(20);
  });

  it('stays sharp on a display that is no faster', () => {
    for (const refresh of [1000 / 30, 1000 / 50]) {
      const c = new Computer('whole', refresh, 3, 9);
      expect(c.run(12).soft, 'one short trial').toBeLessThan(5.5);
      expect(c.sharp.scale).toBe(1);
      expect(c.run(600).soft, 'and no other').toBe(0);
    }
  });

  it('comes through Low Power Mode, which halves the rate and gives it back', () => {
    const c = new Computer('follow', HZ60, 3, 9).run(20);
    c.refresh = 1000 / 30;
    expect(c.run(120).soft).toBeLessThan(6);
    expect(c.sharp.scale).toBe(1);
    c.refresh = HZ60;
    expect(c.run(60).soft).toBeLessThan(8);
    expect(c.rate).toBeGreaterThan(59);
    expect(c.sharp.scale).toBe(1);
  });

  it('does not make the picture soft for a brake that is not the GPU', () => {
    const c = new Computer('follow', HZ60, 3, 9);
    let seed = 5;
    c.brake = () => 25 + 8 * ((seed = (seed * 16807) % 2147483647) / 2147483647);
    c.run(600);
    expect(c.soft / 600).toBeLessThan(0.05);
  });

  it('takes a short hitch lightly', () => {
    const c = new Computer('follow', HZ60, 3, 9).run(10);
    c.brake = () => 60;
    c.run(1);
    c.brake = () => 0;
    c.run(30);
    expect(Math.min(...c.scales)).toBeGreaterThan(0.8);
    expect(c.sharp.scale).toBe(1);
  });

  it('is sharp again when the view gets easier', () => {
    const c = new Computer('follow', HZ60, 3, 38).run(30);
    expect(c.sharp.scale).toBeLessThan(0.7);
    c.area = 9;
    c.run(240);
    expect(c.sharp.scale).toBe(1);
    expect(c.rate).toBeGreaterThan(59);
  });
});
