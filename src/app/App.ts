import { Engine } from '../engine.ts';
import { lonLatToWorld } from '../core/geo.ts';
import { Pacer } from '../core/Pacer.ts';
import { Sharpness } from '../core/Sharpness.ts';
import { Flight, wrap, type FlightInput, type FlightState } from '../flight/Flight.ts';
import { Controls, type Action } from '../flight/Controls.ts';
import { Rig, type ViewState } from '../flight/Rig.ts';
import { applyView } from '../flight/view.ts';
import { WorldEnv } from '../flight/WorldEnv.ts';
import { Autopilot } from '../cinematic/Autopilot.ts';
import { tourRoute } from '../cinematic/tour.ts';
import { GpuTimer } from '../gfx/GpuTimer.ts';
import { Rain } from '../audio/Rain.ts';
import { Wind } from '../audio/Wind.ts';
import { Live } from '../weather/Live.ts';
import { stamp } from '../weather/collect.ts';
import { Precipitation } from '../weather/Precipitation.ts';
import { spell, type Spell } from '../weather/words.ts';
import { Hud } from '../ui/Hud.ts';
import { Labels } from '../ui/Labels.ts';
import { MapView } from '../ui/MapView.ts';
import { Menu, type MenuHost } from '../ui/Menu.ts';
import { h } from '../ui/dom.ts';
import { Matchday, type MatchHost } from './Matchday.ts';
import { Meeting, type MeetingHost } from './Meeting.ts';
import { Places } from './Places.ts';
import { keepPlace, takePlace, watchContext, type Recoverable, type Resume } from './recover.ts';
import { dateAt, loadSettings, saveSettings, type Settings } from './settings.ts';
import { SPOTS, type Spot } from './spots.ts';
import { setLang, t, type Lang } from './strings.ts';

export type Mode = 'menu' | 'fly' | 'tour';
const RAD = Math.PI / 180;
const SPEEDS = [14, 42, 90, 170, 320];

/** Everything between the user and the engine: modes, input, camera, instruments and settings. */
export class App implements MenuHost, MeetingHost, MatchHost, Recoverable {
  readonly settings: Settings;
  readonly env: WorldEnv;
  readonly flight: Flight;
  readonly rig = new Rig();
  readonly controls: Controls;
  readonly map: MapView;
  readonly hud: Hud;
  readonly labels: Labels;
  readonly menu: Menu;
  readonly wind = new Wind();
  readonly rain = new Rain(this.wind);
  readonly live: Live;
  readonly meeting: Meeting;
  readonly matchday: Matchday;
  readonly timer: GpuTimer;
  mode: Mode = 'menu';
  view!: ViewState;
  /** Replaces the rider's input, for the tour and for tests. */
  pilot: ((s: FlightState, dt: number) => FlightInput) | null = null;
  private readonly veil: HTMLElement;
  private readonly bar: HTMLElement;
  private busy = false;
  private started = false;
  private halted = false;
  /** Flown with thumbs: buttons take the right edge of the picture. */
  private readonly thumbs = matchMedia('(pointer: coarse)').matches;
  private readonly buttons = h('div.touch');
  private buttonLang: Lang | null = null;
  private readonly greetButton = h('button.now', { type: 'button', onclick: () => this.act('greet') });
  private readonly matchButtons = (['beside', 'watch'] as const).map((a) => h('button.now', { type: 'button', onclick: () => (a === 'beside' && this.matchday.escort.player ? this.ownWay(true) : this.act(a)) }));
  /** Chooses which refreshes of the display get a picture. */
  readonly pacer = new Pacer();
  private sharp = new Sharpness();
  /** Until then a lost pointer lock belongs to our own change to or from full screen, in ms. */
  private switching = 0;
  private hudOn = true;
  private readonly tourState = { auto: null as Autopilot | null };

