import type { FlightInput } from './Flight.ts';
import { wrap } from './Flight.ts';

export type Action = 'menu' | 'map' | 'labels' | 'hud' | 'view' | 'tour' | 'time+' | 'time-' | 'photo' | 'fullscreen' | 'help' | 'film' | 'speed1' | 'speed2' | 'speed3' | 'speed4' | 'speed5' | 'mute' | 'greet' | 'beside' | 'watch';

/** Physical key positions (event.code), so Turkish Q and F layouts work like any other. */
export const KEYS: Record<string, Action> = {
  Escape: 'menu', KeyM: 'map', KeyL: 'labels', KeyH: 'hud', KeyV: 'view', KeyK: 'tour', BracketRight: 'time+', BracketLeft: 'time-', KeyP: 'photo', KeyF: 'fullscreen', F1: 'help', KeyG: 'film',
  Digit1: 'speed1', Digit2: 'speed2', Digit3: 'speed3', Digit4: 'speed4', Digit5: 'speed5', KeyN: 'mute', KeyE: 'greet', KeyR: 'beside', KeyT: 'watch',
};
const FLY = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'KeyC', 'ShiftLeft', 'ShiftRight', 'KeyX']);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const dead = (v: number, d = 0.12) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));

const gamepad = () => navigator.getGamepads?.().find((g) => g?.connected && g.axes.length >= 4) ?? null;

/** Keyboard, mouse, gamepad and touch merged into one flight input. */
export class Controls {
  readonly free = { yaw: 0, pitch: 0 };
  sensitivity = 1;
  invert = false;
  enabled = true;
  locked = false;
  /** Called when the rider touches a flight key or the picture, even while something else is flying. */
  onRider: (key: boolean) => void = () => {};
  /** Something else flies, and the mouse only turns the head. */
  guided = false;
  /** Set by on-screen buttons. */
  /** The last press came from a finger. Fingers need no pointer lock: it would freeze the position in all their events. */
  private byTouch = false;
  readonly touch = { steer: 0, climb: 0, throttle: 0, boost: false, brake: false };
  private readonly held = new Set<string>();
  private aim: { heading: number; pitch: number } | null = null;
  private dx = 0;
  private dy = 0;
  private freeLook = false;
  private quiet = 99;
  private steer = 0;
  private climb = 0;
  private readonly off: (() => void)[] = [];
  private padHeld = 0;
  private stick: { id: number; x: number; y: number } | null = null;

  constructor(private readonly el: HTMLElement, private readonly act: (a: Action) => void) {
    const on = <T extends Event>(t: EventTarget, n: string, f: (e: T) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(n, f as EventListener, o);
      this.off.push(() => t.removeEventListener(n, f as EventListener, o));
    };
    on<KeyboardEvent>(window, 'keydown', (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (FLY.has(e.code)) {
        if (this.enabled) e.preventDefault();
        this.held.add(e.code);
        if (!e.repeat) this.onRider(true);
      }
      const a = KEYS[e.code];
      if (a && !e.repeat) {
        if (a !== 'menu') e.preventDefault(); // otherwise the letter lands in a field that the action opens
        this.act(a);
      }
    });
    on<KeyboardEvent>(window, 'keyup', (e) => this.held.delete(e.code));
    on(window, 'blur', () => this.release());
    on(document, 'pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
    });
    on<MouseEvent>(document, 'mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      // browsers occasionally report one huge jump when the lock starts
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    on<PointerEvent>(window, 'pointerdown', (e) => (this.byTouch = e.pointerType === 'touch'), { capture: true });
    on<PointerEvent>(el, 'pointerdown', (e) => {
      if (!this.enabled) return;
      if (e.button !== 2) this.onRider(false);
      if (e.pointerType === 'touch') {
        if (!this.stick) this.stick = { id: e.pointerId, x: e.clientX, y: e.clientY };
        return;
      }
      if (e.button === 2) this.freeLook = true;
      else if (!this.locked) this.lock();
    });
    on<PointerEvent>(window, 'pointermove', (e) => {
      if (this.stick?.id !== e.pointerId) return;
      if (this.guided) {
        // a thumb looks around as the mouse does
        this.dx += (e.clientX - this.stick.x) * 2.4;
        this.dy += (e.clientY - this.stick.y) * 2.4;
        Object.assign(this.stick, { x: e.clientX, y: e.clientY });
        return;
      }
      const r = Math.min(110, innerWidth * 0.18);
      this.touch.steer = clamp((e.clientX - this.stick.x) / r, -1, 1);
      this.touch.climb = clamp((this.stick.y - e.clientY) / r, -1, 1) * (this.invert ? -1 : 1);
    });
    const up = (e: PointerEvent) => {
      if (e.button === 2) this.freeLook = false;
      if (this.stick?.id === e.pointerId) {
        this.stick = null;
        this.touch.steer = this.touch.climb = 0;
      }
    };
    on(window, 'pointerup', up);
    on(window, 'pointercancel', up);
    on(el, 'contextmenu', (e) => e.preventDefault());
  }

