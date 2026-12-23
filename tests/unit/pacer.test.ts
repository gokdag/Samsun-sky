import { describe, expect, it } from 'vitest';
import { Pacer } from '../../src/core/Pacer.ts';

/**
 * A display and a GPU: refreshes come at a fixed interval, the browser asks for a picture at a refresh unless two are
 * still being drawn, and its clock is off by up to 1.2 ms either way, as measured in Chrome on a 120 Hz MacBook Pro.
 */
class Screen {
  readonly pacer = new Pacer();
  /** Time each picture stood, in refresh-exact ms, and the time step the pacer gave for it. */
  stood: number[] = [];
  steps: number[] = [];
  t = 0;
  private free = 0;
  private seed = 7;
  private shown = 0;

  constructor(public hz: number, public gpu: number, private readonly known = true) {}

  private jitter(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed / 2147483647 - 0.5) * 2.4;
  }

  run(seconds: number, scale = 1): this {
    this.stood = [];
    this.steps = [];
    const end = this.t + seconds * 1000;
    const R = 1000 / this.hz;
    while (this.t < end) {
      this.t += R;
      if (this.free - this.t > this.gpu) continue;
      if (!this.pacer.tick(this.t + this.jitter(), scale, this.known ? this.gpu * 1.3 : 0)) continue;
      this.free = Math.max(this.free, this.t) + this.gpu;
      this.stood.push(this.t - this.shown);
      this.steps.push(this.pacer.dt * 1000);
      this.shown = this.t;
    }
    return this;
  }

  /** Share of pictures that stood longer or shorter than the one before. */
  get uneven(): number {
    return this.stood.filter((g, i) => i > 0 && Math.abs(g - this.stood[i - 1]) > 1).length / this.stood.length;
  }
  get rate(): number {
    return 1000 / (this.stood.reduce((a, b) => a + b, 0) / this.stood.length);
  }
}

describe('frame pacing', () => {
  it('draws at every refresh while the computer keeps up', () => {
    for (const hz of [60, 75, 120, 144]) {
      const s = new Screen(hz, 700 / hz).run(20);
      expect(s.pacer.every, `${hz} Hz`).toBe(1);
      expect(s.pacer.refresh, `${hz} Hz`).toBeCloseTo(1000 / hz, 1);
      expect(s.uneven).toBeLessThan(0.01);
    }
  });

  it('settles for a steady 60 when 120 is just out of reach', () => {
    const s = new Screen(120, 11);
    s.run(1);
    expect(s.uneven, 'the problem exists without it').toBeGreaterThan(0.3);
    s.run(3);
    s.run(10);
    expect(s.pacer.every).toBe(2);
    expect(s.uneven).toBeLessThan(0.01);
    expect(s.rate).toBeCloseTo(60, 0);
  });

  it('finds the fastest even rhythm on faster screens, never below 58 pictures a second by choice', () => {
    for (const [hz, gpu, every] of [[144, 10, 2], [165, 9, 2], [240, 7, 2]] as const) {
      const s = new Screen(hz, gpu);
      s.run(8);
      s.run(5);
      expect(s.pacer.every, `${hz} Hz, ${gpu} ms`).toBe(every);
      expect(s.uneven, `${hz} Hz, ${gpu} ms`).toBeLessThan(0.01);
      expect(s.rate).toBeGreaterThan(58);
    }
    // Two or three refreshes of 4 ms in turn go unnoticed, by the pacer as by the eye: still 90 pictures a second.
    expect(new Screen(240, 11).run(12).rate).toBeGreaterThan(80);
    for (const hz of [60, 75, 100]) expect(new Screen(hz, 25).run(20).pacer.every, `${hz} Hz`).toBe(1);
  });

  it('prefers a sharp picture at 60 to a blurred one at 120', () => {
    const s = new Screen(120, 6).run(5, 0.62);
    expect(s.pacer.every).toBe(2);
  });

  it('returns to the fast rhythm once there is room again', () => {
    const s = new Screen(120, 11).run(8);
    expect(s.pacer.every).toBe(2);
    s.gpu = 5;
    expect(s.run(40).pacer.every).toBe(1);
  });

  it('does not keep trying what keeps failing', () => {
    const s = new Screen(120, 11, false);
    let tries = 0;
    let before = 1;
    for (let i = 0; i < 1200; i++) {
      s.run(0.5);
      if (s.pacer.every < before) tries++;
      before = s.pacer.every;
    }
    expect(tries).toBeGreaterThan(1);
    expect(tries).toBeLessThan(7);
  });

  it('moves time in even steps and loses none of it', () => {
    for (const [hz, gpu] of [[60, 9], [120, 6]] as const) {
      const s = new Screen(hz, gpu).run(3);
      s.run(20);
      const R = 1000 / hz;
      const worst = Math.max(...s.steps.map((d) => Math.abs(d - R)));
      expect(worst, `${hz} Hz`).toBeLessThan(0.15);
      const sum = s.steps.reduce((a, b) => a + b, 0);
      const real = s.stood.reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - real), `${hz} Hz`).toBeLessThan(3);
    }
  });

  it('keeps true time when the window moves to another screen', () => {
    const s = new Screen(60, 5).run(5);
    s.hz = 120;
    s.run(15);
    const sum = s.steps.reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 15000)).toBeLessThan(20);
    expect(s.pacer.refresh).toBeCloseTo(8.33, 1);
    s.hz = 60;
    s.run(25);
    expect(s.pacer.refresh).toBeCloseTo(16.67, 1);
    expect(s.pacer.every).toBe(1);
    expect(Math.abs(s.steps.reduce((a, b) => a + b, 0) - 25000)).toBeLessThan(20);
  });

  it('treats a hidden tab as a pause', () => {
    const s = new Screen(120, 5).run(4);
    s.t += 60_000;
    s.run(0.05);
    expect(Math.max(...s.steps)).toBeLessThanOrEqual(100);
    expect(s.run(4).pacer.every).toBe(1);
  });

  it('leaves browsers without a frame limit alone', () => {
    expect(new Screen(1400, 0.1).run(5).pacer.every).toBe(1);
  });

  it('reports how long pictures stand, soon enough even when they are few', () => {
    const s = new Screen(60, 5).run(4);
    expect(s.pacer.rhythm.beat).toBeCloseTo(1000 / 60, 0);
    const slow = new Screen(20, 5).run(3.4);
    expect(slow.pacer.rhythm.beat).toBeCloseTo(50, 0);
    expect(slow.pacer.verdicts).toBe(2);
  });
});
