/** Shaders of the spectators: a small skeleton posed from what is going on, clothes painted on the resting body. */
import { PART, TONE } from './stands.ts';

export const CROWD_LIGHT = /* glsl */ `
uniform vec4 uAirHere;
vec3 daylightOn(vec3 rel, vec3 n, float shade, float ao) {
  gAir = uAirHere; float alt = uCamAlt + rel.y; vec3 c = skyIrradiance(n) * 0.72 * ao;
  if (uSunDir.y > 0.0) c += sunAt(alt) * shade * max(dot(n, uSunDir), 0.0) + sunAt(alt) * gAir.x * max(uSunDir.y, 0.0) * 0.035 * ao;
  return c + floodlight(rel, n) * mix(0.55, 1.0, ao);
}
float shadeAt(vec3 rel) { return uSunDir.y > 0.0 ? terrainShadow(rel, uCamAlt + rel.y) * cloudShadow(rel) * objectShadow(rel, vec3(0.0)) : 0.0; }
`;

const MOOD = /* glsl */ `
in uint iWho;
uniform sampler2D uPlaces; uniform mediump sampler2DArray uWear;
vec4 iPlace, iShirt, iHair, iMore, iLook;
void who() { ivec2 at = ivec2(iWho & 255u, iWho >> 8u); iPlace = texelFetch(uPlaces, at, 0); iShirt = texelFetch(uWear, ivec3(at, 0), 0); iHair = texelFetch(uWear, ivec3(at, 1), 0); iMore = texelFetch(uWear, ivec3(at, 2), 0); iLook = texelFetch(uWear, ivec3(at, 3), 0) * 255.0; }
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform vec4 uMood;       // seconds, tension 0..1, joy of the two sides 0..1
uniform vec4 uGaze;       // the ball in the frame of the pitch, wave that runs round the stands (angle, below -9: none)
float hash(float n) { return fract(sin(n) * 43758.5453); }
/** What a spectator is doing: hips, axes of the trunk, target and pole of each hand, size. */
struct Doing { float up, hop, sorrow, lean, size, yaw, nod, twist; vec3 hip, U, X, Z; vec3 hand[2], pole[2]; };
Doing doing() {
  Doing o; float id = iShirt.w * 255.0 + iPlace.x * 7.3 + iPlace.z * 3.1, r1 = hash(id), r2 = hash(id + 1.7), r3 = hash(id + 5.1), r4 = hash(id + 9.3), t = uMood.x, side = iMore.y;
  float joy = side > 0.9 ? uMood.w : side < 0.1 ? uMood.z : 0.35 * max(uMood.z, uMood.w); o.sorrow = side > 0.9 ? uMood.z : side < 0.1 ? uMood.w : 0.0;
  // who stands: a few always, most when it gets tense, all who are glad; and the wave
  float ang = atan(iPlace.x, -iPlace.z), wave = uGaze.w > -9.0 ? smoothstep(0.42, 0.0, abs(mod(ang - uGaze.w + 3.14159, 6.28318) - 3.14159)) : 0.0;
  float slow = 0.5 + 0.5 * sin(t * 0.13 + r1 * 40.0); o.up = smoothstep(0.0, 0.35, uMood.y * 1.15 - 0.35 - r2 * 0.75 + 0.12 * slow) * (1.0 - 0.8 * o.sorrow); o.up = max(max(max(o.up, smoothstep(r3 * 0.4, r3 * 0.4 + 0.25, joy)), wave), step(0.965, r3));
  float glad = max(joy, wave); o.hop = glad * step(0.35, r1) * abs(sin(t * (6.2 + 1.6 * r2) + r3 * 6.28)) * 0.22;
  float raise = max(glad * step(0.12, r2), smoothstep(0.75, 1.0, uMood.y) * step(0.72, r2)), clap = (1.0 - raise) * step(0.55, r3) * smoothstep(0.25, 0.6, uMood.y + 0.3 * sin(t * 0.21 + r2 * 9.0)), busy = max(max(raise, clap), o.sorrow * step(0.5, r1));
  o.size = mix(0.70, 1.07, iMore.x); float calm = (1.0 - busy) * (1.0 - o.up), bowed = calm * step(0.58, r4) * step(r4, 0.78);    // elbows on the knees
  o.lean = mix(-0.02 + 0.10 * r1, 0.02, o.up) + 0.10 * o.sorrow + 0.05 * sin(t * 1.1 + r2 * 30.0) * uMood.y + 0.50 * bowed;
  float sway = 0.06 * sin(t * (0.7 + r1) + r3 * 20.0) * (0.35 + uMood.y); o.hip = vec3(0.0, mix(0.545, 0.945, o.up) + o.hop, mix(0.045, -0.06, o.up));
  o.U = normalize(vec3(sway, 1.0, -o.lean)); o.X = normalize(cross(o.U, vec3(0.0, 0.0, 1.0))); o.Z = cross(o.X, o.U);
  // eyes on the ball
  float c = cos(iPlace.w), s = sin(iPlace.w); vec3 g = uGaze.xyz - (iPlace.xyz + vec3(0.0, 1.2, 0.0)), l = vec3(g.x * c + g.z * s, g.y, -g.x * s + g.z * c); float chat = step(0.8, r2) * step(0.6, sin(t * 0.17 + r1 * 50.0)) * (1.0 - uMood.y);
  o.yaw = mix(clamp(atan(l.x, -l.z), -1.15, 1.15) * (0.85 + 0.15 * r1), r3 > 0.5 ? 1.0 : -1.0, chat) + 0.10 * sin(t * 0.6 + r2 * 50.0); o.nod = clamp(atan(l.y, length(l.xz)), -0.5, 0.7) * (1.0 - chat) - 0.5 * o.sorrow; o.twist = 0.9 * calm;
  vec3 chest = o.hip + o.U * 0.30;
  for (int k = 0; k < 2; k++) {
    float sd = k == 0 ? 1.0 : -1.0; vec3 a = o.hip + o.U * 0.447 + o.X * sd * 0.185, rest, pole = vec3(sd * 0.55, -0.35, 0.8);
    if (o.up > 0.5) { rest = o.hip + vec3(sd * 0.25, -0.05, -0.06); if (r4 > 0.7) { rest = chest - o.X * sd * 0.015 - o.Z * (k == 0 ? 0.245 : 0.195) + o.U * (k == 0 ? 0.03 : -0.02); pole = vec3(sd * 1.0, -0.8, 0.0); } }
    else if (r4 < 0.34) rest = o.hip + vec3(sd * 0.14, 0.095, -0.34 - 0.08 * r2);                                                                  // on the thighs
    else if (r4 < 0.58) { rest = chest - o.X * sd * 0.015 - o.Z * (k == 0 ? 0.235 : 0.185) + o.U * (k == 0 ? 0.0 : -0.05); pole = vec3(sd * 1.0, -0.9, 0.1); }   // arms folded
    else if (r4 < 0.78) { rest = o.hip + vec3(sd * 0.035, 0.14, -0.62); pole = vec3(sd * 0.9, -1.0, 0.2); }
    else if (r4 < 0.90) { rest = k == 0 ? o.hip + o.U * 0.585 - o.Z * 0.115 + o.X * 0.035 : chest + o.X * 0.10 - o.Z * 0.20 - o.U * 0.10; pole = vec3(sd * 0.5, -1.0, -0.1); }   // hand at the chin
    else rest = k == 0 ? o.hip + vec3(0.13, 0.30, -0.36) : o.hip + vec3(-0.13, 0.10, -0.32);                                                         // holds something
    vec3 high = a + vec3(sd * (0.10 + 0.16 * r1 + 0.10 * sin(t * 5.0 + r2 * 9.0)), 0.47, -0.10 + 0.10 * sin(t * 4.1 + r3 * 7.0)), beat = o.hip + vec3(sd * (0.025 + 0.10 * abs(sin(t * (7.0 + 2.0 * r1) + r2 * 6.0))), 0.42, -0.32), grief = o.hip + o.U * 0.76 + vec3(sd * 0.085, 0.0, -0.05);
    o.hand[k] = mix(mix(mix(rest, beat, clap), high, raise), grief, o.sorrow * step(0.5, r1)); o.pole[k] = mix(pole, vec3(sd * 0.8, -0.4, 0.3), max(raise, max(clap, o.sorrow)));
  }
  return o;
}
/** Both bones of a limb from a to c, the joint towards h. Returns the end that can be reached. */
vec3 bend(vec3 a, vec3 c, float l1, float l2, vec3 h, out vec3 e) { vec3 d = c - a; float l = clamp(length(d), 0.05, (l1 + l2) * 0.999); d = normalize(d); float x = (l1 * l1 - l2 * l2 + l * l) / (2.0 * l); h = normalize(h - d * dot(h, d)); e = a + d * x + h * sqrt(max(l1 * l1 - x * x, 0.0)); return a + d * l; }
mat3 turned(float yaw, float pitch) { float cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch); return mat3(cy, 0.0, sy, 0.0, 1.0, 0.0, -sy, 0.0, cy) * mat3(1.0, 0.0, 0.0, 0.0, cp, sp, 0.0, -sp, cp); }
/** From the frame of the seat into the frame of the pitch. */
vec3 seated(vec3 v) { float c = cos(iPlace.w), s = sin(iPlace.w); return vec3(v.x * c - v.z * s, v.y, v.x * s + v.z * c); }
vec3 skinTint(float dark) { return mix(vec3(1.05), vec3(0.24, 0.17, 0.14), dark); }
`;

