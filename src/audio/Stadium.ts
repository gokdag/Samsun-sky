import type { Wind } from './Wind.ts';

/** What the match sounds like from where the rider is. Frame of the pitch, metres. */
export interface Ear {
  /** To the middle of the pitch. */
  far: number;
  /** Between the stands. */
  inside: boolean;
  /** 0..1 tension of the crowd. */
  heat: number;
  /** How fast the match runs, 1 = as it is. */
  pace: number;
  /** Whether play is on: the drums rest otherwise. */
  play: boolean;
  /** Brooms close by: distance, side (-1 left .. 1 right), speed in m/s. Closest first. */
  brooms: { d: number; side: number; v: number }[];
  ball: { d: number; side: number; v: number };
  /** Where the drummers sit. */
  drums: { d: number; side: number };
}

/** Vowels as three resonances of the throat, Hz. */
const VOWELS = [[760, 1240, 2600], [500, 880, 2500], [470, 1750, 2500], [340, 780, 2300], [620, 1050, 2550]];
const LOOP = 7;
const FADE = 1;
/** Speed of sound, m/s. */
const SOUND = 343;
/** The rhythm of the davul, seven eighths as 2 + 2 + 3: D the deep side, t the thin stick, - rest. Two bars that answer each other. */
const RHYTHM = ['D-t-D-t', 'D-ttDt-'];
const EIGHTH = 0.172;

type Kind = 'hit' | 'trap' | 'hook' | 'save' | 'parry' | 'goal' | 'frame' | 'bounce' | 'horn' | 'launch' | 'bump' | 'guest' | string;

/** Crowd, strikes, brooms, horn and drums of the match, all of them made here: no samples are used. */
export class Stadium {
  private made: { ctx: BaseAudioContext; crowd: AudioBuffer; roar: AudioBuffer; claps: AudioBuffer; noise: AudioBuffer; hall: AudioBuffer } | null = null;
  private making = false;
  private bus: { gain: GainNode; tone: BiquadFilterNode; echo: GainNode } | null = null;
  private loops: Record<'crowd' | 'roar' | 'claps', { src: AudioBufferSourceNode; gain: GainNode }> | null = null;
  private wings: { gain: GainNode; tone: BiquadFilterNode; pan: StereoPannerNode }[] = [];
  private hum: { gain: GainNode; pan: StereoPannerNode; tone: OscillatorNode; over: OscillatorNode } | null = null;
  /** Extra excitement after an event, 0..1, and disappointment. */
  private roar = 0;
  private sigh = 0;
  private clap = 0;
  private bar = 0;
  private bars = 0;
  private next = 0;
  private quietUntil = 0;
  private on = false;

  constructor(private readonly wind: Pick<Wind, 'output'>) {}

