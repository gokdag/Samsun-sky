/** Materials of the statues. The numbers must agree with LOOK in pipeline/monument/build.py (tests/unit/monuments.test.ts compares them). */
export const LOOK = { BRONZE: 0, GOLDEN: 1, STONE: 2, SKIN: 3, CLOTH: 4, LEATHER: 5, GILT: 6, FUR: 7, EYE: 8, HAIR: 9, STEEL: 10, WOOD: 11 } as const;

export const MONUMENT_VS = /* glsl */ `
in vec4 aPos, aNor; in vec2 aUv;                      // steps from the middle, material + 16 x turn; normal, share of the sky; place in the pictures
#ifdef FAR
in vec3 aTint; out vec3 vTint;
#endif
uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec3 uMiddle, uCam; uniform float uStep, uCurv;
#ifdef CASTER
uniform mat4 uShadowVP;
#else
out vec3 vRel, vN, vPos; out vec2 vUv, vGround; out float vShade; flat out int vLook; flat out vec2 vTurn; out vec4 vAir;
#endif
void main() {
  // the curvature of the Earth exactly as in STRUCT_VS, or the statue would part from the ground at a distance
  vec3 p = aPos.xyz * uStep + uMiddle; vec4 q = modelMatrix * vec4(p, 1.0); q.y -= dot(q.xz, q.xz) * uCurv;
#ifdef CASTER
  gl_Position = uShadowVP * q;
#else
  vRel = q.xyz; vN = mat3(modelMatrix) * aNor.xyz; vPos = p; vUv = vec2(aUv.x, 16384.0 - aUv.y) / 16384.0; vShade = aNor.w; int k = int(aPos.w + 0.5); vLook = k & 15; float a = float(k >> 4) * (6.2831853 / 2048.0); vTurn = vec2(cos(a), sin(a));
#ifdef FAR
  vTint = aTint * aTint;
#endif
  vAir = airAt(q.xyz, q.y + uCam.y); vGround = vec2(air(q.xz, 2.0).w, air(q.xz, 3.0).w);
  gl_Position = projectionMatrix * viewMatrix * q;
#endif
}`;

