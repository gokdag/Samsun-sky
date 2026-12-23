import { h } from '../ui/dom.ts';
import { t } from './strings.ts';

/** Where a flight goes on after the page had to load again. */
export interface Resume {
  x: number;
  z: number;
  /** Height above ground or water. */
  agl: number;
  heading: number;
  speed: number;
  /** False if the first flight had not started yet. */
  flown: boolean;
}

const PLACE = 'samsun-sky-place';
const LOSS = 'samsun-sky-loss';

function read<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* without storage the flight starts at the usual place */
  }
}

export const keepPlace = (r: Resume): void => write(PLACE, r);

/** The place kept by the page before this one. It is good for one start only. */
export function takePlace(): Resume | null {
  const r = read<Resume>(PLACE);
  write(PLACE, null);
  return r && [r.x, r.z, r.agl, r.heading, r.speed].every((v) => Number.isFinite(v)) ? r : null;
}

export interface Recoverable {
  /** Stop drawing and say where the rider is. */
  halt(): Resume;
  /** Ask less of the graphics card from the next start on. */
  lower(): void;
}

/**
 * The system can take the graphics context away: after sleep, when the driver restarts, or when memory runs out.
 * Nothing on the graphics card survives that, so the page loads again and the flight goes on from the same place. If it
 * happens again within two minutes the next start asks for less, and at the fourth loss the rider decides.
 */
export function watchContext(canvas: HTMLCanvasElement, app: () => Recoverable | null): void {
  canvas.addEventListener('webglcontextlost', () => {
    const before = read<{ at: number; n: number }>(LOSS);
    const n = before && Date.now() - before.at < 120_000 ? before.n + 1 : 1;
    write(LOSS, { at: Date.now(), n });
    const a = app();
    if (a) {
      keepPlace(a.halt());
      if (n > 1) a.lower();
    }
    const often = n > 3;
    document.body.append(h('div.fatal', { role: 'alert' }, h('strong', {}, t(often ? 'lostOften' : 'lost')), often ? h('button', { type: 'button', onclick: () => location.reload() }, t('again')) : null));
    if (often) return;
    const go = (): void => {
      if (document.hidden) document.addEventListener('visibilitychange', go, { once: true });
      else setTimeout(() => location.reload(), 1200);
    };
    go();
  }, { once: true });
}
