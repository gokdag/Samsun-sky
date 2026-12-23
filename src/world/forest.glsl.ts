/** Light that reaches a point through the measured canopy, marched towards the sun in the 2.5 m raster. */
export const CANOPY_SHADOW = /* glsl */ `
// uvD/layer/texel address the detail tile; y0 = height above the local ground; slope = ground gradient
float canopyShadow(vec2 uvD, float layer, float texel, float y0, vec2 slope, float jitter, int steps) {
  float flat_ = max(length(uSunDir.xz), 1e-3); vec2 dir = uSunDir.xz / flat_;
  float rise = max(uSunDir.y, 0.015) / flat_ - dot(slope, dir);
  float f = 1.0, s = texel * (0.7 + 0.5 * jitter), k = 1.42 + 0.06 * jitter;
  for (int i = 0; i < steps; i++) {
    float c = textureLod(uDetail, vec3(uvD + dir * s / (512.0 * texel), layer), 0.0).r * 51.0 * 0.88;
    float ray = y0 + rise * s;
    f = min(f, clamp((ray - c) / (0.8 + s * 0.06) + 0.5, 0.0, 1.0));
    if (ray > 42.0 || f <= 0.0) break;
    s *= k;
  }
  return f;
}
`;

/** Hemi-octahedral view atlas shared by the bake and the draw. */
export const IMPOSTOR_COMMON = /* glsl */ `
const float FRAMES = 8.0;
vec3 frameDir(vec2 ij) {
  vec2 p = ij / (FRAMES - 1.0) * 2.0 - 1.0, e = vec2(p.x + p.y, p.x - p.y) * 0.5;
  return normalize(vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y));
}
vec2 dirFrame(vec3 d) {
  d.y = max(d.y, 0.0); d /= abs(d.x) + abs(d.y) + abs(d.z) + 1e-6;
  return (vec2(d.x + d.z, d.x - d.z) * 0.5 + 0.5) * (FRAMES - 1.0);
}
void frameBasis(vec3 d, out vec3 right, out vec3 up) {
  right = abs(d.y) > 0.999 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), d));
  up = cross(d, right);
}
`;

const COMMON_VS = /* glsl */ `
uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 uCam; uniform float uCurv, uTime, uColorScale; uniform vec2 uWind;
uniform sampler2DArray uColor, uDetail, uSlope;
uniform sampler2D uNoise;
vec3 satColor(vec3 b) { return max(vec3(dot(b, vec3(0.8883, 0.3373, -0.2256)), dot(b, vec3(-0.0420, 0.8010, 0.2410)), dot(b, vec3(-0.0055, -0.4084, 1.4138))), vec3(0.0015)); }
// air between the camera and a whole tree
void airFor(vec4 clip, vec3 rel, float alt, out vec3 T, out vec3 S) {
  float d = length(rel); T = pathTransmittance(uCamAlt, alt, d);
  S = aerialInscatter(clamp(clip.xy / max(clip.w, 0.001) * 0.5 + 0.5, 0.0, 1.0), d);
}
vec3 leafColor(vec3 macro, float rnd, float rnd2) {
  // The satellite sees crowns, gaps and shade together; a lit crown on its own is brighter and a little greener.
  // Where the pixel is mostly paving, roofs or dry ground, its brightness and hue say little about the tree in it.
  float l = dot(macro, vec3(0.25, 0.6, 0.15)), leaf = l < 0.06 ? l : 0.06 + 0.22 * (l - 0.06), veg = smoothstep(0.92, 1.30, macro.g / max(macro.r, 1e-3));
  vec3 c = mix(macro * (leaf / l), vec3(0.70, 1.0, 0.36) * leaf * 1.12, mix(0.92, 0.45, veg)) * 1.75;
  return c * (0.84 + 0.34 * rnd) * mix(vec3(1.10, 1.0, 0.86), vec3(0.92, 1.0, 1.08), rnd2);
}
`;

