/**
 * Water surface: measured colour below, wind-driven waves and physically based reflection above.
 *
 * Wave slopes come from a tileable spectrum texture (gfx/waves.ts) sampled at four incommensurate scales.
 * Its mip chain stores the mean slope, and the slope variance each level has lost feeds the sun glitter,
 * so the glitter road stays the right width from ten metres to a hundred kilometres without shimmering.
 */
export const WATER_GLSL = /* glsl */ `
uniform float uTime;
uniform vec2 uWind;               // wind direction * strength (0.65 in a light breeze of 5 m/s)
uniform sampler2D uWaves;         // slope x, slope z, slope x^2 + z^2 (all biased), height
const float WAVE_S = 0.6;         // slope range of the texture


// World xz arrives modulo 8192 m, so every pattern must repeat exactly over 8192 m along both axes.
// A layer is laid out on the integer lattice direction (a, b) with m repeats: tile = 8192 / (m |ab|).
vec3 waveLayer(vec2 p, vec2 ab, float m, float speed, vec2 drift, float amp) {
  float len = length(ab), size = 8192.0 / (m * len); vec2 dir = ab / len, per = vec2(-dir.y, dir.x);
  p -= drift;
  vec4 t = texture(uWaves, vec2(dot(p, dir) - speed * uTime, dot(p, per)) / size);
  vec2 s = (t.xy * 2.0 - 1.0) * WAVE_S; float v = max(0.0, t.z * WAVE_S * WAVE_S - dot(s, s));   // variance hidden inside the footprint
  return vec3((s.x * dir + s.y * per) * amp, v * amp * amp);
}
/** energy: 1 = open sea, 0 = mirror. variance = unresolved slope variance. */
vec2 waveSlope(vec2 p, float energy, vec2 flow, out float variance) {
  vec2 f = flow * uTime;
  vec3 a = waveLayer(p, vec2(2.0, 1.0), 31.0, 3.9, f, 0.17);           // 118 m tile, waves of 3..59 m
  vec3 b = waveLayer(p + 31.7, vec2(3.0, -1.0), 59.0, 2.5, f, 0.30);   //  44 m
  vec3 c = waveLayer(p + 11.3, vec2(1.0, 1.0), 337.0, 1.35, f, 0.54);  //  17 m
  vec3 d = waveLayer(p + 5.1, vec2(4.0, 1.0), 373.0, 0.70, f, 0.56);   //   5.3 m
  // cat's paws: gusts roughen some patches and leave others slick
  float gust = texture(uNoise, p * (4.0 / 8192.0) + vec2(2.0, 1.0) * uTime * 0.0006).r * 0.65 + texture(uNoise, p.yx * (15.0 / 8192.0) - uTime * 0.002).g * 0.35;
  gust = mix(0.5, 1.4, smoothstep(0.3, 0.7, gust)) * (0.55 + 0.7 * length(uWind));
  float e = energy * gust, big = energy * energy, mid = mix(big, energy, 0.35);     // long waves need fetch
  variance = a.z * big * big + b.z * mid * mid + (c.z + d.z) * e * e + 0.0002 + 0.004 * e * e;
  return a.xy * big + b.xy * mid + (c.xy + d.xy) * e;
}
vec3 shadeWater(vec3 rel, vec3 world, vec3 body, float energy, vec2 flow, float shadow, float foam) {
  float dist = length(rel); vec3 V = -rel / dist; float var_;
  vec2 sl = waveSlope(world.xz, energy, flow, var_); var_ += vGround.x * 0.004;                          // drops roughen the surface
  // waves seen at a grazing angle hide their far sides: lean the mean normal to the viewer
  vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y)); float g = dot(N, V);
  if (g < 0.03) N = normalize(N + V * (0.03 - g));
  float nv = clamp(dot(N, V), 0.02, 1.0), sigma = sqrt(var_);
  vec3 R = reflect(-V, N); R.y = max(R.y, 0.0) + sigma * 0.55 * (1.0 - nv) + 0.004; R = normalize(R);
  float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));   // Bruneton 2010
  vec3 E = sunAt(world.y) * shadow, amb = skyIrradiance(vec3(0.0, 1.0, 0.0));
  vec3 H = normalize(uSunDir + V); float a2 = max(var_ * 1.6, 0.0006), nh = max(dot(N, H), 1e-3), t2 = (1.0 - nh * nh) / (nh * nh);
  float D = exp(-t2 / a2) / (PI * a2 * nh * nh * nh * nh), Fs = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0), nl = max(uSunDir.y, 0.0);
  vec3 spec = E * min(D * Fs / (4.0 * max(nv, 0.1)), 22.0) * step(0.0, uSunDir.y);
  vec3 under = body / PI * (E * nl * 1.05 + amb) * (1.0 - F);
  vec3 col = under + skyRadiance(R) * F + spec;
  return mix(col, vec3(0.66) / PI * (E * nl + amb), foam);
}
`;
