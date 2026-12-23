/** Wind past the rider's ears, made from filtered noise. No samples are used. */
export class Wind {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private rush!: { filter: BiquadFilterNode; gain: GainNode };
  private hiss!: { filter: BiquadFilterNode; gain: GainNode };
  private cloth!: { gain: GainNode; lfo: OscillatorNode; depth: GainNode };
  volume = 0.6;
  muted = false;

  /** Where other sounds of the flight join in, so that volume and mute hold for all of them; null until sound may play. */
  get output(): { ctx: AudioContext; to: AudioNode } | null {
    return this.ctx?.state === 'running' ? { ctx: this.ctx, to: this.master } : null;
  }

  /** Browsers only allow sound after a user gesture; call this from one. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    if (typeof AudioContext === 'undefined') return;
    const c = new AudioContext();
    this.ctx = c;
    const len = c.sampleRate * 7;
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      const b = new Float64Array(7);
      for (let i = 0; i < len; i++) {
        // pink noise (Kellet)
        const w = Math.random() * 2 - 1;
        b[0] = 0.99886 * b[0] + w * 0.0555179;
        b[1] = 0.99332 * b[1] + w * 0.0750759;
        b[2] = 0.969 * b[2] + w * 0.153852;
        b[3] = 0.8665 * b[3] + w * 0.3104856;
        b[4] = 0.55 * b[4] + w * 0.5329522;
        b[5] = -0.7616 * b[5] - w * 0.016898;
        d[i] = (b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362) * 0.11;
        b[6] = w * 0.115926;
      }
      // cross-fade the ends so the loop has no click
      const n = c.sampleRate >> 1;
      for (let i = 0; i < n; i++) {
        const k = i / n;
        d[i] = d[i] * Math.sqrt(k) + d[len - n + i] * Math.sqrt(1 - k);
      }
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopEnd = 6.5;
    this.master = c.createGain();
    this.master.gain.value = 0;
    this.master.connect(c.destination);
    const band = (type: BiquadFilterType, f: number, q: number) => {
      const filter = c.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = f;
      filter.Q.value = q;
      const gain = c.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master);
      return { filter, gain };
    };
    this.rush = band('lowpass', 300, 0.6);
    this.hiss = band('bandpass', 1400, 0.5);
    const cl = band('bandpass', 95, 1.1);
    const lfo = c.createOscillator();
    lfo.type = 'triangle';
    lfo.frequency.value = 6;
    const depth = c.createGain();
    depth.gain.value = 0;
    lfo.connect(depth).connect(cl.gain.gain);
    lfo.start();
    this.cloth = { gain: cl.gain, lfo, depth };
    src.start();
  }

  /** speed in m/s, gust −1..1, height above ground in metres */
  update(speed: number, gust: number, active: boolean): void {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const v = Math.min(1, speed / 260);
    const set = (p: AudioParam, x: number, tau = 0.18) => p.setTargetAtTime(x, t, tau);
    set(this.master.gain, active && !this.muted ? this.volume : 0, 0.25);
    set(this.rush.filter.frequency, 180 + 1500 * v ** 0.8 * (1 + gust * 0.18));
    set(this.rush.gain.gain, (0.1 + 1.25 * v ** 0.75) * (1 + gust * 0.2));
    set(this.hiss.filter.frequency, 900 + 2600 * v);
    set(this.hiss.gain.gain, 0.5 * v ** 1.4 * (1 + gust * 0.3));
    const flap = Math.min(1, speed / 45) * (0.35 + 0.65 * (1 - v));
    set(this.cloth.gain.gain, 0.32 * flap);
    set(this.cloth.depth.gain, 0.26 * flap);
    set(this.cloth.lfo.frequency, 4.5 + 9 * v + gust);
  }

  suspend(): void {
    if (this.ctx?.state === 'running') this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
  }
}
