import { HalfFloatType, LinearFilter, RGBAFormat, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { Pass } from './fullscreen.ts';

const LEVELS = 6;
const half = (h: number) => {
  const e = (h >> 10) & 31;
  const m = h & 1023;
  return (h & 0x8000 ? -1 : 1) * (e === 0 ? (m / 1024) * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15));
};

/** Bloom, filmic tone curve, restrained grading, and edge smoothing for the final image. */
export class Post {
  exposure = 1;
  bloom = 0.055;
  saturation = 1.18;
  contrast = 1.0;
  vignette = 0.16;
  fade = 0;
  warmth = 0;
  /** Edge smoothing; off when the picture is already averaged from several exposures. */
  smooth = true;
  private readonly chain: WebGLRenderTarget[] = [];
  private ldr!: WebGLRenderTarget;
  private readonly down: Pass;
  private readonly up: Pass;
  private readonly tone: Pass;
  private readonly fxaa: Pass;
  private w = 0;
  private h = 0;

  constructor(private readonly renderer: WebGLRenderer) {
    this.down = new Pass(
      /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uFirst;
vec3 s(float x, float y) { vec3 c = texture(uSrc, vUv + vec2(x, y) * uTexel).rgb; return uFirst > 0.5 ? min(c, vec3(60.0)) / (1.0 + dot(min(c, vec3(60.0)), vec3(0.03))) : c; }
void main() {
  vec3 c = s(0.0, 0.0) * 0.125;
  c += (s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) * 0.125;
  c += (s(-2.0, 0.0) + s(2.0, 0.0) + s(0.0, -2.0) + s(0.0, 2.0)) * 0.0625 + (s(-2.0, -2.0) + s(2.0, -2.0) + s(-2.0, 2.0) + s(2.0, 2.0)) * 0.03125;
  fragColor = vec4(max(c, 0.0), 1.0);
}`,
      { uSrc: { value: null }, uTexel: { value: new Vector2() }, uFirst: { value: 0 } },
    );
    this.up = new Pass(
      /* glsl */ `
uniform sampler2D uSrc, uBase; uniform vec2 uTexel;
vec3 s(float x, float y) { return texture(uSrc, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 c = (s(0.0, 0.0) * 4.0 + (s(-1.0, 0.0) + s(1.0, 0.0) + s(0.0, -1.0) + s(0.0, 1.0)) * 2.0 + s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) / 16.0;
  fragColor = vec4(mix(texture(uBase, vUv).rgb, c, 0.62), 1.0);
}`,
      { uSrc: { value: null }, uBase: { value: null }, uTexel: { value: new Vector2() } },
    );
    this.tone = new Pass(
      /* glsl */ `
uniform sampler2D uSrc, uBloomTex; uniform float uExposure, uBloom, uSat, uContrast, uVignette, uFade, uWarmth, uSeed, uAspect, uFinal;
// Filmic curve (Hable 2017 style toe / shoulder) evaluated in a slightly desaturated working space,
// so bright sky and sunlit fields roll off without hue shifts.
float film(float x) {
  // piecewise power toe, linear middle, exponential shoulder
  const float a = 0.055, m = 0.42; float s = uContrast;
  float toe = a * pow(max(x, 0.0) / a, s * 1.18), mid = a + (x - a) * s * 1.18;
  float y = x < a ? toe : mid;
  float k = (1.0 - m);
  return y < m ? y : m + k * (1.0 - exp(-(y - m) / k));
}
vec3 agx(vec3 c) {
  const mat3 IN = mat3(0.89500, 0.04500, 0.03000, 0.06500, 0.90500, 0.07000, 0.04000, 0.05000, 0.90000);
  const mat3 OUT = mat3(1.12272, -0.05399, -0.03322, -0.07711, 1.11345, -0.08403, -0.04562, -0.05946, 1.11726);
  c = IN * max(c, 0.0);
  c = vec3(film(c.r), film(c.g), film(c.b));
  c = OUT * c;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // vibrance: lift muted colours more than vivid ones, fade toward white
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), sat = (mx - mn) / max(mx, 1e-3);
  c = l + (c - l) * mix(1.0, uSat, 1.0 - smoothstep(0.45, 0.95, sat)) ;
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  vec3 c = texture(uSrc, vUv).rgb;
  c = mix(c, texture(uBloomTex, vUv).rgb, uBloom);
  vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0) / max(uAspect, 1.0) * 2.0;
  c *= uExposure * (1.0 - uVignette * smoothstep(0.25, 1.5, dot(q, q)));
  c *= mix(vec3(1.0), vec3(1.06, 1.0, 0.9), uWarmth);
  c = agx(c) * (1.0 - uFade);
  // triangular dither hides 8-bit banding in the sky
  vec2 p = gl_FragCoord.xy + uSeed; float r = fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))), s = fract(52.9829189 * fract(dot(p + 47.0, vec2(0.06711056, 0.00583715))));
  c += (r + s - 1.0) / 255.0;
  fragColor = vec4(c, uFinal > 0.5 ? 1.0 : dot(c, vec3(0.299, 0.587, 0.114)));     // alpha: brightness for the edge smoothing
}`,
      { uSrc: { value: null }, uBloomTex: { value: null }, uExposure: { value: 1 }, uBloom: { value: 0 }, uSat: { value: 1 }, uContrast: { value: 1 }, uVignette: { value: 0 }, uFade: { value: 0 }, uWarmth: { value: 0 }, uSeed: { value: 0 }, uAspect: { value: 1 }, uFinal: { value: 0 } },
    );
    this.fxaa = new Pass(
      /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel;
void main() {
  vec4 M = texture(uSrc, vUv);
  float nw = texture(uSrc, vUv + vec2(-1.0, -1.0) * uTexel).a, ne = texture(uSrc, vUv + vec2(1.0, -1.0) * uTexel).a, sw = texture(uSrc, vUv + vec2(-1.0, 1.0) * uTexel).a, se = texture(uSrc, vUv + vec2(1.0, 1.0) * uTexel).a;
  float lo = min(M.a, min(min(nw, ne), min(sw, se))), hi = max(M.a, max(max(nw, ne), max(sw, se)));
  if (hi - lo < max(0.04, hi * 0.125)) { fragColor = vec4(M.rgb, 1.0); return; }
  vec2 d = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  float r = max((nw + ne + sw + se) * 0.03125, 0.0078125), k = 1.0 / (min(abs(d.x), abs(d.y)) + r);
  d = clamp(d * k, -8.0, 8.0) * uTexel;
  vec3 a = 0.5 * (texture(uSrc, vUv + d * (1.0 / 3.0 - 0.5)).rgb + texture(uSrc, vUv + d * (2.0 / 3.0 - 0.5)).rgb);
  vec4 b4 = texture(uSrc, vUv - d * 0.5), c4 = texture(uSrc, vUv + d * 0.5); vec3 b = a * 0.5 + 0.25 * (b4.rgb + c4.rgb); float l = dot(b, vec3(0.299, 0.587, 0.114));
  fragColor = vec4(l < lo || l > hi ? a : b, 1.0);
}`,
      { uSrc: { value: null }, uTexel: { value: new Vector2() } },
    );
  }

  resize(w: number, h: number): void {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    for (const c of this.chain) c.dispose();
    this.chain.length = 0;
    this.ldr?.dispose();
    let a = w;
    let b = h;
    for (let i = 0; i < LEVELS * 2; i++) {
      if (i % 2 === 0) {
        a = Math.max(2, a >> 1);
        b = Math.max(2, b >> 1);
      }
      this.chain.push(new WebGLRenderTarget(a, b, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }));
    }
    this.ldr = new WebGLRenderTarget(w, h, { type: UnsignedByteType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
  }

  /** Log-average scene luminance, weighted towards the landscape in the lower part of the view. */
  luminance = 0;
  private reading = false;
  measure(sync: boolean): void {
    const t = this.chain[(LEVELS - 1) * 2];
    if (!t || this.reading) return;
    const buf = new Uint16Array(t.width * t.height * 4);
    const done = () => {
      let s = 0;
      let w = 0;
      for (let y = 0; y < t.height; y++) {
        const k = y < t.height * 0.55 ? 1 : 0.35; // row 0 is the bottom of the picture
        for (let x = 0; x < t.width; x++) {
          const i = (y * t.width + x) * 4;
          const l = 0.2126 * half(buf[i]) + 0.7152 * half(buf[i + 1]) + 0.0722 * half(buf[i + 2]);
          s += Math.log(Math.max(l, 1e-4)) * k;
          w += k;
        }
      }
      if (Number.isFinite(s)) this.luminance = Math.exp(s / w);
    };
    if (sync) {
      this.renderer.readRenderTargetPixels(t, 0, 0, t.width, t.height, buf);
      done();
      return;
    }
    this.reading = true;
    this.renderer.readRenderTargetPixelsAsync(t, 0, 0, t.width, t.height, buf).then(done, () => {}).finally(() => (this.reading = false));
  }

  render(src: Texture, target: WebGLRenderTarget | null, seed: number): void {
    const r = this.renderer;
    let from = src;
    let fw = this.w;
    let fh = this.h;
    for (let i = 0; i < LEVELS; i++) {
      const t = this.chain[i * 2];
      this.down.uniforms.uSrc.value = from;
      (this.down.uniforms.uTexel.value as Vector2).set(1 / fw, 1 / fh);
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.down.render(r, t);
      from = t.texture;
      fw = t.width;
      fh = t.height;
    }
    let acc = this.chain[(LEVELS - 1) * 2];
    for (let i = LEVELS - 2; i >= 0; i--) {
      const t = this.chain[i * 2 + 1];
      this.up.uniforms.uSrc.value = acc.texture;
      this.up.uniforms.uBase.value = this.chain[i * 2].texture;
      (this.up.uniforms.uTexel.value as Vector2).set(1 / acc.width, 1 / acc.height);
      this.up.render(r, t);
      acc = t;
    }
    const u = this.tone.uniforms;
    u.uSrc.value = src;
    u.uBloomTex.value = acc.texture;
    u.uExposure.value = this.exposure;
    u.uBloom.value = this.bloom;
    u.uSat.value = this.saturation;
    u.uContrast.value = this.contrast;
    u.uVignette.value = this.vignette;
    u.uFade.value = this.fade;
    u.uWarmth.value = this.warmth;
    u.uSeed.value = seed % 64;
    u.uAspect.value = this.w / this.h;
    u.uFinal.value = this.smooth ? 0 : 1;
    if (!this.smooth) return void this.tone.render(r, target);
    this.tone.render(r, this.ldr);
    this.fxaa.uniforms.uSrc.value = this.ldr.texture;
    (this.fxaa.uniforms.uTexel.value as Vector2).set(1 / this.w, 1 / this.h);
    this.fxaa.render(r, target);
    void Vector3;
  }
}
