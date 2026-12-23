import type { Air } from '../sky/Air.ts';
import { OLD, stamp, type Weather } from './collect.ts';
import { CHANNELS, Field, GRID } from './field.ts';

const MINUTE = 60_000;
/** The sources renew their data every 15 to 30 minutes. */
const EVERY = 15 * MINUTE;
const AGAIN = [2 * MINUTE, 5 * MINUTE, 15 * MINUTE];
const KEY = 'samsun-sky-weather';

/** Fetching and merging takes place in a worker of its own that lives only as long as it is needed. */
export function ask(): Promise<Weather> {
  if (navigator.onLine === false) return Promise.reject(new Error('offline'));
  const w = new Worker(new URL('./weather.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Weather>((done, fail) => {
    const late = setTimeout(() => fail(new Error('no answer')), MINUTE);
    w.onmessage = (e: MessageEvent<{ weather?: Weather; error?: string }>) => {
      clearTimeout(late);
      if (e.data.weather) done(e.data.weather);
      else fail(new Error(e.data.error));
    };
    w.onerror = (e) => fail(new Error(e.message));
    w.postMessage(null);
  }).finally(() => w.terminate());
}

const C = CHANNELS.length;
const CELLS = GRID.w * GRID.h;
/** What a reload needs, small enough for the storage of the browser: 16 bits a value. */
export function pack(w: Weather): string {
  const lo = new Array<number>(C).fill(Infinity);
  const hi = new Array<number>(C).fill(-Infinity);
  w.data.forEach((v, i) => {
    lo[i % C] = Math.min(lo[i % C], v);
    hi[i % C] = Math.max(hi[i % C], v);
  });
  const q = new Uint16Array(w.data.length);
  w.data.forEach((v, i) => (q[i] = hi[i % C] > lo[i % C] ? Math.round(((v - lo[i % C]) / (hi[i % C] - lo[i % C])) * 65535) : 0));
  const bytes = new Uint8Array(q.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return JSON.stringify({ ...w, data: btoa(s), channels: CHANNELS.join(), grid: Object.values(GRID).join(), lo, hi });
}
/** Null if it was written by another version or is damaged. */
export function unpack(text: string): Weather | null {
  try {
    const { data, channels, grid, lo, hi, ...w } = JSON.parse(text) as Omit<Weather, 'data'> & { data: string; channels: string; grid: string; lo: number[]; hi: number[] };
    if (channels !== CHANNELS.join() || grid !== Object.values(GRID).join()) return null;
    const q = new Uint16Array(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
    const out = Float32Array.from(q, (v, i) => lo[i % C] + (v / 65535) * (hi[i % C] - lo[i % C]));
    return out.length === CELLS * C && out.every(Number.isFinite) && Array.isArray(w.airports) ? { ...w, data: out } : null;
  } catch {
    return null;
  }
}

/** off: not wanted, wait: on its way, live: in the sky, none: no source answers. */
export type State = 'off' | 'wait' | 'live' | 'none';

export interface Outside {
  ask(): Promise<Weather>;
  now(): number;
  random(): number;
  /** Text kept until the next visit; null without. */
  read(): string | null;
  write(text: string): void;
}
const browser: Outside = {
  ask,
  now: Date.now,
  random: Math.random,
  read: () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  write: (text) => {
    try {
      localStorage.setItem(KEY, text);
    } catch {
      /* full or forbidden: the next visit asks again */
    }
  },
};

/** Keeps the sky like the one over Samsun: asks for the weather now and then, and hands it to the engine. */
export class Live {
  state: State = 'off';
  /** The weather in the sky, or that the sky is turning to. */
  now: Weather | null = null;
  field: Field | null = null;
  /** State or weather have changed. */
  onChange: (() => void) | null = null;
  /** True while nobody flies: then the sky may change at once instead of slowly. */
  still: () => boolean = () => false;
  private due = 0;
  private failures = 0;
  private asking = false;

  constructor(private readonly sky: { air: Pick<Air, 'show'>; clouds: { reset(): void } }, private readonly outside: Outside = browser) {}

  set on(on: boolean) {
    if (on === (this.state !== 'off')) return;
    if (on) {
      this.state = 'wait';
      const kept = unpack(this.outside.read() ?? '');
      const age = kept ? this.outside.now() - stamp(kept) : Infinity;
      if (kept && age > -EVERY && age < OLD) {
        this.take(kept);
        this.due = Math.max(this.due, Math.min(this.outside.now(), stamp(kept)) + EVERY);
      } else this.onChange?.();
    } else {
      this.state = 'off';
      this.now = this.field = null;
      this.show(null, 6);
      this.onChange?.();
    }
  }

  /** To be called every second or so. A page that nobody sees does not ask. */
  tick(visible: boolean): void {
    if (this.state === 'off') return;
    const now = this.outside.now();
    if (this.now && now - stamp(this.now) > OLD) {
      this.now = this.field = null;
      this.state = 'wait';
      this.show(null, 60);
      this.onChange?.();
    }
    if (this.asking || !visible || now < this.due) return;
    this.asking = true;
    this.outside.ask().then(
      (w) => {
        this.failures = 0;
        // not everybody at the same moment
        this.due = this.outside.now() + EVERY + 3 * MINUTE * this.outside.random();
        this.outside.write(pack(w));
        if (this.state !== 'off') this.take(w);
      },
      (e: unknown) => {
        this.due = this.outside.now() + AGAIN[Math.min(this.failures++, AGAIN.length - 1)];
        console.info('live weather:', e instanceof Error ? e.message : e);
        if (this.state === 'wait') this.state = 'none';
        this.onChange?.();
      },
    ).finally(() => (this.asking = false));
  }

  private take(w: Weather): void {
    this.field = new Field(w.data);
    this.show(this.field, this.now ? 90 : 20);
    this.now = w;
    this.state = 'live';
    this.onChange?.();
  }

  private show(field: Field | null, seconds: number): void {
    const s = this.still() ? 0 : seconds;
    this.sky.air.show(field, s);
    if (!s) this.sky.clouds.reset();
  }
}
