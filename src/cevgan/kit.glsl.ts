/**
 * Shaders of the players, their brooms, sticks and the ball. Everything on the clothes - panels, seams, stripes, numbers -
 * is computed from where a point of the cloth lies on the resting body, so it stays sharp at any distance.
 * Material numbers must agree with MAT in pipeline/match/props.py (tests/unit/cevgan.test.ts compares them).
 */
import { FLOOD } from './pitch.ts';

export const MAT = { breeches: 0, jacket: 1, sash: 2, boots: 3, glove: 4, leather: 5, wood: 6, reed: 7, rope: 8, metal: 9, net: 10, lens: 11, felt: 12, weave: 13, core: 14, tail: 15 } as const;
export const BONES = 28;

/** Dual quaternions: limbs keep their volume when they turn far, as the arm that strikes does. */
export const SKIN_GLSL = /* glsl */ `
in vec4 aBone, aWeight;
uniform vec4 uBones[${BONES * 2}];
vec4 skR, skD;
void skin() {
  ivec4 b = ivec4(aBone + 0.5) * 2; skR = uBones[b.x] * aWeight.x; skD = uBones[b.x + 1] * aWeight.x; vec4 r0 = uBones[b.x];
  for (int i = 1; i < 4; i++) { float w = aWeight[i]; if (w <= 0.0) continue; vec4 r = uBones[b[i]]; if (dot(r, r0) < 0.0) w = -w; skR += r * w; skD += uBones[b[i] + 1] * w; }
  float l = 1.0 / length(skR); skR *= l; skD *= l;
}
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 move(vec3 p) { return turn(skR, p) + 2.0 * (skR.w * skD.xyz - skD.w * skR.xyz + cross(skR.xyz, skD.xyz)); }
`;

export const KIT_VS = /* glsl */ `
in vec4 aPos, aRest, aNor;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform vec4 uTail[20];      // the loose ends of the sash: two lines of ten points, w: turn about the line
uniform vec4 uGust;          // phase of the flapping, its strength, speed 0..1, shaking of the tail of the broom
#ifdef CASTER
uniform mat4 uShadowVP;
#else
out vec3 vRel, vN, vRest, vBind; out vec2 vShade; flat out int vMat;
#endif
vec3 tail(int k, float t) {
  float x = clamp(t, 0.0, 1.0) * 9.0; int i = min(int(x), 8), o = k * 10; float f = x - float(i);
  vec3 b = uTail[o + i].xyz, c = uTail[o + i + 1].xyz, a = i > 0 ? uTail[o + i - 1].xyz : 2.0 * b - c, d = i < 8 ? uTail[o + i + 2].xyz : 2.0 * c - b;
  return 0.5 * (2.0 * b + (c - a) * f + (2.0 * a - 5.0 * b + 4.0 * c - d) * f * f + (3.0 * b - a - 3.0 * c + d) * f * f * f);
}
void main() {
  int m = int(aPos.w + 0.5); vec3 rest = aRest.xyz * 1e-4, p, n;
  if (m == ${MAT.tail}) {
    int k = int(rest.z + 0.5); float t = rest.y, x = clamp(t, 0.0, 1.0) * 9.0; int i = min(int(x), 8); float a = mix(uTail[k * 10 + i].w, uTail[k * 10 + i + 1].w, x - float(i));
    vec3 T = normalize(tail(k, t + 0.02) - tail(k, t - 0.02) + vec3(0.0, 0.0, 1e-5)), S = normalize(cross(T, vec3(sin(a), cos(a), 0.05)));
    float w = 0.042 * smoothstep(-0.10, 0.12, t) * (1.0 + 0.12 * t); p = tail(k, t) + S * rest.x * w + cross(S, T) * 0.006 * (1.0 - rest.x * rest.x) * sin(uGust.x + t * 9.0); n = cross(S, T);
  } else {
    p = aPos.xyz * 1e-4; n = aNor.xyz; float loose = aRest.w * 1e-4;
    if (loose > 0.0) {
      // cloth in the wind: filled with air from the front, ripples running back
      float a = uGust.x + p.z * 21.0 + rest.y * 13.0, b = uGust.x * 1.37 + p.z * 34.0 - rest.x * 27.0;
      p += n * loose * uGust.y * (0.0045 + 0.0042 * sin(a) * sin(b * 0.61 + rest.y * 31.0) + 0.0022 * sin(b * 1.9 + rest.x * 44.0));
    }
    if ((m == ${MAT.reed} || m == ${MAT.felt}) && p.z > 0.5) { float t = p.z - 0.5; p.xy += uGust.w * t * t * vec2(sin(uGust.x * 1.7 + p.y * 40.0), cos(uGust.x * 1.9 + p.x * 40.0)) * 0.012; }
#ifdef RIGID
    skR = vec4(0.0, 0.0, 0.0, 1.0); skD = vec4(0.0);
#elif defined(FIXED)
    skR = uBones[FIXED * 2]; skD = uBones[FIXED * 2 + 1];
#else
    skin();
#endif
    p = move(p); n = turn(skR, n);
  }
  vec4 q = modelMatrix * vec4(p, 1.0);
#ifdef CASTER
  gl_Position = uShadowVP * vec4(q.xyz, 1.0);
#else
  vRel = q.xyz; vN = mat3(modelMatrix) * n; vRest = rest; vBind = aPos.xyz * 1e-4; vShade = vec2(aNor.w, aRest.w * 1e-4); vMat = m;
  gl_Position = projectionMatrix * viewMatrix * q;
#endif
}`;

