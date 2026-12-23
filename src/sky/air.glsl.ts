/** Height of the middle clouds, metres. */
export const MIDDLE = 4300;

/**
 * The weather of the region as the shaders read it: a small map in four layers (sky/Air.ts).
 *   0  threshold of the low clouds, their base and top in km, middle clouds 0..1
 *   1  light below all clouds: direct sun 0..1, share of the sky covered, light of that cover, high clouds
 *   2  the same light above the low clouds, wetness of the ground 0..1
 *   3  haze per km beyond that of a clear day, height up to which it is even, depth of its decline, snow line, all in km
 */
export const AIR_GLSL = /* glsl */ `
uniform highp sampler2DArray uAir;
uniform vec4 uAirWin;                       // place of the camera on the map, 1 / its size in metres
vec4 air(vec2 rel, float layer) { return textureLod(uAir, vec3(rel * uAirWin.zw + uAirWin.xy, layer), 0.0); }
// light under the clouds at a place; w: 0 below the low clouds .. 1 above them
vec4 airAt(vec3 rel, float altitude) {
  vec4 a = air(rel.xz, 0.0); float up = a.x < -0.9 ? 0.0 : smoothstep(a.y, a.z, altitude * 1e-3);
  return vec4(mix(air(rel.xz, 1.0).xyz, air(rel.xz, 2.0).xyz, up), up);
}
`;

/** Lying snow. line: height of the snow line in km, spread: noise 0..1 that breaks up its edge. */
export const SNOW_GLSL = /* glsl */ `
const vec3 SNOW = vec3(0.80, 0.83, 0.87);
float snowAt(float altitude, float line, float spread) { return smoothstep(0.0, 0.16, altitude * 1e-3 - line + spread * 0.14); }
`;
