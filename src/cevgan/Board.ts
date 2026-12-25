import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, GLSL3, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, NoColorSpace, RawShaderMaterial, RepeatWrapping, Vector4, type IUniform } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { COLOURS, type Stage } from './Athletes.ts';
import type { Game } from './Game.ts';
import { ARENA_GLSL } from './pitch.ts';
import { HALF, TEAMS } from './rules.ts';
import type { Bowl } from './stands.ts';

/** The band of lamps between the tiers and the two scoreboards under the roof. */
const VS = /* glsl */ `
in vec3 position; in vec3 aSpot; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec3 vRel, vSpot;
void main() { vec4 q = modelMatrix * vec4(position, 1.0); vRel = q.xyz; vSpot = aSpot; gl_Position = projectionMatrix * viewMatrix * q; }`;
const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vSpot; uniform sampler2D uText; uniform vec4 uShow; uniform vec4 uAirHere; uniform vec2 uCells;     // brightness, scroll, flash, -; lamps across and up
void main() {
  gAir = uAirHere; vec3 c;
  if (vSpot.z > 0.5) c = vec3(0.03) / PI * (skyIrradiance(vec3(0.0, 1.0, 0.0)) * 0.5 + floodlight(vRel, normalize(-vRel)));    // casing
  else {
    vec2 uv = vec2(vSpot.x + uShow.y, vSpot.y), q = uv * uCells, w = fwidth(q); float near = 1.0 - smoothstep(0.35, 0.9, max(w.x, w.y));
    vec2 centre = (floor(q) + 0.5) / uCells; vec3 t = texture(uText, mix(uv, centre, near)).rgb, sharp = textureLod(uText, centre, 0.0).rgb; t = mix(t, sharp, near); t *= t;
    float dot_ = smoothstep(0.52, 0.30, length(fract(q) - 0.5)); c = (t + 0.004) * uShow.x * mix(1.0, dot_ * 2.6, near); c *= 1.0 + uShow.z;
  }
  fragColor = vec4(applyAir(c, vRel, uCamAlt + vRel.y), 2.0);
}`;

const FONT = '"Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
const css = (c: [number, number, number], k = 1) => `rgb(${c.map((x) => Math.round(255 * Math.min(1, Math.max(0, x * k)) ** (1 / 2.2))).join(',')})`;
/** Brighter than the cloth: lamps. */
const GLOW = [css(COLOURS[0][2], 1.7), css(COLOURS[1][0], 1.9)];
const two = (n: number) => String(Math.floor(n)).padStart(2, '0');

function screen(w: number, h: number): { g: CanvasRenderingContext2D; t: CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.flipY = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.wrapS = RepeatWrapping;
  t.anisotropy = 8;
  return { g: c.getContext('2d')!, t };
}

export class Board {
  readonly group = new Group();
  private readonly band = screen(2048, 32);
  private readonly big = screen(1024, 384);
  private readonly show: [IUniform<Vector4>, IUniform<Vector4>] = [{ value: new Vector4(0.5, 0, 0, 0) }, { value: new Vector4(0.5, 0, 0, 0) }];
  private said = '';
  private time = 0;
  /** Hardest strike of late, km/h, and who struck it. */
  private last: { speed: number; name: string; age: number } | null = null;

  constructor(stage: Stage, bowl: Bowl) {
    const make = (g: BufferGeometry, text: CanvasTexture, show: IUniform<Vector4>, cells: [number, number]) => {
      const m = new RawShaderMaterial({
        glslVersion: GLSL3, side: DoubleSide, uniforms: { ...stage.shared, uText: { value: text }, uShow: show, uCells: { value: cells } },
        vertexShader: PRECISION + VS, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + ARENA_GLSL + FS,
      });
      const o = new Mesh(g, m);
      o.frustumCulled = false;
      this.group.add(o);
    };
    const [p, s, t]: number[][] = [[], [], []];
    const quad = (a: number[], b: number[], c: number[], d: number[], u0 = 0, u1 = 1, dark = 0) => {
      const k = p.length / 3;
      p.push(...a, ...b, ...c, ...d);
      s.push(u0, 0, dark, u1, 0, dark, u1, 1, dark, u0, 1, dark);
      t.push(k, k + 1, k + 2, k, k + 2, k + 3);
    };
    const flush = () => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
      g.setAttribute('aSpot', new BufferAttribute(new Float32Array(s), 3));
      g.setIndex([...t]);
      p.length = s.length = t.length = 0;
      return g;
    };
    // the band, a little in front of the wall; its writing fits a whole number of times
    const line = bowl.high[0];
    const n = line.length / 2;
    const at = (i: number): [number, number] => {
      const [x, z] = [line[i * 2], line[i * 2 + 1]];
      const l = Math.hypot(x, z);
      return [x * (1 - 0.07 / l), z * (1 - 0.07 / l)];
    };
    let long = 0;
    for (let i = 1; i < n; i++) long += Math.hypot(at(i)[0] - at(i - 1)[0], at(i)[1] - at(i - 1)[1]);
    const height = 0.98;
    const turns = Math.round(long / ((height * 2048) / 32));
    let u = 0;
    for (let i = 1; i < n; i++) {
      const [a, b] = [at(i - 1), at(i)];
      const v = u + (Math.hypot(b[0] - a[0], b[1] - a[1]) / long) * turns;
      const [y0, y1] = [bowl.ribbon + 0.11, bowl.ribbon + 0.11 + height];
      quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], u, v);
      u = v;
    }
    make(flush(), this.band.t, this.show[0], [2048, 32]);
    // two boards hang from the edge of the roof behind the kites
    for (const side of [-1, 1]) {
      let edge = 0;
      for (let i = 0; i < bowl.roof.length / 2; i++) if (Math.abs(bowl.roof[i * 2]) < 6 && bowl.roof[i * 2 + 1] * side > 0) edge = Math.max(edge, Math.abs(bowl.roof[i * 2 + 1]));
      const z = side * (edge - 0.6);
      const [w, y0, y1] = [6.6, 20.7, 25.65];
      const back = z + side * 0.35;
      const x = -side; // left as seen from the pitch
      quad([x * w * -1, y0, z], [x * w, y0, z], [x * w, y1, z], [x * w * -1, y1, z]);
      const [W, a, b] = [w + 0.18, y0 - 0.18, y1 + 0.18];
      quad([-W, a, back], [W, a, back], [W, b, back], [-W, b, back], 0, 1, 1);
      for (const [q, r] of [[[-W, a], [W, a]], [[W, a], [W, b]], [[W, b], [-W, b]], [[-W, b], [-W, a]]]) quad([q[0], q[1], z + side * 0.02], [r[0], r[1], z + side * 0.02], [r[0], r[1], back], [q[0], q[1], back], 0, 1, 1);
      quad([-W, a, z + side * 0.02], [W, a, z + side * 0.02], [W, b, z + side * 0.02], [-W, b, z + side * 0.02], 0, 1, 1);
      for (const s2 of [-4.4, 4.4]) quad([s2 - 0.05, b, z + side * 0.2], [s2 + 0.05, b, z + side * 0.2], [s2 + 0.05, b + 1.7, z + side * 0.4], [s2 - 0.05, b + 1.7, z + side * 0.4], 0, 1, 1);
    }
    make(flush(), this.big.t, this.show[1], [512, 192]);
  }

  /** A strike at so many metres a second. */
  struck(speed: number, name: string): void {
    const v = speed * 3.6;
    if (!this.last || this.last.age > 4 || v > this.last.speed) this.last = { speed: v, name, age: 0 };
  }

  update(dt: number, game: Game, dark: number): void {
    this.time += dt;
    if (this.last && (this.last.age += dt) > 9) this.last = null;
    const goal = game.phase === 'goal' && game.scorer;
    const beat = goal ? Math.max(0, 1 - game.since / 6) * (Math.sin(this.time * 19) > 0 ? 1.4 : 0) : 0;
    const shine = 0.62 + (0.085 - 0.62) * dark;
    this.show[0].value.set(shine, (this.show[0].value.y + dt * (goal ? 0.055 : 0.012)) % 1, beat, 0);
    this.show[1].value.set(shine, 0, beat * 0.4, 0);
    const clock = `${two(game.clock / 60)}:${two(game.clock % 60)}`;
    const half = game.phase === 'end' ? 'MAÇ BİTTİ' : game.phase === 'pause' ? 'DEVRE ARASI' : `${game.half + 1}. DEVRE`;
    const fast = this.last ? `${this.last.name.toLocaleUpperCase('tr')}  ${Math.round(this.last.speed)} km/sa` : '';
    const now = `${game.score}|${clock}|${half}|${goal ? goal.id : ''}|${fast}`;
    if (now === this.said) return;
    this.said = now;
    this.write(game, clock, half, fast);
  }

  private write(game: Game, clock: string, half: string, fast: string): void {
    const { g, t } = this.band;
    const goal = game.phase === 'goal' ? game.scorer : null;
    g.fillStyle = goal ? css(COLOURS[goal.team][0], 1.2) : '#050608';
    g.fillRect(0, 0, 2048, 32);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.font = `800 29px ${FONT}`;
    let x = 14;
    const put = (text: string, colour: string, gap = 26) => {
      g.fillStyle = colour;
      g.fillText(text, x, 17.5);
      x += g.measureText(text).width + gap;
    };
    if (goal) {
      const who = `${goal.who.number} ${goal.who.name.toLocaleUpperCase('tr')}`;
      while (x < 1700) {
        put('GOL!', '#ffffff');
        put(who, css(COLOURS[goal.team][1]), 60);
      }
    } else
      for (let k = 0; k < 3; k++) {
        x = 14 + k * 683;
        put(TEAMS[0].name.toLocaleUpperCase('tr'), GLOW[0], 14);
        put(`${game.score[0]} : ${game.score[1]}`, '#ffffff', 14);
        put(TEAMS[1].name.toLocaleUpperCase('tr'), GLOW[1], 30);
        put(clock, '#f4d58a', 34);
        put(k === 1 ? half : 'GÖK ÇEVGANI', '#aeb6bd', 0);
      }
    t.needsUpdate = true;

    const b = this.big.g;
    b.fillStyle = '#04060a';
    b.fillRect(0, 0, 1024, 384);
    b.textBaseline = 'middle';
    b.textAlign = 'center';
    const fit = (text: string, size: number, width: number, cx: number, cy: number, colour: string) => {
      b.font = `800 ${size}px ${FONT}`;
      const w = b.measureText(text).width;
      b.save();
      b.translate(cx, cy);
      b.scale(Math.min(1, width / w), 1);
      b.fillStyle = colour;
      b.fillText(text, 0, 0);
      b.restore();
    };
    for (const k of [0, 1]) {
      const left = k * 512;
      b.fillStyle = css(COLOURS[k][0], 1.1);
      b.fillRect(left + (k ? 0 : 12), 12, 500, 84);
      // wave of the team, as on its flags
      b.strokeStyle = css(COLOURS[k][k ? 1 : 2]);
      b.lineWidth = 9;
      b.beginPath();
      for (let i = 0; i <= 500; i += 5) b.lineTo(left + (k ? 0 : 12) + i, 88 + (k ? 5 * Math.sin(i / 14) : 5 * (Math.abs(((i / 44) % 1) - 0.5) * 4 - 1)));
      b.stroke();
      fit(TEAMS[k].name.toLocaleUpperCase('tr'), 78, 440, left + 256, 52, '#ffffff');
      fit(String(game.score[k]), 210, 240, left + (k ? 330 : 182), 200, goal?.team === k ? GLOW[k] : '#ffffff');
    }
    fit(clock, 74, 190, 512, 176, '#f4d58a');
    fit(half, 34, 190, 512, 236, '#c3cbd2');
    b.fillStyle = goal ? css(COLOURS[goal.team][0], 1.3) : '#0e1319';
    b.fillRect(12, 306, 1000, 66);
    if (goal) fit(`GOL!  ${goal.who.number}  ${goal.who.name.toLocaleUpperCase('tr')}`, 58, 960, 512, 341, '#ffffff');
    else if (fast) fit(fast, 48, 960, 512, 341, '#ffffff');
    else {
      b.fillStyle = '#2a323b';
      b.fillRect(12, 366, 1000, 6);
      b.fillStyle = '#f4d58a';
      b.fillRect(12, 366, 1000 * Math.min(1, game.clock / HALF), 6);
      fit('GÖK ÇEVGANI  ·  SAMSUN 19 MAYIS STADYUMU', 40, 940, 512, 336, '#8d97a1');
    }
    this.big.t.needsUpdate = true;
  }
}