/** Most floodlights that one place can have. */
export const LAMPS = 8;
/** How much of its light a floodlight sends towards a place. l: from the place to the lamp, axis: where the lamp is turned to. */
export const BEAM = /* glsl */ `
float beam(vec3 l, vec3 axis) { return 0.01 + 0.99 * smoothstep(0.72, 0.97, -dot(l, normalize(axis))); }
`;
/** Light of an object in the open: comes after LIT of cevgan/Athletes.ts, whose shine() is made for the stadium. */
export const OPEN_LIGHT = /* glsl */ `
uniform mat4 modelMatrix; uniform float uNight, uLift, uFlood; uniform vec4 uLamps[${LAMPS}]; uniform vec2 uAim; uniform vec3 uFloor;              // place in the frame of the statue, strength (pipeline/monument/lamps.py)
${BEAM}vec3 gAt, gWay; vec2 gReach = vec2(1.0);                     // place in the frame of the statue; what the lamps above and those on the ground reach; where the surface itself faces, without the picture of its relief
// The shadow map knows the surface itself and nothing of the relief in the picture. Where the sun only grazes it, single triangles would fall into the shade or out of it: the light fades out before that.
// At a hem the surface itself faces half downwards, though: there the picture has the last word.
float ownShade(vec3 rel, vec3 n) { vec3 w = normalize(gWay + 2.0 * n); float turn = dot(w, uSunDir); return turn <= -0.06 ? 0.0 : figureShadow(rel + w * uHug.x * (1.0 - turn), turn < 0.0 ? -w : w) * smoothstep(-0.06, 0.24, turn); }
vec3 inTheOpen(Surface s, vec3 V, vec3 rel, float alt) {
  vec3 sun = sunAt(alt), dome = skyIrradiance(vec3(0.0, 1.0, 0.0)), c = vec3(0.0), F0 = s.tint * s.f0; float up = max(uSunDir.y, 0.0), nv = max(dot(s.n, V), 0.04);
  // the coarse map of the engine is asked beyond the object itself, whose own shadow comes from its own map
  float open = up > 0.0 ? terrainShadow(rel, alt) * cloudShadow(rel) * objectShadow(rel + uSunDir * uLift, vec3(0.0)) : 0.0, lit = open > 0.0 ? open * ownShade(rel, s.n) : 0.0;
  if (lit > 0.0) c += lamp(s, V, uSunDir, sun * lit);
  vec3 land = uFloor * (sun * gAir.x * up * 0.6 + dome);                                            // light from the ground, as in structures.glsl.ts
  // in the hollows light goes to and fro and takes on the colour of what it meets (Jimenez et al. 2016): skin turns warm there, not grey
  vec3 many = max(vec3(s.ao), ((s.ao * (2.0404 * s.alb - 0.3324) - 4.7951 * s.alb + 0.6417) * s.ao + 2.7552 * s.alb + 0.6903) * s.ao);
  c += s.alb / PI * (skyIrradiance(s.n) + land * (0.5 - 0.5 * s.n.y)) * many;
  // there is no blurred sky: skyRadiance is the mirror and skyIrradiance / PI the fully dull end. The duller the surface, the wider the band between ground and sky
  vec3 r = reflect(-V, s.n); float band = 0.02 + 0.65 * s.rough;
  vec3 clear = mix(land / PI, skyRadiance(normalize(vec3(r.x, 0.5 * (r.y + sqrt(r.y * r.y + band * band)), r.z))), smoothstep(-band, band, r.y)), dull = (skyIrradiance(r) + land * (0.5 - 0.5 * r.y)) / PI;
  float hidden = clamp(pow(nv + s.ao, exp2(-16.0 * s.rough - 1.0)) - 1.0 + s.ao, 0.0, 1.0);
  c += mix(clear, dull, smoothstep(0.1, 0.8, s.rough)) * (F0 + (max(vec3(1.0 - s.rough), F0) - F0) * pow(1.0 - nv, 5.0)) * hidden * (1.0 - 0.8 * s.wool);
  if (uNight > 0.0) {
    // light that comes from all around, and the floodlights
    c += (s.alb / PI + F0 * 0.1) * vec3(1.0, 0.92, 0.80) * uNight * uFlood * (0.55 + 0.45 * s.n.y) * s.ao;
    for (int i = 0; i < ${LAMPS}; i++) {
      vec4 q = uLamps[i]; if (q.w == 0.0) break; vec3 l = q.xyz - gAt; float d = length(l), hit = q.w > 0.0 ? gReach.x : gReach.y; l /= d;
      if (hit > 0.004) c += lamp(s, V, mat3(modelMatrix) * l, vec3(1.0, 0.965, 0.91) * (uNight * abs(q.w) / (d * d) * beam(l, vec3(0.0, q.w > 0.0 ? uAim.x : uAim.y, 0.0) - q.xyz) * hit));
    }
  }
  return c;
}
`;

