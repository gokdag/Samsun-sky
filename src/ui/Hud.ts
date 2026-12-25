import { num, t } from '../app/strings.ts';
import { apparent, type Places } from '../app/Places.ts';
import type { HeightField } from '../world/HeightField.ts';
import { formatLatLon, gridConvergence, worldToLonLat } from '../core/geo.ts';
import { h } from './dom.ts';
import { MapView } from './MapView.ts';
import { LIVE_CREDIT, SHORT_CREDIT } from './credits.ts';
import { degrees, detail, skySign } from './skies.ts';
import type { Spell } from '../weather/words.ts';

export interface HudState {
  x: number;
  y: number;
  z: number;
  /** Radians, relative to grid north. */
  heading: number;
  viewHeading: number;
  pitch: number;
  hfov: number;
  speed: number;
  target: number;
  climb: number;
  agl: number;
  assist: number;
  atEdge: boolean;
  /** Another rider in the air: bearing, distance, and whether a greeting would be answered. */
  other: { heading: number; gap: number; near: boolean } | null;
  /** Live weather at the place below; null without. */
  weather: Spell | null;
}

/** The match in the stadium, for its card. */
export interface Card {
  score: [number, number];
  minutes: string;
  half: number;
  /** The player the rider flies beside. */
  mate: string | null;
  watching: boolean;
}

const DEG = 180 / Math.PI;
const PROFILE_KM = 8;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  parent.append(e);
  return e;
};

/** Instruments: azimuth scale in register with the view, speed, height above a cross-section of the ground ahead, and a map. */
export class Hud {
  readonly el = document.createElement('div');
  private readonly azimuth: HTMLCanvasElement;
  private readonly profile: HTMLCanvasElement;
  private readonly mini: HTMLCanvasElement;
  private readonly speed: HTMLElement;
  private readonly unit: HTMLElement;
  private readonly alt: HTMLElement;
  private readonly agl: HTMLElement;
  private readonly place: HTMLElement;
  private readonly sub: HTMLElement;
  private readonly sky: HTMLElement;
  private readonly ll: HTMLElement;
  private readonly note: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly ask: HTMLElement;
  private readonly speech: HTMLElement;
  private readonly who: HTMLElement;
  private readonly words: HTMLElement;
  private speechUntil = 0;
  /** Where words of someone in the air stand, in pixels, while they do. */
  said: [number, number, number, number] | null = null;
  private readonly match: HTMLElement;
  private readonly points: [HTMLElement, HTMLElement];
  private readonly minutes: HTMLElement;
  private readonly mate: HTMLElement;
  private shown = '';
  /** The card of the match in pixels, while it shows. */
  matchAt: [number, number, number, number] | null = null;
  readonly credit: HTMLButtonElement;
  readonly mapButton: HTMLButtonElement;
  private tick = 0;
  private toastUntil = 0;

  constructor(private readonly places: Places, private readonly heights: HeightField, private readonly map: MapView) {
    this.el.className = 'hud';
    this.azimuth = make('canvas', 'azimuth', this.el);
    const left = make('div', 'gauges', this.el);
    const sp = make('div', 'speed', left);
    this.speed = make('span', 'big', sp);
    this.unit = make('span', 'unit', sp);
    const right = make('div', 'section', left);
    this.profile = make('canvas', 'profile', right);
    const row = make('div', 'heights', right);
    this.alt = make('span', '', row);
    this.agl = make('span', '', row);
    const loc = make('div', 'where', this.el);
    this.mapButton = make('button', 'mini', loc);
    this.mini = make('canvas', '', this.mapButton);
    const tx = make('div', 'names', loc);
    this.place = make('strong', '', tx);
    this.sub = make('span', '', tx);
    this.sky = make('span', 'sky', tx);
    this.ll = make('span', 'll', tx);
    this.credit = make('button', 'credit', this.el);
    this.credit.textContent = SHORT_CREDIT;
    this.note = make('div', 'note', this.el);
    this.toastEl = make('div', 'toast', this.el);
    this.toastEl.setAttribute('role', 'status');
    this.ask = make('div', 'ask', this.el);
    this.speech = make('div', 'speech', this.el);
    this.speech.setAttribute('role', 'status');
    this.who = make('b', '', this.speech);
    this.words = make('q', '', this.speech);
    this.match = make('div', 'match', this.el);
    const board = make('div', 'score', this.match);
    make('b', 'poyraz', board).textContent = 'Poyraz';
    const left_ = make('strong', '', board);
    this.minutes = make('span', '', board);
    const right_ = make('strong', '', board);
    make('b', 'lodos', board).textContent = 'Lodos';
    this.points = [left_, right_];
    this.mate = make('div', 'mate', this.match);
    this.translate();
  }