/** Reading the leaf atlas of treeModels.ts. */
const LEAF_CARD = /* glsl */ `
vec3 leafTone(vec4 t) { return t.r * 2.0 * mix(vec3(0.95, 1.0, 1.10), vec3(1.06, 1.0, 0.86), t.r); }   // lit leaves lean to yellow
// The card's own axes in space follow from how position and texture coordinate change across the screen.
vec3 leafNormal(vec3 n, vec3 p, vec2 uv, vec2 facing) {
  vec3 dx = dFdx(p), dy = dFdy(p); vec2 ux = dFdx(uv), uy = dFdy(uv); float s = sign(ux.x * uy.y - ux.y * uy.x);
  vec3 T = (dx * uy.y - dy * ux.y) * s, B = (dy * ux.x - dx * uy.x) * s; vec2 f = facing * 2.0 - 1.0;
  return normalize(n + T / max(length(T), 1e-12) * f.x + B / max(length(B), 1e-12) * f.y);
}
`;

export const LEAF_LIGHT = /* glsl */ `
vec3 leafLight(vec3 albedo, vec3 n, vec3 V, float ao, vec3 sunE, vec3 skyUp, vec3 skyN) {
  float nl = dot(n, uSunDir), wrap = max(0.0, (nl + 0.25) / 1.25);
  float back = pow(max(0.0, dot(V, -uSunDir)), 3.0);
  vec3 through = albedo * vec3(1.35, 1.25, 0.5) * (max(0.0, -nl) * 0.35 + 0.12) * (0.35 + 0.9 * back);
  vec3 direct = sunE * (albedo * wrap * wrap * 1.05 + through) * mix(0.35, 1.0, ao);
  return (direct + mix(skyN, skyUp, 0.35) * albedo * ao) / PI;
}
// snow on the upper sides of crowns
vec3 snowy(vec3 c, vec3 n, float ao, vec3 sunE, vec3 sky, float amount) {
  return mix(c, SNOW / PI * (sunE * max(dot(n, uSunDir), 0.0) + sky) * mix(0.45, 1.0, ao), amount * smoothstep(-0.35, 1.0, n.y) * (0.35 + 0.45 * ao));
}
`;