/** Light on the figures: sun or moon-dark sky, floodlights, their own shadow from the atlas, the shade of the stadium. */
export const FIGURE_LIGHT = /* glsl */ `
uniform sampler2D uNoise; uniform vec4 uAirHere;
uniform sampler2DShadow uFigShadow; uniform mat4 uFigMat; uniform vec4 uFigInfo;    // place in the atlas -> 0..1; its rectangle: x0, y0, size x, size y
uniform vec4 uKey;           // towards the light the atlas is drawn for, and which bank it is (-1: the sun)
struct Surface { vec3 alb, n, tint; float rough, f0, wool, thin, ao; };
#ifdef HUG
uniform vec2 uHug;           // how far off the surface, and towards the light, the map is asked: metres
#else
const vec2 uHug = vec2(0.012, 0.008);
#endif
float figureShadow(vec3 rel, vec3 n) {
  if (uFigInfo.z <= 0.0) return 1.0;
  vec3 q = (uFigMat * vec4(rel + n * (dot(n, uKey.xyz) < 0.0 ? -uHug.x : uHug.x) + uKey.xyz * uHug.y, 1.0)).xyz; if (any(lessThan(q.xy, vec2(0.004))) || any(greaterThan(q.xy, vec2(0.996)))) return 1.0;
  vec2 t = 1.0 / vec2(textureSize(uFigShadow, 0)), c = uFigInfo.xy + q.xy * uFigInfo.zw, lo = uFigInfo.xy + t, hi = uFigInfo.xy + uFigInfo.zw - t; float s = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(uFigShadow, vec3(clamp(c + vec2(x, y) * t * 1.3, lo, hi), q.z));
  return s / 9.0;
}
// diffuse light that reaches round nap and folds, and the gloss, of one lamp
vec3 lamp(Surface s, vec3 V, vec3 L, vec3 E) {
  float raw = dot(s.n, L), nl = max(raw, 0.0), nv = max(dot(s.n, V), 0.04); nl = mix(nl, pow(max((raw + 0.35) / 1.35, 0.0), 2.0) * 0.9, s.wool);
  vec3 H = normalize(L + V); float a = s.rough * s.rough, a2 = a * a, nh = max(dot(s.n, H), 0.0), d = nh * nh * (a2 - 1.0) + 1.0, k = a * 0.5;
  vec3 F = s.tint * s.f0 + (1.0 - s.tint * s.f0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  return E * (s.alb / PI * (nl + max(-raw, 0.0) * s.thin) + min(a2 / (PI * d * d) * 0.25 / ((max(raw, 0.0) * (1.0 - k) + k) * (nv * (1.0 - k) + k)), 14.0) * F * max(raw, 0.0) * (1.0 - 0.85 * s.wool));
}
vec3 shine(Surface s, vec3 V, vec3 rel) {
  gAir = uAirHere; float alt = uCamAlt + rel.y, own = figureShadow(rel, s.n), nv = max(dot(s.n, V), 0.04); vec3 sun = sunAt(alt), c = vec3(0.0), p = toArena(rel);
  float open = smoothstep(-6.0, 34.0, p.y) * 0.45 + 0.55;                                    // the stands hide part of the sky
  float up = max(uSunDir.y, 0.0); vec3 dome = skyIrradiance(vec3(0.0, 1.0, 0.0));
  if (up > 0.0) { float sh = terrainShadow(rel, alt) * cloudShadow(rel) * objectShadow(rel + uSunDir * 2.6, vec3(0.0)); if (uKey.w < 0.0) sh *= own; c += lamp(s, V, uSunDir, sun * sh * mix(0.5, 1.0, s.ao)); }
  vec3 flood = vec3(0.0);
  if (uArena.w > 0.0) for (int i = 0; i < 4; i++) {
    vec4 b = bank(i, p); vec3 E = LAMPLIGHT * b.w; flood += E * max(b.y, 0.0);
    c += lamp(s, V, outOfArena(b.xyz), E * (float(i) == uKey.w ? own : mix(0.25, 1.0, smoothstep(0.15, 0.75, s.ao))) * mix(0.45, 1.0, s.ao));
  }
  vec3 grass = vec3(0.030, 0.052, 0.016) * (sun * gAir.x * up * 0.8 + dome + flood) + vec3(0.05, 0.035, 0.032) * flood;
  vec3 amb = skyIrradiance(s.n) * open + grass * (0.5 - 0.5 * s.n.y) + LAMPLIGHT * uArena.w * ${(FLOOD_SHARE()).toFixed(4)};
  c += s.alb / PI * amb * s.ao * (1.0 + s.wool * pow(1.0 - nv, 3.0) * 0.7);
  vec3 r = reflect(-V, s.n), env = mix(grass / PI, skyRadiance(vec3(r.x, max(r.y, 0.02), r.z)) * open, smoothstep(-0.25, 0.25, r.y)) + LAMPLIGHT * uArena.w * 0.012 * smoothstep(0.1, 0.5, r.y);
  vec3 F0 = s.tint * s.f0;
  c += env * (F0 + (max(vec3(1.0 - s.rough), F0) - F0) * pow(1.0 - nv, 5.0)) * s.ao * s.ao * (1.0 - 0.6 * s.rough) * (1.0 - 0.8 * s.wool);
  return c;
}
// a surface with little bumps of height h (metres), from how h changes on the screen
vec3 bumped(vec3 n, vec3 rel, float h) {
  vec3 dx = dFdx(rel), dy = dFdy(rel), r1 = cross(dy, n), r2 = cross(n, dx); float det = dot(dx, r1);
  return normalize(abs(det) * n - (dFdx(h) * r1 + dFdy(h) * r2) * sign(det));
}
`;
function FLOOD_SHARE(): number {
  return FLOOD * 0.16;
}

