import type { Wind } from './Wind.ts';

/** Rain and thunder, made from filtered noise like the wind. */
export class Rain {
  private parts: { ctx: AudioContext; rumble: AudioBuffer; patter: GainNode; hiss: GainNode; tone: BiquadFilterNode } | null = null;

  constructor(private readonly wind: Pick<Wind, 'output'>) {}

  /** rate: what falls around the rider in mm/h, snow makes no sound; speed in m/s. */
  update(rate: number, speed: number): void {
    const out = this.wind.output;
    if (!out || (!this.parts && rate < 0.05)) return;
    const p = (this.parts ??= this.build(out.ctx, out.to));
    const t = p.ctx.currentTime;
    const k = Math.min(1, Math.sqrt(rate / 9));
    const fast = Math.min(1, speed / 90);
    p.patter.gain.setTargetAtTime(0.42 * k * (1 - 0.5 * fast), t, 0.6);
    p.hiss.gain.setTargetAtTime(0.16 * k * (0.35 + fast), t, 0.6);
    p.tone.frequency.setTargetAtTime(1500 + 1800 * k + 1500 * fast, t, 0.6);
  }

  /** A flash so many metres away: the sound comes later, softer and duller with distance. */
  thunder(distance: number): void {
    const out = this.wind.output;
    if (!out) return;
    const { ctx, rumble } = (this.parts ??= this.build(out.ctx, out.to));
    const km = distance / 1000;
    const t = ctx.currentTime + distance / 340;
    const src = ctx.createBufferSource();
    src.buffer = rumble;
    src.loop = true;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.setValueAtTime(700 / (1 + km / 3), t);
    low.frequency.exponentialRampToValueAtTime(60, t + 5);
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setValueAtTime(0, t);
    // a few rolls that die away
    const loud = Math.min(0.85, 1.5 / (0.6 + km * 0.55));
    let at = t;
    for (let i = 0; i < 5; i++) {
      const peak = loud * 0.72 ** i * (0.6 + 0.4 * Math.random());
      g.gain.linearRampToValueAtTime(peak, at + 0.12 + 0.02 * km);
      at += 0.5 + 0.7 * Math.random();
      g.gain.linearRampToValueAtTime(peak * 0.25, at);
    }
    g.gain.linearRampToValueAtTime(0, at + 2.2);
    src.connect(low).connect(g).connect(out.to);
    src.start(t, Math.random() * 1.5);
    src.stop(at + 2.4);
  }

  private build(ctx: AudioContext, to: AudioNode): NonNullable<Rain['parts']> {
    const noise = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = noise.getChannelData(ch);
      // drops: white noise with single louder grains in it
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (Math.random() < 0.012 ? 0.9 : 0.24);
    }
    // white noise added up is deep; the ends are cross-faded so that the loop has no click
    const n = ctx.sampleRate * 3;
    const fade = ctx.sampleRate >> 1;
    const rumble = ctx.createBuffer(1, n, ctx.sampleRate);
    const deep = new Float32Array(n + fade);
    let v = 0;
    let sum = 0;
    for (let i = 0; i < deep.length; i++) {
      deep[i] = v = 0.985 * v + Math.random() * 2 - 1;
      sum += v * v;
    }
    const even = 0.3 / Math.sqrt(sum / deep.length);
    rumble.getChannelData(0).forEach((_, i, d) => {
      const k = Math.min(1, i / fade);
      d[i] = even * (deep[i] * Math.sqrt(k) + (k < 1 ? deep[n + i] * Math.sqrt(1 - k) : 0));
    });
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const chain = (type: BiquadFilterType, f: number, q: number) => {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = f;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(to);
      return { filter, gain };
    };
    const patter = chain('bandpass', 2000, 0.45);
    const hiss = chain('highpass', 5200, 0.3);
    src.start();
    return { ctx, rumble, patter: patter.gain, hiss: hiss.gain, tone: patter.filter };
  }
}
