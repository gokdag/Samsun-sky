/** Medium and table parameterisation shared by all atmosphere passes. Lengths in kilometres. */
export const ATMO_MEDIUM = /* glsl */ `
const float PI = 3.14159265359;
const float Rg = 6360.0;
const float Rt = 6460.0;
const vec3 BETA_R = vec3(5.802, 13.558, 33.1) * 1e-3;
const vec3 BETA_O = vec3(0.650, 1.881, 0.085) * 1e-3;
uniform float uTurbidity;     // multiplies the clear-air aerosol load
uniform float uHaze;          // extra low marine haze, scattering per km at sea level
const float HAZE_H = 0.55;

struct Medium { vec3 scatR; float scatM; vec3 ext; };
Medium medium(float h) {
  h = max(h, 0.0);
  Medium m;
  float dm = exp(-h / 1.2) * uTurbidity;
  float dz = exp(-h / HAZE_H) * uHaze;
  m.scatR = BETA_R * exp(-h / 8.0);
  m.scatM = 3.996e-3 * dm + dz;
  m.ext = m.scatR + vec3(4.44e-3 * dm + dz * 1.06) + BETA_O * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  return m;
}
float phaseR(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float phaseM(float c) {
  // Cornette-Shanks forward lobe plus a weak backward lobe
  const float g = 0.78;
  float k = 3.0 / (8.0 * PI) * (1.0 - g * g) / (2.0 + g * g);
  float a = k * (1.0 + c * c) / pow(1.0 + g * g - 2.0 * g * c, 1.5);
  const float b = -0.22;
  float kb = 3.0 / (8.0 * PI) * (1.0 - b * b) / (2.0 + b * b);
  return mix(a, kb * (1.0 + c * c) / pow(1.0 + b * b - 2.0 * b * c, 1.5), 0.18);
}
float raySphere(float r, float mu, float R) {   // nearest positive hit or -1
  float d = r * r * (mu * mu - 1.0) + R * R;
  if (d < 0.0) return -1.0;
  float s = sqrt(d), a = -r * mu - s, b = -r * mu + s;
  return a > 0.0 ? a : (b > 0.0 ? b : -1.0);
}
vec2 transUv(float r, float mu) {
  float H = sqrt(Rt * Rt - Rg * Rg), rho = sqrt(max(0.0, r * r - Rg * Rg));
  float d = max(0.0, -r * mu + sqrt(max(0.0, r * r * (mu * mu - 1.0) + Rt * Rt)));
  float dn = Rt - r, dx = rho + H;
  return vec2((d - dn) / (dx - dn), rho / H);
}
`;

export const ATMO_LOOKUP = /* glsl */ `
uniform sampler2D uTransmittance;
uniform sampler2D uMulti;
vec3 sunTransmittance(float r, float mu) {
  // soft terminator over the solar disc
  float hz = -sqrt(max(0.0, 1.0 - (Rg / r) * (Rg / r)));
  return texture(uTransmittance, transUv(r, mu)).rgb * smoothstep(-0.0047, 0.0047, mu - hz);
}
vec3 multiScatter(float r, float mu) {
  return texture(uMulti, clamp(vec2(mu * 0.5 + 0.5, (r - Rg) / (Rt - Rg)), 0.016, 0.984)).rgb;
}
// In-scattered radiance (sun irradiance 1) and transmittance along a segment, energy-conserving integration.
vec4 march(vec3 org, vec3 dir, vec3 sun, float len, float steps, float jitter, out vec3 trans) {
  vec3 L = vec3(0.0); trans = vec3(1.0);
  float c = dot(dir, sun), pr = phaseR(c), pm = phaseM(c), t0 = 0.0;
  for (float i = 0.0; i < steps; i += 1.0) {
    float t1 = (i + 1.0) / steps; t1 = len * t1 * t1;
    float dt = t1 - t0, t = t0 + dt * jitter; t0 = t1;
    vec3 p = org + dir * t; float r = length(p); Medium m = medium(r - Rg);
    float mu = dot(p, sun) / r;
    vec3 S = sunTransmittance(r, mu) * (m.scatR * pr + m.scatM * pm) + multiScatter(r, mu) * (m.scatR + m.scatM);
    vec3 e = exp(-m.ext * dt);
    L += trans * (S - S * e) / max(m.ext, vec3(1e-7));
    trans *= e;
  }
  return vec4(L, dot(trans, vec3(1.0 / 3.0)));
}
`;

