import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, GLSL3, Mesh, RawShaderMaterial, type IUniform, type Texture, type Vector3 } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';

/** Points per thread and seconds they last: vapour drawn out by the tips of the cape. */
const N = 200;
const LIFE = 5.5;
const EVERY = LIFE / (N - 4);

const VS = /* glsl */ `
in vec3 position, along; in vec3 aux;      // side, age 0..1, strength
uniform mat4 viewMatrix, projectionMatrix; uniform vec2 uInvRes;
out vec3 vRel; out float vSide, vA;
void main() {
  vec4 c = projectionMatrix * viewMatrix * vec4(position, 1.0), e = projectionMatrix * viewMatrix * vec4(position + along, 1.0);
  vec2 px = 0.5 / uInvRes, d = (e.xy / max(e.w, 0.01) - c.xy / max(c.w, 0.01)) * px; float l = length(d); d = l > 1e-4 ? d / l : vec2(1.0, 0.0);
  // never thinner than a pixel or so: a finer thread gets fainter instead
  float w = mix(0.035, 0.42, pow(aux.y, 0.7)) * projectionMatrix[1][1] * px.y / max(c.w, 0.1), W = clamp(w, 1.1, 60.0);
  c.xy += vec2(-d.y, d.x) * aux.x * W / px * c.w;
  vRel = position; vSide = aux.x; vA = aux.z * min(1.0, w / W * 1.6 + 0.12) * smoothstep(0.0, 0.012, aux.y) * pow(1.0 - aux.y, 1.4) * smoothstep(2.0, 9.0, c.w);
  gl_Position = c;
}`;
const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel; in float vSide, vA; uniform vec4 uAirHere;
#ifdef OVER
uniform sampler2D uDepth;
#endif
void main() {
#ifdef OVER
  if (gl_FragCoord.z < texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r) discard;      // reversed depth: larger is nearer
#endif
  float e = 1.0 - vSide * vSide, a = vA * e * e; if (a < 0.002) discard;
  gAir = uAirHere;
  float alt = uCamAlt + vRel.y, c = dot(normalize(vRel), uSunDir);
  vec3 light = sunAt(alt) * gAir.x * (0.16 + 0.42 * pow(max(c, 0.0), 8.0)) + skyIrradiance(vec3(0.0, 1.0, 0.0)) * 0.30;
  fragColor = vec4(applyAir(light, vRel, alt), a);
}`;

/** Two fine threads in the air behind Yelkovan. They show the way when the rider has lost sight. */
export class Threads {
  /** Drawn with the scene when there are no clouds, and after them when there are: clouds far behind must not cover it. */
  readonly plain: Mesh;
  readonly over: Mesh;
  private readonly depth: IUniform<Texture | null> = { value: null };
  private readonly path = [new Float64Array(N * 3), new Float64Array(N * 3)];
  private readonly born = new Float64Array(N).fill(-1e9);
  private readonly force = new Float32Array(N);
  private readonly position = new BufferAttribute(new Float32Array(N * 12), 3);
  private readonly along = new BufferAttribute(new Float32Array(N * 12), 3);
  private readonly aux = new BufferAttribute(new Float32Array(N * 12), 3);
  private head = 0;
  private time = 0;
  private last = -1;

  constructor(shared: Record<string, IUniform>) {
    const g = new BufferGeometry();
    for (const [n, a] of [['position', this.position], ['along', this.along], ['aux', this.aux]] as const) g.setAttribute(n, a.setUsage(DynamicDrawUsage));
    const index: number[] = [];
    for (let t = 0; t < 2; t++) for (let i = 0; i < N - 1; i++) {
      const a = (t * N + i) * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    g.setIndex(index);
    const make = (over: boolean) => {
      const m = new Mesh(g, new RawShaderMaterial({
        glslVersion: GLSL3, uniforms: { ...shared, uDepth: this.depth }, vertexShader: PRECISION + VS, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + FS,
        defines: over ? { OVER: 1 } : {}, side: DoubleSide, transparent: true, depthWrite: false, depthTest: !over,
      }));
      m.frustumCulled = false;
      m.renderOrder = 1100; // after the sky
      m.visible = false;
      return m;
    };
    this.plain = make(false);
    this.over = make(true);
  }

  clear(): void {
    this.born.fill(-1e9);
    this.last = -1;
  }

  /** tips: both ends of the cape in world metres; strength 0 stops the threads, the rest fades. */
  update(dt: number, tips: [Vector3, Vector3] | null, strength: number, eye: Vector3, clouds: boolean, depth: Texture | null): void {
    this.time += dt;
    this.depth.value = depth;
    if (tips) {
      // the newest point travels with the tip and is fixed in the air a moment later
      if (this.last < 0 || this.time - this.last >= EVERY) {
        this.head = (this.head + 1) % N;
        this.last = this.time;
      }
      this.born[this.head] = this.time;
      this.force[this.head] = strength;
      tips.forEach((p, t) => this.path[t].set([p.x, p.y, p.z], this.head * 3));
    } else this.last = -1;
    const age = (i: number) => (this.time - this.born[i]) / LIFE;
    const live = age(this.head) < 1;
    this.plain.visible = live && !clouds;
    this.over.visible = live && clouds;
    if (!live) return;
    for (let t = 0; t < 2; t++) {
      const p = this.path[t];
      for (let i = 0; i < N; i++) {
        const j = (this.head - i + N) % N;
        const k = (this.head - Math.min(i + 1, N - 1) + N) % N;
        const old = Math.min(1, age(j));
        const joined = i < N - 1 && age(k) < 1;
        const v = (t * N + i) * 2;
        for (let s = 0; s < 2; s++) {
          this.position.setXYZ(v + s, p[j * 3] - eye.x, p[j * 3 + 1] - eye.y - old * old * 0.6, p[j * 3 + 2] - eye.z);
          this.along.setXYZ(v + s, joined ? p[j * 3] - p[k * 3] : 0, joined ? p[j * 3 + 1] - p[k * 3 + 1] : 0, joined ? p[j * 3 + 2] - p[k * 3 + 2] : 0);
          this.aux.setXYZ(v + s, s * 2 - 1, old, old >= 1 ? 0 : this.force[j]);
        }
      }
    }
    for (const a of [this.position, this.along, this.aux]) a.needsUpdate = true;
  }
}
