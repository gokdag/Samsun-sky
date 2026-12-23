import { HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, NearestFilter, RedFormat, RepeatWrapping, RGBAFormat, UnsignedByteType, Vector2, Vector3, Vector4, WebGL3DRenderTarget, WebGLRenderTarget, type IUniform, type PerspectiveCamera, type Texture, type WebGLRenderer } from 'three';
import { Pass } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from './atmosphere.glsl.ts';

/**
 * Fair-weather cumulus. Not measured data: a plausible July sky whose cloudiness follows the real relief
 * (more over the Canik mountains, less over the sea).
 *
 * Density = low-frequency weather field x height profile, carved by tiling 3D noise. Clouds are marched at
 * reduced resolution with a jittered start, accumulated over time, and joined to the scene by depth.
 */
const NOISE3D = /* glsl */ `
uniform float uSlice, uKind;
uint h3(uvec3 p) { uint h = p.x * 374761393u + p.y * 668265263u + p.z * 2147483647u; h = (h ^ (h >> 13)) * 1274126177u; h ^= h >> 16; h *= 2246822519u; return h ^ (h >> 13); }
vec3 r3(ivec3 c, int n) { c = (c % n + n) % n; uint h = h3(uvec3(c) + uint(n) * 131u); return vec3(float(h & 1023u), float((h >> 10) & 1023u), float((h >> 20) & 1023u)) / 1023.0; }
float worley(vec3 p, int n) {
  p *= float(n); ivec3 c = ivec3(floor(p)); vec3 f = p - vec3(c); float d = 1.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec3 o = ivec3(x, y, z); vec3 q = vec3(o) + r3(c + o, n) - f; d = min(d, dot(q, q)); }
  return 1.0 - d;          // squared: round billows that meet in sharp creases, not cones
}
float perlin(vec3 p, int n) {
  p *= float(n); ivec3 c = ivec3(floor(p)); vec3 f = p - vec3(c), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float v[8];
  for (int i = 0; i < 8; i++) { ivec3 o = ivec3(i & 1, (i >> 1) & 1, i >> 2); vec3 g = normalize(r3(c + o, n) * 2.0 - 1.0 + 1e-4); v[i] = dot(g, f - vec3(o)); }
  return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
}
float rm(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }
void main() {
  vec3 p = vec3(vUv, uSlice);
  if (uKind < 0.5) {
    float pf = 0.0, a = 1.0; int n = 4; for (int i = 0; i < 5; i++) { pf += perlin(p, n) * a; a *= 0.55; n *= 2; }
    pf = clamp(pf * 0.62 + 0.5, 0.0, 1.0);
    float w1 = worley(p, 4) * 0.625 + worley(p, 8) * 0.25 + worley(p, 16) * 0.125, w2 = worley(p, 8) * 0.625 + worley(p, 16) * 0.25 + worley(p, 32) * 0.125, w3 = worley(p, 16) * 0.75 + worley(p, 32) * 0.25;
    fragColor = vec4(clamp(rm(pf, 0.0, 1.0, w1, 1.0), 0.0, 1.0), w1, w2, w3);
  } else fragColor = vec4(worley(p, 3) * 0.625 + worley(p, 6) * 0.25 + worley(p, 12) * 0.125, worley(p, 6) * 0.625 + worley(p, 12) * 0.25 + worley(p, 24) * 0.125, 0.0, 1.0);
}`;

