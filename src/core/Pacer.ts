/** Slower than this and motion no longer looks fluid: the longest time a picture may stand, in ms (58 a second). */
export const LONGEST = 17.2;
/** Pictures per verdict; fewer if they come so slowly that it would take too long (ms). */
const WINDOW = 90;
const FEWEST = 24;
const SPAN = 1600;

/**
 * Decides which refreshes of the display get a new picture, and how much time passes between them.
 *
 * Every refresh is best while the computer keeps up. When it cannot quite, pictures on a 120 Hz screen stand for 8, 17
 * or 33 ms in turn, and that broken rhythm looks worse than a steady 60. The pacer then draws every second refresh
 * (every n-th on faster screens) and tries the faster rhythm again later. It judges by the rhythm itself. The GPU timer
 * cannot tell: pictures overlap on the GPU, so it reports 11 ms on a machine that delivers one every 8.3 ms.
 */
export class Pacer {
  /** Refresh interval of the display in ms, measured. */
  refresh = 1000 / 60;
  /** A picture at every n-th refresh. */
  every = 1;
  /** Share of pictures in the last verdict that came too early or too late. */
  uneven = 0;
  /** Verdicts so far. The two below belong to the last one. */
  verdicts = 0;
  /** Time it covers, in ms. */
  span = 0;
  /** How long a picture usually stood, in ms, and the share that did not: over the whole time or its end, whichever is better, so that a hitch already over does not count. */
  rhythm = { beat: 0, uneven: 0 };
  /** Seconds since the previous picture, in whole refreshes: that is how long the display really showed it. */
  dt = 0;
  /** Time between refreshes, and how long each picture stood, since the last verdict. */
  private readonly gaps: number[] = [];
  private readonly stood: number[] = [];
  private last = Number.NaN;
  private shown = Number.NaN;
  private lasted = 0;
  private long = 0;
  private debt = 0;
  private skipped = 0;
  private bad = 0;
  private wait = 20_000;
  private retryAt = 0;
  private triedAt = Number.POSITIVE_INFINITY;

  /**
   * To be called at every refresh with its time in ms. True if this refresh gets a picture.
   * `scale` is the present resolution factor, `gpu` the GPU time in ms or 0 if unknown.
   */
  tick(now: number, scale = 1, gpu = 0): boolean {
    const gap = now - this.last;
    this.last = now;
    if (gap > 0 && gap < 100) this.gaps.push(gap);
    if (!Number.isFinite(this.shown)) {
      this.shown = now;
      return true;
    }
    if (++this.skipped < this.every) return false;
    this.skipped = 0;
    const g = now - this.shown;
    this.shown = now;
    // One long gap is a pause, such as a hidden tab, and says nothing about the rhythm. Gap after gap means a very slow computer.
    this.long = g > 0 && g < 100 ? 0 : this.long + 1;
    if (this.long && (this.long < 4 || g > 1000)) {
      this.hold();
      this.dt = Math.min(0.1, Math.max(0, g / 1000));
      return true;
    }
    // Browser clocks jitter by a millisecond or two. Whole refreshes move the world evenly; the difference is carried over, never lost.
    const raw = g + this.debt;
    const n = Math.round(raw / this.refresh);
    const off = raw - n * this.refresh;
    const step = n > 0 && this.refresh >= 1.9 && Math.abs(off) <= 0.3 * this.refresh ? n * this.refresh + 0.05 * off : Math.max(0, raw);
    this.debt = raw - step;
    this.dt = Math.min(0.1, step / 1000);
    this.stood.push(g);
    this.lasted += g;
    if (this.stood.length >= WINDOW || (this.lasted >= SPAN && this.stood.length >= FEWEST)) this.judge(now, scale, gpu);
    return true;
  }

  /** Forget the present window, for example while a landscape is loading. */
  hold(): void {
    this.gaps.length = this.stood.length = 0;
    this.bad = this.debt = this.lasted = 0;
  }

  private judge(now: number, scale: number, gpu: number): void {
    this.measure();
    const all = this.look(this.stood);
    const end = this.look(this.stood.slice(-FEWEST));
    this.uneven = all.uneven;
    this.rhythm = { beat: Math.min(all.beat, end.beat), uneven: Math.min(all.uneven, end.uneven) };
    this.span = this.lasted;
    this.verdicts++;
    this.stood.length = this.lasted = 0;
    if (this.refresh < 1.9) {
      // no display at all: a test browser without a frame limit
      this.every = 1;
      this.rhythm.uneven = 0;
      return;
    }
    while (this.every > 1 && this.every * this.refresh > LONGEST) this.every--;
    // A blurred picture at 120 Hz is no gain over a sharp one at 60 either.
    this.bad = this.uneven > 0.1 || scale < 0.7 ? this.bad + 1 : 0;
    if (this.bad >= 2 && (this.every + 1) * this.refresh <= LONGEST) {
      this.every++;
      this.bad = 0;
      this.retryAt = now + this.wait;
      this.wait = Math.min(640_000, this.wait * 2);
      this.triedAt = Number.POSITIVE_INFINITY;
    } else if (this.every > 1 && now > this.retryAt && this.uneven < 0.03 && scale > 0.95 && gpu < 1.3 * (this.every - 1) * this.refresh) {
      this.every--;
      this.bad = 0;
      this.triedAt = now;
    } else if (now - this.triedAt > 60_000) this.wait = 20_000;
  }

  /** The usual time a picture stood, without the slowest twentieth, and the share that is off the beat. */
  private look(stood: number[]): { beat: number; uneven: number } {
    const due = this.every * this.refresh;
    const usual = [...stood].sort((a, b) => a - b).slice(0, Math.ceil(stood.length * 0.95));
    return { beat: usual.reduce((a, b) => a + b, 0) / usual.length, uneven: stood.filter((g) => Math.abs(g - due) > 0.5 * this.refresh).length / stood.length };
  }

  /** Gaps are whole numbers of refreshes plus clock jitter, so the interval is the time divided by the refreshes counted. */
  private measure(): void {
    const { gaps } = this;
    if (!gaps.length) return;
    const sorted = [...gaps].sort((a, b) => a - b);
    const share = (test: (g: number) => boolean) => gaps.filter(test).length / gaps.length;
    const time = gaps.reduce((a, b) => a + b, 0);
    const divide = (length: number) => time / gaps.reduce((n, g) => n + Math.max(1, Math.round(g / length)), 0);
    const middle = sorted[sorted.length >> 1];
    if (share((g) => Math.abs(g - middle) <= 0.3 * middle) > 0.95) {
      // An even rhythm speaks for itself, also after a move to another screen.
      this.refresh = divide(middle);
    } else if (share((g) => g < 0.6 * this.refresh) > 0.1) {
      // Faster than thought: start from the short gaps and count again with every better length.
      const near = sorted.filter((g) => g <= sorted[Math.floor(sorted.length * 0.1)] * 1.35);
      let length = near[near.length >> 1];
      for (let i = 0; i < 12; i++) length = divide(length);
      this.refresh = length;
    } else {
      const length = divide(this.refresh);
      if (Math.abs(length / this.refresh - 1) < 0.05) this.refresh = length;
    }
    gaps.length = 0;
  }
}
