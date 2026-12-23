import { BufferAttribute, BufferGeometry, CustomBlending, GLSL3, InterleavedBuffer, InterleavedBufferAttribute, OneFactor, Points, RawShaderMaterial, ZeroFactor, type IUniform } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';

/** Numbers per light in lights.bin: place, colour, direction of its beam, mode, phase, size (pipeline/mesh.py, Mesh.lamp). */
export const LAMP_STRIDE = 11;

const VS = /* glsl */ `
in vec3 position, color, kind; in vec2 beam;      // kind: mode, phase, size
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uCam; uniform vec2 uInvRes; uniform float uCurv, uNight, uTime, uGain;
out vec3 vRel, vGlow; out float vAlt;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vGlow = vec3(0.0); vAlt = position.y; vRel = vec3(1.0);
  vec3 p = position - uCam; p.y -= dot(p.xz, p.xz) * uCurv; float d = length(p); if (d > 45000.0 || d < 0.3) return;
  int mode = int(kind.x + 0.5); float on = uNight, side = dot(beam, beam) > 0.5 ? smoothstep(0.05, 0.75, dot(beam, normalize(-p.xz))) : 1.0; vec3 c = color;
  if (mode == 1) {                                                      // two flashes a second that run towards the threshold
    float t = fract(uTime * 2.0 - (31.0 - kind.y) / 31.0); on = max(uNight, 0.25) * 9.0 * smoothstep(0.10, 0.0, t);
  } else if (mode == 2) {                                               // white above its angle, red below; burns by day as well
    float a = degrees(atan(-p.y, length(p.xz))); c = mix(vec3(1.0, 0.035, 0.02), vec3(1.0, 0.95, 0.86), smoothstep(-0.03, 0.03, a - kind.y)); on = mix(7.0, 1.6, uNight) * smoothstep(0.3, 1.0, a) * smoothstep(15.0, 9.0, a);
  } else if (mode == 3) {                                               // aerodrome beacon, white and green in turn
    float t = fract(uTime / 5.0), g = step(0.5, t); c = mix(vec3(1.0), vec3(0.1, 1.0, 0.4), g); t = fract(t * 2.0); on *= 0.04 + 6.0 * smoothstep(0.08, 0.0, abs(t - 0.5));
  } else if (mode == 4) on *= 0.15 + 1.6 * smoothstep(0.35, 0.65, sin(uTime * 4.2 + kind.y) * 0.5 + 0.5);
  else if (mode == 5) {                                                 // lighthouse: period in seconds + 100 x further flashes of a group; negative: a light with short breaks
    float k = abs(kind.y), T = max(mod(k, 100.0), 1.0), t = mod(uTime, T) - 0.3, w = smoothstep(0.24, 0.10, abs(t - 2.2 * clamp(floor(t / 2.2 + 0.5), 0.0, floor(k / 100.0)))); on *= kind.y < 0.0 ? 1.0 - w : 0.03 + 12.0 * w;
  }
  on *= side; if (on < 0.002) return;
  // Flux of the lamp in pixels: as it grows the eye sees first a brighter and then a larger point.
  float r = 0.2 * kind.z * projectionMatrix[1][1] * 0.5 / uInvRes.y / d, e = 60.0 * r * r * on, s = clamp(1.05 + 0.75 * pow(e, 0.36), 1.05, 16.0);
  vGlow = c * min(e / (s * s) * 1.6, 5.0) * uGain; if (max(max(vGlow.r, vGlow.g), vGlow.b) < 0.002 * uGain) return;
  vRel = p; p *= 1.0 - min(0.4, 0.8 / d);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); gl_PointSize = 2.0 * s;
}`;
const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vGlow; in float vAlt;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float r = dot(q, q); if (r > 1.0) discard;
  float g = exp(-4.5 * r) - 0.011;
  fragColor = vec4(vGlow * g * pathTransmittance(uCamAlt, vAlt, length(vRel)), 0.0);
}`;

/** Lights that are seen from far away as points: the airport's, obstacle lights, a lighthouse. */
export class Lamps {
  readonly mesh: Points<BufferGeometry, RawShaderMaterial>;
  count = 0;
  private readonly gain: IUniform<number> = { value: 1 };

  constructor(shared: Record<string, IUniform>) {
    const m = new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader: PRECISION + VS, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + FS, uniforms: { ...shared, uGain: this.gain },
      transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
    });
    this.mesh = new Points(new BufferGeometry(), m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1150;
    this.mesh.visible = false;
  }

  async init(base: string): Promise<void> {
    const res = await fetch(`${base}s/lights.bin`);
    if (res.ok && res.body) this.fill(new Float32Array(await new Response(res.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()));
  }

  fill(data: Float32Array): void {
    this.count = Math.floor(data.length / LAMP_STRIDE);
    if (!this.count) return;
    const b = new InterleavedBuffer(data, LAMP_STRIDE);
    const g = this.mesh.geometry;
    for (const [name, size, at] of [['position', 3, 0], ['color', 3, 3], ['beam', 2, 6], ['kind', 3, 8]] as const) g.setAttribute(name, new InterleavedBufferAttribute(b, size, at) as unknown as BufferAttribute);
    this.mesh.visible = true;
  }

  /** exposure: how far the eye is open; lamps keep their brightness on the screen. */
  update(exposure: number): void {
    this.gain.value = 1 / Math.max(exposure, 1e-3);
  }
}