/** One 140 km tile of combed ice cloud, computed once in half float so that magnification stays smooth. */
const CIRRUS = /* glsl */ `
uint h2(uvec2 p) { uint h = p.x * 374761393u + p.y * 668265263u; h = (h ^ (h >> 13)) * 1274126177u; return h ^ (h >> 16); }
float pn(vec2 p, ivec2 n) {
  p *= vec2(n); ivec2 c = ivec2(floor(p)); vec2 f = p - vec2(c), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float v[4];
  for (int i = 0; i < 4; i++) { ivec2 o = ivec2(i & 1, i >> 1), q = ((c + o) % n + n) % n; float a = float(h2(uvec2(q) + uvec2(n) * 57u) & 65535u) / 65535.0 * 6.2831853; v[i] = dot(vec2(cos(a), sin(a)), f - vec2(o)); }
  return mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y);
}
float f(vec2 p, ivec2 n, int o, float g) { float s = 0.0, a = 1.0; for (int i = 0; i < o; i++) { s += pn(p, n) * a; a *= g; n *= 2; } return s; }
void main() {
  vec2 p = vUv, w = vec2(f(p, ivec2(3, 3), 5, 0.5), f(p + 0.31, ivec2(4, 3), 5, 0.5));
  vec2 q = p + w * vec2(0.045, 0.035);
  float n = f(q, ivec2(3, 13), 7, 0.62) * 0.9 + 0.5, m = f(p + w * 0.06, ivec2(2, 3), 4, 0.5) + 0.5;
  fragColor = vec4(smoothstep(0.34, 1.05, n) * smoothstep(0.42, 0.78, m));
}`;

export const CLOUD_DENSITY = /* glsl */ `
uniform sampler3D uShape, uErode;
uniform sampler2D uNoise, uRelief;         // relief: terrain height around the camera
uniform vec4 uReliefWin;                   // camera-relative centre xz, 1/extent
uniform vec4 uCloud;                       // base m, top m, coverage 0..1, extinction 1/m
uniform vec3 uCloudCam;                    // camera world position including wind drift
float rm(float v, float a, float b, float c, float d) { return c + clamp((v - a) / (b - a), 0.0, 1.0) * (d - c); }
float weather(vec2 rel) {
  vec2 w = rel + uCloudCam.xz;
  float a = textureLod(uNoise, w / 41000.0, 0.0).r, b = textureLod(uNoise, w.yx / 15000.0 + 0.37, 0.0).g;
  float land = textureLod(uRelief, (rel - uReliefWin.xy) * uReliefWin.z + 0.5, 0.0).r;
  return clamp(uCloud.z + (a - 0.5) * 1.05 + (b - 0.5) * 1.55 + smoothstep(20.0, 900.0, land) * 0.22 - smoothstep(6.0, -4.0, land) * 0.20, 0.0, 1.0);
}
float gCore;   // 0 at the rim of a cloud .. 1 deep inside, set by cloudDensity
// rel: camera-relative metres, y: altitude above sea level, fine: with billows (otherwise the plain hull, never smaller than the cloud)
float cloudDensity(vec3 rel, float y, float cov, bool fine, float lod) {
  float up = y - uCloud.x, H = uCloud.y - uCloud.x; gCore = 0.0; if (up <= 0.0 || up >= H || cov <= 0.02) return 0.0;
  vec3 w = vec3(rel.x + uCloudCam.x, y, rel.z + uCloudCam.z);
  // each cell of rising air makes one dome on a common flat base; the slice moves slowly with height, so towers lean and lose their edge
  vec4 s = textureLod(uShape, vec3(w.xz / 6100.0, 0.21 + y / 16000.0), max(lod, 1.7));     // smooth cells only, or the domes grow spikes
  float k = rm(s.r, 1.0 - cov * 0.56, 1.0 - cov * 0.10, 0.0, 1.0); if (k <= 0.0) return 0.0;
  float dome = H * mix(0.5, 1.0, smoothstep(0.25, 0.95, cov)) * sqrt(k * (2.0 - k));
  float m = min(dome - up, k * 1500.0);                                       // metres behind the smooth surface
  gCore = clamp(m / 620.0, 0.0, 1.0); if (m <= 0.0) return 0.0;
  if (fine) {
    vec2 a = textureLod(uErode, w.xzy / 1430.0, lod).rg, b = textureLod(uErode, w.zxy / 307.0, lod + 0.6).rg;
    float cut = 640.0 * (1.0 - a.r) + 330.0 * (1.0 - a.g) + 210.0 * (1.0 - b.r); if (lod <= 0.5) cut += 210.0 * (1.0 - b.g) + 210.0 * (1.0 - textureLod(uErode, w.yzx / 97.0, 0.1).r) - 110.0;
    m -= cut * mix(0.6, 1.0, smoothstep(0.0, 260.0, up));
  } else if (lod < 0.0) m -= 330.0;                                           // shadow map: the billows on average
  float base = smoothstep(0.0, 60.0, up - 70.0 * s.b);                        // slightly uneven underneath
  return clamp(m / mix(26.0, 90.0, clamp(lod * 0.5, 0.0, 1.0)), 0.0, 1.0) * base * mix(0.45, 1.0, smoothstep(0.0, 500.0, up));     // dense a few metres behind its edge
}
`;

