import { Vector4, type IUniform, type Vector3 } from 'three';
import type { Air } from '../sky/Air.ts';

/** How far away a flash still counts, metres, and the mean time between two flashes in the middle of a thunderstorm, seconds. */
const REACH = 16000;
const MEAN = 13;

/**
 * Flashes inside the clouds where a thunderstorm is reported. Time and place of the single flash are invented.
 *
 * They are kept gentle on purpose: two soft pulses at most, never less than four seconds apart, and none at all for people who
 * have asked their system for less motion. The thunder is left to them.
 */
export class Lightning {
  readonly uniforms: Record<string, IUniform>;
  /** A flash so many metres away; the thunder needs three seconds for each kilometre. */
  onFlash: ((distance: number) => void) | null = null;
  /** Light shows are off for those who asked for less motion. */
  calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly flash = new Vector4(0, 0, 1 / 3500 ** 2, 0);
  private readonly light: IUniform<number> = { value: 0 };
  private at = { x: 0, z: 0 };
  private age = 99;
  private wait = 6;
  private twice = 0;
  private near = 0;

  constructor(private readonly random: () => number = Math.random) {
    this.uniforms = { uFlash: { value: this.flash }, uFlashLight: this.light };
  }

  update(dt: number, p: Vector3, air: Air): void {
    this.age += dt;
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = 1;
      // a place somewhere around the rider; it only flashes if there is a thunderstorm
      const a = this.random() * Math.PI * 2;
      const d = REACH * Math.sqrt(this.random());
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      const v = air.sample(x, z);
      if (this.random() < (air.live * v.thunder) / MEAN) {
        this.at = { x, z };
        this.age = 0;
        this.wait = 4 + 3 * this.random();
        this.twice = this.random() < 0.5 ? 0.22 + 0.15 * this.random() : 0;
        this.near = 1 / (1 + (d / 5000) ** 2);
        this.onFlash?.(Math.hypot(d, 2500));
      }
    }
    const pulse = (t: number) => (t < 0 ? 0 : Math.min(1, t / 0.04) * Math.exp(-t / 0.13));
    const k = this.calm ? 0 : Math.max(pulse(this.age), this.twice ? 0.7 * pulse(this.age - this.twice) : 0);
    this.flash.set(this.at.x - p.x, this.at.z - p.z, this.flash.z, k < 0.004 ? 0 : k * 2.6);
    this.light.value = k < 0.004 ? 0 : k * this.near * 0.9;
  }
}