/** What all materials share: the pictures, the bumps they hold, and the weather on top. */
const START = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN, vPos; in vec2 vUv, vGround; in float vShade; flat in int vLook; flat in vec2 vTurn; in vec4 vAir; uniform float uNear;
#ifdef FAR
in vec3 vTint;
#else
uniform sampler2D uForm, uLook;                       // normal in the frame of the object, share of the sky; hollows and edges between what the two kinds of lamps reach, or colours
#endif
bool is(int k) { return vLook == k; }
// figures that share their pictures stand each in their own direction
vec3 turned(vec3 m) { return vec3(vTurn.x * m.x + vTurn.y * m.z, m.y, vTurn.x * m.z - vTurn.y * m.x); }
float nz(vec2 p) { return texture(uNoise, p).g; }
// what is finer than a pixel makes the gloss wider instead of letting it flicker
float calm(float rough, vec3 n, float firm) {
  vec3 dx = dFdx(n), dy = dFdy(n); float wide = min(0.25 * (dot(dx, dx) + dot(dy, dy)), 0.18) + clamp((1.0 - firm) / max(firm, 0.2), 0.0, 0.5);
  return sqrt(min(rough * rough + wide, 1.0));
}
void weather(inout Surface s, float alt, float spread) {
  float wet = vGround.x * smoothstep(-0.3, 0.6, s.n.y); s.rough = mix(s.rough, 0.22, wet * 0.6); s.alb *= 1.0 - 0.35 * wet * (1.0 - s.f0);
  if (vGround.y < 8.0) { float k = snowAt(alt, vGround.y, spread) * smoothstep(0.4, 0.75, s.n.y) * smoothstep(0.3, 0.7, s.ao) * 0.92; s.alb = mix(s.alb, SNOW, k); s.f0 = mix(s.f0, 0.03, k); s.rough = mix(s.rough, 0.9, k); }
}
`;

/**
 * Bronze that has stood outside for a lifetime and was cleaned and waxed: a dark warm brown, darker where dust and wax stay in the hollows,
 * lighter and more metallic on the edges, with faint paler runs where the rain takes its way.
 */
export const BRONZE_FS = START + /* glsl */ `
void main() {
  gAir = vAir; gAt = vPos; gWay = normalize(vN); gReach = vec2(vShade); vec3 V = normalize(-vRel), n = normalize(vN); float alt = vRel.y + uCamAlt, ao = vShade, form = 0.0, firm = 1.0;
#ifndef FAR
  vec4 f = texture(uForm, vUv); vec3 m = f.xyz * 2.0 - 1.0; firm = clamp(length(m), 0.3, 1.0); n = normalize(mat3(modelMatrix) * turned(m)); ao = f.w; vec3 look = texture(uLook, vUv).rgb; form = look.g * 2.0 - 1.0; gReach = look.rb;
#endif
  bool golden = is(${LOOK.GOLDEN}); float dist = length(vRel);
  // cloudy patina, and the paths of the rain
  float cloud = texture(uNoise, vPos.xy * 0.31 + vPos.z * 0.23).r, fine = nz(vPos.zy * 2.7 + vPos.x * 1.9), run = texture(uNoise, vec2((vPos.x + vPos.z) * 1.9 + cloud * 0.12, vPos.y * 0.21)).b;
  float edge = smoothstep(0.05, 0.6, form), deep = smoothstep(0.0, -0.55, form), wash = smoothstep(0.52, 0.80, run) * smoothstep(0.35, 0.85, ao) * smoothstep(-0.35, 0.35, n.y);
  vec3 brown = golden ? vec3(0.128, 0.080, 0.039) : vec3(0.0510, 0.0395, 0.0295), alb = brown * (0.72 + 0.56 * cloud) * (0.88 + 0.24 * fine);
  alb = mix(alb, brown * 0.34, deep * 0.75); alb = mix(alb, brown * vec3(1.75, 1.60, 1.40), edge * 0.55); alb = mix(alb, vec3(0.082, 0.084, 0.068), wash * (golden ? 0.08 : 0.20));
  float bare = (golden ? 0.24 : 0.050) * (0.55 + 0.9 * edge) * (1.0 - 0.6 * deep), rough = (golden ? 0.50 : 0.56) + 0.16 * (cloud - 0.5) + 0.12 * (fine - 0.5) + 0.10 * deep - 0.07 * edge;
  Surface s = Surface(alb * (1.0 - 0.6 * bare), n, mix(vec3(1.0), vec3(1.0, 0.74, 0.50), sqrt(bare)), calm(rough, n, firm), mix(0.045, 0.60, bare), 0.0, 0.0, ao);
  weather(s, alt, cloud - 0.5);
  fragColor = vec4(applyAir(inTheOpen(s, V, vRel, alt), vRel, alt), uNear);
}`;

/** Painted figures and stone: the colour comes from a picture, how it takes the light from the material. */
export const PAINTED_FS = START + /* glsl */ `
void main() {
  gAir = vAir; gAt = vPos; gWay = normalize(vN); vec3 V = normalize(-vRel), n = normalize(vN), extra = vec3(0.0); float alt = vRel.y + uCamAlt, ao = vShade, firm = 1.0, dist = length(vRel);
#ifdef FAR
  vec3 col = vTint;
#else
  vec4 f = texture(uForm, vUv); vec3 m = f.xyz * 2.0 - 1.0; firm = clamp(length(m), 0.3, 1.0); n = normalize(mat3(modelMatrix) * turned(m)); ao = f.w; vec3 col = pow(texture(uLook, vUv).rgb, vec3(2.2));
#endif
  Surface s = Surface(col, n, vec3(1.0), 0.8, 0.04, 0.0, 0.0, ao); float px = max(length(dFdx(vPos)), length(dFdy(vPos))) + 1e-6, near = 1.0 - smoothstep(0.0004, 0.0016, px), h = 0.0;
  float grain = nz(vPos.xy * 9.0 + vPos.z * 7.0);
  if (is(${LOOK.STONE})) {
    float big = texture(uNoise, vPos.xz * 0.21 + vPos.y * 0.13).r, run = texture(uNoise, vec2((vPos.x - vPos.z) * 1.1, vPos.y * 0.12)).b; s.alb *= (0.86 + 0.28 * big) * (0.93 + 0.14 * grain) * (1.0 - 0.16 * smoothstep(0.55, 0.8, run)); s.rough = 0.85; s.f0 = 0.035;
    h = 0.0005 * nz(vPos.xy * 21.0 + vPos.z * 17.0);
  } else if (is(${LOOK.SKIN})) {
    s.rough = 0.47 + 0.08 * grain; s.f0 = 0.028; s.wool = 0.22; h = 0.00006 * (texture(uNoise, vPos.xy * 47.0 + vPos.z * 31.0).b + 0.6 * texture(uNoise, vPos.zy * 83.0 + vPos.x * 59.0).b);
    // light that goes in and comes out reddish where the shade begins
    float raw = dot(normalize(vN), uSunDir), rim = smoothstep(-0.32, 0.04, raw) * (1.0 - smoothstep(0.04, 0.45, raw)); extra = s.alb * vec3(0.42, 0.095, 0.045) * rim * sunAt(alt) * step(0.0, uSunDir.y) * 0.20 / PI * ao;
    if (rim > 0.0) extra *= cloudShadow(vRel) * objectShadow(vRel + uSunDir * uLift, vec3(0.0)) * figureShadow(vRel + uSunDir * 0.006, uSunDir);
  } else if (is(${LOOK.CLOTH})) {
    s.wool = 0.5; s.rough = 0.86; s.alb *= (0.90 + 0.20 * grain) * (0.94 + 0.12 * nz(vPos.xy * 0.9 + vPos.z));
    vec3 o = vN * mat3(modelMatrix); float along = abs(o.x) > abs(o.z) ? sign(o.x) * vPos.z : -sign(o.z) * vPos.x; h = 0.000035 * sin((along + vPos.y) * 4040.0) * smoothstep(0.00042, 0.00018, px);   // twill, 1.1 mm from ridge to ridge
  } else if (is(${LOOK.LEATHER})) { s.rough = 0.34 + 0.16 * grain; s.f0 = 0.045; s.alb *= 0.85 + 0.3 * grain; h = 0.00012 * texture(uNoise, vPos.xy * 27.0 + vPos.z * 19.0).b; }
  else if (is(${LOOK.GILT}) || is(${LOOK.STEEL})) {
    // the red cloth under the braid and the ribbon lie in the same part as the gold: their colour tells them
    float q = col.g / max(col.r, 1e-4), metal = is(${LOOK.STEEL}) ? 1.0 : smoothstep(0.11, 0.19, q) * (1.0 - smoothstep(1.0, 1.2, q)), top = max(col.r, max(col.g, col.b)) + 1e-4;
    s.tint = mix(vec3(1.0), col / top, metal); s.f0 = mix(0.04, min(top * 1.15, 0.92), metal); s.alb = col * (1.0 - 0.95 * metal); s.rough = mix(0.86, 0.33 + 0.14 * grain, metal); s.wool = 0.5 - 0.5 * metal;
  }
  else if (is(${LOOK.FUR})) { s.wool = 0.85; s.rough = 0.72; s.alb *= 0.75 + 0.5 * grain; }
  else if (is(${LOOK.HAIR})) { s.wool = 0.35; s.rough = 0.52; s.f0 = 0.045; }
  else if (is(${LOOK.EYE})) { s.rough = 0.05; s.f0 = 0.035; s.wool = 0.15; }
  else if (is(${LOOK.WOOD})) { s.rough = 0.55; s.alb *= 0.8 + 0.4 * nz(vec2(vPos.x * 3.0, vPos.y * 21.0) + vPos.z); }
  gReach = vec2(ao);
  if (h != 0.0 && near > 0.0) s.n = normalize(mix(n, bumped(n, vRel, h), near));
  s.rough = calm(s.rough, s.n, is(${LOOK.EYE}) ? 1.0 : firm); s.n = normalize(s.n - V * min(dot(s.n, V) - 0.03, 0.0));
  if (!is(${LOOK.EYE})) weather(s, alt, grain - 0.5);
  fragColor = vec4(applyAir(inTheOpen(s, V, vRel, alt) + extra, vRel, alt), uNear);
}`;