  /** Render the voices of the crowd. The sound card's own code does it, off the main thread. */
  private async make(c: BaseAudioContext): Promise<void> {
    this.making = true;
    const rate = c.sampleRate;
    const long = LOOP + FADE;
    const noise = c.createBuffer(1, rate * 2, rate);
    const n = noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    /** Many people at once. shout: 0 talking .. 1 cheering */
    const people = async (count: number, shout: number): Promise<AudioBuffer> => {
      const o = new OfflineAudioContext(2, rate * long, rate);
      const mix = o.createDynamicsCompressor();
      mix.threshold.value = -20;
      mix.ratio.value = 4;
      mix.connect(o.destination);
      for (let i = 0; i < count; i++) {
        const high = Math.random() < 0.38;
        const base = (high ? 215 : 122) * (0.85 + 0.35 * Math.random()) * (1 + 0.55 * shout);
        const voice = o.createOscillator();
        voice.type = 'sawtooth';
        const level = o.createGain();
        level.gain.value = 0;
        const pan = o.createStereoPanner();
        pan.pan.value = Math.random() * 1.8 - 0.9;
        const vowel = VOWELS[(Math.random() * VOWELS.length) | 0];
        vowel.forEach((f, k) => {
          const b = o.createBiquadFilter();
          b.type = 'bandpass';
          b.frequency.value = f * (high ? 1.16 : 1) * (0.94 + 0.12 * Math.random());
          b.Q.value = 5 + 2 * k;
          const g = o.createGain();
          g.gain.value = [1, 0.62, 0.24][k];
          voice.connect(b).connect(g).connect(level);
        });
        // further rows sound duller
        const away = o.createBiquadFilter();
        away.type = 'lowpass';
        away.frequency.value = 900 + 3200 * Math.random() ** 2;
        level.connect(away).connect(pan).connect(mix);
        const loud = (0.3 + 0.7 * Math.random() ** 2) * (0.5 / Math.sqrt(count));
        for (let t = Math.random() * 0.6; t < long; ) {
          const len = shout > 0.5 ? 0.5 + 1.6 * Math.random() : 0.09 + 0.2 * Math.random();
          const f = base * (0.9 + 0.25 * Math.random());
          voice.frequency.setValueAtTime(f * (shout > 0.5 ? 0.82 : 1.04), t);
          voice.frequency.linearRampToValueAtTime(f * (shout > 0.5 ? 1.08 : 1), t + len * 0.35);
          voice.frequency.linearRampToValueAtTime(f * 0.88, t + len);
          level.gain.setTargetAtTime(loud * (0.6 + 0.4 * Math.random()), t, 0.02 + 0.09 * shout);
          level.gain.setTargetAtTime(0, t + len * 0.75, 0.03 + 0.12 * shout);
          t += len + (shout > 0.5 ? 0.1 + 0.5 * Math.random() : Math.random() < 0.18 ? 0.4 + Math.random() : 0.03 + 0.1 * Math.random());
        }
        voice.start();
      }
      // thousands behind them are only a rustle
      const far = o.createBufferSource();
      far.buffer = noise;
      far.loop = true;
      for (const [f, q, g] of [[520, 0.7, 0.05], [1050, 0.9, 0.032], [2500, 1.1, 0.008]]) {
        const b = o.createBiquadFilter();
        b.type = 'bandpass';
        b.frequency.value = f * (1 + 0.25 * shout);
        b.Q.value = q;
        const a = o.createGain();
        a.gain.value = g * (1 + 1.6 * shout);
        far.connect(b).connect(a).connect(mix);
      }
      far.start();
      return this.ring(await o.startRendering());
    };
    const applause = c.createBuffer(2, rate * long, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = applause.getChannelData(ch);
      // people clap about three times a second, each in a time of their own
      for (let p = 0; p < 90; p++) {
        const beat = 0.24 + 0.2 * Math.random();
        const loud = 0.05 + 0.16 * Math.random() ** 3;
        const tone = 0.25 + 0.5 * Math.random();
        for (let t = Math.random() * beat; t < long - 0.02; t += beat * (0.94 + 0.12 * Math.random())) {
          const at = (t * rate) | 0;
          let s = 0;
          for (let i = 0; i < rate * 0.012; i++) {
            s += (Math.random() * 2 - 1 - s) * tone;
            d[at + i] += s * loud * Math.exp(-i / (rate * 0.0028));
          }
        }
      }
    }
    // the echo of the stands: the far side first, then a tail that grows dull
    const hall = c.createBuffer(2, Math.round(rate * 1.5), rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = hall.getChannelData(ch);
      let s = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        s += (Math.random() * 2 - 1 - s) * (0.7 * Math.exp(-t * 2.2) + 0.06);
        d[i] = s * Math.exp(-t * 4.4) * Math.min(1, t / 0.05) * 0.5;
      }
      for (const [t, g] of [[0.19, 0.5], [0.27, 0.42], [0.36, 0.34], [0.55, 0.2]]) d[((t + ch * 0.011) * rate) | 0] += g;
    }
    const [crowd, roar] = [this.level(await people(40, 0), 0.075), this.level(await people(46, 1), 0.2)];
    this.made = { ctx: c, crowd, roar, claps: this.level(this.ring(applause), 0.09), noise, hall };
    this.making = false;
  }

  /** Bring a loop to a known loudness (root mean square). */
  private level(b: AudioBuffer, rms: number): AudioBuffer {
    let e = 0;
    for (let ch = 0; ch < b.numberOfChannels; ch++) for (const v of b.getChannelData(ch)) e += v * v;
    const k = rms / Math.max(1e-6, Math.sqrt(e / (b.length * b.numberOfChannels)));
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] *= k;
    }
    return b;
  }

  /** Fade the end into the beginning, so that the loop has no seam. */
  private ring(b: AudioBuffer): AudioBuffer {
    const n = FADE * b.sampleRate;
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const k = i / n;
        d[i] = d[i] * Math.sqrt(k) + d[d.length - n + i] * Math.sqrt(1 - k);
      }
    }
    return b;
  }

  private open(c: BaseAudioContext, to: AudioNode): void {
    const { crowd, roar, claps, noise, hall } = this.made!;
    const gain = c.createGain();
    gain.gain.value = 0;
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 1200;
    // a hard shot, the horn and a roaring crowd together must not overload the output
    const limit = c.createDynamicsCompressor();
    limit.threshold.value = -13;
    limit.knee.value = 8;
    limit.ratio.value = 9;
    limit.attack.value = 0.002;
    limit.release.value = 0.16;
    tone.connect(limit).connect(gain).connect(to);
    const echo = c.createGain();
    const room = c.createConvolver();
    room.buffer = hall;
    echo.connect(room).connect(tone);
    this.bus = { gain, tone, echo };
    const loop = (b: AudioBuffer) => {
      const src = c.createBufferSource();
      src.buffer = b;
      src.loop = true;
      src.loopEnd = LOOP;
      const g = c.createGain();
      g.gain.value = 0;
      src.connect(g).connect(tone);
      src.start(0, Math.random() * LOOP);
      return { src, gain: g };
    };
    this.loops = { crowd: loop(crowd), roar: loop(roar), claps: loop(claps) };
    const air = c.createBufferSource();
    air.buffer = noise;
    air.loop = true;
    this.wings = Array.from({ length: 3 }, () => {
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 500;
      f.Q.value = 0.8;
      const g = c.createGain();
      g.gain.value = 0;
      const pan = c.createStereoPanner();
      air.connect(f).connect(g).connect(pan).connect(tone);
      return { gain: g, tone: f, pan };
    });
    air.start();
    const g = c.createGain();
    g.gain.value = 0;
    const pan = c.createStereoPanner();
    const [low, over] = [c.createOscillator(), c.createOscillator()];
    low.type = over.type = 'triangle';
    low.frequency.value = 96;
    over.frequency.value = 145;
    const soft = c.createGain();
    soft.gain.value = 0.45;
    low.connect(g);
    over.connect(soft).connect(g);
    g.connect(pan).connect(tone);
    low.start();
    over.start();
    this.hum = { gain: g, pan, tone: low, over };
  }

  /** A short burst of filtered noise. */
  private burst(to: AudioNode, t: number, f: number, q: number, level: number, decay: number, type: BiquadFilterType = 'bandpass', sweep = 1): void {
    const c = this.made!.ctx;
    const s = c.createBufferSource();
    s.buffer = this.made!.noise;
    const b = c.createBiquadFilter();
    b.type = type;
    b.Q.value = q;
    b.frequency.setValueAtTime(f, t);
    if (sweep !== 1) b.frequency.exponentialRampToValueAtTime(f * sweep, t + decay * 3);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + Math.min(0.002 + decay * 0.03, 0.02));
    g.gain.exponentialRampToValueAtTime(1e-4, t + decay * 5);
    s.connect(b).connect(g).connect(to);
    s.start(t, Math.random() * 1.5);
    s.stop(t + decay * 5 + 0.01);
  }

  /** Something that rings for a moment: wood, bamboo, a drum. */
  private ringing(to: AudioNode, t: number, modes: [number, number, number][], drop = 1): void {
    const c = this.made!.ctx;
    for (const [f, level, decay] of modes) {
      const o = c.createOscillator();
      o.frequency.setValueAtTime(f, t);
      if (drop !== 1) o.frequency.exponentialRampToValueAtTime(f * drop, t + decay * 2);
      const g = c.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + 0.0015);
      g.gain.exponentialRampToValueAtTime(1e-4, t + decay * 5);
      o.connect(g).connect(to);
      o.start(t);
      o.stop(t + decay * 5 + 0.01);
    }
  }

  /** The signal horn: two animal horns a fifth apart, slightly out of tune. */
  private blow(to: AudioNode, t: number, long: number, level: number): void {
    const c = this.made!.ctx;
    const b = c.createBiquadFilter();
    b.type = 'lowpass';
    b.Q.value = 2;
    b.frequency.setValueAtTime(260, t);
    b.frequency.linearRampToValueAtTime(1500, t + 0.22);
    b.frequency.linearRampToValueAtTime(700, t + long);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.12);
    g.gain.setValueAtTime(level, t + long - 0.2);
    g.gain.linearRampToValueAtTime(0, t + long);
    for (const f of [138, 139.3, 207.6]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 0.94, t);
      o.frequency.linearRampToValueAtTime(f, t + 0.14);
      o.connect(b);
      o.start(t);
      o.stop(t + long + 0.02);
    }
    b.connect(g).connect(to);
  }

  /** Something happened `d` metres away. force: 0..1; side: -1 left .. 1 right. */
  tell(kind: Kind, stroke: string | undefined, force: number, d: number, side: number, pace = 1): void {
    const out = this.wind.output;
    if (!out || !this.on || !this.bus || this.made?.ctx !== out.ctx) return;
    const c = out.ctx;
    const t = c.currentTime + Math.min(d / SOUND, 0.6);
    const shot = kind === 'hit' && (stroke === 'shot' || stroke === 'tail');
    // the crowd first: it answers what it sees
    if (shot) this.roar = Math.max(this.roar, 0.45);
    if (kind === 'near') this.roar = Math.max(this.roar, 0.25);
    if (kind === 'goal') (this.roar = 1.25), (this.clap = 1), (this.quietUntil = c.currentTime + 7);
    if (kind === 'save') (this.sigh = 0.8), (this.clap = Math.max(this.clap, 0.55));
    if (kind === 'parry' || kind === 'frame') this.sigh = 1;

    const level = 1.5 / (1 + d / 9);
    if (level < 0.02) return;
    const pan = c.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, side)) * Math.min(0.9, 0.35 + d / 12);
    const air = c.createBiquadFilter();
    air.type = 'lowpass';
    air.frequency.value = 1800 + 14000 * Math.exp(-d / 55);
    const g = c.createGain();
    g.gain.value = level;
    air.connect(g).connect(pan).connect(this.bus.tone);
    const wet = c.createGain();
    wet.gain.value = 0.5 + Math.min(1, d / 60);
    pan.connect(wet).connect(this.bus.echo);
    const low = 0.72 + 0.28 * pace; // slow motion sounds deeper
    const k = low * (0.93 + 0.14 * Math.random());
    const f = force;
    const wood = (loud: number, heavy: number) => {
      this.burst(air, t, 2100 * k, 0.8, 0.75 * loud, 0.012);
      this.ringing(air, t, [[470 * k, 0.5 * loud, 0.03], [1040 * k, 0.32 * loud, 0.02], [1790 * k, 0.2 * loud, 0.013]]);
      if (heavy) this.ringing(air, t, [[150 * k, 0.8 * heavy, 0.045]], 0.5);
    };
    const wicker = (n: number, loud: number) => {
      for (let i = 0; i < n; i++) this.burst(air, t + 0.012 + i * 0.021 * (0.7 + 0.6 * Math.random()), (2600 + 1800 * Math.random()) * k, 2.5, loud * (1 - i / (n + 1)), 0.006);
    };
    if (kind === 'hit') {
      const soft = stroke === 'trap' || stroke === 'throw';
      wood((soft ? 0.25 : 0.45) + 0.55 * f, soft ? 0 : f * f);
      wicker(soft ? 2 : 4, 0.12 + 0.2 * f);
      if (f > 0.55) this.burst(air, t + 0.01, 700 * k, 0.7, 0.35 * f, 0.09, 'bandpass', 0.4); // the air behind a hard shot
    } else if (kind === 'trap' || kind === 'hook') {
      wood(0.22 + 0.2 * f, 0);
      wicker(kind === 'hook' ? 5 : 3, 0.16);
      if (kind === 'hook') this.ringing(air, t + 0.045, [[610 * k, 0.3, 0.025], [1310 * k, 0.18, 0.016]]);
    } else if (kind === 'save') {
      this.burst(air, t, 520 * k, 0.7, 0.7, 0.05, 'lowpass');
      wicker(6, 0.22);
    } else if (kind === 'parry') {
      wood(0.4 + 0.3 * f, 0.3);
      this.burst(air, t, 520 * k, 0.7, 0.4, 0.05, 'lowpass');
    } else if (kind === 'goal') {
      this.burst(air, t, 1500, 0.6, 0.5, 0.11, 'bandpass', 0.35); // the ball in the net
      this.blow(this.bus.tone, t + 0.35, 0.55, 0.07);
      this.blow(this.bus.tone, t + 1.0, 1.5, 0.08);
    } else if (kind === 'frame') {
      this.ringing(air, t, [[312 * k, 0.75, 0.07], [705 * k, 0.5, 0.05], [1290 * k, 0.26, 0.03]]);
      this.burst(air, t, 2400, 1, 0.3, 0.008);
    } else if (kind === 'bounce' || kind === 'bump') {
      this.ringing(air, t, [[118 * k, 0.4 + 0.4 * f, 0.04]], 0.6);
      this.burst(air, t, 420 * k, 0.8, 0.22 + 0.25 * f, 0.03, 'lowpass');
    } else if (kind === 'horn') this.blow(this.bus.tone, t, force > 0.8 ? 1.9 : 0.8, 0.075);
    else if (kind === 'launch') {
      this.burst(air, t, 260, 0.9, 0.9, 0.14, 'bandpass', 7);
      this.ringing(air, t, [[92, 0.9, 0.08]], 0.5);
    } else if (kind === 'guest') wood(1, 0.6), wicker(5, 0.3);
    // everything has died away after three seconds
    setTimeout(() => (pan.disconnect(), g.disconnect(), air.disconnect(), wet.disconnect()), 3200);
  }

  /** The davul: scheduled a little ahead of time, bar by bar. */
  private drum(c: BaseAudioContext, e: Ear, loud: number): void {
    const now = c.currentTime;
    if (!e.play || now < this.quietUntil) {
      this.next = 0;
      return;
    }
    if (!this.next) {
      this.next = now + 0.3 + 5 * Math.random();
      this.bars = 12 + ((Math.random() * 14) | 0);
      this.bar = 0;
    }
    if (this.next > now + 0.3 || loud < 0.004) {
      if (this.next < now) this.next = now + 0.1;
      return;
    }
    const pan = c.createStereoPanner();
    pan.pan.value = e.drums.side * 0.6;
    const g = c.createGain();
    g.gain.value = loud;
    g.connect(pan).connect(this.bus!.tone);
    const wet = c.createGain();
    wet.gain.value = 0.5;
    pan.connect(wet).connect(this.bus!.echo);
    const quick = EIGHTH * (1 - 0.13 * e.heat);
    const t0 = Math.max(this.next, now + 0.02);
    [...RHYTHM[this.bar % 2]].forEach((s, i) => {
      const t = t0 + i * quick + 0.004 * Math.random();
      if (s === 'D') {
        this.ringing(g, t, [[92, 0.95, 0.075], [151, 0.35, 0.04]], 0.62);
        this.burst(g, t, 300, 0.8, 0.3, 0.012, 'lowpass');
      } else if (s === 't') {
        this.burst(g, t, 1900, 1.6, 0.34, 0.011);
        this.ringing(g, t, [[330, 0.2, 0.02]]);
      }
    });
    this.next = t0 + 7 * quick;
    if (++this.bar >= this.bars) this.next += 6 + 9 * Math.random(), (this.bar = 0);
    setTimeout(() => (pan.disconnect(), wet.disconnect()), 4000);
  }

  update(dt: number, e: Ear | null): void {
    const out = this.wind.output;
    if (!out) return;
    const c = out.ctx;
    if (!this.made || this.made.ctx !== c) {
      if (e && e.far < 1400 && !this.making) void this.make(c);
      return;
    }
    if (!this.bus) this.open(c, out.to);
    const { gain, tone } = this.bus!;
    const t = c.currentTime;
    const set = (p: AudioParam, x: number, tau = 0.12) => p.setTargetAtTime(x, t, tau);
    this.on = !!e && e.far < 1400;
    if (!e || !this.on) {
      set(gain.gain, 0, 0.4);
      return;
    }
    // outside, the stands keep most of it in, and what comes over the roof is dull
    const away = Math.max(0, e.far - 75);
    set(gain.gain, e.inside ? 0.9 : 0.55 / (1 + (away / 130) ** 1.4), 0.25);
    set(tone.frequency, (e.inside ? 15000 : 350 + 5200 * Math.exp(-away / 160)) * (0.25 + 0.75 * e.pace), 0.15);
    this.roar = Math.max(0, this.roar - dt * (this.roar > 0.6 ? 0.075 : 0.42));
    this.sigh = Math.max(0, this.sigh - dt * 0.75);
    this.clap = Math.max(0, this.clap - dt * 0.13);
    const { crowd, roar, claps } = this.loops!;
    const heat = Math.min(1, e.heat);
    set(crowd.gain.gain, 0.42 + 0.35 * heat, 0.4);
    set(roar.gain.gain, 0.1 * heat * heat + 0.95 * Math.min(1, this.roar) + 0.36 * this.sigh, 0.16);
    set(claps.gain.gain, 0.8 * Math.min(1, this.clap) + 0.03, 0.3);
    // a crowd that is disappointed falls in pitch, one that sees a shot coming rises
    set(roar.src.playbackRate, (1 + 0.09 * Math.min(1, this.roar) - 0.17 * this.sigh) * (0.8 + 0.2 * e.pace), 0.2);
    set(crowd.src.playbackRate, 0.8 + 0.2 * e.pace, 0.2);
    this.wings.forEach((w, i) => {
      const b = e.brooms[i];
      const v = b ? Math.min(1, b.v / 24) : 0;
      set(w.gain.gain, b ? (0.75 * v * v) / (1 + (b.d / 3.2) ** 1.7) : 0, 0.05);
      set(w.tone.frequency, (240 + 1100 * v) * (0.6 + 0.4 * e.pace), 0.05);
      if (b) set(w.pan.pan, Math.max(-1, Math.min(1, b.side)) * 0.85, 0.05);
    });
    const h = this.hum!;
    const v = Math.min(1, e.ball.v / 40);
    set(h.gain.gain, (0.05 + 0.4 * v) / (1 + (e.ball.d / 4) ** 1.8), 0.06);
    set(h.tone.frequency, (92 + 90 * v) * (0.7 + 0.3 * e.pace), 0.06);
    set(h.over.frequency, (139 + 150 * v) * (0.7 + 0.3 * e.pace), 0.06);
    set(h.pan.pan, Math.max(-1, Math.min(1, e.ball.side)) * 0.8, 0.06);
    if (e.pace > 0.9) this.drum(c, e, 0.42 / (1 + e.drums.d / 55));
  }
}
