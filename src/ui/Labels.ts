import { Matrix4, Vector4, type PerspectiveCamera, type Vector3 } from 'three';
import { apparent, type Place, type Places } from '../app/Places.ts';
import type { HeightField } from '../world/HeightField.ts';

interface Tag {
  p: Place;
  el: HTMLElement;
  shown: boolean;
  clear: boolean;
  checked: number;
  w: number;
}

const REACH = [90000, 45000, 32000, 15000, 9000, 6000, 4000, 2500];
const MAX = 26;
/** What comes first where names compete: rank and distance. A famous building close by is wanted more than the quarters around it. */
const claim = (p: Place, d: number): number => (p.k === 'landmark' ? 0 : p.r) * 9000 + d;

/** Place names standing in the landscape, drawn like the lettering of a topographic sheet: water in serif italics, peaks with their height. */
export class Labels {
  readonly el = document.createElement('div');
  enabled = true;
  /** Screen areas taken by instruments: x0, y0, x1, y1 in pixels, negative values count from the right or bottom edge. */
  reserved: [number, number, number, number][] = [];
  private readonly tags = new Map<Place, Tag>();
  private cand: Place[] = [];
  private lastAt = { x: 1e9, z: 1e9 };
  private tick = 0;
  private readonly m = new Matrix4();
  private readonly v = new Vector4();

  constructor(private readonly places: Places, private readonly heights: HeightField) {
    this.el.className = 'labels';
    this.el.setAttribute('aria-hidden', 'true');
  }

  clear(): void {
    for (const t of this.tags.values()) t.el.remove();
    this.tags.clear();
    this.lastAt.x = 1e9;
  }

  /** Is the straight line from the eye to the point free of terrain? */
  private visible(p: Place, eye: Vector3, top: number, d: number): boolean {
    const n = Math.min(40, 10 + Math.ceil(d / 500));
    for (let i = 1; i < n; i++) {
      const k = i / n;
      const x = eye.x + (p.x - eye.x) * k;
      const z = eye.z + (p.z - eye.z) * k;
      if (apparent(this.heights.height(x, z), d * k) > eye.y + (top - eye.y) * k + 4) return false;
    }
    return true;
  }

  update(cam: PerspectiveCamera, eye: Vector3, w: number, h: number): void {
    this.tick++;
    if (!this.enabled) {
      if (this.tags.size) this.clear();
      return;
    }
    if (Math.hypot(eye.x - this.lastAt.x, eye.z - this.lastAt.z) > 400 || this.tick % 240 === 0) {
      this.lastAt = { x: eye.x, z: eye.z };
      const high = 1 + Math.min(1.5, eye.y / 3500);
      this.cand = this.places.data.places
        .map((p) => ({ p, d: Math.hypot(p.x - eye.x, p.z - eye.z) }))
        .filter(({ p, d }) => d < REACH[p.r] * high * (p.k === 'peak' ? 1.3 : p.k === 'water' ? 1.1 : 1) && d > 120)
        .sort((a, b) => claim(a.p, a.d) - claim(b.p, b.d))
        .slice(0, 90)
        .map((q) => q.p);
      for (const [p, t] of this.tags) if (!this.cand.includes(p)) {
        t.el.remove();
        this.tags.delete(p);
      }
    }
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const boxes = this.reserved.map(([a, b, c, e]): [number, number, number, number] => [a < 0 ? w + a : a, b < 0 ? h + b : b, c <= 0 ? w + c : c, e <= 0 ? h + e : e]);
    let shown = 0;
    let checks = 0;
    for (const p of this.cand) {
      const d = Math.hypot(p.x - eye.x, p.z - eye.z);
      const lift = p.k === 'peak' ? 8 : p.k === 'water' ? 3 : p.h ? p.h + 6 : 24;
      const top = apparent(Math.max(p.y, 0) + lift, d);
      this.v.set(p.x - eye.x, top - eye.y, p.z - eye.z, 1).applyMatrix4(this.m);
      let t = this.tags.get(p);
      const on = this.v.w > 0 && Math.abs(this.v.x) < this.v.w * 0.98 && Math.abs(this.v.y) < this.v.w * 0.92;
      let ok = false;
      let sx = 0;
      let sy = 0;
      if (on && shown < MAX) {
        if (!t) {
          t = { p, el: this.make(p), shown: false, clear: false, checked: -999, w: 0 };
          this.tags.set(p, t);
          this.el.append(t.el);
          t.w = t.el.offsetWidth;
        }
        if (this.tick - t.checked > 24 && checks < 5) {
          t.clear = this.visible(p, eye, top, d);
          t.checked = this.tick + (p.x & 7);
          checks++;
        }
        sx = (this.v.x / this.v.w) * 0.5 * w + w / 2;
        sy = h / 2 - (this.v.y / this.v.w) * 0.5 * h;
        if (t.clear) {
          const box: [number, number, number, number] = [sx - t.w / 2 - 6, sy - 34, sx + t.w / 2 + 6, sy + 2];
          ok = !boxes.some((b) => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1]);
          if (ok) {
            boxes.push(box);
            shown++;
          }
        }
      }
      if (!t) continue;
      if (ok) t.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      if (ok !== t.shown) {
        t.shown = ok;
        t.el.classList.toggle('on', ok);
      }
    }
  }

  private make(p: Place): HTMLElement {
    const e = document.createElement('span');
    e.className = `tag ${p.k} r${p.r}`;
    const b = document.createElement('b');
    b.textContent = p.n;
    e.append(b);
    if (p.k === 'peak') {
      const s = document.createElement('i');
      s.textContent = String(Math.round(p.ele ?? p.y));
      e.append(s);
    }
    return e;
  }
}
