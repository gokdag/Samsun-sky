import { BEAM, LAMPS } from './monuments.glsl.ts';

/**
 * Looks of everything that is modelled: roads on bridges, tunnels, the airport, landmarks.
 * The numbers must agree with KIND in pipeline/mesh.py (tests/unit/structures.test.ts compares them).
 */
export const KIND = {
  PLASTER: 0, CONCRETE: 1, ROAD: 2, GRASS: 3, STONE: 4, STEEL: 5, GLASS: 6, LAMP: 7, LINING: 8, LEAD: 9, WOOD: 10, BRONZE: 11,
  RAIL: 12, RUNWAY: 13, PANEL: 14, TILE: 15, FACADE: 16, SOFFIT: 17, EARTH: 18, SIGN: 19, FENCE: 20, THATCH: 21, PAVING: 22, HIDE: 23, LEAF: 24,
} as const;
/** Added to the kind of surfaces that lie on the ground. */
export const HUG = 64;

/**
 * Surfaces on the ground are drawn a little nearer than they are, along the line of sight, so that the coarser terrain
 * below never covers them. Their place on the screen does not change.
 */
export const PULL = /* glsl */ `
vec3 pull(vec3 p) { float d = length(p); return p * (1.0 - min(0.5, (0.3 + 0.002 * d + 0.012 * max(0.0, d - 2500.0)) / max(d, 0.6))); }
`;

export const STRUCT_VS = /* glsl */ `
in vec3 position; in vec4 normal; in vec2 uv; in vec4 color;
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uTile, uCam; uniform float uCurv;
out vec3 vRel, vPos, vN; out vec2 vUv; out vec4 vCol; flat out vec4 vTag; flat out float vKind; out vec4 vAir; out vec2 vGround;
void main() {
  vec3 p = vec3(position.x + uTile.x, position.y - uCam.y, position.z + uTile.z); p.y -= dot(p.xz, p.xz) * uCurv;
  bool hug = normal.w > 63.5; vKind = hug ? normal.w - 64.0 : normal.w;
  vRel = p; vPos = position; vN = normal.xyz / 127.0; vUv = uv * 0.02; vCol = color / 255.0; vTag = vCol;
  vAir = airAt(p, position.y); vGround = vec2(air(p.xz, 2.0).w, air(p.xz, 3.0).w);
  gl_Position = projectionMatrix * viewMatrix * vec4(hug ? pull(p) : p, 1.0);
}`;

export const COVER_VS = /* glsl */ `
in vec3 position; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uTile, uCam; uniform float uCurv;
void main() { vec3 p = vec3(position.x + uTile.x, position.y - uCam.y, position.z + uTile.z); p.y -= dot(p.xz, p.xz) * uCurv; gl_Position = projectionMatrix * viewMatrix * vec4(pull(p), 1.0); }`;

