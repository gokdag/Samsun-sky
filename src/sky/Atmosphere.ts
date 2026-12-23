import { ClampToEdgeWrapping, HalfFloatType, LinearFilter, Matrix4, NearestFilter, RGBAFormat, Vector2, Vector3, WebGLRenderTarget, type IUniform, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { Pass } from '../gfx/fullscreen.ts';
import { ATMO_LOOKUP, ATMO_MEDIUM } from './atmosphere.glsl.ts';

const target = (w: number, h: number) => new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, depthBuffer: false, generateMipmaps: false });

/** Precomputed atmospheric scattering after Hillaire (2020), evaluated for the real sun position. */
export class Atmosphere {
  readonly sunDir = new Vector3(0.4, 0.5, 0.3).normalize();
  readonly uniforms: Record<string, IUniform>;
  private readonly trans = target(256, 64);
  private readonly multi = target(32, 32);
  private readonly sky = target(192, 128);
  private readonly aerial = target(32 * 32, 32);
  private readonly irr = target(16, 18); // two rows on top hold the light on level ground
  private readonly passes: Record<'trans' | 'multi' | 'sky' | 'aerial' | 'irr', Pass>;
  private readonly inv = new Matrix4();
  private mediumKey = '';
  private skyKey = '';
  private readback = new Float32Array(4);