export const IMPOSTOR_VS = COMMON_VS + /* glsl */ `
in vec2 position; in uvec2 iTree;
uniform vec4 uTile, uHgt, uCol, uDet;     // tile xz relative to camera, size | windows u, v, scale, layer
uniform float uNear, uFar, uDetTexel; uniform float uAspect[7];
out vec2 vUv; flat out float vLayer, vFade, vSnow; flat out vec2 vYaw; flat out vec3 vAlb, vT, vS, vSunE; flat out vec3 vViewDir; flat out vec4 vAir; out float vLit;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vec2 f = vec2(float(iTree.x & 65535u), float(iTree.x >> 16)) / 65535.0;
  vec2 xz = uTile.xy + f * uTile.z;
  float d0 = length(xz);
  if (d0 > uFar * 1.02) return;
  float h = float(iTree.y & 255u) * 0.25, r = float((iTree.y >> 8) & 255u) * 0.05, rnd = float(iTree.y >> 24) / 255.0; int v = int((iTree.y >> 16) & 255u);
  // farther away fewer, wider crowns cover the same ground (keepAt and the ranks in data/trees.ts follow this)
  float keep = mix(1.0, 0.34, smoothstep(uFar * 0.22, uFar * 0.8, d0)), rank = fract(rnd * 7.13 + f.x * 91.7 + f.y * 57.3);
  if (rank > keep) return;
  float grow = 1.0 / sqrt(keep), out_ = 1.0 - smoothstep(uFar * 0.72, uFar * 0.98, d0);
  float ground = uHgt.w < 0.0 ? 0.0 : heightCubic(uHgt.xy + f * uHgt.z, uHgt.w);
  float drop = dot(xz, xz) * uCurv;
  vec3 base = vec3(xz.x, ground - uCam.y - drop, xz.y);
  float d = length(base + vec3(0.0, h * 0.5, 0.0));
  vFade = 1.0;
  if (d < uNear * (0.8 + 0.2 * rnd) || out_ <= 0.02) return;   // Forest.gather draws the mesh inside the same radius
  // nothing of the costly work below for trees beside or behind the view
  vec4 clip = projectionMatrix * viewMatrix * vec4(base + vec3(0.0, h * 0.5, 0.0), 1.0);
  if (abs(clip.x) > clip.w + 30.0 || abs(clip.y) > clip.w + 60.0 || clip.w < -20.0) return;
  h *= mix(0.5, 1.0, out_); r *= grow * mix(0.6, 1.0, out_);
  float yaw = rnd * 6.2832; vYaw = vec2(cos(yaw), sin(yaw));
  vec3 view = normalize(-(base + vec3(0.0, h * 0.5, 0.0)));
  vec3 dm = vec3(vYaw.x * view.x - vYaw.y * view.z, view.y, vYaw.y * view.x + vYaw.x * view.z);
  vec2 fr = clamp(floor(dirFrame(dm) + 0.25 + 0.5 * rank / keep), vec2(0.0), vec2(FRAMES - 1.0));
  vec3 fd = frameDir(fr), R, U; frameBasis(fd, R, U);
  float asp = uAspect[v], S = 1.07 * sqrt(0.25 + 1.0 / (asp * asp));
  vec3 q = (R * position.x + U * position.y) * S;          // model with height 1, radius 1/aspect
  q = vec3(q.x * r * asp, q.y * h, q.z * r * asp);
  q = vec3(vYaw.x * q.x + vYaw.y * q.z, q.y, -vYaw.y * q.x + vYaw.x * q.z);
  vec3 p = base + vec3(0.0, h * 0.5 - 0.02 * h, 0.0) + q;
  // pull towards the camera so the card does not cut into the slope behind it
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vUv = (fr + 0.5 + position * 0.485) / FRAMES; vLayer = float(v); vViewDir = view;
  vec3 macro = uCol.w < 0.0 ? vec3(0.03, 0.05, 0.02) : satColor(textureLod(uColor, vec3(uCol.xy + f * uCol.z, uCol.w), 1.0).rgb * uColorScale);
  vAlb = leafColor(macro, rnd, fract(rnd * 13.7 + 0.31));
  float alt = ground + h * 0.6;
  vec2 slope = uHgt.w < 0.0 ? vec2(0.0) : textureLod(uSlope, vec3(((uHgt.xy + f * uHgt.z) * 256.0 + 1.5) / 259.0, uHgt.w), 0.0).xy;
  gAir = vAir = airAt(base, alt); vSnow = snowAt(alt, air(base.xz, 3.0).w, rnd - 0.5);
  float ts = terrainShadow(base, alt) * cloudShadow(base);
  vec2 ud = uDet.xy + f * uDet.z;
  float y0 = max(0.0, h * (0.5 + (q.y / h)));
  vLit = uDet.w < 0.0 ? 1.0 : canopyShadow(ud, uDet.w, uDetTexel, clamp(y0, 0.12 * h, h) + 0.6, slope, 0.5, 9);
  vSunE = sunAt(alt) * ts;
  airFor(gl_Position, base, alt, vT, vS);
}
`;

