import { BufferAttribute, BufferGeometry, DoubleSide, GLSL3, Group, Matrix4, Mesh, RawShaderMaterial, Vector3, Vector4, type IUniform } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { COLOURS, LIT, type Stage } from './Athletes.ts';
import type { Game } from './Game.ts';
import { KITE, SAIL } from './rules.ts';

/**
 * The goals: two big kites, held by ropes above the ends of the pitch. A rhombus is cut out of the sail, framed with rope and
 * little lamps, and a net hangs behind it.
 */
const VS = /* glsl */ `
in vec3 position, normal; in vec4 aux;         // kind; two coordinates of the pattern; how freely it moves
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform vec4 uBlow;     // phase of the wind, its strength, shaking after a hit, how far the net is pushed out
uniform vec4 uHit;      // where the ball sits in the net (x, y), turn of the whole kite, -
uniform float uPixel;   // metres a pixel covers at one metre
#ifdef CASTER
uniform mat4 uShadowVP;
#else
out vec3 vRel, vN, vL; out vec4 vAux; out float vThin;
#endif
vec3 bend(vec3 p) {
  float k = aux.w, e = abs(p.x) / ${SAIL.w.toFixed(1)}, t = uBlow.x;
  if (aux.x < 0.5) p.z += k * (0.16 * uBlow.y + 0.05 * sin(t * 2.1 + p.x * 1.7 + p.y * 0.9) * uBlow.y + 0.16 * uBlow.z * sin(t * 13.0 - length(p.xy) * 5.0));
  else if (aux.x > 2.5 && aux.x < 3.5) {
    float d = length(p.xy - uHit.xy); p.z += k * (0.10 * uBlow.y * sin(t * 1.7 + p.x * 1.3 + p.y) + uBlow.w * 1.15 * exp(-d * d * 0.55) + 0.10 * uBlow.z * sin(t * 11.0 - d * 6.0));
  } else if (aux.x > 3.5 && aux.x < 4.5) {
    // the tail: a long wave that grows towards the end
    float s = k; p.x += (0.55 * sin(t * 1.6 - s * 5.0) + 0.18 * sin(t * 3.7 - s * 11.0)) * s; p.z += (1.7 * s * uBlow.y + 0.35 * sin(t * 1.3 - s * 4.0 + 1.0)) * s; p.y += 1.1 * s * s * uBlow.y;
  }
  // it leans and nods on its ropes
  float a = uHit.z + 0.05 * uBlow.z * sin(t * 9.0), b = 0.035 * uBlow.y * sin(t * 0.8) + 0.05 * uBlow.z * sin(t * 7.0 + 1.0); p.xy = mat2(cos(a), sin(a), -sin(a), cos(a)) * p.xy; p.z += p.y * b; return p;
}
void main() {
  vec3 p = bend(position), n;
  if (aux.x > 4.5) {
    // ropes: ribbons that face the camera and never get thinner than a pixel
    vec3 q = (modelMatrix * vec4(position, 1.0)).xyz, T = mat3(modelMatrix) * normal, S = normalize(cross(T, q)); float w = max(aux.w, length(q) * uPixel * 0.6);
#ifdef CASTER
    gl_Position = uShadowVP * vec4(q + S * aux.y * aux.w, 1.0);
#else
    vThin = aux.w / w; q += S * aux.y * w; vRel = q; vN = normalize(cross(S, T)); vL = position; vAux = aux; gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
#endif
    return;
  }
  const float e = 0.02; n = normal;
  if (aux.x < 0.5 || aux.x > 2.5) { vec3 a = abs(normal.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0), u = normalize(cross(normal, a)), v = cross(normal, u); n = normalize(cross(bend(position + u * e) - bend(position - u * e), bend(position + v * e) - bend(position - v * e))); }
  vec4 q = modelMatrix * vec4(p, 1.0);
#ifdef CASTER
  gl_Position = uShadowVP * vec4(q.xyz, 1.0);
#else
  vRel = q.xyz; vN = mat3(modelMatrix) * n; vL = p; vAux = aux; vThin = 1.0; gl_Position = projectionMatrix * viewMatrix * q;
#endif
}`;