  /** Score, time and the two keys of the match. */
  card(c: Card | null): void {
    const key = c ? `${c.score}|${c.minutes}|${c.half}|${c.mate}|${c.watching}|${t('beside')}` : '';
    if (key === this.shown) return;
    this.shown = key;
    this.match.classList.toggle('on', !!c);
    this.matchAt = null;
    if (!c) return;
    this.points.forEach((e, i) => (e.textContent = String(c.score[i])));
    this.minutes.replaceChildren(c.minutes, h('small', {}, t('halves').replace('{n}', String(c.half))));
    this.mate.replaceChildren(...(c.watching ? [] : [h('kbd', {}, 'R'), c.mate ?? t('beside')]), h('kbd', {}, 'T'), t('watch'));
    const { left, top, right, bottom } = this.match.getBoundingClientRect();
    this.matchAt = [Math.max(1, left), top, right, bottom];
  }

  translate(): void {
    this.unit.textContent = t('kmh');
    this.credit.title = t('sources');
    this.mapButton.title = `${t('map')} (M)`;
    this.mapButton.setAttribute('aria-label', t('map'));
    const key = document.createElement('kbd');
    key.textContent = 'E';
    this.ask.replaceChildren(key, t('greet'));
  }

  toast(text: string, seconds = 2.6): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastUntil = performance.now() + seconds * 1000;
  }

  /** Words of someone in the air. */
  say(who: string, words: string, seconds: number): void {
    this.who.textContent = who;
    this.words.textContent = words;
    this.speech.classList.add('on');
    this.speechUntil = performance.now() + seconds * 1000;
    const { left, top, right, bottom } = this.speech.getBoundingClientRect();
    this.said = [left, top, right, bottom];
  }

  private ctx(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number; d: number } {
    const d = Math.min(2, devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
      c.width = Math.round(w * d);
      c.height = Math.round(h * d);
    }
    const g = c.getContext('2d')!;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h, d };
  }

  update(s: HudState): void {
    this.tick++;
    if (this.toastUntil && performance.now() > this.toastUntil) {
      this.toastUntil = 0;
      this.toastEl.classList.remove('on');
    }
    if (this.speechUntil && performance.now() > this.speechUntil) {
      this.speechUntil = 0;
      this.said = null;
      this.speech.classList.remove('on');
    }
    this.ask.classList.toggle('on', !!s.other?.near);
    if (this.el.classList.contains('bare')) return;
    const p = worldToLonLat(s.x, s.z);
    const conv = gridConvergence(p.lon, p.lat);
    this.drawAzimuth(s, conv);
    if (this.tick % 3 === 0) {
      this.speed.textContent = num(Math.round(s.speed * 3.6));
      this.alt.innerHTML = `<b>${num(Math.max(0, Math.round(s.y)))}</b> m <small>${t('asl')}</small>`;
      this.agl.innerHTML = `<b>${num(Math.max(0, Math.round(s.agl)))}</b> m <small>${t('agl')}</small>`;
    }
    if (this.tick % 5 === 0) this.drawProfile(s);
    if (this.tick % 6 === 0) this.drawMini(s);
    if (this.tick % 20 === 1) {
      const n = this.places.nearest(s.x, s.z);
      const d = this.places.district(s.x, s.z);
      const sea = !d && s.y - s.agl < 0.5;
      this.place.textContent = n ? n.n : sea ? t('sea') : (d ?? '—');
      this.sub.textContent = d ? (n?.n === d ? 'Samsun' : `${d}, Samsun`) : sea ? (n ? t('sea') : '') : t('outside');
      this.ll.textContent = formatLatLon(p);
      this.sky.replaceChildren(...(s.weather ? [skySign(s.weather.kind), degrees(s.weather)] : []));
      if (s.weather) make('span', '', this.sky).textContent = detail(s.weather);
      const credit = s.weather ? `${SHORT_CREDIT} · ${LIVE_CREDIT}` : SHORT_CREDIT;
      if (this.credit.textContent !== credit) this.credit.textContent = credit;
      const msg = s.atEdge ? t('edge') : s.assist > 0.55 ? t('assistOn') : '';
      this.note.textContent = msg;
      this.note.classList.toggle('on', !!msg);
    }
  }

  /** Ticks sit exactly above the directions they name. */
  private drawAzimuth(s: HudState, conv: number): void {
    const { g, w } = this.ctx(this.azimuth);
    const view = (s.viewHeading + conv) * DEG;
    const half = s.hfov / 2;
    const f = w / 2 / Math.tan(half);
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.lineWidth = 1;
    const names = t('compass');
    const span = Math.min(half * DEG, 80);
    for (let a = Math.ceil((view - span) / 5) * 5; a <= view + span; a += 5) {
      const x = w / 2 + Math.tan((a - view) / DEG) * f;
      const az = ((a % 360) + 360) % 360;
      const major = az % 45 === 0;
      const mid = az % 15 === 0;
      const fade = Math.min(1, Math.min(x, w - x) / 90);
      if (fade <= 0) continue;
      g.globalAlpha = fade * (major ? 1 : mid ? 0.8 : 0.5);
      g.strokeStyle = '#fff';
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, major ? 11 : mid ? 8 : 5);
      g.stroke();
      g.fillStyle = '#fff';
      if (major) {
        g.font = '700 15px "Sofia Sans Semi Condensed Variable", sans-serif';
        g.fillText(names[az / 45], x, 14);
      } else if (mid) {
        g.font = '500 12.5px "Sofia Sans Semi Condensed Variable", sans-serif';
        g.fillText(String(az), x, 13);
      }
    }
    g.globalAlpha = 1;
    // where the broom points, as opposed to where the rider looks
    const d = Math.atan2(Math.sin(s.heading - s.viewHeading), Math.cos(s.heading - s.viewHeading));
    if (Math.abs(d) < half) {
      const x = w / 2 + Math.tan(d) * f;
      g.fillStyle = '#ffd27a';
      g.beginPath();
      g.moveTo(x, 12);
      g.lineTo(x - 5, 1);
      g.lineTo(x + 5, 1);
      g.fill();
    }
    if (s.other) this.drawOther(g, w, half, f, s.other.heading - s.viewHeading, s.other.gap);
  }

  /** A bird on the horizon scale: where the other rider is, and how far. At the edge it shows which way to turn. */
  private drawOther(g: CanvasRenderingContext2D, w: number, half: number, f: number, angle: number, gap: number): void {
    const d = Math.atan2(Math.sin(angle), Math.cos(angle));
    const inside = Math.abs(d) < half * 0.96;
    const x = Math.min(w - 44, Math.max(44, inside ? w / 2 + Math.tan(d) * f : d < 0 ? 0 : w));
    const text = `${num(gap < 100 ? Math.round(gap) : Math.round(gap / 10) * 10)} m`;
    // a plate, because the scale lies over bright clouds as often as over dark hills
    g.fillStyle = 'rgba(11, 29, 40, 0.78)';
    g.fillRect(x - 32, 33, 64, 31);
    g.strokeStyle = '#ffab8f';
    g.lineWidth = 2.2;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(x - 10, 42);
    g.quadraticCurveTo(x - 5, 36.5, x, 43);
    g.quadraticCurveTo(x + 5, 36.5, x + 10, 42);
    if (!inside) {
      const k = Math.sign(d);
      g.moveTo(x + k * 20, 37);
      g.lineTo(x + k * 25, 41);
      g.lineTo(x + k * 20, 45);
    }
    g.stroke();
    g.fillStyle = '#fff';
    g.font = '600 14px "Sofia Sans Semi Condensed Variable", sans-serif';
    g.fillText(text, x, 48);
  }

  /** Cross-section of the ground straight ahead, with the rider's height and path. */
  private drawProfile(s: HudState): void {
    const { g, w, h } = this.ctx(this.profile);
    const n = 88;
    const ys = new Float32Array(n);
    const dist = PROFILE_KM * 1000;
    let hi = s.y;
    let lo = s.y;
    for (let i = 0; i < n; i++) {
      const d = (i / (n - 1)) * dist;
      ys[i] = Math.max(0, this.heights.height(s.x + Math.sin(s.heading) * d, s.z - Math.cos(s.heading) * d));
      hi = Math.max(hi, ys[i]);
      lo = Math.min(lo, ys[i]);
    }
    lo = Math.max(0, lo - 20);
    const range = Math.max(260, (hi - lo) * 1.18);
    const X = (i: number) => 5 + (i / (n - 1)) * (w - 6);
    const Y = (v: number) => h - 1 - ((v - lo) / range) * (h - 8);
    const land = g.createLinearGradient(0, 0, 0, h);
    land.addColorStop(0, 'rgba(255,255,255,.62)');
    land.addColorStop(1, 'rgba(255,255,255,.22)');
    g.beginPath();
    g.moveTo(X(0), h);
    for (let i = 0; i < n; i++) g.lineTo(X(i), Y(ys[i]));
    g.lineTo(X(n - 1), h);
    g.closePath();
    g.fillStyle = land;
    g.fill();
    // sea level stretches in water blue
    g.lineWidth = 1.6;
    for (let i = 1; i < n; i++) {
      g.strokeStyle = ys[i] <= 0 && ys[i - 1] <= 0 ? '#9ad3ea' : '#fff';
      g.beginPath();
      g.moveTo(X(i - 1), Y(ys[i - 1]));
      g.lineTo(X(i), Y(ys[i]));
      g.stroke();
    }
    const y0 = Y(s.y);
    g.strokeStyle = '#ffd27a';
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(X(0), y0);
    const slope = s.speed > 1 ? s.climb / Math.max(1, Math.sqrt(Math.max(1, s.speed ** 2 - s.climb ** 2))) : 0;
    g.lineTo(X(n - 1), Y(apparent(s.y + slope * dist, 0)));
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#ffd27a';
    g.beginPath();
    g.arc(X(0), y0, 3.6, 0, 7);
    g.fill();
  }

  private drawMini(s: HudState): void {
    const { g, w, h, d } = this.ctx(this.mini);
    if (!w) return;
    this.map.draw(g, w, h, s.x, s.z, 190, d, false);
    MapView.rider(g, w / 2, h / 2, s.heading, 7);
  }
}