export const IMPOSTOR_FS = LEAF_LIGHT + /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec2 vUv; flat in float vLayer, vFade, vSnow; flat in vec2 vYaw; flat in vec3 vAlb, vT, vS, vSunE; flat in vec3 vViewDir; flat in vec4 vAir; in float vLit;
uniform sampler2DArray uAtlasA, uAtlasB;
void main() {
  vec4 a = texture(uAtlasA, vec3(vUv, vLayer));
  vec2 g = fwidth(vUv) * 1024.0; float lod = log2(max(max(g.x, g.y), 1.0));
  float al = a.a * (1.0 + lod * 0.32);
  al = clamp((al - 0.42) / max(fwidth(al), 0.12) + 0.5, 0.0, 1.0) * vFade;
  if (al < 0.13) discard;
  vec4 b = texture(uAtlasB, vec3(vUv, vLayer)); vec3 m = b.xyz * 2.0 - 1.0;
  vec3 n = normalize(vec3(vYaw.x * m.x + vYaw.y * m.z, m.y, -vYaw.y * m.x + vYaw.x * m.z));
  gAir = vAir; vec3 sky = skyIrradiance(n);
  vec3 c = leafLight(vAlb * a.rgb * 2.0, n, vViewDir, b.a, vSunE * mix(0.12, 1.0, vLit), skyIrradiance(vec3(0.0, 1.0, 0.0)) * mix(0.55, 1.0, vLit), sky);
  if (vSnow > 0.0) c = snowy(c, n, b.a, vSunE * vLit, sky, vSnow);
  fragColor = vec4(c * vT + vS, al);
}
`;

export const TREE_VS = COMMON_VS + /* glsl */ `
in vec3 position; in vec3 normal; in vec2 uv; in vec4 aux;
in vec4 iPos; in vec4 iInfo; in vec4 iCol; in vec4 iDet;   // base xyz (camera relative), height | radius, rnd, fade, ground | colour uv + layer, slope unused | detail uv, layer, texel
out vec2 vUv; out vec3 vN, vRel; out vec4 vAux; flat out vec3 vAlb, vT, vS, vSunE; flat out float vFade, vSnow; flat out vec4 vAir; out float vLit;
void main() {
  float yaw = iInfo.y * 6.2832, c = cos(yaw), s = sin(yaw);
  vec3 p = vec3(position.x * iInfo.x, position.y * iPos.w, position.z * iInfo.x);
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  float ph = uTime * 1.7 + iInfo.y * 40.0, gust = 0.5 + 0.5 * sin(uTime * 0.37 + (iPos.x + uCam.x) * 0.01);
  float w = aux.z * position.y * iPos.w * 0.012 * (0.5 + gust);
  p.xz += uWind * w * (1.2 + sin(ph)) + vec2(sin(ph * 2.3 + position.x * 6.0), cos(ph * 2.1 + position.z * 6.0)) * w * 0.35;
  vec3 rel = iPos.xyz + p;
  gl_Position = projectionMatrix * viewMatrix * vec4(rel, 1.0);
  vec3 n = normalize(vec3(normal.x / max(iInfo.x, 0.3), normal.y * 2.6 / max(iPos.w, 0.5), normal.z / max(iInfo.x, 0.3)));
  vN = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z); vRel = rel; vUv = uv; vAux = aux; vFade = iInfo.z;
  vec3 macro = iCol.z < 0.0 ? vec3(0.03, 0.05, 0.02) : satColor(textureLod(uColor, vec3(iCol.xy, iCol.z), 1.0).rgb * uColorScale);
  vAlb = leafColor(macro, iInfo.y, fract(iInfo.y * 13.7 + 0.31));
  float alt = iInfo.w + iPos.w * 0.6;
  gAir = vAir = airAt(iPos.xyz, alt); vSnow = snowAt(alt, air(iPos.xz, 3.0).w, iInfo.y - 0.5);
  vSunE = sunAt(alt) * terrainShadow(iPos.xyz, alt) * cloudShadow(iPos.xyz);
  vLit = iDet.z < 0.0 ? 1.0 : canopyShadow(iDet.xy, iDet.z, iDet.w, position.y * iPos.w + 0.8, vec2(0.0), 0.5, 9);
  airFor(gl_Position, iPos.xyz, alt, vT, vS);
}
`;

export const TREE_FS = LEAF_LIGHT + LEAF_CARD + /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec2 vUv; in vec3 vN, vRel; in vec4 vAux; flat in vec3 vAlb, vT, vS, vSunE; flat in float vFade, vSnow; flat in vec4 vAir; in float vLit;
uniform sampler2D uLeaves;
void main() {
  vec3 V = normalize(-vRel), n = normalize(vN), alb; float al = 1.0, ao = vAux.x;
  if (vAux.y > 0.5) {
    vec4 t = texture(uLeaves, vUv); vec2 g = fwidth(vUv) * 1024.0; float lod = log2(max(max(g.x, g.y), 1.0));
    al = clamp((t.a * (1.0 + lod * 0.25) - 0.42) / max(fwidth(t.a), 0.15) + 0.5, 0.0, 1.0);
    alb = vAlb * leafTone(t); n = leafNormal(n, vRel, vUv, t.gb);
  } else alb = vec3(0.115, 0.092, 0.072) * (0.7 + 0.6 * fract(sin(floor(vUv.x * 9.0) * 12.99) * 43758.5));
  al *= vFade * smoothstep(1.2, 3.2, length(vRel)); if (al < 0.13) discard;
  gAir = vAir; vec3 sky = skyIrradiance(n);
  vec3 c = leafLight(alb, n, V, ao, vSunE * mix(0.1, 1.0, vLit), skyIrradiance(vec3(0.0, 1.0, 0.0)) * mix(0.55, 1.0, vLit), sky);
  if (vSnow > 0.0) c = snowy(c, n, ao, vSunE * vLit, sky, vSnow);
  fragColor = vec4(c * vT + vS, al);
}
`;

