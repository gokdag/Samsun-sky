/** Land shading: satellite colour carries hue and brightness, materials add structure below 10 m. */
export const GROUND_GLSL = /* glsl */ `
uniform sampler2DArray uGround;            // colours, then normals
uniform float uBuildFar;
const int M_GRASS = 0, M_SCRUB = 1, M_FIELD = 2, M_FOREST = 3, M_CLIFF = 4, M_SAND = 5, M_ASPHALT = 6, M_GRAVEL = 7, M_MUD = 8, M_ROCK = 9;
// repeats per 8192 m, so that patterns stay continuous where the wrapped world coordinate jumps
float matRepeat(int m) { return m == 0 ? 3413.0 : m == 1 ? 546.0 : m == 2 ? 2048.0 : m == 3 ? 2560.0 : m == 4 ? 910.0 : m == 5 ? 372.0 : m == 6 ? 1638.0 : m == 7 ? 2730.0 : m == 8 ? 3151.0 : 136.0; }
// colour ratio (mean 1) and tangent normal + height; two scales blended to hide the repeat
void material(int m, vec2 p, float dist, out vec3 ratio, out vec3 nh) {
  float r = matRepeat(m) / 8192.0; vec2 u = p * r, v = vec2(5.0 * p.x + 3.0 * p.y, -3.0 * p.x + 5.0 * p.y) * floor(matRepeat(m) / 31.0) / 8192.0;
  vec3 b = texture(uGround, vec3(v, float(m))).rgb, q = texture(uGround, vec3(v, float(m + 10))).rgb;
  float k = max(clamp(dist * r / 60.0, 0.28, 0.75), smoothstep(60.0, 120.0, dist * r)); b *= b * 4.0;
  if (k < 1.0) {   // the fine scale; farther away it would average to nothing
    vec3 a = texture(uGround, vec3(u, float(m))).rgb, n = texture(uGround, vec3(u, float(m + 10))).rgb; a *= a * 4.0;
    b = mix(a, b, k); q = mix(n, q, k);
  }
  ratio = b; nh = vec3(q.xy * 2.0 - 1.0, q.z);
}
int classMaterial(int c) {
  return c == 1 || c == 2 || c == 14 ? M_FOREST : c == 3 ? M_SCRUB : c == 4 ? M_GRASS : c == 5 ? M_FIELD : c == 6 ? M_GRAVEL : c == 7 ? M_SCRUB : c == 9 ? M_MUD : c == 12 ? M_SAND : c == 13 ? M_ROCK : c == 15 ? M_ASPHALT : M_GRASS;
}
// Low vegetation as a height field in metres, four sizes from 12 m clumps to 35 cm tufts.
// Returns height 0..1 and the slope towards the sun, which is all the direct light needs.
vec2 relief(vec2 p, vec4 amp, vec2 toSun, float dist) {
  vec4 rep = vec4(42.0, 146.0, 512.0, 1463.0) / 8192.0, h = vec4(0.5), d = vec4(0.5); vec4 st = vec4(1.6, 0.5, 0.15, 0.05);
  vec2 fine = 1.0 - smoothstep(vec2(380.0, 110.0), vec2(800.0, 260.0), vec2(dist)); vec4 full = amp; amp.zw *= fine;
  h.x = texture(uNoise, p * rep.x).g; d.x = texture(uNoise, (p + toSun * st.x) * rep.x).g;
  h.y = texture(uNoise, p.yx * rep.y).g; d.y = texture(uNoise, (p + toSun * st.y).yx * rep.y).g;
  if (fine.x > 0.0) { h.z = texture(uNoise, p * rep.z).g; d.z = texture(uNoise, (p + toSun * st.z) * rep.z).g; }
  if (fine.y > 0.0) { h.w = texture(uNoise, p.yx * rep.w).g; d.w = texture(uNoise, (p + toSun * st.w).yx * rep.w).g; }
  return vec2(dot(h - 0.5, amp) / (dot(full, vec4(1.0)) * 0.55) + 0.5, dot((d - h) / st, amp));
}
vec4 reliefAmp(int c) {
  return c == 13 ? vec4(0.5, 0.5, 0.3, 0.05) : c == 15 ? vec4(0.0, 0.01, 0.01, 0.005) : c == 9 ? vec4(1.0, 1.1, 0.55, 0.16) : c == 3 ? vec4(0.8, 0.8, 0.42, 0.12) : c == 5 ? vec4(0.10, 0.12, 0.10, 0.05) : c == 6 ? vec4(0.05, 0.08, 0.08, 0.035) : c == 12 || c == 7 ? vec4(0.5, 0.26, 0.07, 0.02) : c == 1 || c == 2 || c == 14 ? vec4(0.2, 0.3, 0.2, 0.08) : vec4(0.35, 0.34, 0.2, 0.075);
}
// Rock faces are steeper than 20 m height posts can show. Bedding, joints and blocks in metres of relief; generic, not measured.
float crag(vec2 q) {
  vec2 w = texture(uNoise, vec2(q.x * (31.0 / 8192.0), q.y / 290.0)).rb - 0.5; float x = q.x / 8192.0 + w.x * 0.0085, y = q.y + w.y * 26.0;      // beds dip, joints wander
  return 5.2 * texture(uNoise, vec2(x * 19.0, y / 92.0)).r + 2.6 * texture(uNoise, vec2(x * 53.0, y / 260.0 + 0.3)).g + 1.1 * texture(uNoise, vec2(x * 131.0, y / 47.0)).b + 0.25 * texture(uNoise, vec2(x * 409.0, y / 17.0)).g;
}
// How much of a satellite pixel in a town is roof or paving, by its share of blue.
float paved(vec3 macro) { return smoothstep(0.58, 0.80, macro.b / max(macro.g, 1e-3)) * smoothstep(-0.02, 0.02, macro.r - macro.g * 0.95); }
vec3 shadeGround(vec3 macro, vec3 N, vec3 V, float dist, float svf, float shadow, float canopy, int cls, int road, float sdRoad, float shore, bool hasDet) {
  vec3 albedo = macro; float ao = 1.0; vec3 n = N;
  vec2 p = vWorld.xz;
  float green = smoothstep(-0.01, 0.03, macro.g - macro.r), paving = hasDet && cls == 6 ? paved(macro) * smoothstep(0.90, 0.96, N.y) : 0.0;
  float nearK = 1.0 - smoothstep(220.0, 1300.0, dist);
  // natural variation between the 10 m satellite pixel and the centimetre materials
  float midK = 1.0 - smoothstep(1800.0, 7000.0, dist);
  if (midK > 0.0) {
    float v1 = texture(uNoise, p * (47.0 / 8192.0)).g, v2 = texture(uNoise, p * (200.0 / 8192.0)).r, v3 = 0.5, v4 = 0.5;
    if (dist < 2200.0) { v3 = texture(uNoise, p.yx * (745.0 / 8192.0)).b; v4 = texture(uNoise, p * (97.0 / 8192.0)).b; }
    float rough = cls == 15 ? 0.25 : cls == 9 ? 1.5 : cls == 5 ? 0.55 : cls == 6 || cls == 12 ? 0.5 - 0.3 * paving : 1.0;
    float v = (v1 - 0.5) * 0.30 + (v2 - 0.5) * 0.42 + ((v3 - 0.5) * 0.45 + (v4 - 0.5) * 0.30) * (1.0 - smoothstep(400.0, 2200.0, dist));
    albedo *= max(0.35, 1.0 + midK * rough * v);
    // tufts lean to yellow, hollows to blue-green
    albedo *= mix(vec3(1.0), mix(vec3(0.93, 1.0, 1.04), vec3(1.09, 1.0, 0.84), clamp(v * 1.6 + 0.5, 0.0, 1.0)), midK * 0.8 * green);
  }
  float cliff = smoothstep(0.80, 1.45, length(N.xz) / max(N.y, 0.05)) * (1.0 - smoothstep(6000.0, 11000.0, dist)) * (hasDet && canopy > 2.0 ? 0.35 : 1.0);
  if (cliff > 0.0) {
    float wx = smoothstep(0.35, 0.65, abs(N.x) / (abs(N.x) + abs(N.z) + 1e-4)), h = 4.6;
    if (wx < 1.0) h = crag(vec2(p.x, vWorld.y)); if (wx > 0.0) h = mix(h, crag(vec2(p.y, vWorld.y)), wx);
    vec3 dx = dFdx(vRel), dy = dFdy(vRel), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1);
    vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2); float lim = abs(det) * 0.75 / max(length(g), 1e-6);
    N = normalize(abs(det) * N - g * min(1.0, lim) * cliff); n = N;
    float t = clamp((h - 3.7) / 1.9, 0.0, 1.0), l = dot(macro, vec3(0.3, 0.6, 0.1)); ao *= mix(1.0, mix(0.5, 1.0, t), cliff);
    vec3 stone = vec3(0.262, 0.240, 0.205) * mix(0.55, 1.25, t) * clamp(l / 0.16, 0.6, 1.4);                // grey limestone, brightness from the satellite
    albedo = mix(albedo, stone, cliff * mix(0.62, 0.2, green));
  }
  if (hasDet && cls == 15) {
    // Quays and moles: concrete. A 10 m pixel on a narrow mole is half water, so only part of its colour is kept.
    float y = texture(uNoise, p * (190.0 / 8192.0)).r, z = texture(uNoise, p.yx * (55.0 / 8192.0)).g, l = dot(macro, vec3(0.3, 0.6, 0.1));
    vec3 slab = vec3(0.300, 0.297, 0.285) * mix(0.70, 1.24, y * 0.6 + z * 0.4) * clamp(l / 0.17, 0.85, 1.3);
    float cap = (1.0 - smoothstep(1.2, 1.7, -shore)) * (1.0 - smoothstep(4.0, 9.0, vTexel));                // coping stones along the edge
    albedo = mix(mix(albedo, slab, 0.85), vec3(0.36, 0.355, 0.34), cap * 0.6);
  }
  if (hasDet && cls == 6) {
    // Between houses a 10 m pixel is mostly roof. Where the roofs are drawn, show paving and yards instead.
    // Tiles, concrete and asphalt reflect far more blue than dry grass and soil, so the pixel tells streets of shops from gardens.
    float l = dot(macro, vec3(0.3, 0.6, 0.1)), y = texture(uNoise, p * (160.0 / 8192.0)).r, slabs = texture(uNoise, p * (43.0 / 8192.0)).b;
    vec3 stone = mix(vec3(0.165, 0.158, 0.145), vec3(0.150, 0.150, 0.147) * mix(0.82, 1.22, smoothstep(0.40, 0.60, slabs)), paving);
    vec3 yard = mix(stone, mix(vec3(0.21, 0.185, 0.145), vec3(0.085, 0.105, 0.045), smoothstep(0.46, 0.6, y)), smoothstep(0.42, 0.58, texture(uNoise, p.yx * (71.0 / 8192.0)).g - 0.19 * paving));
    float k = mix(0.72, 0.86, paving) * (1.0 - smoothstep(uBuildFar * 0.35, uBuildFar * 0.9, dist)) * smoothstep(-0.02, 0.05, macro.r - macro.g * 0.95);
    albedo = mix(albedo, yard * clamp(l / 0.15, 0.6, 1.4), k);
  }
  if (nearK > 0.0) {
    int m = hasDet ? paving > 0.5 ? M_ASPHALT : classMaterial(cls) : M_GRASS;
    float steep = smoothstep(0.62, 1.0, length(N.xz) / max(N.y, 0.05));
    vec3 r, nh; material(m, p, dist, r, nh);
    if (steep > 0.01) { vec3 r2, n2; vec3 w = abs(N); vec2 q = w.x > w.z ? vWorld.zy : vWorld.xy; material(M_CLIFF, q, dist, r2, n2); r = mix(r, r2, steep); nh = mix(nh, n2, steep); }
    float lum = dot(r, vec3(0.3, 0.5, 0.2));
    albedo *= mix(vec3(1.0), mix(vec3(lum), r, 0.45), nearK * 0.9);
    n = normalize(N + vec3(nh.x, 0.0, -nh.y) * nearK * 0.75);
    ao *= mix(1.0, 0.55 + 0.45 * nh.z, nearK);
  }
  if (hasDet && cls == 13 && vWorld.y < 5.0 && shore > -70.0) {
    // Breakwaters are tipped quarry stone. A 10 m pixel on a mound this narrow is half water, so its colour says little.
    vec2 q = p * 0.5, c0 = floor(q), at = vec2(0.0), id = c0; float d1 = 9.0, d2 = 9.0;
    for (int k = 0; k < 9; k++) {
      vec2 o = vec2(float(k % 3) - 1.0, float(k / 3) - 1.0), c = mod(c0 + o, 4096.0), h = fract(sin(vec2(dot(c, vec2(12.71, 31.17)), dot(c, vec2(26.95, 18.33)))) * 4375.85), r = o + h - fract(q); float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; at = r; id = c; } else d2 = min(d2, d);
    }
    float fine = 1.0 - smoothstep(0.3, 1.1, length(fwidth(q))), tone = fract(sin(dot(id, vec2(7.13, 3.77))) * 431.7), gap = mix(0.8, smoothstep(0.0, 0.22, sqrt(d2) - sqrt(d1)), fine);
    albedo = mix(albedo, vec3(0.232, 0.226, 0.212) * mix(1.0, mix(0.55, 1.45, tone), fine) * mix(0.3, 1.0, gap), 0.85);
    n = normalize(N + vec3(-at.x, 0.0, -at.y) * 1.5 * fine); ao *= mix(0.45, 1.0, gap);
  }
  float sunSlope = 0.0;
  float relK = hasDet ? 1.0 - smoothstep(700.0, 2600.0, dist) : 0.0;
  if (relK > 0.0) {
    vec2 toSun = uSunDir.xz / max(length(uSunDir.xz), 1e-3), r = relief(p, reliefAmp(cls), toSun, dist);
    relK *= 1.0 - 0.8 * paving; sunSlope = r.y * relK; float hk = clamp(r.x, 0.0, 1.0);
    albedo *= mix(1.0, mix(0.62, 1.30, hk), relK * (cls == 5 || cls == 6 ? 0.5 : 1.0)); ao *= mix(1.0, mix(0.6, 1.0, hk), relK);
    albedo *= mix(vec3(1.0), mix(vec3(1.06, 0.98, 0.94), vec3(0.98, 1.02, 0.92), hk), relK * green);
  }
  // canopy seen from beyond the individual trees: relief of the measured crown surface
  if (hasDet && canopy > 1.0) {
    vec2 e = vec2(1.0 / 512.0, 0.0);
    float cx = texture(uDetail, vec3(vUvD + e.xy, vLayer.z)).r - texture(uDetail, vec3(vUvD - e.xy, vLayer.z)).r;
    float cz = texture(uDetail, vec3(vUvD + e.yx, vLayer.z)).r - texture(uDetail, vec3(vUvD - e.yx, vLayer.z)).r;
    float mean = textureLod(uDetail, vec3(vUvD, vLayer.z), 3.0).r * 51.0;
    float far = smoothstep(uTreeFar * 0.72, uTreeFar * 0.95, dist), fade = 1.0 - smoothstep(6.0, 22.0, vTexel);
    float k = smoothstep(1.0, 5.0, canopy) * fade;
    vec3 crown = normalize(vec3(-cx, 0.0, -cz) * 51.0 / (2.0 * vTexel) * 0.85 + N);
    n = normalize(mix(n, crown, k * far));
    float gap = clamp((canopy - mean) / 7.0 + 0.55, 0.0, 1.0);
    albedo *= mix(1.0, mix(0.62, 1.32, gap), k * far);
    // forest floor below drawn trees: shaded and brown
    albedo = mix(albedo, albedo * vec3(0.72, 0.58, 0.44), k * (1.0 - far)); ao *= mix(1.0, 0.5, k * (1.0 - far));
  }
  // roads
  if (hasDet && road > 0) {
    float aa = max(fwidth(sdRoad), 0.06), on = clamp(sdRoad / aa + 0.5, 0.0, 1.0) * (1.0 - smoothstep(4.0, 11.0, vTexel));
    bool dirt = road == 5 || road == 6;
    vec3 r, nh; int m = dirt ? M_GRAVEL : M_ASPHALT; material(m, p, dist, r, nh);
    vec3 base = road == 5 ? vec3(0.23, 0.19, 0.145) : road == 6 ? vec3(0.17, 0.155, 0.14) : road == 7 ? vec3(0.16, 0.16, 0.158) : road <= 2 ? vec3(0.092, 0.093, 0.097) : vec3(0.125, 0.122, 0.118);
    float wear = 0.85 + 0.3 * texture(uNoise, p * (330.0 / 8192.0)).g;
    vec3 surf = base * wear * mix(vec3(1.0), dirt ? r : pow(max(r, 0.05), vec3(0.45)), nearK);
    if (road <= 2 && dist < 900.0) { float w = max(0.07, aa * 0.5); surf = mix(surf, vec3(0.5), smoothstep(w + aa * 0.5, w - 0.03, abs(sdRoad - 0.5)) * min(1.0, 0.14 / w)); }
    albedo = mix(albedo, surf, on * (dirt ? 0.72 : 0.93)); n = normalize(mix(n, N, on * 0.85)); ao = mix(ao, 1.0, on); sunSlope *= 1.0 - on;
  }
  // damp margin along water
  if (hasDet && cls != 15) { float wet = smoothstep(-6.0, -0.3, shore) * (1.0 - smoothstep(3.0, 9.0, vTexel)); albedo *= mix(vec3(1.0), vec3(0.60, 0.61, 0.62), wet * 0.75); }
  float wet = vGround.x, gloss = 0.0;
  if (vGround.y < 8.0) {
    // Snow: patches at the snow line, closed above it. It slides off cliffs, sinks between crowns and is cleared from roads.
    float s1 = texture(uNoise, p * (23.0 / 8192.0)).r, s2 = texture(uNoise, p * (310.0 / 8192.0)).g, spread = (s1 - 0.5) * 1.6 + (s2 - 0.5) * 1.1;
    float k = snowAt(vWorld.y, vGround.y, spread) * smoothstep(0.62, 0.84, N.y);
    k *= hasDet && canopy > 1.0 ? mix(1.0, 0.45, smoothstep(1.0, 5.0, canopy)) : hasDet && road > 0 ? mix(1.0, 0.3, clamp(sdRoad + 0.5, 0.0, 1.0)) : hasDet && cls == 6 ? 0.7 : 0.94;
    albedo = mix(albedo, SNOW, k); ao = mix(ao, 1.0, k * 0.7); sunSlope *= 1.0 - 0.6 * k; wet *= 1.0 - k;
  }
  if (wet > 0.0) {
    // Rain fills the pores: the ground turns darker, and hard surfaces begin to mirror the sky.
    float hard = hasDet && (cls == 15 || (road > 0 && road < 5)) ? clamp(max(sdRoad + 0.5, cls == 15 ? 1.0 : 0.0), 0.0, 1.0) : hasDet && cls == 6 ? 0.4 : 0.0;
    albedo *= mix(1.0, mix(0.72, 0.55, hard), wet); gloss = wet * mix(0.06, 0.75, hard) * (1.0 - smoothstep(1500.0, 6000.0, dist));
    n = normalize(mix(n, N, gloss * 0.8));
  }

  vec3 E = sunAt(vWorld.y) * shadow;
  float nl = max((dot(n, uSunDir) - sunSlope * length(uSunDir.xz) * n.y) / sqrt(1.0 + sunSlope * sunSlope), 0.0);
  vec3 sky = skyIrradiance(n) * svf * ao;
  vec3 bounce = macro * (sunAt(vWorld.y) * gAir.x * max(uSunDir.y, 0.0) * 0.5 + skyIrradiance(vec3(0.0, 1.0, 0.0))) * (1.0 - svf) * 0.8;
  vec3 c = albedo / PI * (E * nl + sky + bounce);
  if (gloss > 0.0) { vec3 r = reflect(-V, n); r.y = abs(r.y) + 0.02; c += skyRadiance(normalize(r)) * (0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0)) * gloss * svf; }
  return c;
}
`;
