/** Where the pitch of the 19 Mayıs Stadyumu lies in the world, and the light of its floodlights. */
import type { Vec } from './rules.ts';

/** Middle of the pitch in world metres, height of the grass above sea level, turn of the pitch clockwise from north. */
export const ARENA = { x: 38376.7289, y: 4.62, z: 1686.0326, turn: 0.012325 };
const C = Math.cos(ARENA.turn);
const S = Math.sin(ARENA.turn);

export const toWorld = (p: Vec): Vec => ({ x: ARENA.x + p.x * C - p.z * S, y: ARENA.y + p.y, z: ARENA.z + p.x * S + p.z * C });
export const toPitch = (p: Vec): Vec => ({ x: (p.x - ARENA.x) * C + (p.z - ARENA.z) * S, y: p.y - ARENA.y, z: -(p.x - ARENA.x) * S + (p.z - ARENA.z) * C });
/** Directions only. */
export const outOfPitch = (d: Vec): Vec => ({ x: d.x * C - d.z * S, y: d.y, z: d.x * S + d.z * C });
export const intoPitch = (d: Vec): Vec => ({ x: d.x * C + d.z * S, y: d.y, z: -d.x * S + d.z * C });
export const AXIS: [number, number] = [C, S];

/** Lower side of the edge of the roof above the grass. */
export const EDGE = 26.9;
/**
 * How high the land rises over the stadium in a direction (radians clockwise from north), as a slope: measured in the
 * elevation model with trees of 25 m on top. The hills in the south-west stand 669 m high 5.4 km away.
 */
export const horizon = (bearing: number): number => {
  const b = (((bearing * 180) / Math.PI) % 360 + 360) % 360;
  return b > 195 && b < 258 ? 0.124 : 0.09;
};

/** Four banks of floodlights under the edge of the roof. Assumed: no source says where the real ones hang. */
export const BANKS: readonly Vec[] = [{ x: -48, y: 26.4, z: -34 }, { x: 48, y: 26.4, z: -34 }, { x: -48, y: 26.4, z: 34 }, { x: 48, y: 26.4, z: 34 }];
/** Light on the grass in the middle, in the units of the sun (12 at noon): a hundredth of daylight, as in a real stadium. */
export const FLOOD = 0.115;

/** rel: a place relative to the camera. The light of the banks falls off with distance; the stands get what goes past the grass. */
export const ARENA_GLSL = /* glsl */ `
uniform vec4 uArena;        // middle of the pitch relative to the camera (x, z), its grass above the camera, floodlights 0..1
uniform vec2 uArenaAxis;    // cosine and sine of its turn
const vec3 BANK[4] = vec3[4](${BANKS.map((b) => `vec3(${b.x.toFixed(1)}, ${b.y.toFixed(1)}, ${b.z.toFixed(1)})`).join(', ')});
const vec3 LAMPLIGHT = vec3(1.0, 0.985, 0.95);
vec3 toArena(vec3 rel) { vec2 d = rel.xz - uArena.xy; return vec3(dot(d, uArenaAxis), rel.y - uArena.z, dot(d, vec2(-uArenaAxis.y, uArenaAxis.x))); }
// towards bank i, and its light on a surface that faces it
vec4 bank(int i, vec3 p) {
  // hooded and aimed at the grass: nothing goes up, and the stands get half
  vec3 l = BANK[i] - p; float d2 = dot(l, l); l *= inversesqrt(d2); vec2 q = abs(p.xz) / vec2(42.0, 62.0);
  float on = clamp((uArena.w - float(i) * 0.22) / 0.34, 0.0, 1.0);      // one after another, as in Floodlights.ts
  return vec4(l, on * on * (3.0 - 2.0 * on) * ${(FLOOD * 0.58).toFixed(4)} * 4100.0 / (d2 + 900.0) * smoothstep(0.0, 0.16, l.y) * mix(1.0, 0.5, smoothstep(0.98, 1.25, max(q.x, q.y))));
}
// inside the back wall of the stands and below the roof
bool inBowl(vec3 rel) { vec3 p = toArena(rel); vec2 q = abs(p.xz) / vec2(88.0, 105.0); return p.y < 33.0 && pow(q.x, 2.7) + pow(q.y, 2.7) < 1.0; }
vec3 outOfArena(vec3 d) { return vec3(d.x * uArenaAxis.x - d.z * uArenaAxis.y, d.y, d.x * uArenaAxis.y + d.z * uArenaAxis.x); }
vec3 floodlight(vec3 rel, vec3 n) {
  if (uArena.w <= 0.0) return vec3(0.0);
  vec3 p = toArena(rel), m = vec3(dot(n.xz, uArenaAxis), n.y, dot(n.xz, vec2(-uArenaAxis.y, uArenaAxis.x))); float e = 0.0;
  for (int i = 0; i < 4; i++) { vec4 b = bank(i, p); e += max(dot(m, b.xyz), 0.0) * b.w; }
  return LAMPLIGHT * (e + uArena.w * ${(FLOOD * 0.14).toFixed(4)} * (0.7 - 0.3 * n.y));      // and what grass and stands throw back
}
`;