  constructor(private readonly renderer: WebGLRenderer) {
    this.irr.texture.minFilter = this.irr.texture.magFilter = LinearFilter;
    this.trans.texture.name = 'transmittance';
    const u: Record<string, IUniform> = {
      uTurbidity: { value: 2.2 },
      uHaze: { value: 0.012 },
      uTransmittance: { value: this.trans.texture },
      uMulti: { value: this.multi.texture },
      uSkyView: { value: this.sky.texture },
      uAerial: { value: this.aerial.texture },
      uIrradiance: { value: this.irr.texture },
      uSunDir: { value: this.sunDir },
      uSunE: { value: new Vector3(1, 1, 1).multiplyScalar(12) },
      uCamAlt: { value: 100 },
      uInvRes: { value: new Vector2(1, 1) },
      uInvViewProj: { value: this.inv },
      uGroundAlbedo: { value: new Vector3(0.09, 0.1, 0.06) },
      uShade: { value: new Vector2(1, 0) },
    };
    this.uniforms = u;
    const pick = (...k: string[]) => Object.fromEntries(k.map((n) => [n, u[n]]));
    const M = ['uTurbidity', 'uHaze'];
    this.passes = {
      trans: new Pass(
        ATMO_MEDIUM +
          /* glsl */ `
void main() {
  float H = sqrt(Rt * Rt - Rg * Rg), rho = H * vUv.y, r = sqrt(rho * rho + Rg * Rg);
  float dn = Rt - r, dx = rho + H, d = dn + vUv.x * (dx - dn);
  float mu = d <= 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 od = vec3(0.0); const float N = 64.0;
  for (float i = 0.0; i < N; i += 1.0) { float t = (i + 0.5) / N * d; od += medium(sqrt(r * r + t * t + 2.0 * r * mu * t) - Rg).ext; }
  fragColor = vec4(exp(-od * d / N), 1.0);
}`,
        pick(...M),
      ),
      multi: new Pass(
        ATMO_MEDIUM +
          /* glsl */ `
uniform sampler2D uTransmittance;
uniform vec3 uGroundAlbedo;
void main() {
  float mu = vUv.x * 2.0 - 1.0, r = Rg + clamp(vUv.y, 0.0, 1.0) * (Rt - Rg - 0.02) + 0.01;
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0), org = vec3(0.0, r, 0.0), L2 = vec3(0.0), F = vec3(0.0);
  const float N = 64.0;
  for (float k = 0.0; k < N; k += 1.0) {
    float y = 1.0 - 2.0 * (k + 0.5) / N, a = k * 2.399963, s = sqrt(1.0 - y * y);
    vec3 dir = vec3(cos(a) * s, y, sin(a) * s), T = vec3(1.0);
    float g = raySphere(r, y, Rg), len = g > 0.0 ? g : raySphere(r, y, Rt);
    const float S = 20.0; float dt = len / S;
    for (float i = 0.0; i < S; i += 1.0) {
      vec3 p = org + dir * (i + 0.5) * dt; float pr = length(p); Medium m = medium(pr - Rg);
      vec3 e = exp(-m.ext * dt), sc = m.scatR + m.scatM; float smu = dot(p, sun) / pr;
      float hz = -sqrt(max(0.0, 1.0 - (Rg / pr) * (Rg / pr)));
      vec3 lit = texture(uTransmittance, transUv(pr, smu)).rgb * smoothstep(-0.0047, 0.0047, smu - hz);
      vec3 q = (1.0 - e) / max(m.ext, vec3(1e-7));
      L2 += T * lit * sc / (4.0 * PI) * q; F += T * sc * q; T *= e;
    }
    if (g > 0.0) { vec3 p = normalize(org + dir * g); float smu = dot(p, sun); L2 += T * texture(uTransmittance, transUv(Rg + 0.001, smu)).rgb * max(smu, 0.0) * uGroundAlbedo / PI; }
  }
  L2 /= N; F /= N;
  fragColor = vec4(L2 / (1.0 - F), 1.0);
}`,
        pick(...M, 'uTransmittance', 'uGroundAlbedo'),
      ),
      sky: new Pass(
        ATMO_MEDIUM +
          ATMO_LOOKUP +
          /* glsl */ `
uniform vec3 uSunDir, uSunE; uniform float uCamAlt;
void main() {
  float r = Rg + max(uCamAlt, 1.0) * 1e-3;
  float vh = sqrt(max(r * r - Rg * Rg, 0.0)), beta = acos(clamp(vh / r, 0.0, 1.0)), zh = PI - beta, za;
  if (vUv.y < 0.5) { float c = 1.0 - 2.0 * vUv.y; za = zh * (1.0 - c * c); } else { float c = 2.0 * vUv.y - 1.0; za = zh + beta * c * c; }
  float ca = 1.0 - 2.0 * vUv.x * vUv.x, sa = sqrt(max(0.0, 1.0 - ca * ca)), sz = sin(za);
  float se = uSunDir.y; vec3 sun = vec3(sqrt(max(0.0, 1.0 - se * se)), se, 0.0);
  vec3 dir = vec3(sz * ca, cos(za), sz * sa), T;
  float g = raySphere(r, dir.y, Rg), len = g > 0.0 ? g : raySphere(r, dir.y, Rt);
  fragColor = vec4(march(vec3(0.0, r, 0.0), dir, sun, len, 40.0, 0.4, T).rgb * uSunE, 1.0);
}`,
        pick(...M, 'uTransmittance', 'uMulti', 'uSunDir', 'uSunE', 'uCamAlt'),
      ),
      aerial: new Pass(
        ATMO_MEDIUM +
          ATMO_LOOKUP +
          /* glsl */ `
uniform vec3 uSunDir, uSunE; uniform float uCamAlt; uniform mat4 uInvViewProj; uniform vec2 uShade;   // light in the air below clouds, greyness
void main() {
  float x = vUv.x * 32.0, slice = floor(x); vec2 uv = vec2(fract(x), vUv.y);
  vec4 q = uInvViewProj * vec4(uv * 2.0 - 1.0, 0.5, 1.0); vec3 dir = normalize(q.xyz / q.w), T;
  float w = (slice + 0.5) / 32.0, len = w * w * 220.0, r = Rg + max(uCamAlt, 1.0) * 1e-3;
  float g = raySphere(r, dir.y, Rg - 0.2);
  if (g > 0.0) len = min(len, g);
  vec3 L = march(vec3(0.0, r, 0.0), dir, uSunDir, len, 6.0 + slice * 0.75, 0.4, T).rgb * uSunE;
  fragColor = vec4(mix(L, vec3(dot(L, vec3(0.25, 0.6, 0.15))), uShade.y) * uShade.x, 1.0);
}`,
        pick(...M, 'uTransmittance', 'uMulti', 'uSunDir', 'uSunE', 'uCamAlt', 'uInvViewProj', 'uShade'),
      ),
      irr: new Pass(
        ATMO_MEDIUM +
          /* glsl */ `
uniform sampler2D uTransmittance, uSkyView; uniform vec3 uSunDir, uSunE, uGroundAlbedo; uniform float uCamAlt;
vec3 sky(vec3 dir) {
  float r = Rg + max(uCamAlt, 1.0) * 1e-3, vh = sqrt(max(r * r - Rg * Rg, 0.0)), beta = acos(clamp(vh / r, 0.0, 1.0)), zh = PI - beta;
  float za = acos(clamp(dir.y, -1.0, 1.0)), v = 0.5 * (1.0 - sqrt(max(0.0, 1.0 - min(za / zh, 1.0))));
  float u = sqrt(clamp(-0.5 * dot(normalize(dir.xz + 1e-6), normalize(uSunDir.xz + 1e-6)) + 0.5, 0.0, 1.0));
  return texture(uSkyView, vec2(u, v)).rgb;
}
void main() {
  vec2 e = clamp((gl_FragCoord.xy - 0.5) / 15.0, 0.0, 1.0) * 2.0 - 1.0;
  vec3 n = vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (n.y < 0.0) n.xz = (1.0 - abs(n.zx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.z >= 0.0 ? 1.0 : -1.0);
  n = normalize(n);
  vec3 up = vec3(0.0), E = vec3(0.0); const float N = 200.0;
  for (float k = 0.0; k < N; k += 1.0) {
    float y = (k + 0.5) / N, a = k * 2.399963, s = sqrt(1.0 - y * y); vec3 d = vec3(cos(a) * s, y, sin(a) * s), L = sky(d);
    up += L * y; E += L * max(dot(n, d), 0.0);
  }
  up *= 2.0 * PI / N; E *= 2.0 * PI / N;
  vec3 sunE = uSunE * texture(uTransmittance, transUv(Rg + 0.001, uSunDir.y)).rgb * max(uSunDir.y, 0.0);
  fragColor = vec4(gl_FragCoord.y > 16.0 ? sunE + up : E + (0.5 - 0.5 * n.y) * uGroundAlbedo * (sunE + up), 1.0);
}`,
        pick(...M, 'uTransmittance', 'uSkyView', 'uSunDir', 'uSunE', 'uGroundAlbedo', 'uCamAlt'),
      ),
    };
    this.aerial.texture.minFilter = this.aerial.texture.magFilter = LinearFilter;
    void NearestFilter;
  }