export const KIT_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN, vRest, vBind; in vec2 vShade; flat in int vMat;
uniform vec3 uTeam[3];       // main colour, second colour, accent
uniform float uSide, uKeeper, uHalf;                      // 0 Poyraz, 1 Lodos; keeper's plastron; resolution of the picture is low
uniform sampler2D uPrint;    // name and numbers: r back, g chest
uniform vec3 uJoint[7];      // of the resting body, right side: shoulder, elbow, wrist, hip, knee, ankle, neck
uniform float uGlow, uTime;  // core of the ball
float nz(vec2 p) { return texture(uNoise, p).g; }
float edge(float d, float w) { return smoothstep(-w, w, d); }
// a seam at d = 0: a groove with stitches on both sides; h gets its depth
float seam(float d, float along, float px, inout float h) {
  float a = abs(d); h -= 0.0012 * exp(-a * a / 1.2e-6); float st = smoothstep(0.0008, 0.0004, abs(a - 0.0042)) * smoothstep(0.30, 0.38, abs(fract(along * 280.0) - 0.5) * -1.0 + 0.82) * smoothstep(0.0016, 0.0005, px);
  h += 0.0004 * st; return st;
}
float line(float d, float w, float px) { return smoothstep(w + px, w - px, abs(d)); }

void main() {
  vec3 V = normalize(-vRel), n = normalize(vN), g = normalize(vN); float dist = length(vRel); bool sheet = vMat == ${MAT.tail} || vMat == ${MAT.net};
  if (dot(n, V) < 0.0 && (sheet || !gl_FrontFacing)) { n = -n; g = n; }
  vec3 P = vRest; float px = max(length(dFdx(P)), length(dFdy(P))) + 1e-6, fine = 1.0 - smoothstep(0.0007, 0.0026, px), h = 0.0, cover = 1.0;
  Surface s = Surface(vec3(0.5), n, vec3(1.0), 0.8, 0.04, 0.0, 0.0, vShade.x); vec3 glow = vec3(0.0);
  float grain = nz(P.xy * 2.3 + P.z * 1.7), dirt = texture(uNoise, P.zy * 1.1 + P.x).r;
  if (vMat == ${MAT.jacket} || vMat == ${MAT.breeches} || vMat == ${MAT.boots}) {
    // where on the body: arm or trunk or leg, how far along, how far round
    float X = abs(P.x), sd = sign(P.x); vec3 q = vec3(X, P.yz), sh = uJoint[0], el = uJoint[1], wr = uJoint[2];
    vec3 A = normalize(wr - sh); float along = dot(q - sh, A); vec3 off = q - sh - A * along; float round_ = atan(off.z, dot(off, normalize(cross(vec3(0.0, 0.0, 1.0), A))));
    if (vMat == ${MAT.jacket}) {
      bool arm = along > 0.045 && X > sh.x - 0.01; vec2 w; vec3 c = uTeam[0]; s.wool = 0.55; s.rough = 0.82;
      if (arm) {
        // piping down the outside of the sleeve, rings above the elbow
        float r = 0.055, top = round_ * r; w = vec2(along, top); float st = 0.0;
        float band = line(along - 0.150, 0.010, px) + line(along - 0.182, 0.0045, px); c = mix(c, uTeam[1], min(band, 1.0));
        float pipe = line(abs(round_) - 1.5708, 0.12, px / r) * step(along, 0.42); c = mix(c, uTeam[2], pipe * 0.95 * (1.0 - min(band, 1.0)));
        st += seam((abs(round_) - 1.5708) * r - sign(abs(round_) - 1.5708) * 0.0085, along, px, h);
        // patch on the elbow
        float pad = 0.047 - length(vec2(along - dot(el - sh, A), (abs(abs(round_ + 0.35) - 0.0)) * 0.030 + 0.0) * vec2(0.72, 1.0)); pad = min(pad, 1.0) * step(-2.4, round_);
        if (pad > 0.0) { c = mix(vec3(0.125, 0.060, 0.026), vec3(0.19, 0.10, 0.045), nz(w * 7.0)); s.wool = 0.0; s.rough = 0.55; h += 0.0014 * smoothstep(0.0, 0.004, pad) + 0.0006 * (nz(w * 19.0) - 0.5); }
        if (pad > 0.0) seam(pad - 0.005, atan(top, along) * 0.05, px, h);
      } else {
        w = vec2(P.x, P.y); float back = step(0.0, P.z + 0.012);
        // gusts of the north-easter, waves of the south-wester
        float d = uSide < 0.5 ? P.y - 0.395 + 0.62 * X : P.y - 0.408 + 0.0125 * sin(P.x * 52.0 + 1.2 * back);
        float a = line(d, 0.0135, px), b = line(d - 0.031, 0.0055, px), e = line(d + 0.029, 0.0045, px);
        if (uSide > 0.5) { b = line(P.y - 0.442 + 0.0095 * sin(P.x * 52.0 + 2.0 + 1.2 * back), 0.0065, px); e = line(P.y - 0.372 + 0.0085 * sin(P.x * 52.0 - 1.0 + 1.2 * back), 0.0045, px); }
        c = mix(c, uTeam[1], a); c = mix(c, uTeam[2], max(b, e));
        // the front closes on the slant, with a flap and brass teeth
        if (back < 0.5) {
          float z = P.x - 0.075 + 0.36 * (P.y - 0.30); seam(z - 0.017, P.y, px, h); h += 0.0012 * smoothstep(0.0, 0.003, z + 0.016) * smoothstep(0.020, 0.017, z);
          float teeth = line(z + 0.019, 0.0028, px); c = mix(c, vec3(0.42, 0.29, 0.12) * (0.6 + 0.6 * step(0.5, fract(P.y * 260.0))), teeth); s.wool *= 1.0 - teeth; if (teeth > 0.5) { s.rough = 0.35; s.f0 = 0.5; s.tint = vec3(1.0, 0.76, 0.42); }
        }
        float side = X - 0.128 - 0.10 * (P.y - 0.3); if (abs(P.z) < 0.06) seam(side * 0.0 + P.z - 0.004, P.y, px, h);
        // name and number; a small number over the heart
        if (back > 0.5) { vec2 u = vec2(0.5 + P.x / 0.27, (P.y - 0.262) / 0.27); if (all(greaterThan(u, vec2(0.0))) && all(lessThan(u, vec2(1.0)))) { float t = texture(uPrint, vec2(u.x, 1.0 - u.y)).r; c = mix(c, uTeam[1], smoothstep(0.35, 0.65, t)); h += 0.0004 * smoothstep(0.3, 0.7, t); s.wool *= 1.0 - 0.6 * t; } }
        else { vec2 u = vec2(0.5 - (P.x + 0.082) / 0.075, (P.y - 0.452) / 0.075); if (all(greaterThan(u, vec2(0.0))) && all(lessThan(u, vec2(1.0)))) c = mix(c, uTeam[1], smoothstep(0.35, 0.65, texture(uPrint, vec2(u.x, 1.0 - u.y)).g)); }
        // ribbed collar and hem
        float rib = max(smoothstep(0.580, 0.584, P.y) * step(X, 0.11), smoothstep(0.182, 0.178, P.y)); float a2 = atan(P.x, P.z); c = mix(c, uTeam[1] * 0.92, rib * line(P.y - 0.600, 0.0045, px)); c *= 1.0 - 0.16 * rib; h += rib * 0.0010 * sin(a2 * 150.0) * fine;
        if (uKeeper > 0.5 && back < 0.5) {
          // the keeper's plastron: quilted, over chest and belly
          float pl = min(min(P.y - 0.285, 0.545 - P.y), 0.128 - X); if (pl > 0.0) { vec2 k = fract(vec2(P.x + P.y, P.x - P.y) * 17.0) - 0.5; float cell = max(abs(k.x), abs(k.y)); c = mix(uTeam[1] * 0.80, uTeam[0] * 0.7, line(cell - 0.5, 0.035, px * 17.0)); h += 0.0045 * (1.0 - pow(cell * 2.0, 4.0)) * smoothstep(0.0, 0.01, pl); s.wool = 0.15; s.rough = 0.6; }
          seam(pl - 0.004, P.y + P.x, px, h);
        }
      }
      // woven guards on the shoulders, bound with leather
      vec3 pc = vec3(sh.x - 0.012, sh.y + 0.045, sh.z); float pd = 0.108 - length((q - pc) * vec3(1.0, 0.9, 0.86));
      if (pd > 0.0) {
        vec2 k = vec2(P.z, q.x - q.y) * 62.0; vec2 id = floor(k), f = fract(k) - 0.5; bool over = mod(id.x + id.y, 2.0) < 0.5; float str = over ? f.x : f.y, run = over ? f.y : f.x;
        float bow = (1.0 - 4.0 * str * str) * (0.65 + 0.35 * cos(run * 6.2832)); vec3 reed = mix(vec3(0.30, 0.205, 0.085), vec3(0.52, 0.40, 0.20), nz(id * 0.37 + 0.2)) * (0.5 + 0.6 * bow);
        float bind_ = smoothstep(0.013 + px, 0.013 - px, pd); c = mix(mix(reed, vec3(0.36, 0.265, 0.12), smoothstep(0.002, 0.006, px)), uTeam[2], bind_); h += mix(0.0016 * bow * smoothstep(0.006, 0.002, px), 0.0022, bind_); s.wool = 0.0; s.rough = mix(0.55, 0.5, bind_);
        seam(pd - 0.0135, atan(P.z, q.x - pc.x) * 0.1, px, h);
      }
      // twill
      if (fine > 0.0) { vec2 t = vec2(w.x + w.y, w.y - w.x) * 2600.0; h += 0.00007 * sin(t.x) * fine * smoothstep(0.0008, 0.0002, px); }
      s.alb = c * (0.82 + 0.36 * grain) * (0.93 + 0.14 * dirt); h += 0.0005 * nz(w * 3.0);
    } else if (vMat == ${MAT.breeches}) {
      vec3 c = uSide < 0.5 ? uTeam[1] : uTeam[2]; vec3 hip = uJoint[3], kn = uJoint[4], an = uJoint[5]; vec2 ax = mix(hip.xz, kn.xz, clamp((hip.y - P.y) / (hip.y - kn.y), 0.0, 1.0)); float r = atan(P.z - ax.y, X - ax.x);
      float leg = smoothstep(0.06, 0.02, P.y), str = line(r, 0.17, px / 0.075); c = mix(c, uSide < 0.5 ? uTeam[0] : uTeam[0], str * smoothstep(0.19, 0.17, P.y)); c = mix(c, uSide < 0.5 ? uTeam[2] : uTeam[1], line(abs(r) - 0.26, 0.030, px / 0.075) * smoothstep(0.19, 0.17, P.y));
      seam((abs(r) - 0.31) * 0.075, P.y, px, h); s.wool = 0.5; s.rough = 0.8;
      vec3 pc = vec3(kn.x, kn.y + 0.022, kn.z - 0.05); float pd = 0.070 - length((q - pc) * vec3(1.05, 0.70, 0.75));
      if (pd > 0.0) { vec2 k = vec2(q.x - pc.x, P.y - pc.y); float rib = 0.5 + 0.5 * cos(k.y * 330.0); c = vec3(0.115, 0.052, 0.024) * (0.75 + 0.5 * nz(k * 11.0)); h += 0.0022 * rib * smoothstep(0.004, 0.014, pd) + 0.0014 * smoothstep(0.0, 0.004, pd); s.wool = 0.0; s.rough = 0.52; seam(pd - 0.006, atan(k.y, k.x) * 0.06, px, h); }
      if (fine > 0.0) h += 0.00006 * sin((P.x + P.z) * 3100.0) * sin(P.y * 3100.0) * fine * smoothstep(0.0008, 0.0002, px);
      s.alb = c * (0.84 + 0.30 * grain) * (0.90 + 0.18 * dirt);
      s.alb *= mix(1.0, 0.80, smoothstep(0.02, -0.02, abs(P.x) - 0.075) * smoothstep(-0.30, -0.05, P.y) * 0.5);                 // worn where the saddle rubs
    } else {
      // boots: laced in front, two straps, a dark sole
      vec3 kn = uJoint[4], an = uJoint[5]; float front = atan(X - mix(an.x, kn.x, clamp((P.y - an.y) / (kn.y - an.y), 0.0, 1.0)), -(P.z - an.z + 0.02)); float up = P.y - an.y;
      vec3 c = uSide < 0.5 ? vec3(0.030, 0.022, 0.018) : vec3(0.105, 0.046, 0.019); c *= 0.7 + 0.7 * nz(P.xy * 5.0 + P.z * 3.0); s.rough = 0.42 + 0.2 * grain; s.f0 = 0.045; h += 0.0007 * texture(uNoise, P.xy * 13.0 + P.z * 9.0).b * fine;
      if (up > -0.02) {
        float z = abs(front) * 0.05, y0 = up * 46.0, shaft = smoothstep(0.272, 0.268, up); float gap = smoothstep(0.0125, 0.0115, z) * shaft; c *= 1.0 - 0.45 * gap; h -= 0.0016 * gap;
        float cr = line((z - 0.0165 * abs(2.0 * fract(y0) - 1.0)) * 0.55, 0.0016, px) * step(z, 0.018) * shaft; c = mix(c, uTeam[1] * 0.8, cr); h += 0.0022 * cr; if (cr > 0.5) { s.wool = 0.6; s.rough = 0.8; }
        float hole = smoothstep(0.0036, 0.0024, length(vec2(z - 0.0175, (fract(y0 + 0.5) - 0.5) / 46.0))) * shaft; if (hole > 0.5 && cr < 0.5) { c = vec3(0.02); s.f0 = 0.5; s.rough = 0.35; s.tint = vec3(1.0, 0.8, 0.5); }
        for (int i = 0; i < 2; i++) { float y = up - (i == 0 ? 0.075 : 0.205); float b = line(y, 0.0125, px); if (b > 0.0) { c = mix(c, vec3(0.055, 0.026, 0.012), b); h += 0.0020 * b; s.wool = 0.0; float bk = line(max(abs(y) - 0.010, abs(front - 1.45) * 0.045 - 0.012), 0.0030, px); c = mix(c, vec3(0.45, 0.34, 0.16), bk); if (bk > 0.5) { s.f0 = 0.5; s.rough = 0.3; s.tint = vec3(1.0, 0.80, 0.50); } } }
        float cuff = smoothstep(0.285, 0.290, up); c = mix(c, uTeam[2] * 0.8, cuff * 0.85); h += 0.001 * cuff;
      }
      float sole = smoothstep(-0.052, -0.056, up); c = mix(c, vec3(0.022, 0.017, 0.013), sole); s.rough = mix(s.rough, 0.85, sole); seam(up + 0.050, front * 0.05, px, h);
      s.alb = c;
    }
  } else if (vMat == ${MAT.sash} || vMat == ${MAT.tail}) {
    vec2 w = vMat == ${MAT.sash} ? vec2(atan(P.x, -P.z) * 0.14, P.y) : vec2(P.y * 0.8, P.x * 0.045); float a = w.y; vec3 c = uSide < 0.5 ? uTeam[2] : uTeam[1], b = uSide < 0.5 ? uTeam[1] : uTeam[2];
    float t = vMat == ${MAT.sash} ? fract((a - 0.17) * 32.6) : 0.5 + P.x * 0.5, e = min(t, 1.0 - t), pw = vMat == ${MAT.sash} ? px * 32.6 : px / 0.09; c = mix(c, b, line(e - 0.16, 0.035, pw) + line(e - 0.28, 0.012, pw));
    if (vMat == ${MAT.tail}) {
      // a row of little diamonds and a fringe at the ends
      vec2 k = vec2(fract(P.y * 11.0) - 0.5, P.x * 0.5); c = mix(c, b, smoothstep(0.02, -0.02, abs(k.x) * 0.5 + abs(k.y) - 0.13) * smoothstep(0.55, 0.62, P.y)); float fr = smoothstep(0.93, 0.95, P.y); cover = 1.0 - fr * step(0.42, abs(fract(P.x * 7.0) - 0.5) * 1.6) * smoothstep(0.01, 0.004, px / 0.09 * 0.1); s.thin = 0.35; s.ao = 1.0;
    }
    s.wool = 0.75; s.rough = 0.85; h += 0.0002 * sin(w.x * 2300.0) * sin(w.y * 2300.0) * fine;
    if (vMat == 15) { float f = P.x * 3.4 + 1.5 * sin(P.y * 6.0 + P.z * 2.0) + P.y * 2.0; h += 0.0062 * sin(f) + 0.0034 * sin(f * 2.3 + 1.0 + 2.0 * P.y); s.ao = 0.80 + 0.20 * sin(f); } s.alb = c * (0.82 + 0.34 * grain);
  } else if (vMat == ${MAT.glove}) {
    bool cuff = P.z > 1.9; vec3 c = mix(vec3(0.115, 0.055, 0.024), vec3(0.205, 0.108, 0.048), cuff ? grain : nz(P.xy * 4.0 + P.z * 3.0)); s.rough = 0.55; h += 0.0008 * texture(uNoise, (cuff ? P.xy * vec2(3.0, 9.0) : P.xy * 14.0 + P.z * 11.0)).b;
    if (cuff) { float e = P.y; c = mix(c, uTeam[0], line(e - 0.050, 0.013, px)); c = mix(c, uTeam[1], line(e - 0.050, 0.0032, px)); seam(e - 0.068, P.x * 0.3, px, h); seam(e - 0.031, P.x * 0.3, px, h); c = mix(c, vec3(0.05, 0.024, 0.012), smoothstep(0.090, 0.094, e)); h += 0.0015 * smoothstep(0.088, 0.093, e); }
    else c *= 0.82 + 0.3 * smoothstep(0.3, 0.8, s.ao);
    s.alb = c;
  } else if (vMat == ${MAT.leather}) {
    float a = nz(P.xz * 5.0 + P.y * 3.0); s.alb = mix(vec3(0.075, 0.032, 0.014), vec3(0.190, 0.088, 0.036), a); s.rough = 0.46 + 0.2 * a; h += 0.0006 * texture(uNoise, P.xz * 13.0 + P.y * 8.0).b;
  } else if (vMat == ${MAT.wood}) {
    float a = P.x * 6.2832, l = P.y; float f = nz(vec2(P.x * 1.0, l * 0.31)) * 0.6 + nz(vec2(P.x * 3.0, l * 0.62 + 0.3)) * 0.4, knot = smoothstep(0.66, 0.80, nz(vec2(P.x * 2.0 + 0.4, l * 0.17)));
    s.alb = mix(vec3(0.080, 0.036, 0.015), vec3(0.330, 0.180, 0.078), smoothstep(0.22, 0.78, f)) * (1.0 - 0.6 * knot); s.rough = 0.36 + 0.25 * f; s.f0 = 0.05; h += 0.0009 * f - 0.0008 * knot; if (l > 1.0) s.alb = mix(s.alb, vec3(0.40, 0.255, 0.12) * (0.7 + 0.5 * f), 0.55);
    if (abs(l - 1.82) < 0.02) s.alb = uTeam[2];
  } else if (vMat == ${MAT.reed}) {
    float f = nz(vec2(P.x * 1.5, P.y * 0.7 + P.x)), kn = smoothstep(0.03, 0.0, abs(fract(P.y * 5.3 + P.x) - 0.5)); s.alb = mix(vec3(0.24, 0.155, 0.060), vec3(0.56, 0.43, 0.20), f) * (1.0 - 0.35 * kn) * mix(0.55, 1.0, smoothstep(0.0, 0.5, s.ao)); s.rough = 0.62; s.thin = 0.10;
    if (vBind.z > 0.5 && P.z > 0.02) { float a = atan(vBind.x, vBind.y) * 26.0; h += 0.0022 * sin(a + 3.0 * nz(vec2(a * 0.02, vBind.z * 0.3))); s.alb *= 0.62 + 0.38 * sin(a * 1.7 + 2.0); }
  } else if (vMat == ${MAT.rope}) { float a = sin(P.y * 420.0 + P.x * 6.2832); s.alb = mix(uTeam[2] * 0.55, uTeam[2] * 1.05, 0.5 + 0.5 * a); h += 0.0009 * a * fine; s.wool = 0.5; }
  else if (vMat == ${MAT.metal}) { s.alb = vec3(0.02); s.tint = vec3(1.0, 0.80, 0.50); s.f0 = 0.62; s.rough = 0.26 + 0.25 * grain; }
  else if (vMat == ${MAT.net}) {
    vec2 k = abs(fract(vec2(P.x + P.y, P.x - P.y) * 17.0) - 0.5); float w = 0.075, e = px * 17.0, t = max(smoothstep(0.5 - w - e, 0.5 - w + e, k.x), smoothstep(0.5 - w - e, 0.5 - w + e, k.y)); cover = mix(t, 0.30, smoothstep(0.25, 0.7, e)); s.alb = mix(uTeam[1], uTeam[2], 0.25) * 0.8; s.wool = 0.5; s.thin = 0.3;
  } else if (vMat == ${MAT.lens}) { cover = 0.56; s.alb = vec3(0.16, 0.065, 0.010); s.rough = 0.08; s.f0 = 0.10; s.tint = vec3(1.0, 0.72, 0.35); }
  else if (vMat == ${MAT.felt}) {
    if (vBind.z > 1.2) { cover = smoothstep(0.98, 0.55, abs(P.x) + 0.45 * nz(vec2(P.x * 0.9 + P.z, P.y * 0.6 + P.z * 3.0))); s.alb = mix(vec3(0.21, 0.145, 0.085), vec3(0.46, 0.36, 0.235), P.y * 0.6 + P.z * 0.4); s.wool = 0.7; s.thin = 0.3; }    // plumes of the reed
    else { s.alb = mix(uTeam[2], vec3(0.030), 0.35) * (0.7 + 0.6 * grain); s.wool = 0.8; s.rough = 0.9; h += 0.0008 * texture(uNoise, P.xy * 17.0).b; float wv = line(P.y - 0.046 - 0.006 * sin(P.x * 150.0), 0.0032, px) + line(P.y - 0.062 - 0.006 * sin(P.x * 150.0 + 2.0), 0.0018, px); if (P.z > 0.012) s.alb = mix(s.alb, uTeam[1], min(wv, 1.0) * uSide); }
  } else if (vMat == ${MAT.weave}) {
    float f = nz(vec2(P.x * 9.0, P.y * 1.3 + P.z)), e = abs(P.x) / 0.030, sp = line(fract((P.x / 0.030 + 1.0) * 1.5) - 0.5, 0.46, px * 50.0); s.alb = mix(vec3(0.20, 0.105, 0.040), vec3(0.50, 0.31, 0.135), f) * (0.72 + 0.28 * sp) * (1.0 - 0.35 * smoothstep(0.8, 1.0, e)); s.rough = 0.42; h += 0.0012 * sp + 0.0006 * f; s.ao = 0.85;
    glow = vec3(1.0, 0.50, 0.13) * uGlow * 0.10 * smoothstep(0.6, 1.0, e);
  } else if (vMat == ${MAT.core}) { float f = nz(P.xy * 0.35 + uTime * 0.05) * nz(P.zy * 0.5 - uTime * 0.07); s.alb = vec3(0.10, 0.05, 0.02); s.rough = 1.0; glow = mix(vec3(1.0, 0.36, 0.06), vec3(1.0, 0.72, 0.34), f * 2.2) * uGlow * (0.6 + 2.0 * f); }
  if (h != 0.0 && dist < 14.0) s.n = normalize(mix(bumped(n, vRel, h), n, smoothstep(7.0, 14.0, dist)));
  // seen almost edge-on
  s.n = normalize(s.n - V * min(dot(s.n, V) - 0.03, 0.0));
#ifdef CUT
  if (cover < 0.02) discard;
#else
  if (cover < 0.5) discard;
#endif
  vec3 c = shine(s, V, vRel) + glow;
  fragColor = vec4(applyAir(c, vRel, uCamAlt + vRel.y), cover > 0.999 ? 2.0 : cover);
}`;

export const HEAD_VS = /* glsl */ `
in vec4 aPos, aNor, aUv, aMorph0, aMorph1, aMorph2, aMorph3;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec4 uFace;     // blink, shout, joy, effort
#ifdef CASTER
uniform mat4 uShadowVP;
#else
out vec3 vRel, vN, vUv; out float vShade; flat out int vPart;
#endif
void main() {
  vec3 p = aPos.xyz * 1e-4 + (aMorph0.xyz * uFace.x + aMorph1.xyz * uFace.y + aMorph2.xyz * uFace.z + aMorph3.xyz * uFace.w) * 1e-5;
  skin(); vec4 q = modelMatrix * vec4(move(p), 1.0);
#ifdef CASTER
  gl_Position = uShadowVP * vec4(q.xyz, 1.0);
#else
  vRel = q.xyz; vN = mat3(modelMatrix) * turn(skR, aNor.xyz); vUv = aUv.xyz / 16384.0; vShade = aNor.w; vPart = int(aPos.w + 0.5);
  gl_Position = projectionMatrix * viewMatrix * q;
#endif
}`;

export const HEAD_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN, vUv; in float vShade; flat in int vPart;
uniform sampler2D uSkin; uniform vec3 uIris, uHairColour; uniform float uSweat, uTime; uniform vec4 uFace;
float nz(vec2 p) { return texture(uNoise, p).g; }
void main() {
  vec3 V = normalize(-vRel), n = normalize(vN); float dist = length(vRel), cover = 1.0; if (dot(n, V) < 0.0 && !gl_FrontFacing) n = -n;
  Surface s = Surface(vec3(0.5), n, vec3(1.0), 0.5, 0.028, 0.0, 0.0, vShade); vec3 extra = vec3(0.0);
  if (vPart == 0) {
    vec3 t = texture(uSkin, vec2(vUv.x, 1.0 - vUv.y)).rgb; s.alb = pow(t, vec3(2.2)) * 0.92; float l = dot(t, vec3(0.3, 0.5, 0.2));
    // pores and wrinkles from the picture, finer ones from noise
    if (dist < 7.0) { float h = l * 0.0016 + (texture(uNoise, vUv.xy * 7.0).b + texture(uNoise, vUv.xy * 13.0 + 0.3).b * 0.6) * 0.00016; s.n = normalize(mix(bumped(n, vRel, h), n, smoothstep(3.0, 7.0, dist))); }
    s.rough = 0.50 - 0.12 * uSweat + 0.10 * nz(vUv.xy * 6.0); bool mouth = vUv.y < 0.13 && vUv.x < 0.25; if (mouth) { s.alb = vec3(0.16, 0.035, 0.030); s.ao *= 0.35; s.rough = 0.25; }
    s.wool = 0.28;                                                                      // light bleeds round the cheek
    gAir = uAirHere; float raw = dot(n, uKey.xyz), rim = smoothstep(-0.35, 0.05, raw) * (1.0 - smoothstep(0.05, 0.5, raw)); vec3 E = uKey.w < 0.0 ? sunAt(uCamAlt) * step(0.0, uSunDir.y) : LAMPLIGHT * uArena.w * 0.08;
    extra = s.alb * vec3(0.42, 0.085, 0.035) * rim * E * 0.30 / PI * vShade * cloudShadow(vRel) * objectShadow(vRel + uSunDir * 2.6, vec3(0.0));
  } else if (vPart == 1) {
    vec3 d = normalize(vUv); float a = degrees(acos(clamp(-d.z, -1.0, 1.0))), w = fwidth(a) + 0.3, ph = atan(d.y, d.x), iris = smoothstep(29.0 + w, 29.0 - w, a), pupil = smoothstep(11.5 + w, 11.5 - w, a);
    float fib = nz(vec2(ph * 0.55, a * 0.004)) * 0.7 + nz(vec2(ph * 1.6, a * 0.012)) * 0.5; vec3 ir = pow(uIris, vec3(1.35)) * (0.45 + 1.1 * fib) * mix(1.25, 0.55, smoothstep(13.0, 27.0, a)); ir = mix(ir, ir * vec3(1.5, 1.1, 0.7), smoothstep(18.0, 13.0, a));
    float vein = smoothstep(0.60, 0.75, nz(vec2(ph * 0.8, a * 0.02))) * smoothstep(38.0, 70.0, a); vec3 white = mix(vec3(0.56, 0.52, 0.49), vec3(0.45, 0.17, 0.13), 0.35 * vein + 0.5 * smoothstep(52.0, 85.0, a));
    s.alb = mix(white, ir, iris); s.alb *= 1.0 - 0.75 * iris * smoothstep(24.5, 29.0, a); s.alb = mix(s.alb, vec3(0.004), pupil); s.rough = 0.045; s.f0 = 0.035; s.wool = 0.2;
    // under the lids it is dark
    s.ao = mix(1.0, 0.34, smoothstep(0.10, 0.42, d.y)) * mix(1.0, 0.55, smoothstep(0.35, 0.75, abs(d.x))) * (1.0 - 0.6 * uFace.w * smoothstep(0.0, 0.3, d.y));
  } else if (vPart == 2) { s.alb = vUv * vUv * vec3(0.80, 0.76, 0.70); s.rough = 0.22; s.f0 = 0.05; s.ao *= mix(0.18, 0.8, clamp(uFace.y + uFace.z, 0.0, 1.0)); }
  else { cover = texture(uSkin, vec2(vUv.x, 1.0 - vUv.y)).r; cover = clamp((cover - 0.35) / max(fwidth(cover), 0.06) + 0.5, 0.0, 1.0); s.alb = uHairColour * 0.35 + 0.002; s.rough = 0.6; s.ao = 0.8; if (cover < 0.05 || dist > 9.0) discard; }
#ifndef CUT
  if (cover < 0.5) discard;
#endif
  fragColor = vec4(applyAir(shine(s, V, vRel) + extra, vRel, uCamAlt + vRel.y), cover > 0.999 ? 2.0 : cover);
}`;

