import { LONGEST, type Pacer } from './Pacer.ts';

/** Below this the picture gets too soft to be worth more speed. */
export const FLOOR = 0.55;
/** Waits in ms. Before a finer resolution is tried: soon at first, because the trouble may be over, then after a failure, doubled each time. */
const SOON = 5_000;
const PATIENCE = 20_000;
/** After a trial that brought nothing, doubled each time. */
const PAUSE = 30_000;
const LONGEST_WAIT = 640_000;

/**
 * How finely the picture is drawn, as a factor on the full resolution, so that the motion stays fluid.
 *
 * With a GPU timer the cost of a picture is known. Safari and Firefox offer none. There only the rhythm of the pictures
 * speaks, and a slow rhythm has more than one cause: the GPU, another program, or a display that is no faster (Safari
 * halves the rate in Low Power Mode). So the resolution is lowered on trial. If the pictures do not come faster, the old
 * sharpness returns and the rhythm is accepted.
 */
export class Sharpness {
  scale = 1;
  private wait = 0;
  private seen = 0;
  /** Where the present descent began, how bad the rhythm was there, and the steps since. */
  private start: { scale: number; bad: number; steps: number } | null = null;
  /** A slow rhythm that is as good as it gets. */
  private accepted = { beat: 0, uneven: 0 };
  /** The scale to return to if the finer one on trial is too much. */
  private safe = 0;
  /** After a deep cut the scale climbs back at once, up to here. */
  private limit = 0;
  private calm = 0;
  private patience = SOON;
  private rest = 0;
  private pause = PAUSE;

  /** To be called after every picture with its GPU time in ms, 0 while unknown. True if the scale has changed. */
  byCost(dt: number, ms: number): boolean {
    this.wait -= dt;
    if (this.wait > 0 || ms === 0) return false;
    if (ms > 15.2 && this.scale > FLOOR) this.scale = Math.max(FLOOR, this.scale * Math.max(0.8, Math.sqrt(12.5 / ms)));
    else if (ms < 9.5 && this.scale < 1) this.scale = Math.min(1, this.scale * Math.min(1.15, Math.sqrt(12 / ms)));
    else return false;
    this.wait = 2.5;
    return true;
  }

  /** The same without a GPU timer. Acts once for each verdict of the pacer. */
  byRhythm(p: Pacer): void {
    if (p.verdicts === this.seen) return;
    this.seen = p.verdicts;
    const { span } = p;
    const { beat, uneven } = p.rhythm;
    this.rest -= span;
    if (beat < this.accepted.beat * 0.88) this.accepted = { beat: 0, uneven: 0 };
    const goal = Math.max(LONGEST, this.accepted.beat * 1.08);
    if (beat <= goal && uneven <= Math.max(0.15, this.accepted.uneven + 0.1)) this.rise(span);
    else this.fall(beat, uneven);
  }

  /** The rhythm is fine: go finer, step by step, after a while. */
  private rise(span: number): void {
    if (this.start) this.limit = this.scale <= FLOOR ? this.start.scale * 0.97 : 0;
    this.start = null;
    this.safe = 0;
    this.calm += span;
    if (this.scale >= 1) {
      if (this.calm > 60_000) this.patience = SOON;
      return;
    }
    const next = Math.min(1, this.scale * 1.17);
    if (next > this.limit) this.limit = 0;
    if (!this.limit && this.calm < this.patience) return;
    this.safe = this.scale;
    this.scale = next;
    this.calm = 0;
  }

  /** The pictures come too slowly or unevenly. */
  private fall(beat: number, uneven: number): void {
    const bad = beat * (1 + uneven);
    this.calm = 0;
    if (this.safe) {
      // the last step up was one too many
      this.scale = this.safe;
      this.safe = 0;
      this.patience = Math.min(LONGEST_WAIT, Math.max(PATIENCE, this.patience * 2));
      this.limit = 0;
      return;
    }
    if (this.rest > 0) return;
    if (this.scale > FLOOR) {
      // gently at first, because a little is often enough; then all the way, to learn quickly whether it helps at all
      this.start ??= { scale: this.scale, bad, steps: 0 };
      this.scale = this.start.steps++ < (beat > 22 ? 1 : 2) ? Math.max(FLOOR, this.scale * 0.86) : FLOOR;
      return;
    }
    if (this.start && bad > 0.85 * this.start.bad) {
      this.scale = this.start.scale;
      this.rest = this.pause;
      this.pause = Math.min(LONGEST_WAIT, this.pause * 2);
    }
    this.start = null;
    this.accepted = { beat, uneven };
  }
}