  private constructor(readonly engine: Engine, readonly places: Places, base: string, settings: Settings) {
    this.settings = settings;
    setLang(settings.lang);
    this.env = new WorldEnv(engine.store, engine.heights, engine.buildings, engine.structures.solids);
    this.flight = new Flight(this.env);
    this.map = new MapView(places, base);
    this.hud = new Hud(places, engine.heights, this.map);
    this.labels = new Labels(places, engine.heights);
    this.meeting = new Meeting(this, new URLSearchParams(location.search).has('yelkovan'));
    this.matchday = new Matchday(this, base);
    this.menu = new Menu(this);
    this.bar = h('i');
    this.veil = h('div.veil', { role: 'status' }, h('p', {}, t('loading')), this.bar);
    document.body.append(this.labels.el, this.hud.el, this.menu.el, this.veil);
    this.controls = new Controls(engine.renderer.domElement, (a) => this.act(a));
    this.controls.enabled = false;
    this.controls.onRider = (key) => {
      this.leaveTour();
      if (key && this.mode === 'fly' && !this.busy) this.ownWay();
    };
    this.timer = new GpuTimer(engine.renderer.getContext() as WebGL2RenderingContext);
    this.hud.credit.addEventListener('click', () => this.openMenu('sources'));
    this.hud.mapButton.addEventListener('click', () => this.openMenu('map'));
    this.hud.el.append(this.buttons);
    this.live = new Live(engine);
    this.live.still = () => !this.started || this.busy || (this.mode === 'menu' && this.menu.flown);
    this.live.onChange = () => {
      this.map.weather = this.weather().at;
      this.menu.weatherChanged();
    };
    engine.lightning.onFlash = (distance) => this.rain.thunder(distance);
    const relock = () => setTimeout(() => this.mode === 'fly' && !document.pointerLockElement && this.controls.lock(), 250);
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement || this.mode !== 'fly' || !this.started || this.busy) return;
      // Chrome releases the pointer at Escape without a key event, so losing the lock in flight means "pause" (Safari sends the key first)
      if (performance.now() < this.switching) relock();
      else this.openMenu();
    });
    document.addEventListener('fullscreenchange', () => {
      if (performance.now() > this.switching) return;
      this.switching = performance.now() + 400;
      relock();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.wind.suspend();
    });
    this.apply();
    const look = () => this.live.tick(!document.hidden && !this.halted);
    look(); // behind the loading screen
    setInterval(look, 1000);
  }

  static async create(canvas: HTMLCanvasElement, base: string, override: Partial<Settings> & { size?: [number, number]; pixelRatio?: number } = {}): Promise<App> {
    const { size, pixelRatio, ...own } = override;
    const settings = loadSettings(own);
    setLang(settings.lang);
    let app: App | null = null;
    watchContext(canvas, () => app);
    const [engine, places] = await Promise.all([Engine.create({ canvas, base, quality: settings.quality, size, pixelRatio }), Places.load(base)]);
    return (app = new App(engine, places, base, settings));
  }

  // --- settings ---------------------------------------------------------------------------------------

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    const reload = key === 'quality' && value !== this.settings.quality;
    this.settings[key] = value;
    saveSettings(this.settings);
    this.apply();
    if (reload) {
      keepPlace(this.halt());
      location.reload();
    }
  }

  halt(): Resume {
    this.halted = true;
    this.wind.suspend();
    const s = this.flight.state;
    return { x: s.x, z: s.z, agl: Math.max(2, s.y - this.env.ground(s.x, s.z)), heading: s.heading, speed: s.target, flown: this.menu.flown };
  }

  lower(): void {
    this.settings.quality = ({ ultra: 'high', high: 'medium', medium: 'low', low: 'low' } as const)[this.settings.quality];
    saveSettings(this.settings);
  }

  private apply(): void {
    const s = this.settings;
    setLang(s.lang);
    this.engine.date = dateAt(s.hour);
    this.engine.air.fair = s.clouds;
    this.live.on = s.live;
    this.rig.settings.fov = s.fov;
    this.rig.settings.tilt = s.tilt;
    this.rig.settings.sway = s.sway;
    this.rig.settings.film = s.film;
    this.controls.sensitivity = s.sensitivity;
    this.controls.invert = s.invert;
    this.flight.config.assist = s.assist;
    this.labels.enabled = s.labels;
    this.wind.volume = s.volume;
    if (!s.dynamic) this.engine.scale = (this.sharp = new Sharpness()).scale;
    this.hud.translate();
    this.touchButtons();
    this.showInstruments();
  }

  // --- moving around -------------------------------------------------------------------------------------

  /** Put the broom somewhere and wait behind a veil until the ground there is complete. */
  async teleport(x: number, z: number, agl: number, heading: number, speed = this.flight.config.cruise): Promise<void> {
    this.busy = true;
    this.meeting.interrupt();
    this.matchday.interrupt();
    this.veil.querySelector('p')!.textContent = t('loading');
    this.veil.classList.add('on');
    this.bar.style.setProperty('--p', '0');
    await new Promise((r) => setTimeout(r, this.started ? 380 : 0));
    const b = this.env.bounds;
    x = Math.min(b.x1 - 500, Math.max(b.x0 + 500, x));
    z = Math.min(b.z1 - 500, Math.max(b.z0 + 500, z));
    const put = () => {
      this.flight.place(x, this.env.ground(x, z) + agl, z, heading, speed);
      this.controls.recentre();
      this.rig.reset();
      this.engine.clouds.reset();
    };
    put();
    const from = performance.now();
    let most = 1;
    let calm = 0;
    while (performance.now() - from < 20000 && calm < 3) {
      await new Promise((r) => setTimeout(r, 40));
      const left = this.engine.store.remaining + (this.engine.buildings.idle && this.engine.structures.idle && this.engine.monuments.settled(x, z) ? 0 : 1) + (this.matchday.settled(x, z) ? 0 : 1);
      most = Math.max(most, left);
      this.bar.style.setProperty('--p', String(1 - left / most));
      calm = left === 0 ? calm + 1 : 0;
    }
    put();
    this.veil.classList.remove('on');
    this.busy = false;
  }

  spot(s: Spot): void {
    const p = lonLatToWorld(s.lon, s.lat);
    this.fly();
    void this.teleport(p.x, p.z, s.agl, s.heading * RAD, s.speed);
  }

  goTo(x: number, z: number): void {
    // arrive from the side the rider came from, looking at the place
    const s = this.flight.state;
    const d = Math.hypot(x - s.x, z - s.z);
    const hd = d > 1 ? Math.atan2(x - s.x, -(z - s.z)) : s.heading;
    this.fly();
    void this.teleport(x - Math.sin(hd) * 900, z + Math.cos(hd) * 900, 260, hd);
  }

  ground(x: number, z: number): number {
    return this.engine.heights.height(x, z);
  }

  weather(): { state: Live['state']; time: number | null; at: ((x: number, z: number) => Spell) | null } {
    const { state, now, field } = this.live;
    return { state, time: now && stamp(now), at: field && ((x, z) => spell(field.at(x, z), Math.max(0, this.ground(x, z)))) };
  }

  rider(): { x: number; z: number; heading: number } {
    const s = this.flight.state;
    return { x: s.x, z: s.z, heading: s.heading };
  }

  // --- modes ---------------------------------------------------------------------------------------------------

  fly(): void {
    this.mode = 'fly';
    this.pilot = null;
    this.menu.flown = true;
    this.menu.hide();
    this.controls.enabled = true;
    this.controls.release();
    this.controls.lock();
    this.wind.start();
    this.hud.el.classList.toggle('on', this.hudOn);
  }

  openMenu(page: Parameters<Menu['show']>[0] = 'start'): void {
    this.mode = 'menu';
    this.pilot = null;
    this.controls.enabled = false;
    this.controls.release();
    this.controls.unlock();
    this.hud.el.classList.remove('on');
    this.menu.show(page);
  }

  tour(): void {
    this.fly();
    this.mode = 'tour';
    this.controls.unlock();
    this.hud.el.classList.toggle('on', this.hudOn);
    void this.nextLeg(0);
  }

  private async nextLeg(i: number): Promise<void> {
    const leg = tourRoute(i);
    const auto = new Autopilot(leg.route, 2.4, { env: this.env, agl: leg.agl });
    this.tourState.auto = null;
    const a = leg.route.at(0);
    await this.teleport(a.x, a.z, leg.agl, leg.route.heading(0), leg.speed);
    if (this.mode !== 'tour') return;
    this.hud.toast(`${leg.name[this.settings.lang]}. ${t(this.thumbs ? 'tourTouch' : 'tourOn')}`, 5);
    this.tourState.auto = auto;
    this.pilot = (s, dt) => {
      if (auto.done && this.tourState.auto === auto) {
        this.tourState.auto = null;
        void this.nextLeg(i + 1);
      }
      return auto.input(s, dt);
    };
  }

  /** Any key, click or touch ends the tour; the broom flies on from where it is. */
  private leaveTour(): void {
    if (this.mode !== 'tour' || this.busy) return;
    this.mode = 'fly';
    this.pilot = null;
    this.controls.recentre();
    this.controls.lock();
  }

  /** A flight key ends flying in company and the match camera. */
  private ownWay(alone = false): void {
    const { matchday: m } = this;
    if ((m.leave() && !alone) || m.release()) {
      this.controls.recentre();
      this.rig.reset();
    }
  }

  /** Gamepad: Start opens and closes the menu, A begins the flight, Y greets, X flies along with a player, View is the match camera, and any button ends the tour. */
  private onPad(pressed: number): void {
    const [a, start] = [1 << 0, 1 << 9];
    if (this.busy) return;
    if (this.mode === 'menu' && this.menu.page === 'start') {
      if (pressed & (a | start)) this.fly();
    } else if (pressed & start) this.act('menu');
    else if (this.mode === 'fly' && pressed & (1 << 3)) this.act('greet');
    else if (this.mode === 'fly' && pressed & (1 << 2)) this.act('beside');
    else if (this.mode === 'fly' && pressed & (1 << 8)) this.act('watch');
    else if (this.mode === 'fly' && pressed & (1 << 30)) this.ownWay();
    else this.leaveTour();
  }

  private act(a: Action): void {
    if (this.mode === 'tour') {
      if (a === 'photo') return this.photo();
      if (a === 'hud') return this.toggleHud();
      if (a === 'film') return this.toggleFilm();
      if (a === 'menu') return this.openMenu();
      return this.leaveTour();
    }
    if (this.mode === 'menu') {
      if (a === 'menu') {
        if (this.menu.page !== 'start') this.menu.flown ? this.fly() : this.menu.show('start');
        else if (this.menu.flown) this.fly();
      } else if (a === 'map' && this.menu.page === 'map' && !(document.activeElement instanceof HTMLInputElement)) this.fly();
      return;
    }
    const s = this.settings;
    if (a.startsWith('speed')) {
      this.flight.state.target = SPEEDS[Number(a[5]) - 1];
      this.hud.toast(`${t('speed')}: ${Math.round(this.flight.state.target * 3.6)} ${t('kmh')}`);
      return;
    }
    switch (a) {
      case 'menu': return this.openMenu();
      case 'map': return this.openMenu('map');
      case 'help': return this.openMenu('controls');
      case 'labels': return this.set('labels', !s.labels);
      case 'view': return this.set('broom', !s.broom);
      case 'tour': return this.tour();
      case 'photo': return this.photo();
      case 'hud': return this.toggleHud();
      case 'film': return this.toggleFilm();
      case 'greet': return this.meeting.greet(this.flight.sample());
      case 'beside': return this.matchday.accompany(this.flight.sample(), this.view.heading, this.view.pitch);
      case 'watch':
        this.matchday.watch();
        this.rig.reset();
        return;
      case 'mute':
        this.wind.muted = !this.wind.muted;
        return;
      case 'time+':
      case 'time-': {
        const v = Math.min(20.75, Math.max(5.5, s.hour + (a === 'time+' ? 0.5 : -0.5)));
        this.set('hour', v);
        this.hud.toast(`${t('time')}: ${String(Math.floor(v)).padStart(2, '0')}:${v % 1 ? '30' : '00'}`);
        return;
      }
      case 'fullscreen':
        this.switching = performance.now() + 2500;
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }

  private toggleHud(): void {
    this.hudOn = !this.hudOn;
    this.hud.el.classList.toggle('on', this.hudOn);
    this.showInstruments();
  }

  private toggleFilm(): void {
    this.set('film', !this.settings.film);
    this.hud.toast(t(this.settings.film ? 'filmOn' : 'filmOff'));
  }

  /** The cinematic camera shows the landscape alone: no instruments, no names, no broom. */
  private showInstruments(): void {
    this.hud.el.classList.toggle('bare', this.settings.film);
    this.labels.el.style.display = this.hudOn && !this.settings.film ? '' : 'none';
  }

  photo(): void {
    this.engine.render(0);
    this.engine.renderer.domElement.toBlob((b) => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `samsun-sky-${Date.now()}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      this.hud.toast(t('photoSaved'));
    }, 'image/png');
  }

  /** Buttons for the right thumb, in the language of the moment. */
  private touchButtons(): void {
    if (this.buttonLang === this.settings.lang) return;
    this.buttonLang = this.settings.lang;
    const hold = (label: string, on: (v: boolean) => void) => {
      const b = h('button', { type: 'button' }, label);
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        on(true);
        if (this.mode === 'fly') this.ownWay();
      });
      for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(n, () => on(false));
      return b;
    };
    const c = this.controls.touch;
    this.greetButton.textContent = t('greet');
    this.matchButtons.forEach((b, i) => (b.textContent = t(i ? 'watch' : 'beside')));
    this.buttons.replaceChildren(
      this.greetButton, ...this.matchButtons,
      hold(t('touchBoost'), (v) => (c.boost = v)), hold('+', (v) => (c.throttle = v ? 1 : 0)), hold('−', (v) => (c.throttle = v ? -1 : 0)), hold(t('touchBrake'), (v) => (c.brake = v)),
      h('button', { type: 'button', onclick: () => this.openMenu() }, t('menu')));
  }

  // --- frame ------------------------------------------------------------------------------------------------------

  /** Advance the world by dt and draw it. */
  step(dt: number): void {
    const e = this.engine;
    const { flight: f, controls: c } = this;
    const pressed = c.padPressed();
    if (pressed) this.onPad(pressed);
    let input: FlightInput;
    if (this.pilot) input = this.pilot(f.state, dt);
    else if (this.mode === 'menu') input = { steer: 0, climb: 0, throttle: 0, boost: false, brake: false, aim: { heading: f.state.heading + 0.02, pitch: 0 } };
    else input = c.update(dt, f.state.heading, f.state.pitch);
    // behind the menu the broom glides slowly; once the rider has flown, pausing means standing still
    const slow = this.busy ? 0 : this.mode === 'menu' ? (this.menu.flown ? 0 : 0.35) : 1;
    const m = this.matchday;
    m.play(dt * slow, f.sample(), f.info.hall);
    const mate = (c.guided = !!m.escort.player && this.mode === 'fly');
    if (m.watching) input = { ...input, steer: 0, climb: 0, throttle: 0, boost: false, brake: true, aim: null };
    if (mate && slow) f.carry(m.escort.move(f.state, m.arena.game, dt * m.arena.pace));
    else if (slow) f.update(dt * slow, input);
    const s = f.sample();
    const own = this.mode === 'fly' && !this.pilot;
    let v = this.rig.update(dt * (slow || 0.0001), mate ? m.escort.eased(s) : s, mate ? m.escort.gaze(s, m.arena.game, dt) : own ? c.view : null, own ? c.free : { yaw: 0, pitch: 0 });
    const shot = m.shot(dt * slow);
    if (shot) v = { ...v, ...shot };
    this.view = v;
    applyView(e, v, !shot && this.settings.broom && !this.settings.film && (this.mode !== 'menu' || this.menu.flown));
    m.listen(dt * slow, v.heading);
    const card = this.mode === 'fly' ? m.card : null;
    this.hud.card(card);
    this.hud.el.classList.toggle('watch', !!shot);
    if (this.thumbs) for (const b of this.matchButtons) b.classList.toggle('on', !!card);
    if (this.thumbs && card) this.matchButtons[0].textContent = t(card.mate ? 'leave' : 'beside');
    // no visits, and no names of villages, while the stands are all around
    const hall = f.info.hall || !!shot;
    this.labels.el.classList.toggle('off', hall);
    this.meeting.update(dt * slow, this.mode === 'fly' && !hall, s, v.heading);
    const other = this.meeting.mark;
    if (this.thumbs) this.greetButton.classList.toggle('on', !!other?.near);
    this.timer.begin();
    e.render(this.mode === 'menu' && this.menu.flown ? 0 : dt);
    this.timer.end();
    const w = innerWidth;
    const hh = innerHeight;
    const hudUp = this.hud.el.classList.contains('on');
    this.labels.reserved = hudUp ? [[0, -130, Math.min(480, w * 0.4), 0], [-Math.min(480, w * 0.55), -160, 0, 0], [0, 0, w, 40], ...(this.thumbs ? [[-136, 0, 0, 0] as [number, number, number, number]] : [])] : [];
    this.labels.reserved.push(...this.meeting.covered(w, hh));
    if (hudUp && this.hud.said) this.labels.reserved.push(this.hud.said);
    if (hudUp && this.hud.matchAt) this.labels.reserved.push(this.hud.matchAt);
    this.labels.update(e.camera, e.position, w, hh);
    if (hudUp) {
      this.hud.update({ x: s.x, y: s.y, z: s.z, heading: s.heading, viewHeading: v.heading, pitch: v.pitch, hfov: 2 * Math.atan(Math.tan((v.fov * RAD) / 2) * e.camera.aspect), speed: f.info.speed, target: s.target, climb: s.vy, agl: f.info.agl, assist: f.info.assist, atEdge: f.info.atEdge, other, weather: this.live.field && spell(this.live.field.at(s.x, s.z), s.y - f.info.agl) });
    }
    this.wind.update(f.info.speed, Math.sin(e.time * 0.7) * 0.5 + Math.sin(e.time * 1.9) * 0.3, this.mode !== 'menu' && !this.busy);
    const { air, position: p } = e;
    this.rain.update(p.y > air.here.melt ? 0 : Precipitation.rate(air, p.y) * (1 - this.engine.structures.dusk), f.info.speed);
  }

  /** Trade a little sharpness for smooth motion when the computer cannot keep up. */
  private adapt(dt: number): void {
    if (!this.settings.dynamic || this.busy) return;
    if (!this.timer.works) this.sharp.byRhythm(this.pacer);
    else if (this.sharp.byCost(dt, this.timer.ms)) this.timer.ms = 0;
    this.engine.scale = this.sharp.scale;
  }

  async run(start: Spot = SPOTS[0]): Promise<void> {
    const back = takePlace();
    const p = lonLatToWorld(start.lon, start.lat);
    const loop = (now: number) => {
      if (this.halted) return;
      if (this.busy) this.pacer.hold();
      if (this.pacer.tick(now, this.engine.scale, this.timer.ms)) {
        this.engine.resize();
        this.step(this.pacer.dt);
        this.adapt(this.pacer.dt);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    // behind the loading screen, one after the other
    void this.engine.warm([], [this.engine.precipitation.mesh]).finally(() => this.meeting.prepare());
    if (back) await this.teleport(back.x, back.z, back.agl, back.heading, back.speed);
    else await this.teleport(p.x, p.z, start.agl, start.heading * RAD, start.speed);
    this.started = true;
    this.menu.flown ||= !!back?.flown;
    if (this.mode === 'menu') this.menu.show();
  }

  /** Heading difference between where the rider looks and where the broom points (radians). */
  get lookOffset(): number {
    return wrap(this.view.heading - this.flight.state.heading);
  }
}