export const HAIR_VS = /* glsl */ `
in vec4 aPos, aNor, aUv, aWay;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec4 uGust;
#ifdef CASTER
uniform mat4 uShadowVP;
#else
out vec3 vRel, vN, vUv, vWay; out float vShade;
#endif
void main() {
  vec3 p = aPos.xyz * 1e-4; skin(); float free = 0.0; for (int i = 0; i < 4; i++) if (aBone[i] > 23.5) free += aWeight[i];
  p += aNor.xyz * uGust.y * (0.0012 + 0.006 * free) * sin(uGust.x * 1.3 + p.z * 40.0 + aUv.x * 0.003);
  vec4 q = modelMatrix * vec4(move(p), 1.0);
#ifdef CASTER
  gl_Position = uShadowVP * vec4(q.xyz, 1.0);
#else
  vRel = q.xyz; vN = mat3(modelMatrix) * turn(skR, aNor.xyz); vWay = mat3(modelMatrix) * turn(skR, aWay.xyz); vUv = vec3(aUv.xy / 16384.0, aUv.z * 1e-4); vShade = aNor.w;
  gl_Position = projectionMatrix * viewMatrix * q;
#endif
}`;

/** Hair: two shifted highlights along the strands after Kajiya-Kay and Marschner, light shining through at the rim. */
export const HAIR_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN, vUv, vWay; in float vShade; uniform sampler2D uHair; uniform vec3 uHairColour;
void main() {
  vec4 t = texture(uHair, vec2(vUv.x, 1.0 - vUv.y)); float al = t.a; if (vUv.z < 0.06) al *= smoothstep(-0.015, 0.035, vUv.z + (texture(uNoise, vec2(vUv.x * 3.1, 0.37)).g - 0.5) * 0.09);
  al = clamp((al - 0.40) / max(fwidth(al), 0.05) + 0.5, 0.0, 1.0);
#ifdef CUT
  if (al < 0.04) discard;
#else
  if (al < 0.5) discard;
#endif
  vec3 V = normalize(-vRel), n = normalize(vN); if (dot(n, V) < 0.0) n = -n; float dist = length(vRel);
  float l = t.r; vec3 col = uHairColour * mix(0.40, 1.80, l), T = normalize(vWay + 1e-5); T = normalize(T - n * dot(T, n) + n * (l - 0.5) * 0.30);
  gAir = uAirHere; float alt = uCamAlt + vRel.y; vec3 p = toArena(vRel), c = vec3(0.0), sun = sunAt(alt); float own = figureShadow(vRel, n), up = max(uSunDir.y, 0.0), open = smoothstep(-6.0, 34.0, p.y) * 0.45 + 0.55;
  vec3 flood = vec3(0.0);
  for (int i = -1; i < 4; i++) {
    vec3 L, E;
    if (i < 0) { if (up <= 0.0) continue; L = uSunDir; E = sun * terrainShadow(vRel, alt) * cloudShadow(vRel) * objectShadow(vRel + uSunDir * 2.6, vec3(0.0)) * (uKey.w < 0.0 ? own : 1.0); }
    else { if (uArena.w <= 0.0) break; vec4 b = bank(i, p); L = outOfArena(b.xyz); E = LAMPLIGHT * b.w * (float(i) == uKey.w ? own : 0.7); flood += E * max(L.y, 0.0); }
    vec3 H = normalize(L + V); float tl = dot(T, L), th = dot(T, H), sl = sqrt(max(0.0, 1.0 - tl * tl)), sh = sqrt(max(0.0, 1.0 - th * th)), wrap_ = clamp((dot(n, L) + 0.4) / 1.4, 0.0, 1.0);
    float th2 = dot(normalize(T + n * 0.16), H), sh2 = sqrt(max(0.0, 1.0 - th2 * th2)), back = pow(clamp(dot(-V, L), 0.0, 1.0), 6.0);
    c += E * mix(0.4, 1.0, vShade) * (col / PI * sl * wrap_ + (vec3(0.034) * l * pow(sh, 110.0) + col * 0.40 * pow(sh2, 22.0)) * wrap_ + col * 0.9 * back * (1.0 - wrap_ * 0.5));
  }
  vec3 dome = skyIrradiance(vec3(0.0, 1.0, 0.0)), grass = vec3(0.030, 0.052, 0.016) * (sun * gAir.x * up * 0.8 + dome + flood);
  c += col / PI * (skyIrradiance(n) * open + grass * (0.5 - 0.5 * n.y) + LAMPLIGHT * uArena.w * 0.02) * vShade * (0.6 + 0.8 * l); c += skyRadiance(normalize(vec3(n.x, max(n.y, 0.05), n.z))) * 0.018 * open * vShade * (0.4 + l);
  fragColor = vec4(applyAir(c, vRel, alt), al > 0.999 ? 2.0 : al);
}`;

export const CASTER_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; void main() { fragColor = vec4(1.0); }`;