/** People near enough to have a face. */
export const NEAR_VS = /* glsl */ `
in vec3 aMan, aWoman; in vec4 aNor, aBone; in vec2 aUv;
uniform vec3 uJoint[15]; uniform vec2 uUnit;       // size of a step of the coordinates; height of the soles
out vec3 vRel, vN, vRest; out vec2 vUv, vLight; flat out vec4 vShirt, vHair, vMore, vLook; flat out float vHat;
${MOOD}
mat3 axes(vec3 T, vec3 N) { T = normalize(T); N = normalize(N - T * dot(N, T)); return mat3(N, T, cross(N, T)); }
/** How a bone has turned from the pose of the model, and where its joint is now. */
void bone(int b, Doing o, vec3 x, out mat3 R, out vec3 at) {
  mat3 body = mat3(o.X, o.U, o.Z);
  if (b == 0) { vec3 u = normalize(mix(vec3(0.0, 1.0, 0.0), o.U, 0.45)); vec3 q = normalize(cross(u, vec3(0.0, 0.0, 1.0))); R = mat3(q, u, cross(q, u)); at = o.hip; return; }
  if (b == 1) { R = body; at = o.hip + body * (uJoint[1] - uJoint[0]); return; }
  if (b == 2) { R = turned(o.yaw, o.nod); at = o.hip + body * (uJoint[2] - uJoint[0]); return; }
  bool left = (b & 1) == 0; int k = left ? 1 : 0; float sd = left ? -1.0 : 1.0;
  if (b < 7) {
    vec3 a0 = uJoint[3 + k], e0 = uJoint[5 + k], c0 = uJoint[13 + k], a = o.hip + body * (a0 - uJoint[0]), e, c = bend(a, o.hand[k], length(e0 - a0), length(c0 - e0), o.pole[k], e);
    vec3 N0 = cross(c0 - a0, vec3(sd * 0.35, -0.2, 1.0)), N = cross(c - a, normalize(o.pole[k]));
    if (b < 5) { R = axes(e - a, N) * transpose(axes(e0 - a0, N0)); at = a; }
    else { float s = clamp(dot(x - e0, c0 - e0) / dot(c0 - e0, c0 - e0), 0.0, 1.0), w = o.twist * s * sd, cw = cos(w), sw = sin(w); R = axes(c - e, N) * mat3(cw, 0.0, -sw, 0.0, 1.0, 0.0, sw, 0.0, cw) * transpose(axes(c0 - e0, N0)); at = e; }
    return;
  }
  vec3 a0 = uJoint[7 + k], e0 = uJoint[9 + k], c0 = uJoint[11 + k], a = o.hip + (a0 - uJoint[0]) * vec3(1.0, 1.0, 1.0), e, pole = vec3(sd * 0.22, 0.30, -1.0);
  float r = hash(iShirt.w * 99.0 + float(k)), wide = mix(0.11 + 0.05 * r, 0.10, o.up); vec3 foot = vec3(sd * wide, c0.y - uUnit.y + o.hop, mix(-0.40 + 0.14 * r, -0.05, o.up)), c = bend(a, foot, length(e0 - a0), length(c0 - e0), pole, e);
  vec3 N0 = cross(c0 - a0, vec3(0.0, 0.0, -1.0)), N = cross(c - a, normalize(pole));
  if (b < 9) { R = axes(e - a, N) * transpose(axes(e0 - a0, N0)); at = a; }
  else if (b < 11) { R = axes(c - e, N) * transpose(axes(c0 - e0, N0)); at = e; }
  else { R = turned(sd * 0.16, 0.0); at = c; }
}
void main() {
  who(); vHat = aNor.w * 127.0; Doing o = doing(); vec3 x = aMan * uUnit.x * 32767.0 + iLook.x * aWoman * uUnit.x * 32767.0, m = aNor.xyz; mat3 R, S; vec3 a, b; int i = int(aBone.x), j = int(aBone.y); float w = aBone.z / 255.0;
  bone(i, o, x, R, a); vec3 p = a + R * (x - uJoint[i]), n = R * m;
  if (w < 0.99) { bone(j, o, x, S, b); p = mix(b + S * (x - uJoint[j]), p, w); n = mix(S * m, n, w); }
  float high = p.y; p = seated(p * o.size) + iPlace.xyz; vec4 q = modelMatrix * vec4(p, 1.0);
  vRel = q.xyz; vN = mat3(modelMatrix) * seated(n); vRest = x; vUv = aUv * 32767.0 / 8192.0; vShirt = iShirt; vHair = iHair; vMore = iMore; vLook = iLook;
  vLight = vec2(shadeAt((modelMatrix * vec4(iPlace.xyz + vec3(0.0, 1.35, 0.0), 1.0)).xyz), mix(0.30, 1.0, smoothstep(0.10, 1.05, high))); gl_Position = projectionMatrix * viewMatrix * q;
}`;