const MARCH = /* glsl */ `
uniform sampler2D uDepth, uScene; uniform mat4 uInvViewProj; uniform float uCurv, uFrame, uMaxSteps, uStep; uniform vec2 uFullRes;
float hg(float c, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
// Something flies past close by. The clouds are carried on behind its edges, or it would leave a hole when it moves on:
// they end where the picture right beside it ends. Further inside nobody gets to see them, and its own depth stands.
float behind(ivec2 p, float own) {
  for (float k = 3.0; k < 20.0; k *= 2.4) {
    float z = -1.0, r = k * max(1.0, uFullRes.y / 1080.0);
    for (int i = 0; i < 8; i++) {
      ivec2 q = clamp(p + ivec2(vec2(cos(float(i) * 0.7854 + k), sin(float(i) * 0.7854 + k)) * r), ivec2(0), ivec2(uFullRes) - 1);
      if (texelFetch(uScene, q, 0).a < 1.02) z = max(z, texelFetch(uDepth, q, 0).r);
    }
    if (z >= 0.0) return z;
  }
  return own;
}
float crossUp(float y, float dy, float a, float h) {       // first t > 0 with altitude h, or -1
  float q = dy * dy - 4.0 * a * (y - h); if (q < 0.0) return -1.0; q = sqrt(q);
  float t0 = (-dy - q) / (2.0 * a), t1 = (-dy + q) / (2.0 * a); return t0 > 0.0 ? t0 : t1 > 0.0 ? t1 : -1.0;
}
void main() {
  ivec2 fp = clamp(ivec2(vUv * uFullRes), ivec2(0), ivec2(uFullRes) - 1); float z = texelFetch(uDepth, fp, 0).r;
  if (texelFetch(uScene, fp, 0).a > 1.02) z = behind(fp, z);
  vec4 q = uInvViewProj * vec4(vUv * 2.0 - 1.0, 0.5, 1.0); vec3 dir = normalize(q.xyz / q.w);
  vec4 s4 = uInvViewProj * vec4(vUv * 2.0 - 1.0, z, 1.0); float scene = z <= 0.0 ? 1e6 : length(s4.xyz / s4.w);
  fragColor = vec4(0.0, 0.0, 0.0, 1.0); oAux = vec4(min(scene, 60000.0), 60000.0, 0.0, 1.0);
  float a = max((1.0 - dir.y * dir.y) * uCurv, 1e-10), y0 = uCamAlt, t0, t1, B = uCloud.x, T = uCloud.y;
  if (y0 < B) { t0 = crossUp(y0, dir.y, a, B); t1 = crossUp(y0, dir.y, a, T); if (dir.y < 0.0 && t0 > 0.0) { float g = crossUp(y0, dir.y, a, 0.0); if (g > 0.0 && g < t0) return; } }
  else if (y0 < T) { t0 = 0.0; float b = crossUp(y0, dir.y, a, B), t = crossUp(y0, dir.y, a, T); t1 = b > 0.0 && b < t ? b : t; }
  else { t0 = crossUp(y0, dir.y, a, T); if (t0 < 0.0) return; t1 = crossUp(y0, dir.y, a, B); if (t1 < 0.0) t1 = t0 + 60000.0; }
  if (t0 < 0.0 || t1 < 0.0) return;
  t1 = min(min(t1, scene), 70000.0); if (t1 <= t0) return;
  float jitter = fract(textureLod(uNoise, gl_FragCoord.xy / 512.0, 0.0).a + uFrame * 0.61803399);
  float c = dot(dir, uSunDir); vec3 up = skyIrradiance(vec3(0.0, 1.0, 0.0));
  vec3 ph = vec3(mix(hg(c, 0.80), hg(c, -0.18), 0.28), mix(hg(c, 0.42), hg(c, -0.1), 0.35), 1.0 / (4.0 * PI));
  vec3 L = vec3(0.0), sunC = sunAt((B + T) * 0.5); float Tr = 1.0, dW = 0.0, W = 0.0;
  // Empty air is crossed in long strides that look at the plain shape only. The random start spans a whole stride:
  // anything less leaves distances that no frame ever samples, and they show as horizontal combs.
  const float STRIDE = 2.2;
  float dt = max(uStep, t0 * uStep / 2560.0), t = t0 + dt * STRIDE * jitter, back = 0.0; int miss = 0; bool coarse = true;
  for (float i = 0.0; i < uMaxSteps && t < t1 && Tr > 0.012; i += 1.0) {
    dt = max(uStep, t * uStep / 2560.0);
    vec3 p = dir * t; float y = y0 + dir.y * t + a * t * t, lod = clamp(log2(t / 5200.0), 0.0, 4.0), cov = weather(p.xz) * (1.0 - smoothstep(38000.0, 68000.0, t));
    if (coarse) {
      if (cloudDensity(p, y, cov, false, lod) <= 0.0) { back = dt * STRIDE; t += back; continue; }
      t -= back; back = 0.0; coarse = false; miss = 0; if (t < t1) p = dir * t;   // the edge lies within the last stride
      y = y0 + dir.y * t + a * t * t;
    }
    float d = cloudDensity(p, y, cov, t < 26000.0, lod);
    if (d > 0.002) {
      float core = clamp(gCore * 1.7, 0.0, 1.0), ext = d * uCloud.w, od = 0.0, a0 = 0.0, len = 22.0, jl = fract(jitter * 5.37 + i * 0.75487767);
      // one random sample in each of six growing intervals towards the sun: fixed distances would paint the shade in flat steps
      for (int k = 0; k < 6; k++) { float s = a0 + len * jl; vec3 r = p + uSunDir * s; od += cloudDensity(r, y + uSunDir.y * s, k < 4 ? cov : weather(r.xz), k < 4 && t < 16000.0, lod + float(k) * 0.3) * uCloud.w * len; a0 += len; len *= 2.05; jl = fract(jl + 0.61803399); }
      float h = clamp((y - B) / (T - B), 0.0, 1.0);
      // orders of scattering, each less absorbed and less directional, so that shade follows the thickness of the cloud
      vec4 li = exp(-od * vec4(1.0, 0.24, 0.065, 0.017)); float sun = li.x * ph.x + 0.55 * li.y * ph.y + (0.30 * li.z + 0.20 * li.w) * ph.z;
      float powder = 1.0 - exp(-ext * 260.0); sun *= mix(powder, 1.0, 0.45 + 0.4 * max(c, 0.0));
      vec3 S = (sunC * sun * 1.2 + up / (4.0 * PI) * mix(0.6, 1.8, sqrt(h)) * mix(1.25, 0.42, core) + vec3(0.09, 0.10, 0.08) * sunC * max(uSunDir.y, 0.0) / (4.0 * PI) * (1.0 - h)) * ext;
      float e = exp(-ext * dt); L += Tr * (S - S * e) / max(ext, 1e-6); float w = Tr * (1.0 - e); dW += w * t; W += w; Tr *= e;
      t += dt; miss = 0;
    } else { t += dt; if (++miss > 3) coarse = true; }
  }
  if (W <= 0.0) return;
  float D = dW / W, yD = y0 + dir.y * D + a * D * D;
  L = L * pathTransmittance(uCamAlt, yD, D) + aerialInscatter(vUv, D) * (1.0 - Tr);
  if (Tr < 0.012) Tr = 0.0;
  fragColor = vec4(L, Tr); oAux.y = min(D, 60000.0);
}`;

