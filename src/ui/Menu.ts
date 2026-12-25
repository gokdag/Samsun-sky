import { h } from './dom.ts';
import { CREDITS, LEGAL, LICENCES } from './credits.ts';
import { MapView } from './MapView.ts';
import { clock, getLang, num, t, type Lang } from '../app/strings.ts';
import type { Settings } from '../app/settings.ts';
import type { Place, Places } from '../app/Places.ts';
import { SPOTS, type Spot } from '../app/spots.ts';
import { formatLatLon, lonLatToWorld, worldToLonLat } from '../core/geo.ts';
import type { State } from '../weather/Live.ts';
import { STATIONS } from '../weather/places.ts';
import type { Spell } from '../weather/words.ts';
import { degrees, skySign, wording } from './skies.ts';

export type Page = 'start' | 'map' | 'settings' | 'controls' | 'sources';

export interface MenuHost {
  settings: Settings;
  places: Places;
  map: MapView;
  /** Change one setting; the app applies and stores it. */
  set<K extends keyof Settings>(key: K, value: Settings[K]): void;
  fly(): void;
  spot(s: Spot): void;
  goTo(x: number, z: number): void;
  tour(): void;
  rider(): { x: number; z: number; heading: number };
  ground(x: number, z: number): number;
  /** Live weather: where it stands, the moment it is from, and what it is like at a place. */
  weather(): { state: State; time: number | null; at: ((x: number, z: number) => Spell) | null };
}

/** Belongs wherever live weather is shown: Open-Meteo asks for a link next to the data. */
const weatherBy = () => h('p.hint', {}, h('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noreferrer' }, 'Weather data by Open-Meteo.com'), ', MET Norway, EUMETSAT');

/** Start and pause screen. The landscape stays visible to the right of the sheet. */
export class Menu {
  readonly el = h('div.menu', { role: 'dialog', 'aria-modal': 'true' });
  page: Page = 'start';
  /** False until the first flight starts. */
  flown = false;
  private readonly body = h('div.page');
  /** Which take-off places are listed: famous places or the landscape. */
  private famous = false;
  private mapState = { x: 0, z: 0, scale: 160 };
  private pick: { x: number; z: number; name: string } | null = null;
  private stopMap: (() => void) | null = null;
  /** Brings what the open page says about the weather up to date. */
  private refresh: (() => void) | null = null;