export const STRUCT_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vPos, vN; in vec2 vUv; in vec4 vCol; flat in vec4 vTag; flat in float vKind; in vec4 vAir; in vec2 vGround;
uniform sampler2D uNoise; uniform sampler2DArray uGround; uniform float uNight, uLamp;
uniform vec4 uSpots[${LAMPS}], uSpotMid; uniform vec3 uSpotAim; uniform vec2 uSpotBody;                              // the lamps of the statue nearby (Monuments.ts), its foot, 1 near it; heights that the lamps are turned to, what else shines there; how broad and high what stands in the middle is
${BEAM}vec3 spots(vec3 n) {
  float s = 0.0;
  for (int i = 0; i < ${LAMPS}; i++) {
    vec4 q = uSpots[i]; if (q.w == 0.0) break; vec3 l = q.xyz - vRel, m = uSpotMid.xyz - vRel; float d2 = dot(l, l);
    float t = clamp(dot(m.xz, l.xz) / max(dot(l.xz, l.xz), 1e-4), 0.0, 1.0), shade = smoothstep(0.75, 1.1, length(m.xz - t * l.xz) / uSpotBody.x) + step(m.y + uSpotBody.y, t * l.y); l /= sqrt(d2);
    s += min(shade, 1.0) * abs(q.w) / (d2 + 0.03) * beam(l, uSpotMid.xyz + vec3(0.0, q.w > 0.0 ? uSpotAim.x : uSpotAim.y, 0.0) - q.xyz) * clamp(0.25 + 0.75 * dot(n, l), 0.0, 1.0);
  }
  return vec3(1.0, 0.965, 0.91) * uNight * s;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
uniform sampler2DShadow uNearShadow; uniform mat4 uNearMat; uniform vec4 uNearMid; uniform vec4 uNearSize;    // the statue nearby (Monuments.ts): its own shadow map; its middle and radius, 0 if there is none; how far its top is above the middle, breadth and height of the map and width of a texel, metres
// Its shade comes from its own map, which is fine enough for boots on a deck. The wide maps are asked beyond it, for the shade of everything else.
float shadeHere(vec3 rel, vec3 n) {
  vec3 m = rel - uNearMid.xyz; float along = dot(m, uSunDir); if (uNearMid.w <= 0.0 || along > uNearMid.w) return objectShadow(rel, n);
  vec3 q = (uNearMat * vec4(rel + n * 0.005, 1.0)).xyz; vec2 e = abs(q.xy * 2.0 - 1.0); float here = 1.0 - smoothstep(0.93, 0.99, max(e.x, e.y)); if (here <= 0.0) return objectShadow(rel, n);
  // the sun is half a degree wide: the further away what throws the shadow, the softer its edge
  float way = min(length(m.xz) / max(length(uSunDir.xz), 0.05), max(uNearSize.x - m.y, 0.0) / max(uSunDir.y, 0.05)), r = max(way * 0.0047, uNearSize.w * 1.5);
  float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), own = 0.0;
  for (int i = 0; i < 14; i++) { float a = turn + float(i) * 2.39996; own += texture(uNearShadow, vec3(q.xy + r * sqrt((float(i) + 0.5) / 14.0) * vec2(cos(a), sin(a)) / uNearSize.yz, clamp(q.z, 0.0, 1.0))); }
  float s = own / 14.0 * objectShadow(rel + uSunDir * (uNearMid.w - along), vec3(0.0)); return here < 1.0 ? mix(objectShadow(rel, n), s, here) : s;
}
vec3 satColor(vec3 b) { return max(vec3(dot(b, vec3(0.8883, 0.3373, -0.2256)), dot(b, vec3(-0.0420, 0.8010, 0.2410)), dot(b, vec3(-0.0055, -0.4084, 1.4138))), vec3(0.0015)); }
// A stripe of width w at x = 0; narrower than a pixel it keeps its share of the light.
float line(float x, float w, float aa) { float h = max(w, aa) * 0.5; return smoothstep(h + aa * 0.5, h - aa * 0.5, abs(x)) * w / (2.0 * h); }
// The same, repeated.
float lines(float x, float period, float w, float aa) { return mix(line((fract(x / period + 0.5) - 0.5) * period, w, aa), w / period, smoothstep(0.25, 0.7, aa / period)); }
vec3 detail(vec2 p, float layer) { vec3 r = texture(uGround, vec3(p, layer)).rgb; return r * r * 4.0; }
bool is(float k) { return abs(vKind - k) < 0.5; }