export const NEAR_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN, vRest; in vec2 vUv, vLight; flat in vec4 vShirt, vHair, vMore, vLook; flat in float vHat;
uniform sampler2D uNoise, uFaces; uniform vec3 uJoint[15], uSides[6]; uniform float uWarm;
float hash(float n) { return fract(sin(n) * 43758.5453); }
float edge(float a, float b) { float w = fwidth(b) + 1e-5; return smoothstep(a - w, a + w, b); }
float line(float d, float w) { return 1.0 - edge(w, abs(d)); }
void main() {
  vec3 x = vRest, n = normalize(vN), c; vec3 V = normalize(-vRel); if (dot(n, V) < 0.0 && vHat > 0.5) n = -n; float ao = vLight.y, soft = 0.0, id = vShirt.w * 37.0, r1 = hash(id), r2 = hash(id + 3.3);
  vec3 dye = vShirt.rgb * vShirt.rgb, tint = mix(vec3(1.06, 1.03, 1.0), vec3(0.24, 0.165, 0.13), vHair.w), hair = vHair.rgb * vHair.rgb, second = r2 < 0.4 ? vec3(0.55) : r2 < 0.7 ? dye * 0.35 : vec3(0.02, 0.025, 0.04); bool fan = vMore.y < 0.1 || vMore.y > 0.9; vec3 team = uSides[(vMore.y > 0.9 ? 3 : 0) + 2];
  float grain = texture(uNoise, x.xy * 5.0 + x.z * 3.0).g, knit = 1.0 - 0.10 * smoothstep(9.0, 4.0, length(vRel)) * step(0.5, fract(x.y * 130.0));
  if (vHat > 0.5) {
    if (vHat < 3.5) { float a = atan(x.x, x.z + 0.05); c = hair * (0.62 + 0.75 * texture(uNoise, vec2(a * 1.6, x.y * 0.8)).g + 0.25 * pow(max(n.y, 0.0), 2.0)); ao *= mix(0.55, 1.0, smoothstep(uJoint[2].y - 0.10, uJoint[2].y + 0.16, x.y)); }
    else if (vHat < 4.5) { c = hair * (0.86 + 0.28 * grain) * (r1 < 0.4 ? 1.0 - 0.35 * edge(0.86, fract(x.y * 22.0 + x.x * 9.0)) : 1.0); soft = 0.3; }
    else if (vHat < 5.5) c = hair * (1.0 - 0.3 * line(fract(atan(x.x, x.z + 0.03) * 0.955) - 0.5, 0.02));
    else { float b = fract(x.y * 14.0); c = fan ? mix(uSides[(vMore.y > 0.9 ? 3 : 0)], team, edge(0.5, b)) : hair; c *= 0.8 + 0.4 * abs(sin(atan(x.x, x.z + 0.03) * 26.0)); }
  } else {
    float neck = 0.632 - 0.020 * r1 * r1 + 0.36 * clamp(x.z, -0.10, 0.06); vec3 a0 = uJoint[3]; vec3 q = vec3(abs(x.x), x.yz), d = uJoint[13] - a0; float s = q.x > 0.16 && q.y < 0.62 && q.y > 0.1 ? dot(q - a0, d) / dot(d, d) : -1.0;    // along the arm
    bool bare = r2 < uWarm; float cuff = bare ? 0.36 + 0.05 * r1 : 0.97;
    vec3 face = texture(uFaces, (vec2(mod(vLook.z, 4.0), floor(vLook.z / 4.0)) + clamp(vec2(vUv.x, 1.0 - vUv.y), 0.02, 0.98)) / vec2(4.0, 3.0)).rgb, skin = vec3(0.47, 0.27, 0.185) * tint;
    if (x.y > neck && q.x < 0.13) {
      c = face * tint; float side = vUv.x * 2.0 - 1.0, scalp = edge(0.0, vUv.y - 0.815 + 0.15 * side * side); if (abs(side) > 0.98) scalp = edge(0.62, vUv.y); c = mix(c, hair * 0.8 + 0.015, scalp * 0.85); ao *= mix(0.62, 1.0, smoothstep(neck, neck + 0.09, x.y));
      if (vMore.z > 0.5) { float k = line(x.y - neck - 0.012, 0.036); c = mix(c, team, k); }
    } else if (s > cuff && s > 0.0) c = skin;
    else if (x.y < 0.045 + 0.02 * r1 && q.x < 0.33) {
      c = mix(vec3(0.018, 0.022, 0.036), vec3(0.10, 0.11, 0.15), vMore.w * vMore.w) * (0.8 + 0.4 * grain); if (vMore.w > 0.86) c = vec3(0.30, 0.24, 0.16) * (0.85 + 0.3 * grain);
      if (x.y < uJoint[11].y - 0.005) c = r1 < 0.5 ? vec3(0.03) : r1 < 0.8 ? vec3(0.50) : vec3(0.10, 0.05, 0.03);
    } else {
      float k = vLook.w, mid = x.z < 0.02 ? abs(x.x) : 1.0, down = s > 0.0 ? s * 0.5 : 0.56 - x.y; c = dye;
      if (k < 0.5) c *= 1.0 - 0.25 * line(x.y - neck + 0.012, 0.010);
      else if (k < 1.5) c = mix(dye, second, edge(0.5, fract(down * 11.0 + 0.2)) * 0.9);
      else if (k < 2.5) { c = mix(dye, dye * 0.5 + 0.02, edge(0.44, x.y)); c = mix(c, vec3(0.35), line(mid, 0.005)); c = mix(c, second, line(s - 0.5, 0.012) + line(s - 0.55, 0.012)); }
      else if (k < 3.5) { vec2 g = vec2(s > 0.0 ? atan(x.z, x.x) * 0.1 : x.x, down) * 13.0; c = mix(dye, second, 0.45 * edge(0.5, fract(g.x)) + 0.45 * edge(0.5, fract(g.y))); c = mix(c, vec3(0.4), line(mid, 0.004)); }
      else if (k < 4.5) { c = dye; if (x.z < 0.0) { c *= 1.0 - 0.3 * line(abs(x.x) - 0.11 + 0.25 * max(x.y - 0.16, 0.0), 0.004) * step(x.y, 0.30) * step(0.10, x.y); c = mix(c, vec3(0.5), line(abs(x.x) - 0.035, 0.0035) * step(0.42, x.y)); } }
      else c = mix(dye, second, line(x.y - 0.38, 0.055) * step(s, 0.0));
      if (!bare && (s > 0.90 || (x.y < 0.085 && s < 0.0))) c *= 0.82;
      c *= knit * (0.86 + 0.28 * grain); soft = 0.12; ao *= mix(0.72, 1.0, smoothstep(0.0, 0.10, abs(q.x - 0.17) + max(0.0, s) * 0.5));
    }
  }
  vec3 E = daylightOn(vRel, n, vLight.x, ao); E += soft * pow(1.0 - max(dot(n, V), 0.0), 3.0) * E; gAir = uAirHere; fragColor = vec4(applyAir(c / PI * E, vRel, uCamAlt + vRel.y), 1.0);
}`;

/** The rest: shirts, faces and arms. */
export const FAR_VS = /* glsl */ `
in vec4 aBody, aNor;
out vec3 vRel, vTint, vE;
${MOOD}
void main() {
  who(); int part = int(aBody.w + 0.5), tone = int(aNor.w * 127.0 + 0.5); Doing o = doing(); vec3 q = aBody.xyz, m = aNor.xyz, p, n;
  if (part == ${PART.trunk}) { p = o.hip + o.X * q.x + o.U * q.y + o.Z * q.z; n = o.X * m.x + o.U * m.y + o.Z * m.z; }
  else if (part == ${PART.head}) { mat3 R = turned(o.yaw, o.nod); p = o.hip + o.U * 0.69 + R * q; n = R * m; }
  else {
    int k = part & 1; float sd = k == 0 ? 1.0 : -1.0, s = q.z; vec3 a, b, e;
    if (part < ${PART.legR}) { a = o.hip + o.U * 0.447 + o.X * sd * 0.185; b = bend(a, o.hand[k], 0.25, 0.25, o.pole[k], e); }
    else { a = o.hip + o.X * sd * 0.09; b = bend(a, vec3(sd * 0.11, 0.08 + o.hop, mix(-0.36, -0.05, o.up)), 0.42, 0.44, vec3(sd * 0.22, 0.30, -1.0), e); }
    vec3 T = normalize(s < 1.0 ? e - a : b - e), S = normalize(cross(T, abs(T.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0))), W = cross(S, T);
    p = (s < 1.0 ? mix(a, e, s) : e + (b - e) * (s - 1.0)) + S * q.x + W * q.y; n = S * m.x + W * m.y;
  }
  float high = p.y; p = seated(p * o.size) + iPlace.xyz; vec4 w = modelMatrix * vec4(p, 1.0); vRel = w.xyz; vec3 N = normalize(mat3(modelMatrix) * seated(n)); bool scarf = abs(iLook.y - 4.0) < 0.5;
  vec3 hair = iHair.rgb * iHair.rgb, skin = vec3(0.47, 0.27, 0.185) * mix(vec3(1.06, 1.03, 1.0), vec3(0.24, 0.165, 0.13), iHair.w);
  vTint = tone == ${TONE.skin} ? (part == ${PART.trunk} && scarf ? hair : skin) : tone == ${TONE.shirt} ? iShirt.rgb * iShirt.rgb : tone == ${TONE.trousers} ? mix(vec3(0.018, 0.022, 0.036), vec3(0.10, 0.11, 0.15), iMore.w * iMore.w) : tone == ${TONE.hair} ? (iLook.y < 0.5 ? skin * 0.6 : hair) : vec3(0.05);
  vE = daylightOn(vRel, N, shadeAt((modelMatrix * vec4(iPlace.xyz + vec3(0.0, 1.35, 0.0), 1.0)).xyz), mix(0.30, 1.0, smoothstep(0.15, 1.05, high))); gl_Position = projectionMatrix * viewMatrix * w;
}`;
export const FAR_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec3 vRel, vTint, vE; uniform vec4 uAirHere;
void main() { gAir = uAirHere; fragColor = vec4(applyAir(vTint / PI * vE, vRel, uCamAlt + vRel.y), 1.0); }`;