const RESOLVE = /* glsl */ `
uniform sampler2D uCur, uAux, uHist; uniform mat4 uInvViewProj, uPrevViewProj; uniform vec3 uMove; uniform float uBlend; uniform vec2 uTexel;
void main() {
  vec4 c = texture(uCur, vUv), lo = c, hi = c, m = c; float D = texture(uAux, vUv).y;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) if (x != 0 || y != 0) { vec4 n = texture(uCur, vUv + vec2(x, y) * uTexel); lo = min(lo, n); hi = max(hi, n); m += n; D = min(D, texture(uAux, vUv + vec2(x, y) * uTexel).y); }
  m /= 9.0;
  vec4 q = uInvViewProj * vec4(vUv * 2.0 - 1.0, 0.5, 1.0); vec3 p = normalize(q.xyz / q.w) * D + uMove;
  vec4 h = uPrevViewProj * vec4(p, 1.0); vec2 uv = h.xy / h.w * 0.5 + 0.5;
  bool ok = h.w > 0.0 && all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)));
  vec4 pad = (hi - lo) * 0.25, H = clamp(texture(uHist, uv), lo - pad, hi + pad);
  fragColor = ok ? mix(mix(c, m, 0.25), H, uBlend) : m;
}`;

const JOIN = /* glsl */ `
uniform sampler2D uScene, uCloudTex, uAux, uDepth; uniform mat4 uInvViewProj; uniform vec2 uLow;
float away(float z) { vec4 s = uInvViewProj * vec4(vUv * 2.0 - 1.0, z, 1.0); return z <= 0.0 ? 60000.0 : min(length(s.xyz / s.w), 60000.0); }
void main() {
  float z = texture(uDepth, vUv).r, d = away(z);
  vec2 p = vUv * uLow - 0.5, f = fract(p); ivec2 b = ivec2(floor(p)); vec4 c = vec4(0.0); float W = 0.0, D = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1), q = clamp(b + o, ivec2(0), ivec2(uLow) - 1); vec2 a = texelFetch(uAux, q, 0).xy; float e = a.x;
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y); w = (w + 0.001) / (0.02 + abs(log2(e / d)));
    c += texelFetch(uCloudTex, q, 0) * w; D += a.y * w; W += w;
  }
  c /= W; vec4 S = texture(uScene, vUv); float near = clamp(S.a - 1.0, 0.0, 1.0);
  if (near > 0.0) {
    // hides the clouds with the smooth edge of its coverage, unless it flies inside one itself
    vec2 t = 1.0 / vec2(textureSize(uDepth, 0)); float n = max(z, max(max(texture(uDepth, vUv + vec2(t.x, 0.0)).r, texture(uDepth, vUv - vec2(t.x, 0.0)).r), max(texture(uDepth, vUv + vec2(0.0, t.y)).r, texture(uDepth, vUv - vec2(0.0, t.y)).r)));
    near *= 1.0 - smoothstep(0.4, 2.0, away(n) * W / D);
  }
  fragColor = vec4(S.rgb * mix(c.a, 1.0, near) + c.rgb * (1.0 - near), 1.0);
}`;

