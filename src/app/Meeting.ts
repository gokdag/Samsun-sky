import { Vector3 } from 'three';
import { Bells } from '../audio/Bells.ts';
import type { Wind } from '../audio/Wind.ts';
import type { Engine } from '../engine.ts';
import { wrap, type FlightEnv, type FlightState } from '../flight/Flight.ts';
import type { Hud } from '../ui/Hud.ts';
import { Companion } from '../yelkovan/Companion.ts';
import { GREETING, Yelkovan, type Sign } from '../yelkovan/Yelkovan.ts';
import type { Places } from './Places.ts';
import { saveSettings, type Settings } from './settings.ts';
import { t } from './strings.ts';

/** Seconds of flight until Yelkovan turns up: for the very first time, and after a visit. They run on from one session to the next. */
const FIRST = [1200, 2400];
const AGAIN = [3600, 7200];
/** Seconds of vain pursuit until a word of advice. */
const HINT = 30;

export interface MeetingHost {
  engine: Engine;
  env: FlightEnv;
  hud: Hud;
  wind: Wind;
  places: Places;
  settings: Settings;
  set<K extends keyof Settings>(key: K, value: Settings[K]): void;
}

/** When Yelkovan turns up, what there is to hear, and what is said. */
export class Meeting {
  readonly yelkovan: Yelkovan;
  readonly companion: Companion;
  private readonly bells: Bells;
  /** Seconds of flight until the next visit. */
  wait: number;
  private side = 0;
  private readonly point = new Vector3();
  private answered = false;
  private spoke = false;
  /** Seconds of dodging in this visit. */
  private trying = 0;

  /** soon: come right away, but only this once (?yelkovan in the address). */
  constructor(private readonly host: MeetingHost, soon = false) {
    this.companion = new Companion(host.engine);
    this.yelkovan = new Yelkovan(host.env);
    this.yelkovan.onSign = (s) => this.on(s);
    this.bells = new Bells(host.wind);
    const { guestIn, met } = host.settings;
    this.wait = soon ? 5 : guestIn || this.pause(met ? AGAIN : FIRST);
  }

  private pause([a, b]: number[]): number {
    return a + Math.random() * (b - a);
  }

  /** Time in the air passes, and is remembered: starting the app anew brings nobody back sooner. */
  private pass(dt: number): void {
    const { settings } = this.host;
    this.wait -= dt;
    if (Math.abs(settings.guestIn - this.wait) < 10) return;
    settings.guestIn = Math.max(1, Math.round(this.wait));
    saveSettings(settings);
  }

  private on(s: Sign): void {
    const { hud, settings } = this.host;
    const y = this.yelkovan;
    const met = settings.met > 0;
    if (s === 'came') {
      this.companion.threads?.clear();
      this.trying = 0;
    }
    if (s === 'came' ? !y.behind : s === 'passed') hud.toast(t(met ? 'guestAgain' : s === 'passed' ? 'guestPassed' : 'guestAhead'), 5);
    if (s === 'passed') this.bells.jingle(8, 1, this.side, y.gap);
    if (s === 'startled') this.bells.jingle(7, 1, this.side, y.gap);
    if (s === 'dodged') this.bells.jingle(5, 0.9, this.side, y.gap);
    if (s === 'tamed') {
      this.bells.jingle(3, 0.8, this.side, y.gap);
      hud.toast(t('guestCalm'), 5);
    }
    if (s === 'left' && !this.answered) hud.toast(t('guestLost'), 4);
    if (s === 'gone') {
      this.wait = this.pause(AGAIN);
      this.pass(0);
      this.answered = false;
    }
  }

  /** Build Yelkovan while there is time, so that nothing stutters when they come. */
  prepare(): void {
    if (this.host.settings.guest) void this.companion.prepare();
  }

  /** Something else takes over: a jump to another place, or the tour. */
  interrupt(): void {
    if (!this.yelkovan.here) return;
    this.yelkovan.vanish();
    this.companion.threads?.clear();
  }

  /** The rider waves. Yelkovan answers when close by, or getting there while the hand is still up. */
  greet(o: FlightState): void {
    this.host.engine.broom.wave();
    this.answer(o);
  }

  private answer(o: FlightState): void {
    if (!this.yelkovan.greet(o)) return;
    this.answered = true;
    this.spoke = false;
    this.host.set('met', this.host.settings.met + 1);
  }

  /** The words that go with the bow. */
  private speak(o: FlightState): void {
    const { hud, places, settings } = this.host;
    const lines = t('guestLines');
    const n = settings.met;
    const near = places.nearest(o.x, o.z);
    const said = n <= 1 ? lines[0] : lines[1 + ((n - 2) % (lines.length - 1))];
    hud.say('Yelkovan', said.replace('{place}', near?.n ?? 'Samsun'), 6);
  }

  /** dt: seconds of flight, 0 while paused. view: where the rider looks. Call before the picture is drawn. */
  update(dt: number, flying: boolean, o: FlightState, view: number): void {
    const y = this.yelkovan;
    if (!this.host.settings.guest) {
      if (y.here) this.interrupt();
    } else if (dt > 0 && flying) {
      this.prepare();
      if (!y.here) this.pass(dt);
      if (!y.here && this.companion.figure && this.wait <= 0) y.come(o);
    }
    if (dt > 0) {
      y.update(dt, o);
      if (flying && this.host.engine.broom.waving) this.answer(o);
    }
    const s = y.at;
    this.side = Math.sin(wrap(Math.atan2(s.x - o.x, -(s.z - o.z)) - view));
    if (y.mood === 'play') {
      const before = this.trying;
      this.trying += dt;
      // what helps, for riders who only push harder
      if (before < HINT && this.trying >= HINT && y.trust < 0.3) this.host.hud.toast(t('guestHint'), 7);
    }
    if (y.here && dt > 0) {
      this.bells.update(dt, this.side, y.gap);
      if (y.mood === 'greet' && !this.spoke && y.since > GREETING.bow - 0.2) {
        this.spoke = true;
        this.bells.answer(this.side, y.gap);
        this.speak(o);
      }
    }
    this.companion.update(dt, y);
  }

  /** Parts of the picture, in pixels, across which no place name may be written: Yelkovan, and the raised hand. */
  covered(w: number, h: number): [number, number, number, number][] {
    const { camera: c, position: p, broom } = this.host.engine;
    const { here, gap, at } = this.yelkovan;
    const out: [number, number, number, number][] = broom.waving ? [[w * 0.5, h * 0.36, w * 0.84, h * 0.86]] : [];
    if (!here || gap > 320) return out;
    const q = this.point.set(at.x - p.x, at.y + 0.4 - p.y, at.z - p.z).applyMatrix4(c.matrixWorldInverse);
    if (q.z > -2) return out;
    const r = Math.max(26, ((1.6 / -q.z) * h * c.projectionMatrix.elements[5]) / 2);
    q.applyMatrix4(c.projectionMatrix);
    const [x, y] = [(q.x * 0.5 + 0.5) * w, (0.5 - q.y * 0.5) * h];
    // the labels count negative values from the far edge
    out.push([Math.max(1, x - r), Math.max(1, y - r), Math.max(1, x + r), Math.max(1, y + r)]);
    return out;
  }

  /** For the instruments: bearing and distance, and whether a greeting would be answered. */
  get mark(): { heading: number; gap: number; near: boolean } | null {
    const y = this.yelkovan;
    if (!y.here || y.behind || y.mood === 'greet') return null;
    const e = this.host.engine.position;
    return { heading: Math.atan2(y.at.x - e.x, -(y.at.z - e.z)), gap: y.gap, near: y.near };
  }
}