export const SEAT_VS = /* glsl */ `
in vec3 position, normal; in uint iWho; uniform sampler2D uPlaces; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec3 vRel, vN; out vec3 vAt; out float vShade; flat out vec3 vDye; vec4 iPlace;
vec3 seated(vec3 v) { float c = cos(iPlace.w), s = sin(iPlace.w); return vec3(v.x * c - v.z * s, v.y, v.x * s + v.z * c); }
void main() { iPlace = texelFetch(uPlaces, ivec2(iWho & 255u, iWho >> 8u), 0); vDye = iPlace.y > 13.0 && iPlace.w > 90.0 ? vec3(0.67, 0.67, 0.645) : vec3(0.434, 0.013, 0.018); if (iPlace.w > 90.0) iPlace.w -= 100.0; vec4 q = modelMatrix * vec4(seated(position) + iPlace.xyz, 1.0); vRel = q.xyz; vN = mat3(modelMatrix) * seated(normal); vAt = position; vShade = shadeAt((modelMatrix * vec4(iPlace.xyz + vec3(0.0, 0.8, 0.0), 1.0)).xyz); gl_Position = projectionMatrix * viewMatrix * q; }`;
export const SEAT_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec3 vRel, vN, vAt; in float vShade; flat in vec3 vDye;
void main() {
  vec3 n = normalize(vN), V = normalize(-vRel); if (dot(n, V) < 0.0) n = -n; float ao = mix(0.35, 1.0, smoothstep(0.38, 0.75, vAt.y)) * mix(0.75, 1.0, smoothstep(0.02, 0.06, abs(vAt.y - 0.41) + abs(vAt.z - 0.07)));
  vec3 E = daylightOn(vRel, n, vShade, ao), h = normalize(V + uSunDir); float f = 0.04 + 0.5 * pow(1.0 - max(dot(n, V), 0.0), 5.0); gAir = uAirHere; vec3 c = vDye / PI * E + f * skyRadiance(reflect(-V, n)) * 0.25 * ao; if (uSunDir.y > 0.0) c += sunAt(uCamAlt) * vShade * pow(max(dot(n, h), 0.0), 40.0) * 0.02;
  fragColor = vec4(applyAir(c, vRel, uCamAlt + vRel.y), 1.0);
}`;

/** Flags on poles, swung by whoever holds them. */
export const FLAG_VS = /* glsl */ `
in vec3 position; in vec4 iPlace, iFlag;     // where, way they face; seed, side, length, -
uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec4 uMood;
out vec3 vRel, vN; out vec2 vUv; out float vShade; flat out float vSide;
vec3 flag(vec2 q) {
  float t = uMood.x, joy = iFlag.y > 0.5 ? uMood.w : uMood.z, k = 0.25 + 0.75 * max(joy, uMood.y), a = 0.85 * k * sin(t * (1.6 + 1.5 * k) + iFlag.x * 30.0), tilt = 0.35 + 0.25 * sin(t * 0.9 + iFlag.x * 11.0); vec3 pole = normalize(vec3(sin(a), cos(a), -tilt * cos(a)));
  float vel = cos(t * (1.6 + 1.5 * k) + iFlag.x * 30.0); vec3 out_ = normalize(vec3(-vel * 1.4, -0.28 - 0.5 * (1.0 - abs(vel)), 0.25)); out_ = normalize(out_ - pole * dot(out_, pole)); vec3 nn = cross(pole, out_); float L = iFlag.z;
  if (q.x < 0.0) return pole * q.y * (L * 1.7) + nn * (q.x + 1.5) * 0.028;
  float w = q.x, ph = t * 7.0 - w * 7.0 + iFlag.x * 20.0; return pole * (L * 1.7 - (1.0 - q.y) * L * 0.72) + out_ * w * L * 0.96 + nn * (0.11 * L * w * sin(ph) + 0.05 * L * w * sin(ph * 1.7 + q.y * 3.0)) - vec3(0.0, 0.10 * w * w * L, 0.0);
}
void main() {
  vec2 q = position.xy; float e = 0.02; vec3 p = flag(q), n = position.x < 0.0 ? vec3(0.0, 0.0, 1.0) : normalize(cross(flag(q + vec2(e, 0.0)) - flag(q), flag(q + vec2(0.0, e)) - flag(q)));
  float c = cos(iPlace.w), s = sin(iPlace.w); p.y += 1.15; p = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c) + iPlace.xyz; n = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
  vec4 o = modelMatrix * vec4(p, 1.0); vRel = o.xyz; vN = mat3(modelMatrix) * n; vUv = q; vSide = iFlag.y; vShade = shadeAt(o.xyz); gl_Position = projectionMatrix * viewMatrix * o;
}`;
export const FLAG_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN; in vec2 vUv; in float vShade; flat in float vSide; uniform vec3 uSides[6];
float line(float d, float w, float px) { return smoothstep(w + px, w - px, abs(d)); }
void main() {
  vec3 n = normalize(vN), V = normalize(-vRel), c; if (dot(n, V) < 0.0) n = -n; int o = vSide > 0.5 ? 3 : 0; float px = fwidth(vUv.y) + 1e-4;
  if (vUv.x < 0.0) c = vec3(0.42, 0.33, 0.20);
  else {
    float y = vUv.y - 0.5, w = vSide > 0.5 ? 0.045 * sin(vUv.x * 19.0) : 0.09 * abs(fract(vUv.x * 3.0) - 0.5) * 2.0 - 0.045; c = uSides[o]; c = mix(c, uSides[o + 1], line(y - w, 0.10, px)); c = mix(c, uSides[o + 2], line(y - w - 0.22, 0.035, px) + line(y - w + 0.22, 0.035, px));
  }
  vec3 E = daylightOn(vRel, n, vShade, 1.0) + 0.45 * daylightOn(vRel, -n, vShade, 0.0); gAir = uAirHere; fragColor = vec4(applyAir(c / PI * E, vRel, uCamAlt + vRel.y), 1.0);
}`;