const SHADOW = /* glsl */ `
uniform vec3 uSunDir; uniform vec4 uCloudWinIn;
void main() {
  vec2 p0 = uCloudWinIn.xy + (vUv - 0.5) / uCloudWinIn.z, dxz = uSunDir.xz / max(uSunDir.y, 0.05); float od = 0.0; const float N = 14.0;
  float H = uCloud.y - uCloud.x, ds = H / N * sqrt(1.0 + dot(dxz, dxz));
  for (float i = 0.0; i < N; i += 1.0) { float y = uCloud.x + H * (i + 0.5) / N; vec2 xz = p0 + dxz * y; od += cloudDensity(vec3(xz.x, 0.0, xz.y), y, weather(xz), false, -1.0) * uCloud.w * ds; }
  fragColor = vec4(max(exp(-od), 0.86 / (1.0 + 0.11 * od) * smoothstep(0.0, 1.0, od)));   // direct beam, or two-stream diffuse light
}`;

export interface CloudSettings {
  /** 0 clear .. 1 overcast */
  coverage: number;
  base: number;
  top: number;
  extinction: number;
  steps: number;
  /** Metres between samples inside a cloud up to 2.5 km away; grows with distance beyond. */
  step: number;
  /** Fraction of the output resolution. */
  scale: number;
}