const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN, vL; in vec4 vAux; in float vThin;
uniform vec3 uTeam[3]; uniform float uSide, uTime, uNight, uCheer;
float nz(vec2 p) { return texture(uNoise, p).g; }
float line(float d, float w, float px) { return smoothstep(w + px, w - px, abs(d)); }
void main() {
  vec3 V = normalize(-vRel), n = normalize(vN); if (dot(n, V) < 0.0) n = -n; float cover = 1.0, dist = length(vRel); vec3 glow = vec3(0.0);
  Surface s = Surface(vec3(0.5), n, vec3(1.0), 0.75, 0.04, 0.0, 0.0, 1.0); int k = int(vAux.x + 0.5);
  if (k == 0) {
    // sail: eight fields in the colours of the side that defends it, sewn together, with a border
    float px = max(length(dFdx(vL.xy)), length(dFdy(vL.xy))) + 1e-5, sector = abs(vL.x) * sign(vL.y); vec3 c = uTeam[0];
    float a = vAux.y, r = vAux.z; float f = fract(a * 2.0); bool even = mod(floor(a * 8.0 + 0.001), 2.0) < 0.5; c = even ? uTeam[0] : uTeam[2]; if (uSide > 0.5) c = even ? uTeam[0] : uTeam[1] * 0.95;
    float wave = uSide < 0.5 ? r - 0.56 + 0.10 * abs(fract(a * 24.0) - 0.5) : r - 0.52 + 0.035 * sin(a * 150.8); c = mix(c, uSide < 0.5 ? uTeam[1] : uTeam[2], line(wave, 0.035, px * 0.6) + line(wave + 0.13, 0.014, px * 0.6));
    float seam_ = min(abs(fract(a * 8.0 + 0.5) - 0.5), 0.5) * 1.5; c *= 1.0 - 0.45 * line(seam_, 0.010, px) ; c = mix(c, uTeam[1], smoothstep(0.93 - px, 0.93 + px, r) + smoothstep(0.07 + px, 0.07 - px, r));
    float near = 1.0 - smoothstep(6.0, 16.0, dist); s.alb = c * (0.86 + 0.28 * nz(vL.xy * 0.35)) * (1.0 - 0.10 * near * step(0.5, fract((vL.x + vL.y) * 90.0)) * step(0.5, fract((vL.x - vL.y) * 90.0))); s.thin = 0.62; s.wool = 0.25; s.rough = 0.7;
    // the rim's lamps shine on the cloth next to them
    glow = s.alb * (uTeam[1] * 0.4 + 0.6) * 0.030 * uArena.w * exp(-r * 5.0) * (1.0 + 2.0 * uCheer);
  } else if (k == 1) { s.alb = mix(vec3(0.34, 0.22, 0.10), vec3(0.50, 0.36, 0.17), nz(vec2(vAux.y * 0.7, vAux.z * 0.13))) * (1.0 - 0.35 * step(0.94, fract(vAux.z * 1.7))); s.rough = 0.4; }
  else if (k == 2) {
    // rim: rope wound round the frame, a small lamp every hand's breadth
    float t = vAux.z, on = max(uArena.w, uCheer); s.alb = mix(uTeam[1], uTeam[2], step(0.5, fract(t * 6.0 + vAux.y))) * 0.8; s.wool = 0.4; float lamp_ = smoothstep(0.32, 0.16, abs(fract(t * 3.4) - 0.5)), chase = uCheer > 0.02 ? 0.35 + 1.3 * step(0.5, fract(t * 0.42 - uTime * 2.4)) : 1.0;
    vec3 hue = uSide < 0.5 ? vec3(0.22, 1.0, 0.95) : vec3(1.0, 0.50, 0.14); glow = hue * on * chase * mix(0.25, 1.0, lamp_) * mix(0.055, 0.6, max(uSunDir.y > 0.1 ? 1.0 : 0.0, 0.0));
  } else if (k == 3) {
    vec2 q = vec2(vAux.y + vAux.z, vAux.y - vAux.z) * 4.2, g = abs(fract(q) - 0.5), w = fwidth(q); float th = 0.055; vec2 l = smoothstep(vec2(0.5 - th) - w, vec2(0.5 - th) + w, g); cover = mix(max(l.x, l.y), 0.20, smoothstep(0.25, 0.8, max(w.x, w.y))); s.alb = vec3(0.62, 0.60, 0.55); s.wool = 0.6; s.thin = 0.2;
  } else if (k == 4) {
    float t = vAux.w; s.alb = fract(t * 7.0) < 0.5 ? uTeam[2] : uTeam[1]; s.thin = 0.5; s.wool = 0.3;
  } else { s.alb = vec3(0.30, 0.24, 0.16); s.wool = 0.5; cover = vThin; }
#ifdef CUT
  if (cover < 0.03) discard;
#else
  if (cover < 0.45) discard;
#endif
  vec3 c = shine(s, V, vRel) + glow; fragColor = vec4(applyAir(c, vRel, uCamAlt + vRel.y), cover > 0.999 ? 2.0 : cover);
}`;

/** Collects triangles. */
class Shape {
  p: number[] = [];
  n: number[] = [];
  a: number[] = [];
  i: number[] = [];
  /** A surface over a grid: f gives place, normal and the four extra values. */
  grid(nu: number, nv: number, f: (u: number, v: number) => [Vector3, Vector3, number, number, number, number]): this {
    const base = this.p.length / 3;
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const [p, n, ...a] = f(i / nu, j / nv);
        this.p.push(p.x, p.y, p.z);
        this.n.push(n.x, n.y, n.z);
        this.a.push(...a);
      }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const k = base + j * (nu + 1) + i;
        this.i.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1);
      }
    return this;
  }
  tube(from: Vector3, to: Vector3, r0: number, r1: number, kind: number, start = 0): this {
    const d = to.clone().sub(from);
    const l = d.length();
    d.normalize();
    const x = new Vector3(0, 0, 1).cross(d).normalize();
    const y = d.clone().cross(x);
    return this.grid(8, 1, (u, v) => {
      const a = u * Math.PI * 2;
      const n = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(y, Math.sin(a));
      return [from.clone().lerp(to, v).addScaledVector(n, v ? r1 : r0), n, kind, u, start + v * l, 0];
    });
  }
  rope(from: Vector3, to: Vector3, sag: number, r: number): this {
    const at = (v: number) => from.clone().lerp(to, v).add(new Vector3(0, -sag * 4 * v * (1 - v), 0));
    return this.grid(1, 24, (u, v) => [at(v), at(Math.min(1, v + 0.02)).sub(at(Math.max(0, v - 0.02))).normalize(), 5, u * 2 - 1, v, r]);
  }
  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('aux', new BufferAttribute(new Float32Array(this.a), 4));
    g.setIndex(new BufferAttribute(new Uint16Array(this.i), 1));
    return g;
  }
}

/** Corners of a rhombus, from the right one anticlockwise, and a point on it. */
const round = (w: number, up: number, down: number) => {
  const c = [new Vector3(w, 0, 0), new Vector3(0, up, 0), new Vector3(-w, 0, 0), new Vector3(0, -down, 0)];
  return { c, at: (t: number) => { const k = ((t % 1) + 1) % 1 * 4; const i = Math.floor(k); return c[i % 4].clone().lerp(c[(i + 1) % 4], k - i); } };
};

/** The kite in front of the origin, z towards its back. */
function kite(): BufferGeometry {
  const g = new Shape();
  const back = new Vector3(0, 0, 1);
  const mouth = round(KITE.w, KITE.h, KITE.h);
  const edge = round(SAIL.w, SAIL.up, SAIL.down);
  g.grid(96, 10, (u, v) => {
    const t = Math.round(u * 96) / 96;
    return [mouth.at(t).lerp(edge.at(t), v), back, 0, t === 1 ? 0.99999 : t, v, Math.sin(Math.PI * v)];
  });
  for (let i = 0; i < 4; i++) {
    g.tube(edge.c[i], edge.c[(i + 1) % 4], 0.05, 0.05, 1);
    const [a, b] = [mouth.c[i], mouth.c[(i + 1) % 4]];
    g.tube(a, b, 0.085, 0.085, 2, i * a.distanceTo(b));
    g.tube(mouth.c[i], edge.c[i], 0.045, 0.045, 1);
  }
  // net: a pocket behind the mouth
  g.grid(28, 28, (u, v) => {
    // the unit square turned by 45 degrees covers the rhombus
    const [a, b] = [u * 2 - 1, v * 2 - 1];
    const [x, y] = [((a + b) / 2) * KITE.w, ((b - a) / 2) * KITE.h];
    const deep = (1 - a ** 4) * (1 - b ** 4);
    return [new Vector3(x, y - 0.35 * deep, 0.05 + 1.25 * deep ** 0.6), back, 3, x, y, deep];
  });
  // tail with bows
  const foot = edge.c[3];
  g.grid(1, 60, (u, v) => [new Vector3((u - 0.5) * 0.16, foot.y - v * 7.5, 0), back, 4, u, v, v]);
  for (let k = 1; k < 9; k++) {
    const v = k / 9;
    for (const s of [-1, 1]) g.grid(1, 1, (a, b) => [new Vector3(s * (0.04 + a * 0.34), foot.y - v * 7.5 + (b - 0.5) * (0.06 + a * 0.30), 0), back, 4, a, b, v]);
  }
  return g.build();
}

export class Kites {
  readonly group = new Group();
  readonly casters = new Group();
  private readonly parts: { group: Group; caster: Group; uniforms: Record<string, IUniform>; side: number }[] = [];
  private readonly pixel: IUniform<number> = { value: 0.001 };
  private phase = 0;

  constructor(stage: Stage) {
    const shape = kite();
    const soft = stage.samples > 0;
    for (const side of [-1, 1]) {
      const uniforms: Record<string, IUniform> = {
        ...stage.shared, uPixel: this.pixel, uShadowVP: { value: stage.vp },
        uBlow: { value: new Vector4(0, 1, 0, 0) }, uHit: { value: new Vector4() }, uTeam: { value: [new Vector3(), new Vector3(), new Vector3()] }, uSide: { value: 0 }, uCheer: { value: 0 },
        uFigShadow: stage.noShadow, uFigMat: { value: new Matrix4() }, uFigInfo: { value: new Vector4() }, uKey: { value: new Vector4(0, 1, 0, -2) },
      };
      const paint = new RawShaderMaterial({ glslVersion: GLSL3, uniforms, side: DoubleSide, alphaToCoverage: soft, vertexShader: PRECISION + VS, fragmentShader: LIT.replace(PRECISION, PRECISION + (soft ? '#define CUT\n' : '')) + FS });
      const dark = new RawShaderMaterial({ glslVersion: GLSL3, uniforms, side: DoubleSide, vertexShader: PRECISION + '#define CASTER\n' + VS, fragmentShader: PRECISION + 'layout(location = 0) out vec4 o; void main() { o = vec4(1.0); }' });
      const ropes = new Shape();
      const at = (x: number, y: number, z: number) => new Vector3(x, y - KITE.y, z);
      // tethered to the grass beyond the ends and held up from the edge of the roof
      ropes.rope(at(0, KITE.y + SAIL.up, 0), at(0, 27.6, 19), 0.5, 0.016);
      for (const s of [-1, 1]) {
        ropes.rope(at(s * SAIL.w, KITE.y, 0), at(s * 15, 0, 5.5), 0.25, 0.014);
        ropes.rope(at(s * SAIL.w, KITE.y, 0), at(s * 33, 27.6, 26), 0.7, 0.014);
      }
      ropes.rope(at(0, KITE.y - SAIL.down, 0), at(0, 0, 3.4), 0.05, 0.014);
      const [group, caster] = [new Group(), new Group()];
      const rope = ropes.build();
      for (const [m, to] of [[paint, group], [dark, caster]] as const)
        for (const g of [shape, rope]) {
          const o = new Mesh(g, m);
          o.frustumCulled = false;
          to.add(o);
        }
      for (const o of [group, caster]) {
        o.position.set(0, KITE.y, side * KITE.z);
        // its back is towards the end of the pitch
        o.rotation.y = side > 0 ? 0 : Math.PI;
      }
      this.group.add(group);
      this.casters.add(caster);
      this.parts.push({ group, caster, uniforms, side });
    }
  }

  /** wind: m/s; pixel: metres a pixel covers at one metre. */
  update(dt: number, game: Game, wind: number, pixel: number): void {
    this.pixel.value = pixel;
    this.phase = (this.phase + dt * (0.8 + 0.09 * Math.min(wind, 14))) % 6283;
    this.parts.forEach((k, i) => {
      const s = game.kites[i];
      const own = game.way(0) === k.side ? 1 : 0; // the side that defends it
      (k.uniforms.uTeam.value as Vector3[]).forEach((c, j) => c.fromArray(COLOURS[own][j]));
      k.uniforms.uSide.value = own;
      (k.uniforms.uBlow.value as Vector4).set(this.phase, 0.55 + 0.05 * Math.min(wind, 14), s.shake, s.push);
      (k.uniforms.uHit.value as Vector4).set(s.x * k.side, s.y, 0.02 * Math.sin(this.phase * 0.6 + i), 0);
      k.uniforms.uCheer.value = game.phase === 'goal' && game.caught?.side === k.side ? Math.max(0, 1 - game.since / 8) : 0;
    });
  }
}