void main() {
  gAir = vAir;
  vec3 n = normalize(vN), V = normalize(-vRel); float dist = length(vRel), alt = vPos.y, open = vCol.a, u = vUv.x, v = vUv.y;
  float au = max(fwidth(u), 1e-4), av = max(fwidth(v), 1e-4);
#ifdef FENCE
  float cov;
  if (u > 9.5) {                                                                      // wire mesh on posts
    float h = u - 10.0, k = 1.0 - smoothstep(0.01, 0.05, max(au, av));
    cov = max(mix(0.16, max(lines(h + v, 0.09, 0.008, au + av), lines(h - v, 0.09, 0.008, au + av)), k), max(lines(v, 3.0, 0.07, av), line(h - 2.02, 0.05, au)));
  } else cov = max(max(line(u - 0.93, 0.06, au), line(u - 0.62, 0.035, au)), max(line(u - 0.31, 0.035, au), lines(v, 2.0, 0.06, av)));
  cov *= 1.0 - smoothstep(800.0, 1200.0, dist);
  if (cov < 0.004) discard;
#endif
  float flood = vTag.a * 255.0 < 252.5 ? 0.0 : 1.0 - 0.5 * clamp(vTag.a * 255.0 - 253.0, 0.0, 2.0);   // lit by floodlights at night (FLOOD in mesh.py)
  vec3 base = vCol.rgb * vCol.rgb, alb = base; float gloss = 0.0, metal = 0.0, glass = 0.0, tilt = 0.0, near = 1.0 - smoothstep(60.0, 420.0, dist); vec3 lit = vec3(0.0);
  float dirt = texture(uNoise, vPos.xz / 23.0 + vPos.y / 31.0).r, fine = texture(uNoise, vPos.xz / 3.7 + vPos.y / 5.3).g;
  if (is(2.0)) {
    // carriageway: colours are those of the painted roads, so that a ramp meets the ground without a seam
    float hw = vCol.r * 25.5; int f = int(vTag.g * 255.0 + 0.5), lanes = f & 7;
    alb = (vTag.b * 0.255 < 0.1 ? vec3(0.092, 0.093, 0.097) : vec3(0.125, 0.122, 0.118)) * (0.85 + 0.3 * texture(uNoise, vPos.xz * (330.0 / 8192.0)).g);
    if (near > 0.0) alb *= mix(vec3(1.0), pow(max(detail(vPos.xz * 0.2, 6.0), 0.05), vec3(0.45)), near);
    if (lanes > 0) {
      float w = hw - 0.5, lane = 2.0 * w / float(lanes), t = (u + w) / lane, b = floor(t + 0.5), q = abs((fract(t) - 0.5) * lane), m = 0.0;
      if (abs(u) < w) alb *= 1.0 - 0.14 * smoothstep(0.6, 0.1, abs(q - 0.85)) * (1.0 - smoothstep(0.3, 1.2, au));       // wheel tracks
      if ((f & 8) != 0) m = line(u + w, 0.15, au);
      if ((f & 16) != 0) m = max(m, line(u - w, 0.15, au));
      if (b > 0.5 && b < float(lanes) - 0.5) {
        float d = (t - b) * lane, dash = mix(smoothstep(1.5 + av * 0.5, 1.5 - av * 0.5, abs(fract(v / 12.0) - 0.5) * 12.0), 0.25, smoothstep(3.0, 9.0, av));
        m = max(m, (f & 32) != 0 && lanes == 4 && b == 2.0 ? line(abs(d) - 0.13, 0.12, au) : line(d, 0.14, au) * dash);
      }
      alb = mix(alb, vec3(0.5) * (0.75 + 0.4 * dirt), m * 0.92);
    }
    if ((f & 64) != 0) lit += alb * vec3(1.0, 0.74, 0.46) * 0.010 * (0.45 + 0.55 * cos((v - 18.0) * 0.174533));
    gloss = 0.03;
  } else if (is(1.0)) {
    // concrete: stained by water that runs down, with the joints of its formwork
    float up = 1.0 - smoothstep(0.35, 0.6, abs(n.y)), run = texture(uNoise, vec2(dot(vPos.xz, normalize(vec2(-n.z, n.x) + 1e-5)) / 5.0, alt / 60.0)).b;
    alb *= mix(0.74 + 0.42 * dirt, 0.68 + 0.3 * dirt + 0.28 * run, up) * (0.94 + 0.12 * fine);
  } else if (is(3.0)) {
    vec3 s = satColor(base * 0.5); float big = texture(uNoise, vPos.xz * (200.0 / 8192.0)).r; alb = s * (0.62 + 0.45 * big + 0.3 * fine);
    if (near > 0.0) { vec3 r = detail(vPos.xz * (3413.0 / 8192.0), 0.0); alb *= mix(vec3(1.0), mix(vec3(dot(r, vec3(0.3, 0.5, 0.2))), r, 0.45), near * 0.9); }
  } else if (is(4.0)) {
    vec2 q = vec2(u / 0.86, v / 0.42); q.x += 0.5 * mod(floor(q.y), 2.0); vec2 id = floor(q); float fade = 1.0 - smoothstep(0.2, 0.6, max(au / 0.86, av / 0.42));
    float joint = max(line((fract(q.y + 0.5) - 0.5) * 0.42, 0.022, av), line((fract(q.x + 0.5) - 0.5) * 0.86, 0.018, au));
    alb *= (0.78 + 0.34 * dirt) * mix(1.0, 0.84 + 0.32 * hash(id), fade) * (1.0 - 0.5 * joint * fade) * (0.95 + 0.1 * fine);
  } else if (is(14.0)) {
    // reinforced earth: cross-shaped slabs
    vec2 q = vec2(u, v) / vec2(1.8, 1.6); q.y += 0.5 * mod(floor(q.x), 2.0); vec2 id = floor(q); float fade = 1.0 - smoothstep(0.2, 0.6, max(au, av) / 1.7);
    float joint = max(line((fract(q.x + 0.5) - 0.5) * 1.8, 0.03, max(au, av)), line((fract(q.y + 0.5) - 0.5) * 1.6, 0.03, max(au, av)));
    alb *= (0.72 + 0.36 * dirt) * mix(1.0, 0.88 + 0.2 * hash(id), fade) * (1.0 - 0.55 * joint * fade);
  } else if (is(8.0)) {
    // tunnel lining: panels up to three metres, soot above
    float joint = max(lines(v, 2.0, 0.025, av), lines(u, 1.45, 0.02, au)); alb *= mix(0.62 + 0.3 * dirt, 0.9 + 0.12 * dirt, smoothstep(3.2, 2.9, u)) * (1.0 - 0.45 * joint) * (0.6 + 0.4 * smoothstep(0.1, 0.9, u)); gloss = 0.05;
  } else if (is(12.0)) {
    // track: ballast, sleepers, two rails
    float x = abs(u), g = texture(uNoise, vPos.xz / 1.9).b; alb *= (0.5 + 0.8 * g) * (near > 0.0 ? mix(1.0, dot(detail(vPos.xz * 0.6, 7.0), vec3(0.333)), near) : 1.0);
    alb = mix(alb, vec3(0.33, 0.32, 0.30) * (0.8 + 0.3 * dirt), lines(v, 0.6, 0.25, av) * smoothstep(1.3 + au, 1.3 - au, x) * 0.9);
    float rail = line(x - 0.7525, 0.075, au); alb = mix(alb, vec3(0.20, 0.17, 0.15), line(x - 0.7525, 0.17, au) * 0.8); alb = mix(alb, vec3(0.5), rail); metal = rail * 0.5;
  } else if (is(13.0)) {
    // airfield slabs
    float joint = max(lines(u, 7.5, 0.05, au), lines(v, 7.5, 0.05, av)) * (1.0 - smoothstep(0.4, 2.0, max(au, av))); vec2 id = floor(vec2(u, v) / 7.5 + 0.5);
    alb *= (0.8 + 0.26 * dirt) * (0.93 + 0.14 * hash(id) * (1.0 - smoothstep(1.0, 4.0, max(au, av)))) * (0.94 + 0.12 * fine) * (1.0 - 0.45 * joint);
  } else if (is(16.0)) {
    vec2 c = vec2(u / 3.2, v / 3.4), g = fract(c), id = floor(c), w = fwidth(c), e = max(w, vec2(0.012)); float fade = 1.0 - smoothstep(0.22, 0.6, max(w.x, w.y));
    float win = smoothstep(0.2 - e.x, 0.2 + e.x, g.x) * smoothstep(0.8 + e.x, 0.8 - e.x, g.x) * smoothstep(0.28 - e.y, 0.28 + e.y, g.y) * smoothstep(0.8 + e.y, 0.8 - e.y, g.y);
    glass = mix(0.31, win, fade); alb = mix(alb * (0.8 + 0.25 * dirt), vec3(0.05, 0.06, 0.07), glass * 0.92); tilt = (hash(id) - 0.5) * fade;
    float a = hash(id * 1.7); lit += mix(vec3(0.96, 0.64, 0.38) * 0.4, mix(vec3(1.0, 0.58, 0.25), vec3(0.8, 0.86, 1.0), step(0.86, a)) * (0.5 + 0.8 * fract(a * 23.0)) * step(0.5, a), fade) * glass * 0.012;
  } else if (is(6.0)) {
    vec2 id = floor(vec2(u, v) / vec2(1.5, 1.8)); glass = 0.95; alb = base * 0.6; tilt = (hash(id) - 0.5) * (1.0 - smoothstep(0.3, 1.2, max(au, av)));
    float a = hash(id * 1.3); lit += vec3(1.0, 0.7, 0.42) * 0.010 * mix(0.45, flood > 0.5 ? 0.8 + 0.2 * a : step(0.45, a), 1.0 - smoothstep(0.3, 1.0, max(au, av)));
  } else if (is(17.0)) { alb *= (0.7 + 0.35 * dirt) * (1.0 - 0.5 * lines(u, 1.0, 0.04, au));
  } else if (is(10.0)) { float id = floor(v / 0.16), fade = 1.0 - smoothstep(0.03, 0.12, av); alb *= (0.72 + 0.36 * texture(uNoise, vec2(u / 9.0, v / 0.9)).r) * mix(1.0, 0.82 + 0.36 * hash(vec2(id, 3.0)), fade) * (1.0 - 0.6 * lines(v, 0.16, 0.012, av));
  } else if (is(15.0)) {
    float r = u / 0.24, fr = 1.0 - smoothstep(0.25, 0.7, au / 0.24); alb *= (0.7 + 0.5 * dirt) * (0.9 + 0.2 * fine) * (1.0 + fr * (0.3 * sin(r * 6.2832) - 0.16 * step(0.82, fract(v / 0.34))));
  } else if (is(21.0)) alb *= 0.6 + 0.35 * dirt + 0.4 * texture(uNoise, vec2(u * 2.3, v / 6.0)).g;
  else if (is(22.0)) { vec2 q = vec2(u, v) / 0.5, id = floor(q); float fade = 1.0 - smoothstep(0.1, 0.35, max(au, av)); alb *= (0.76 + 0.34 * dirt) * mix(1.0, 0.86 + 0.26 * hash(id), fade) * (1.0 - 0.45 * max(lines(u, 0.5, 0.015, au), lines(v, 0.5, 0.015, av))); }
  else if (is(18.0)) alb *= (0.62 + 0.5 * dirt + 0.3 * fine) * (near > 0.0 ? mix(1.0, dot(detail(vPos.xz * 0.33, 7.0), vec3(0.333)), near) : 1.0);
  else if (is(9.0)) { metal = 0.16; alb *= (0.76 + 0.4 * dirt) * (1.0 - 0.28 * lines(u, 0.75, 0.05, au)); }
  else if (is(11.0)) { metal = 0.34; alb *= 0.75 + 0.5 * dirt; alb = mix(alb, vec3(0.10, 0.15, 0.115), smoothstep(0.45, 0.75, dirt) * 0.35 * smoothstep(-0.2, 0.9, n.y)); }
  else if (is(5.0)) { metal = 0.22; alb *= 0.8 + 0.3 * dirt; }
  else if (is(23.0)) alb *= 0.7 + 0.6 * fine;
  else if (is(24.0)) {
    // hedges: small leaves, each turned its own way, with dark gaps between them
    vec3 a = abs(n); vec2 q = (a.y > max(a.x, a.z) ? vPos.xz : vec2(a.x > a.z ? vPos.z : vPos.x, vPos.y)) / 0.036, c = floor(q); float fade = 1.0 - smoothstep(0.3, 1.0, length(fwidth(q))), top = -1.0; vec4 leaf = vec4(0.2, 0.0, 0.0, 0.0);
    if (fade > 0.0) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = c + vec2(i, j); float h = hash(g), t = 6.2832 * hash(g + 17.3), z = hash(g + 5.9), k = cos(t), m = sin(t); vec2 d = q - g - 0.5 - 0.6 * (vec2(h, z) - 0.5); d = vec2(d.x * k + d.y * m, d.y * k - d.x * m);
      if (z > top && abs(d.y) < 0.42 - 0.44 * d.x * d.x) { top = z; leaf = vec4(0.55 + 0.75 * z - 0.22 * smoothstep(0.07, 0.0, abs(d.y)), vec3(k, h - 0.5, m) * (0.35 + 0.5 * h)); }
    }
    alb *= (0.8 + 0.35 * dirt) * mix(vec3(0.74), leaf.x * mix(vec3(0.85, 0.95, 0.9), vec3(1.18, 1.08, 0.8), clamp(top, 0.0, 1.0)), fade); n = normalize(n + leaf.yzw * fade); gloss = 0.22 * fade * step(0.0, top);
  }
  else if (is(0.0)) alb *= 0.84 + 0.22 * dirt;

  // weather on what lies open
  float bare = smoothstep(0.9, 0.98, open), wet = vGround.x * bare;
  if (n.y > 0.4 && !is(7.0)) {
    alb *= mix(1.0, is(2.0) || is(13.0) ? 0.55 : 0.68, wet); gloss = max(gloss, wet * (is(2.0) || is(13.0) || is(22.0) ? 0.7 : 0.0) * (1.0 - smoothstep(1500.0, 6000.0, dist)));
    if (vGround.y < 8.0) alb = mix(alb, SNOW, snowAt(alt, vGround.y, dirt - 0.5) * smoothstep(0.4, 0.75, n.y) * bare * (is(2.0) || is(12.0) ? 0.3 : 0.92));
  }
  // The terrain's own shadow ends at its surface; a road in a cutting lies below it but still sees the sky.
  float inSun = smoothstep(0.55, 0.9, open), sh = 0.0;
  if (inSun > 0.0) sh = inSun * terrainShadow(vRel, alt + (open < 0.999 ? 12.0 : 0.0)) * cloudShadow(vRel) * shadeHere(vRel, n);
  vec3 sun = sunAt(alt), E = sun * sh; float nl = max(dot(n, uSunDir), 0.0), sky = open * open; sun *= gAir.x;
  if (is(20.0) || is(3.0) || is(24.0)) nl = max(nl, (is(24.0) ? 0.22 : 0.35) * max(uSunDir.y, 0.0));
  vec3 up = skyIrradiance(vec3(0.0, 1.0, 0.0)), bounce = vec3(0.12, 0.115, 0.09) * (sun * max(uSunDir.y, 0.0) * 0.6 + up) * (0.5 - 0.5 * n.y);
  vec3 c = alb / PI * (E * nl + (skyIrradiance(n) + bounce) * sky);
  float f = pow(1.0 - max(dot(n, V), 0.0), 5.0), shine = glass > 0.01 ? glass * (0.05 + 0.95 * f) * 1.6 : metal > 0.0 ? metal * (0.4 + 0.6 * f) : gloss * (0.02 + 0.98 * f);
  if (shine > 0.002 && sky > 0.01) {
    vec3 r = reflect(-V, n); float low = 1.0 - abs(r.y);
    vec3 dome = skyRadiance(normalize(vec3(r.x, abs(r.y) + 0.002, r.z))), land = vec3(0.12, 0.115, 0.09) / PI * (sun * max(uSunDir.y, 0.0) * 0.6 + up);
    vec3 env = mix(mix(land, dome, 0.5 * low * low * low * low * low * low), dome, smoothstep(-0.07, 0.07, r.y + tilt * 0.09)); if (metal > 0.0) env *= mix(vec3(1.0), alb / max(max(alb.r, alb.g), max(alb.b, 1e-3)), 0.7);
    c += env * shine * sky;
    if (glass > 0.01) c += E * pow(max(dot(r, uSunDir), 0.0), 900.0) * 14.0 * glass;
    else if (metal > 0.0) c += E * pow(max(dot(r, uSunDir), 0.0), 40.0) * metal * 0.5;
  }
  float r0 = uSpotMid.w > 0.0 ? distance(vRel.xz, uSpotMid.xz) : 1e3;
  if (flood > 0.0 || r0 < 12.0) {
    // the bowl of the stadium has floodlights of its own (cevgan/pitch.ts)
    bool bowl = inBowl(vRel); vec3 full = vec3(1.0, 0.87, 0.68) * uNight * 0.024 * (0.55 + 0.45 * n.y), warm = full * flood;
    if (r0 < 40.0) warm = mix(warm, uSpotAim.z < 1.0 ? (full * uSpotAim.z + spots(n)) * smoothstep(12.0, 6.6, r0) : warm + spots(n) * step(0.001, flood), uSpotMid.w);   // the flag is the same for a whole triangle, so the edge of the light is drawn here
    c += alb / PI * (bowl ? floodlight(vRel, n) + warm * 0.25 * (1.0 - uArena.w) : warm) * (0.9 + 0.2 * dirt);
  }
  c += lit * uNight;
  if (open < 0.97 || is(7.0)) {
    // lamps: rows along the crown, twelve metres apart
    c += alb / PI * vec3(1.0, 0.76, 0.47) * uLamp * (1.0 - open) * (0.78 + 0.22 * cos((v - 6.0) * 0.523599)) * (n.y < -0.4 ? 0.45 : 1.0);
    if (is(7.0)) c += base * mix(uLamp * 1.4, 0.05 * uNight, step(0.5, open));
  }
#ifdef FENCE
  fragColor = vec4(applyAir(c, vRel, alt), cov);
#else
  fragColor = vec4(applyAir(c, vRel, alt), 1.0);
#endif
}`;
