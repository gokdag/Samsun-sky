import type { Wind } from './Wind.ts';

/** Partials of a small cast bell: pitch, strength and ringing time relative to the lowest. */
const PARTIALS = [[1, 1, 1], [2.04, 0.55, 0.72], [2.93, 0.4, 0.5], [4.17, 0.26, 0.32], [5.43, 0.16, 0.2]];
/** Notes the bells on the broom can sound (Hz). */
const NOTES = [1568, 1760, 2093, 2349, 2637, 3136];
/** Answer to a greeting: which note, and when. */
const ANSWER = [[0, 0], [2, 0.17], [1, 0.34], [3, 0.62], [5, 0.79], [4, 1.12]];

/** The copper bells on Yelkovan's broom: they tell where to look before anything can be seen. No samples are used. */
export class Bells {
  private quiet = 0;

  constructor(private readonly wind: Wind) {}

  /** side: -1 left .. 1 right; far: metres. */
  private strike(note: number, loud: number, side: number, far: number, delay: number): void {
    const out = this.wind.output;
    if (!out) return;
    const { ctx: c, to } = out;
    const t = c.currentTime + delay;
    const level = (loud * 0.7) / (1 + far / 60); // carries further than a real bell would through this wind
    if (level < 0.025) return;
    const air = c.createBiquadFilter();
    air.type = 'lowpass';
    air.frequency.value = 1500 + 11000 * Math.exp(-far / 110);
    const pan = c.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, side)) * 0.85;
    air.connect(pan).connect(to);
    let last: OscillatorNode | null = null;
    for (const [ratio, strength, ring] of PARTIALS) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.value = note * ratio;
      const long = 1.1 * ring;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level * strength * 0.16, t + 0.004);
      g.gain.exponentialRampToValueAtTime(1e-4, t + long);
      o.connect(g).connect(air);
      o.start(t);
      o.stop(t + long + 0.02);
      last ??= o; // the lowest partial rings longest
    }
    last!.onended = () => pan.disconnect();
  }

  /** The bells shake: in a turn, or lightly in passing. */
  jingle(count: number, loud: number, side: number, far: number): void {
    for (let i = 0; i < count; i++) this.strike(NOTES[(Math.random() * NOTES.length) | 0] * (0.99 + 0.02 * Math.random()), loud * (0.5 + 0.5 * Math.random()), side, far, i * 0.07 + Math.random() * 0.05);
  }

  answer(side: number, far: number): void {
    for (const [n, t] of ANSWER) this.strike(NOTES[n], 1.25, side, far, t);
  }

  /** Now and then a single bell while Yelkovan is about. */
  update(dt: number, side: number, far: number): void {
    this.quiet -= dt;
    if (this.quiet > 0) return;
    this.quiet = 0.9 + Math.random() * 2.2;
    this.jingle(1 + ((Math.random() * 2) | 0), 0.55, side, far);
  }
}