/** Phones that take pictures in the dark. */
export const FLASH_VS = /* glsl */ `
in vec3 position; in vec4 iPlace; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec4 uMood; uniform float uMany; out vec2 vUv; out float vOn;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  float slot = floor(uMood.x * 7.0 + iPlace.w * 91.0), on = step(1.0 - uMany, hash(slot * 1.37 + iPlace.w * 513.0)), f = fract(uMood.x * 7.0 + iPlace.w * 91.0); vOn = on * exp(-f * 5.0); vUv = position.xy;
  vec4 c = viewMatrix * modelMatrix * vec4(iPlace.xyz + vec3(0.0, 1.5, 0.0), 1.0); float s = on > 0.5 ? 0.22 + 0.011 * length(c.xyz) : 0.0; gl_Position = projectionMatrix * (c + vec4(position.xy * s, 0.35, 0.0));
}`;
export const FLASH_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec2 vUv; in float vOn; uniform float uLampGain;
void main() { float r = length(vUv), a = exp(-r * r * 9.0) + 0.25 * exp(-abs(vUv.x) * 16.0) * exp(-abs(vUv.y) * 3.0); fragColor = vec4(vec3(0.85, 0.93, 1.0) * a * smoothstep(1.0, 0.7, r) * vOn * uLampGain * 9.0, 0.0); }`;