/** Everything a surface shader needs. Positions are camera-relative metres. */
export const ATMO_SURFACE = /* glsl */ `
uniform sampler2D uTransmittance;
uniform sampler2D uSkyView;
uniform sampler2D uAerial;
uniform sampler2D uIrradiance;
uniform vec3 uSunDir;          // towards the sun, world axes (x east, y up, z south)
uniform vec3 uSunE;            // solar irradiance scale
uniform float uCamAlt;         // metres above sea level
uniform vec2 uInvRes;
const float AP_SLICES = 32.0;
const float AP_RANGE = 220000.0;

vec3 sunAt(float altitude) {
  float r = Rg + max(altitude, 0.0) * 1e-3, mu = uSunDir.y;
  float hz = -sqrt(max(0.0, 1.0 - (Rg / r) * (Rg / r)));
  return uSunE * texture(uTransmittance, transUv(r, mu)).rgb * smoothstep(-0.0047, 0.0047, mu - hz);
}
vec2 octa(vec3 n) {
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 p = n.y >= 0.0 ? n.xz : (1.0 - abs(n.zx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.z >= 0.0 ? 1.0 : -1.0);
  return p * 0.5 + 0.5;
}
// Light below the clouds of the region, see airAt: x direct sun where no map of cloud shadows reaches, y share of the sky they cover,
// z their light as a share of all the light above them, w how far above the low clouds. As it stands here: an open sky.
vec4 gAir = vec4(1.0, 0.0, 0.0, 0.0);
const vec3 COOL = vec3(0.95, 1.0, 1.07);      // daylight below clouds is about 1000 K cooler than sun and sky together
vec3 openSky(vec3 n) { return texture(uIrradiance, (octa(n) * 15.0 + 0.5) / vec2(16.0, 18.0)).rgb; }
/** Sun and sky together on level ground without any clouds. */
vec3 daylight() { return texture(uIrradiance, vec2(0.5, 17.5 / 18.0)).rgb; }
uniform float uFlashLight;     // lightning: light it throws on everything below the clouds
vec3 skyIrradiance(vec3 n) { vec3 s = openSky(n) + vec3(0.75, 0.86, 1.0) * uFlashLight * (0.6 + 0.4 * n.y); return gAir.y > 0.0 ? mix(s, daylight() * COOL * gAir.z * (0.56 + 0.44 * n.y) + vec3(0.75, 0.86, 1.0) * uFlashLight * (0.6 + 0.4 * n.y), gAir.y) : s; }

vec2 skyUv(vec3 dir) {
  float r = Rg + max(uCamAlt, 1.0) * 1e-3;
  float vh = sqrt(max(r * r - Rg * Rg, 0.0)), beta = acos(clamp(vh / r, 0.0, 1.0)), zh = PI - beta;
  float za = acos(clamp(dir.y, -1.0, 1.0)), v;
  if (za < zh) v = 0.5 * (1.0 - sqrt(max(0.0, 1.0 - za / zh)));
  else v = 0.5 + 0.5 * sqrt(clamp((za - zh) / beta, 0.0, 1.0));
  vec2 a = normalize(dir.xz + vec2(1e-6, 0.0)), b = normalize(uSunDir.xz + vec2(1e-6, 0.0));
  float u = sqrt(clamp(-0.5 * dot(a, b) + 0.5, 0.0, 1.0));
  return clamp(vec2(u, v), vec2(0.5 / 192.0, 0.5 / 128.0), 1.0 - vec2(0.5 / 192.0, 0.5 / 128.0));
}
// Seen from below a wide deck of clouds is darkest at the horizon (standard overcast sky of the CIE); from above it is evenly white.
float overcast(float dy) { return dy < 0.0 ? 1.0 : 0.43 + 0.86 * dy; }
vec3 skyRadiance(vec3 dir) { vec3 s = texture(uSkyView, skyUv(dir)).rgb; return gAir.y > 0.0 ? mix(s, daylight() * COOL * gAir.z / PI * overcast(max(dir.y, 0.0)), gAir.y) : s; }

float columnDensity(float h0, float h1, float H) {
  float d = h1 - h0;
  return abs(d) < 1.0 ? exp(-h0 / H) : H * (exp(-h0 / H) - exp(-h1 / H)) / d;
}
vec3 pathTransmittance(float h0, float h1, float dist) {
  h0 = max(h0, 0.0); h1 = max(h1, 0.0);
  float s = dist * 1e-3;
  vec3 od = BETA_R * columnDensity(h0, h1, 8000.0) + vec3(4.44e-3 * uTurbidity * columnDensity(h0, h1, 1200.0) + 1.06 * uHaze * columnDensity(h0, h1, HAZE_H * 1000.0));
  return exp(-od * s);
}
vec3 aerialInscatter(vec2 uv, float dist) {
  float w = sqrt(clamp(dist / AP_RANGE, 0.0, 1.0)) * AP_SLICES - 0.5;
  float near = clamp((w + 0.5) * 1.0, 0.0, 1.0);
  w = clamp(w, 0.0, AP_SLICES - 1.0);
  float a = floor(w), b = min(a + 1.0, AP_SLICES - 1.0);
  vec2 q = clamp(uv, 0.5 / 32.0, 1.0 - 0.5 / 32.0);
  vec3 A = texture(uAerial, vec2((a + q.x) / AP_SLICES, q.y)).rgb, B = texture(uAerial, vec2((b + q.x) / AP_SLICES, q.y)).rgb;
  return mix(A, B, w - a) * near * near;
}
#ifndef VERTEX_STAGE
/** Attenuate a radiance and add the air light between it and the camera. */
vec3 applyAir(vec3 color, vec3 rel, float altitude) {
  float d = length(rel);
  return color * pathTransmittance(uCamAlt, altitude, d) + aerialInscatter(gl_FragCoord.xy * uInvRes, d);
}
#endif
`;