  constructor(private readonly host: MenuHost) {
    this.el.append(this.body);
    this.el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.flown) return;
      e.stopPropagation(); // also reachable from the search field, where the flight keys are off
      this.host.fly();
    });
  }

  get open(): boolean {
    return this.el.classList.contains('on');
  }

  show(page: Page = 'start'): void {
    this.page = page;
    this.el.classList.add('on');
    this.render();
    if (this.flown || page !== 'start') this.body.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
  }

  /** The live weather has changed. */
  weatherChanged(): void {
    this.refresh?.();
  }

  hide(): void {
    this.el.classList.remove('on');
    this.refresh = null;
    this.stopMap?.();
    this.stopMap = null;
  }

  render(): void {
    this.stopMap?.();
    this.stopMap = null;
    this.refresh = null;
    this.el.dataset.page = this.page;
    this.el.setAttribute('aria-label', this.page === 'start' ? 'Samsun Sky' : t(this.page));
    const pages: Record<Page, () => Node[]> = { start: () => this.start(), map: () => this.mapPage(), settings: () => this.settingsPage(), controls: () => this.controlsPage(), sources: () => this.sourcesPage() };
    this.body.replaceChildren(...pages[this.page]());
  }

  private go(p: Page): () => void {
    return () => this.show(p);
  }

  private head(title: string): Node {
    return h('header', {}, h('h2', {}, title), h('button.quiet', { onclick: () => (this.flown ? this.host.fly() : this.show('start')) }, t('close')));
  }

  private start(): Node[] {
    const lang = getLang();
    const list = h('ol.spots', { 'aria-label': t(this.famous ? 'famous' : 'land') });
    const tabs = h('div.tabs', { role: 'tablist', 'aria-label': t('departure') }, ...(['land', 'famous'] as const).map((k) => h('button', { role: 'tab', 'aria-selected': String(this.famous === (k === 'famous')), onclick: () => {
      this.famous = k === 'famous';
      this.render();
      this.body.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus({ preventScroll: true });
    } }, t(k))));
    const skies = SPOTS.filter((s) => !!s.famous === this.famous).map((s) => {
      const sky = h('i');
      list.append(h('li', {}, h('button', { onclick: () => this.host.spot(s) }, h('b', {}, s.name[lang]), h('span', {}, s.text[lang]), sky)));
      return { sky, ...lonLatToWorld(s.lon, s.lat) };
    });
    const by = weatherBy();
    this.refresh = () => {
      const { at } = this.host.weather();
      by.hidden = !at;
      for (const { sky, x, z } of skies) {
        const w = at?.(x, z);
        sky.title = w ? wording(w) : '';
        sky.replaceChildren(...(w ? [skySign(w.kind), degrees(w)] : []));
      }
    };
    this.refresh();
    const other: Lang = lang === 'tr' ? 'en' : 'tr';
    return [
      h('div.title', {}, h('h1', {}, 'Samsun Sky'), h('p', {}, t('tagline'))),
      h('div.actions', {},
        h('button.primary', { 'data-focus': '', onclick: () => this.host.fly() }, this.flown ? t('resume') : t('start')),
        h('button', { onclick: () => this.host.tour() }, t('tour')),
        h('button', { onclick: this.go('map') }, t('map')),
        h('button', { onclick: this.go('settings') }, t('settings')),
        h('button', { onclick: this.go('controls') }, t('controls'))),
      h('div.over', {}, h('h3', {}, t('departure')), tabs, by),
      list,
      h('footer', {},
        h('button.quiet', { onclick: this.go('sources') }, t('sources')),
        h('button.quiet', { lang: other, onclick: () => { this.host.set('lang', other); this.render(); } }, other === 'en' ? 'English' : 'Türkçe')),
    ];
  }

  private settingsPage(): Node[] {
    const s = this.host.settings;
    const range = (key: 'hour' | 'clouds' | 'fov' | 'tilt' | 'sway' | 'sensitivity' | 'volume', label: string, min: number, max: number, step: number, show: (v: number) => string) => {
      const out = h('output', {}, show(s[key]));
      const i = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });
      i.value = String(s[key]);
      i.addEventListener('input', () => {
        this.host.set(key, Number(i.value));
        out.textContent = show(Number(i.value));
      });
      return { row: h('label.row', {}, h('span', {}, label), i, out), i };
    };
    const slider = (...a: Parameters<typeof range>) => range(...a).row;
    const check = (key: 'live' | 'invert' | 'assist' | 'labels' | 'broom' | 'film' | 'dynamic' | 'guest' | 'match', label: string) => {
      const i = h('input', { type: 'checkbox', checked: s[key] });
      i.addEventListener('change', () => this.host.set(key, i.checked));
      return h('label.row.check', {}, h('span', {}, label), i);
    };
    const pick = <K extends 'quality' | 'lang'>(key: K, label: string, options: [Settings[K], string][]) => {
      const i = h('select', { 'aria-label': label });
      for (const [v, n] of options) i.append(h('option', { value: String(v), selected: s[key] === v }, n));
      i.addEventListener('change', () => {
        this.host.set(key, i.value as Settings[K]);
        this.render();
      });
      return h('label.row', {}, h('span', {}, label), i);
    };
    const pct = (v: number) => `% ${Math.round(v * 100)}`;
    const p2 = (v: number) => (getLang() === 'tr' ? pct(v) : `${Math.round(v * 100)}%`);
    const hour = (v: number) => `${String(Math.floor(v)).padStart(2, '0')}:${String(Math.round((v % 1) * 60) % 60).padStart(2, '0')}`;
    const clouds = range('clouds', t('clouds'), 0, 0.8, 0.01, (v) => p2(v / 0.8));
    const news = h('p.hint', { role: 'status' });
    this.refresh = () => {
      const { state, time } = this.host.weather();
      news.textContent = state === 'live' && time ? t('liveOn').replace('{time}', clock(time)) : t(({ off: 'liveOff', wait: 'liveWait', none: 'liveNone', live: 'liveWait' } as const)[state]);
      clouds.i.disabled = state === 'live';
      clouds.row.classList.toggle('idle', state === 'live');
    };
    this.refresh();
    return [
      this.head(t('settings')),
      h('div.form', {},
        slider('hour', t('time'), 5.5, 20.75, 0.25, hour),
        check('live', t('live')),
        news,
        clouds.row,
        slider('fov', t('fov'), 50, 90, 1, (v) => `${v}°`),
        slider('tilt', t('tilt'), 0, 1, 0.02, p2),
        slider('sway', t('sway'), 0, 1, 0.05, p2),
        slider('sensitivity', t('sensitivity'), 0.2, 3, 0.05, (v) => num(v, 2)),
        slider('volume', t('volume'), 0, 1, 0.05, p2),
        check('assist', t('assist')),
        check('labels', t('labels')),
        check('broom', t('broom')),
        check('film', t('film')),
        check('invert', t('invert')),
        check('guest', t('guest')),
        check('match', t('match')),
        check('dynamic', t('dynamic')),
        pick('quality', t('quality'), [['low', t('low')], ['medium', t('medium')], ['high', t('high')], ['ultra', t('ultra')]]),
        h('p.hint', {}, t('reload')),
        pick('lang', t('language'), [['tr', 'Türkçe'], ['en', 'English']])),
    ];
  }

  private controlsPage(): Node[] {
    const d = h('dl.keys');
    const thumbs = matchMedia('(pointer: coarse)').matches;
    const keys = !thumbs || matchMedia('(any-pointer: fine)').matches;
    for (const [k, v] of [...(thumbs ? t('touchKeys') : []), ...(keys ? t('keys') : [])]) d.append(h('dt', {}, ...k.split(/ {2,}/).map((x) => h('kbd', {}, x))), h('dd', {}, v));
    return [this.head(t('controls')), d];
  }

  private sourcesPage(): Node[] {
    const lang = getLang();
    const ul = h('ul.sources');
    const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noreferrer' }, text);
    const names = new RegExp(`(${Object.keys(LICENCES).join('|').replaceAll('.', '\\.')})`);
    const licence = (text: string) => text.split(names).map((s) => (LICENCES[s] ? link(LICENCES[s], s) : s));
    for (const c of CREDITS) ul.append(h('li', {}, h('span', {}, c.what[lang]), h('b', {}, link(c.url, c.name)), h('small', {}, `${c.by}. `, ...licence(c.licence))));
    return [this.head(t('sources')), ul, h('p.legal', {}, LEGAL[lang])];
  }

  /** Province map with search; a click chooses a point, a second step flies there. */
  private mapPage(): Node[] {
    const { host } = this;
    const canvas = h('canvas', { tabindex: '0', 'aria-label': t('map') });
    const results = h('ul.results');
    const input = h('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'), 'data-focus': '', autocomplete: 'off' });
    const card = h('div.card');
    // before anything is searched for: the weather in every district
    const now = h('div.now');
    const r = host.rider();
    const b = host.places.data.bounds;
    const st = this.mapState;
    let dirty = true;
    const describe = (x: number, z: number) => {
      const n = host.places.nearest(x, z);
      const d = host.places.district(x, z);
      return [n && Math.hypot(n.x - x, n.z - z) < 4000 ? n.n : null, d].filter((v, i, a) => v && a.indexOf(v) === i).join(', ') || t('sea');
    };
    const choose = (x: number, z: number, name = describe(x, z)) => {
      this.pick = { x, z, name };
      const y = Math.max(0, host.ground(x, z));
      card.replaceChildren(h('b', {}, name), h('span', {}, `${formatLatLon(worldToLonLat(x, z))}  ·  ${num(y)} m`), h('button.primary', { onclick: () => host.goTo(x, z) }, t('goHere')));
      dirty = true;
    };
    card.replaceChildren(h('span', {}, t('mapHint')));
    const kind = (p: Place) => (p.k === 'place' ? (host.places.district(p.x, p.z) ?? '') : `${t(p.k)}${p.k === 'peak' ? `, ${num(p.ele ?? p.y)} m` : ''}`);
    input.addEventListener('input', () => {
      const hits = host.places.search(input.value);
      now.hidden = !!input.value.trim();
      results.replaceChildren(...(hits.length || !input.value.trim() ? hits.map((p) => h('li', {}, h('button', { onclick: () => {
        st.x = p.x;
        st.z = p.z;
        st.scale = Math.min(st.scale, 45);
        choose(p.x, p.z, p.n);
        results.replaceChildren();
        input.value = p.n;
      } }, h('b', {}, p.n), h('span', {}, kind(p))))) : [h('li.none', {}, t('noResult'))]));
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') results.querySelector('button')?.click();
    });
    const size = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });
    let far = 260;
    const zoom = (f: number, px?: number, py?: number) => {
      const { w, h: hh } = size();
      const qx = (px ?? w / 2) - w / 2;
      const qy = (py ?? hh / 2) - hh / 2;
      const s2 = Math.min(far, Math.max(9, st.scale * f));
      st.x += qx * (st.scale - s2);
      st.z += qy * (st.scale - s2);
      st.scale = s2;
      dirty = true;
    };
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004), e.offsetX, e.offsetY);
    }, { passive: false });
    const fingers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (fingers.size === 1) moved = 0;
    });
    canvas.addEventListener('pointermove', (e) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const [a, c] = [...fingers.values()];
      const before = c ? Math.hypot(a.x - c.x, a.y - c.y) : 0;
      const dx = e.offsetX - f.x;
      const dy = e.offsetY - f.y;
      f.x = e.offsetX;
      f.y = e.offsetY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (c) zoom(before / Math.max(1, Math.hypot(a.x - c.x, a.y - c.y)), (a.x + c.x) / 2, (a.y + c.y) / 2);
      st.x -= (dx * st.scale) / fingers.size;
      st.z -= (dy * st.scale) / fingers.size;
      dirty = true;
    });
    const up = (e: PointerEvent) => {
      const f = fingers.get(e.pointerId);
      fingers.delete(e.pointerId);
      if (!f || moved > 6 || e.type === 'pointercancel') return;
      const { w, h: hh } = size();
      choose(st.x + (f.x - w / 2) * st.scale, st.z + (f.y - hh / 2) * st.scale);
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('keydown', (e) => {
      const k = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key];
      if (k) {
        st.x += k[0] * st.scale;
        st.z += k[1] * st.scale;
        dirty = true;
        e.preventDefault();
      } else if (e.key === '+' || e.key === '=') zoom(0.8);
      else if (e.key === '-') zoom(1.25);
      else if (e.key === 'Enter') choose(st.x, st.z);
    });
    this.refresh = () => {
      const { time, at } = host.weather();
      dirty = true;
      if (!at || !time) return now.replaceChildren();
      const tr = new Intl.Collator('tr');
      const rows = STATIONS.flatMap((p) => (p.district ? [{ ...p, name: p.district }] : [])).sort((a, c) => tr.compare(a.name, c.name)).map((p) => {
        const s = at(p.x, p.z);
        return h('li', {}, h('button', { title: wording(s), onclick: () => {
          st.x = p.x;
          st.z = p.z;
          choose(p.x, p.z, p.name);
        } }, skySign(s.kind), h('b', {}, p.name), h('span', {}, t('skies')[s.kind]), h('i', {}, degrees(s))));
      });
      now.replaceChildren(
        h('h3', {}, t('liveMap').replace('{time}', clock(time))),
        weatherBy(),
        h('ul.skies', {}, ...rows));
    };
    this.refresh();
    let fitted = false;
    let frame = 0;
    const paint = () => {
      frame = requestAnimationFrame(paint);
      const { w, h: hh } = size();
      if (!w) return;
      if (!fitted) {
        fitted = true;
        // names stand to the right of their places, so that side needs more room
        st.scale = Math.max((b[2] - b[0]) / (w - 100), (b[3] - b[1]) / (hh - 40));
        far = Math.max(far, st.scale);
        st.x = (b[0] + b[2]) / 2 + 30 * st.scale;
        st.z = (b[1] + b[3]) / 2;
      }
      const d = Math.min(2, devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(hh * d)) {
        canvas.width = Math.round(w * d);
        canvas.height = Math.round(hh * d);
        dirty = true;
      }
      // the image and fonts arrive late, so keep repainting now and then
      if (!dirty && performance.now() % 500 > 20) return;
      dirty = false;
      const g = canvas.getContext('2d')!;
      host.map.draw(g, w, hh, st.x, st.z, st.scale, d, true);
      const at = (x: number, z: number) => [(x - st.x) / st.scale + w / 2, (z - st.z) / st.scale + hh / 2] as const;
      MapView.rider(g, ...at(r.x, r.z), r.heading, 10);
      if (this.pick) {
        const [x, y] = at(this.pick.x, this.pick.z);
        g.lineWidth = 2.5;
        g.strokeStyle = '#ffd27a';
        g.beginPath();
        g.arc(x, y, 9, 0, 7);
        g.moveTo(x, y - 16);
        g.lineTo(x, y - 9);
        g.moveTo(x, y + 9);
        g.lineTo(x, y + 16);
        g.stroke();
      }
    };
    frame = requestAnimationFrame(paint);
    this.stopMap = () => cancelAnimationFrame(frame);
    return [
      this.head(t('map')),
      h('div.finder', {}, input, results, now),
      h('div.sheet', {}, canvas, h('div.zoom', {}, h('button', { 'aria-label': '+', onclick: () => zoom(0.7) }, '+'), h('button', { 'aria-label': '−', onclick: () => zoom(1.43) }, '−'))),
      card,
    ];
  }
}