  lock(): void {
    if (this.byTouch) return;
    try {
      const p = this.el.requestPointerLock?.() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      /* keyboard flight still works without pointer lock */
    }
  }
  unlock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }
  release(): void {
    this.held.clear();
    this.freeLook = false;
    this.dx = this.dy = 0;
  }
  /** Forget the mouse aim, e.g. after a teleport. */
  recentre(): void {
    this.aim = null;
    this.free.yaw = this.free.pitch = 0;
    this.steer = this.climb = 0;
  }
  /** Direction the head should face, or null to follow the broom. */
  get view(): { heading: number; pitch: number } | null {
    return this.aim;
  }

  /** Gamepad buttons pressed since the last call, one bit each; a push on the left stick is bit 30. Also counts while the flight input is off. */
  padPressed(): number {
    const pad = gamepad();
    let held = 0;
    pad?.buttons.forEach((b, i) => (held |= b.pressed ? 1 << i : 0));
    if (pad && (dead(pad.axes[0]) || dead(pad.axes[1]))) held |= 1 << 30;
    const fresh = held & ~this.padHeld;
    this.padHeld = held;
    return fresh;
  }

  update(dt: number, heading: number, pitch: number): FlightInput {
    const h = this.held;
    const t = this.touch;
    const on = this.enabled;
    const key = (...k: string[]) => (on && k.some((c) => h.has(c)) ? 1 : 0);
    let steer = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft') + t.steer;
    let climb = key('Space', 'ArrowUp') - key('KeyC', 'ArrowDown') + t.climb;
    let throttle = key('KeyW') - key('KeyS') + t.throttle;
    let boost = !!key('ShiftLeft', 'ShiftRight') || t.boost;
    let brake = !!key('KeyX') || t.brake;

    const pad = on ? gamepad() : null;
    if (pad) {
      steer += dead(pad.axes[0]);
      climb += dead(pad.axes[1]) * (this.invert ? -1 : 1) * -1;
      throttle += (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0);
      boost ||= !!pad.buttons[0]?.pressed;
      brake ||= !!pad.buttons[1]?.pressed;
      const lx = dead(pad.axes[2]);
      const ly = dead(pad.axes[3]);
      if (lx || ly || !this.freeLook) {
        const k = 1 - Math.exp(-dt * 6);
        this.free.yaw += (lx * 1.9 - this.free.yaw) * k;
        this.free.pitch += (-ly * 0.9 - this.free.pitch) * k;
      }
    }
    // keys ramp up like a stick being pushed
    const ramp = 1 - Math.exp(-dt * 7);
    this.steer += (clamp(steer, -1, 1) - this.steer) * ramp;
    this.climb += (clamp(climb, -1, 1) - this.climb) * ramp;
    if (Math.abs(this.steer) < 0.003) this.steer = 0;
    if (Math.abs(this.climb) < 0.003) this.climb = 0;

    const k = 0.0021 * this.sensitivity;
    const mx = this.dx * k;
    const my = this.dy * k * (this.invert ? 1 : -1);
    this.dx = this.dy = 0;
    if (this.freeLook || this.guided) {
      this.free.yaw = clamp(this.free.yaw + mx, -2.7, 2.7);
      this.free.pitch = clamp(this.free.pitch + my, -1.2, 1.2);
      if (mx || my) this.quiet = 0;
      // in company the eyes return to the companion after a while
      if (this.guided && !this.freeLook && this.quiet > 2.5) {
        const e = Math.exp(-dt * 1.6);
        this.free.yaw *= e;
        this.free.pitch *= e;
      }
    } else {
      if (!pad) {
        const e = Math.exp(-dt * 5);
        this.free.yaw *= e;
        this.free.pitch *= e;
      }
      if (mx || my) {
        this.aim ??= { heading, pitch: pitch - 0.02 };
        this.aim.heading = wrap(this.aim.heading + mx);
        this.aim.pitch = clamp(this.aim.pitch + my, -1.25, 1.05);
        // the nose can only be so far behind the eyes
        const d = wrap(this.aim.heading - heading);
        this.aim.heading = wrap(heading + clamp(d, -1.35, 1.35));
        this.quiet = 0;
      }
    }
    this.quiet += dt;
    if (this.aim && (Math.abs(this.steer) > 0.05 || Math.abs(this.climb) > 0.05)) {
      // keys take over: swing the view back behind the broom, then drop the aim
      const e = 1 - Math.exp(-dt * 5);
      if (this.steer) this.aim.heading = wrap(this.aim.heading + wrap(heading + this.steer * 0.3 - this.aim.heading) * e);
      if (this.climb) this.aim.pitch += (pitch + this.climb * 0.15 - this.aim.pitch) * e;
    }
    if (!this.locked && this.quiet > 1.2) this.aim = null;
    const aim = this.aim && !this.freeLook ? { heading: this.aim.heading, pitch: this.aim.pitch } : null;
    return { steer: this.steer, climb: this.climb, throttle: clamp(throttle, -1, 1), boost, brake, aim: this.steer && !this.locked ? null : aim };
  }

  dispose(): void {
    for (const f of this.off) f();
    this.unlock();
  }
}