  /** Per-frame update; tables are recomputed only when their inputs change. */
  update(camera: PerspectiveCamera, altitude: number, width: number, height: number): void {
    const u = this.uniforms;
    u.uCamAlt.value = Math.max(1, altitude);
    (u.uInvRes.value as Vector2).set(1 / width, 1 / height);
    const mk = `${u.uTurbidity.value}|${u.uHaze.value}`;
    const r = this.renderer;
    if (mk !== this.mediumKey) {
      this.mediumKey = mk;
      this.skyKey = '';
      this.passes.trans.render(r, this.trans);
      this.passes.multi.render(r, this.multi);
    }
    const s = this.sunDir;
    const sk = `${s.x.toFixed(4)}|${s.y.toFixed(4)}|${Math.round(altitude / 15)}`;
    if (sk !== this.skyKey) {
      this.skyKey = sk;
      this.passes.sky.render(r, this.sky);
      this.passes.irr.render(r, this.irr);
    }
    // View matrix without translation: the camera is always at the origin.
    this.inv.copy(camera.projectionMatrix).multiply(camera.matrixWorldInverse).invert();
    this.passes.aerial.render(r, this.aerial);
  }

  /** Mean sky irradiance on a horizontal plane, for exposure (one small readback, only when asked). */
  probe(): number {
    const buf = new Uint16Array(4);
    this.renderer.readRenderTargetPixels(this.irr, 7, 7, 1, 1, buf);
    const dec = (h: number) => {
      const e = (h >> 10) & 31;
      const m = h & 1023;
      return e === 0 ? (m / 1024) * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15);
    };
    this.readback[0] = dec(buf[0]) * 0.2126 + dec(buf[1]) * 0.7152 + dec(buf[2]) * 0.0722;
    return this.readback[0];
  }
}