/** Bake passes: colour ratio + alpha, then object normal + ambient occlusion. */
export const BAKE_VS = /* glsl */ `
in vec3 position; in vec3 normal; in vec2 uv; in vec4 aux;
uniform mat4 uFrameVP; uniform float uInvAspect;
out vec2 vUv; out vec3 vN, vPos; out vec4 vAux;
void main() { vUv = uv; vAux = aux; vPos = vec3(position.x * uInvAspect, position.y, position.z * uInvAspect); vN = normalize(vec3(normal.x * uInvAspect, normal.y, normal.z * uInvAspect) / vec3(uInvAspect * uInvAspect, 1.0, uInvAspect * uInvAspect) * vec3(1.0, 0.6 / uInvAspect * uInvAspect + 0.4, 1.0));
  gl_Position = uFrameVP * vec4(position.x * uInvAspect, position.y, position.z * uInvAspect, 1.0); }
`;
export const BAKE_FS = LEAF_CARD + /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec2 vUv; in vec3 vN, vPos; in vec4 vAux;
uniform sampler2D uLeaves; uniform int uMode;
void main() {
  vec3 ratio = vec3(0.62, 0.42, 0.5), n = normalize(vN);
  if (vAux.y > 0.5) { vec4 t = texture(uLeaves, vUv); n = leafNormal(n, vPos, vUv, t.gb); if (t.a < 0.45) discard; ratio = leafTone(t); }
  fragColor = uMode == 0 ? vec4(ratio * 0.5, 1.0) : vec4(n * 0.5 + 0.5, vAux.x);
}
`;

export const IMPOSTOR_CAST_VS = /* glsl */ `
in vec2 position; in uvec2 iTree;
uniform mat4 uShadowVP; uniform vec4 uTile, uHgt, uFocus; uniform vec3 uCam, uSunDir; uniform float uCurv; uniform float uAspect[7];
out vec2 vUv; flat out float vLayer;
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vec2 f = vec2(float(iTree.x & 65535u), float(iTree.x >> 16)) / 65535.0, xz = uTile.xy + f * uTile.z;
  if (distance(xz, uFocus.xy) > uFocus.z) return;
  float h = float(iTree.y & 255u) * 0.25, r = float((iTree.y >> 8) & 255u) * 0.05, rnd = float(iTree.y >> 24) / 255.0; int v = int((iTree.y >> 16) & 255u);
  float ground = uHgt.w < 0.0 ? 0.0 : heightCubic(uHgt.xy + f * uHgt.z, uHgt.w), yaw = rnd * 6.2832; vec2 cs = vec2(cos(yaw), sin(yaw));
  vec3 base = vec3(xz.x, ground - uCam.y - dot(xz, xz) * uCurv, xz.y), L = uSunDir;
  vec3 dm = vec3(cs.x * L.x - cs.y * L.z, L.y, cs.y * L.x + cs.x * L.z); vec2 fr = clamp(floor(dirFrame(dm) + 0.5), vec2(0.0), vec2(FRAMES - 1.0));
  vec3 R, U; frameBasis(frameDir(fr), R, U); float asp = uAspect[v], S = 1.07 * sqrt(0.25 + 1.0 / (asp * asp));
  vec3 q = (R * position.x + U * position.y) * S; q = vec3(q.x * r * asp, q.y * h, q.z * r * asp); q = vec3(cs.x * q.x + cs.y * q.z, q.y, -cs.y * q.x + cs.x * q.z);
  gl_Position = uShadowVP * vec4(base + vec3(0.0, h * 0.48, 0.0) + q - L * r * 0.8, 1.0);
  vUv = (fr + 0.5 + position * 0.485) / FRAMES; vLayer = float(v);
}
`;
export const IMPOSTOR_CAST_FS = /* glsl */ `
layout(location = 0) out vec4 o; in vec2 vUv; flat in float vLayer; uniform sampler2DArray uAtlasA;
void main() { if (texture(uAtlasA, vec3(vUv, vLayer)).a < 0.4) discard; o = vec4(1.0); }
`;