export class Clouds {
  settings: CloudSettings;
  enabled = true;
  /** Where the last picture with clouds was drawn; null without clouds. */
  drawn: WebGLRenderTarget | null = null;
  /** Offline rendering: no history, more samples instead. */
  temporal = true;
  readonly shadowTexture: Texture;
  readonly cirrusTexture: Texture;
  private readonly shape: WebGL3DRenderTarget;
  private readonly erode: WebGL3DRenderTarget;
  private readonly shadowRt: WebGLRenderTarget;
  private cur!: WebGLRenderTarget;
  private hist: WebGLRenderTarget[] = [];
  private out!: WebGLRenderTarget;
  private readonly u: Record<string, IUniform>;
  private readonly march: Pass;
  private readonly resolve: Pass;
  private readonly join: Pass;
  private readonly shadowPass: Pass;
  private readonly prevVP = new Matrix4();
  private readonly vp = new Matrix4();
  private readonly prevCam = new Vector3();
  private readonly drift = new Vector2();
  private flip = 0;
  private frame = 0;
  private shadowAge = 99;
  private fresh = true;

  constructor(private readonly renderer: WebGLRenderer, private readonly shared: Record<string, IUniform>, settings: Pick<CloudSettings, 'steps' | 'scale'>, relief: Texture, reliefWin: IUniform<Vector4>) {
    this.settings = { coverage: 0.36, base: 2150, top: 2970, extinction: 0.055, step: 32, ...settings };
    const mk = (n: number, kind: number) => {
      const t = new WebGL3DRenderTarget(n, n, n, { type: UnsignedByteType, format: RGBAFormat, depthBuffer: false });
      Object.assign(t.texture, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, wrapR: RepeatWrapping, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true });
      renderer.initRenderTarget(t); // allocates the whole mip chain
      const p = new Pass(NOISE3D, { uSlice: { value: 0 }, uKind: { value: kind } });
      for (let i = 0; i < n; i++) {
        p.uniforms.uSlice.value = (i + 0.5) / n;
        t.texture.generateMipmaps = i === n - 1; // build the chain once, after the last slice
        p.render(renderer, t, i);
      }
      renderer.setRenderTarget(null);
      p.dispose();
      return t;
    };
    this.shape = mk(128, 0);
    this.erode = mk(48, 1);
    const c = new WebGLRenderTarget(2048, 2048, { type: HalfFloatType, format: RedFormat, wrapS: RepeatWrapping, wrapT: RepeatWrapping, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, depthBuffer: false });
    const cp = new Pass(CIRRUS, {});
    cp.render(renderer, c);
    renderer.setRenderTarget(null);
    cp.dispose();
    this.cirrusTexture = c.texture;
    this.shadowRt = new WebGLRenderTarget(512, 512, { type: UnsignedByteType, format: RedFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    this.shadowTexture = this.shadowRt.texture;
    this.u = {
      ...shared,
      uShape: { value: this.shape.texture },
      uErode: { value: this.erode.texture },
      uRelief: { value: relief },
      uReliefWin: reliefWin,
      uCloud: { value: new Vector4() },
      uCloudCam: { value: new Vector3() },
      uCloudWinIn: { value: new Vector4(0, 0, 1 / 36000, 1) },
      uDepth: { value: null },
      uScene: { value: null },
      uFrame: { value: 0 },
      uMaxSteps: { value: this.settings.steps },
      uStep: { value: this.settings.step },
      uFullRes: { value: new Vector2() },
    };
    this.march = new Pass(ATMO_MEDIUM + ATMO_SURFACE + CLOUD_DENSITY + MARCH, this.u, { outputs: 'layout(location = 0) out vec4 fragColor;\nlayout(location = 1) out vec4 oAux;\n' });
    this.shadowPass = new Pass(CLOUD_DENSITY + SHADOW, this.u);
    this.resolve = new Pass(RESOLVE, { uCur: { value: null }, uAux: { value: null }, uHist: { value: null }, uInvViewProj: shared.uInvViewProj, uPrevViewProj: { value: this.prevVP }, uMove: { value: new Vector3() }, uBlend: { value: 0.9 }, uTexel: { value: new Vector2() } });
    this.join = new Pass(JOIN, { uScene: { value: null }, uCloudTex: { value: null }, uAux: { value: null }, uDepth: { value: null }, uInvViewProj: shared.uInvViewProj, uLow: { value: new Vector2() } });
  }

  resize(w: number, h: number): void {
    const lw = Math.max(2, Math.round(w * this.settings.scale));
    const lh = Math.max(2, Math.round(h * this.settings.scale));
    for (const t of [this.cur, this.out, ...this.hist]) t?.dispose();
    this.cur = new WebGLRenderTarget(lw, lh, { count: 2, type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    this.cur.textures[1].minFilter = this.cur.textures[1].magFilter = NearestFilter;
    this.hist = [0, 1].map(() => new WebGLRenderTarget(lw, lh, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }));
    this.out = new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    (this.u.uFullRes.value as Vector2).set(w, h);
    (this.join.uniforms.uLow.value as Vector2).set(lw, lh);
    (this.resolve.uniforms.uTexel.value as Vector2).set(1 / lw, 1 / lh);
    this.fresh = true;
  }

  /** Before the scene: wind drift and the shadow the clouds cast on the land. */
  prepare(cam: Vector3, time: number, sunY: number): void {
    const s = this.settings;
    const on = this.enabled && s.coverage > 0.01;
    const P = 5600 * 61000 / 200; // common period of all patterns, keeps the numbers small
    this.drift.set((time * 7.5) % P, (time * 3.5) % P);
    (this.u.uCloud.value as Vector4).set(s.base, s.top, s.coverage, s.extinction);
    (this.u.uCloudCam.value as Vector3).set(cam.x - this.drift.x, cam.y, cam.z - this.drift.y);
    const win = this.shared.uCloudWin.value as Vector4;
    win.w = on && sunY > 0.02 ? 1 : 0;
    if (!win.w) return;
    const E = 36000;
    const tx = E / 512;
    const cx = Math.round(cam.x / tx) * tx;
    const cz = Math.round(cam.z / tx) * tx;
    win.set(cx - cam.x, cz - cam.z, 1 / E, win.w);
    if (++this.shadowAge < 3) return;
    this.shadowAge = 0;
    (this.u.uCloudWinIn.value as Vector4).copy(win);
    this.shadowPass.render(this.renderer, this.shadowRt);
  }

  /** Returns the scene with clouds in front of it. Things that fly close by mark their pixels with an alpha of 2. */
  render(cam: PerspectiveCamera, position: Vector3, scene: Texture, depth: Texture): Texture {
    if (!this.enabled || this.settings.coverage <= 0.01) {
      this.fresh = true;
      this.drawn = null;
      return scene;
    }
    const r = this.renderer;
    this.frame++;
    this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.u.uDepth.value = depth;
    this.u.uScene.value = scene;
    this.u.uFrame.value = this.temporal ? this.frame % 64 : 0;
    this.u.uMaxSteps.value = this.settings.steps;
    this.u.uStep.value = this.settings.step;
    this.march.render(r, this.cur);
    const rs = this.resolve.uniforms;
    rs.uCur.value = this.cur.textures[0];
    rs.uAux.value = this.cur.textures[1];
    rs.uHist.value = this.hist[this.flip].texture;
    rs.uBlend.value = this.fresh || !this.temporal ? 0 : 0.92;
    (rs.uMove.value as Vector3).subVectors(position, this.prevCam);
    this.flip ^= 1;
    this.resolve.render(r, this.hist[this.flip]);
    this.prevVP.copy(this.vp);
    this.prevCam.copy(position);
    this.fresh = false;
    const j = this.join.uniforms;
    j.uScene.value = scene;
    j.uCloudTex.value = this.hist[this.flip].texture;
    j.uAux.value = this.cur.textures[1];
    j.uDepth.value = depth;
    this.join.render(r, this.out);
    this.drawn = this.out;
    return this.out.texture;
  }

  reset(): void {
    this.fresh = true;
    this.shadowAge = 99;
  }
}
