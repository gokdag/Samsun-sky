/** Height access shared by terrain, trees and shadows. Must match HeightField.sampleTile on the CPU. */
export const HEIGHT_GLSL = /* glsl */ `
uniform highp sampler2DArray uHeight;
float hTexel(ivec2 p, int l) { return texelFetch(uHeight, ivec3(clamp(p, ivec2(0), ivec2(258)), l), 0).r; }
vec4 cubicW(float t) {
  float t2 = t * t, t3 = t2 * t;
  return 0.5 * vec4(-t3 + 2.0 * t2 - t, 3.0 * t3 - 5.0 * t2 + 2.0, -3.0 * t3 + 4.0 * t2 + t, t3 - t2);
}
float heightCubic(vec2 uv, float layer) {
  vec2 f = clamp(uv, 0.0, 1.0) * 256.0 + 1.0; ivec2 i = ivec2(floor(f)); vec2 t = f - vec2(i); int l = int(layer + 0.5);
  vec4 x = cubicW(t.x), y = cubicW(t.y); float s = 0.0;
  for (int j = 0; j < 4; j++) {
    int r = i.y - 1 + j;
    s += y[j] * dot(x, vec4(hTexel(ivec2(i.x - 1, r), l), hTexel(ivec2(i.x, r), l), hTexel(ivec2(i.x + 1, r), l), hTexel(ivec2(i.x + 2, r), l)));
  }
  return s;
}
float heightLinear(vec2 uv, float layer) {
  vec2 f = clamp(uv, 0.0, 1.0) * 256.0 + 1.0; ivec2 i = ivec2(floor(f)); vec2 t = f - vec2(i); int l = int(layer + 0.5);
  return mix(mix(hTexel(i, l), hTexel(i + ivec2(1, 0), l), t.x), mix(hTexel(i + ivec2(0, 1), l), hTexel(i + ivec2(1, 1), l), t.x), t.y);
}
`;

export const TERRAIN_VS = /* glsl */ `
in vec3 position;                 // grid x, grid z (0..PATCH), skirt flag
in vec4 iNode; in vec4 iHgt; in vec4 iCol; in vec4 iDet; in vec4 iAux;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 uCam;                // camera world position, y = altitude
uniform vec2 uCamMod;             // camera xz modulo 8192 m, reduced in double precision on the CPU
uniform float uCurv;              // 1 / (2 * refracted Earth radius)
uniform float uSkirt;             // 0 for someone below the ground, who would see the skirts from behind
uniform sampler2DArray uDetail;
out vec3 vRel;                    // camera-relative position, curvature applied
out vec3 vWorld;                  // xz: world modulo 8192 m, y: elevation
out vec2 vUvH, vUvC, vUvD;
flat out vec4 vLayer;             // height, colour, detail layer, node level
flat out float vTexel, vUvPerM;
out vec4 vAir;                    // light under the clouds
out vec2 vGround;                 // wetness, snow line in km
//AIR
void main() {
  vec2 g = position.xy;
  float cell = iNode.z / PATCH;
  vec2 xz = iNode.xy + g * cell;
  float h0 = heightLinear(iHgt.xy + g / PATCH * iHgt.z, iHgt.w);
  float d = length(vec3(xz.x, h0 - uCam.y, xz.y));
  float k = clamp((d - iAux.x) / (iAux.y - iAux.x), 0.0, 1.0);
  g -= fract(g * 0.5) * 2.0 * k;  // collapse odd vertices onto the parent grid
  vec2 q = g / PATCH;
  xz = iNode.xy + g * cell;
  vec2 uv = iHgt.xy + q * iHgt.z;
  float h = iNode.w >= 7.0 ? heightCubic(uv, iHgt.w) : heightLinear(uv, iHgt.w);
  if (iDet.w >= 0.0 && iNode.w >= 8.0) {
    // Height posts stand 20 m apart, the shoreline is known to 2.5 m. Between a wet post and a cliff the surface would
    // climb while it is still water, so wet vertices take the level of the water and quays keep their full height.
    vec4 s = textureLod(uDetail, vec3(iDet.xy + q * iDet.z, iDet.w), 0.0);
    if (s.g > 0.31) {   // up to a few texels inland
      vec2 f = clamp(uv, 0.0, 1.0) * 256.0 + 1.0; ivec2 i = ivec2(floor(f)); int l = int(iHgt.w + 0.5);
      float level = min(min(hTexel(i, l), hTexel(i + ivec2(1, 0), l)), min(hTexel(i + ivec2(0, 1), l), hTexel(i + ivec2(1, 1), l)));
      int c = int(texelFetch(uDetail, ivec3(clamp(ivec2((iDet.xy + q * iDet.z) * 512.0), ivec2(0), ivec2(511)), int(iDet.w + 0.5)), 0).a * 255.0 + 0.5) & 15;
      if (s.g > 0.502) {
        // an inlet narrower than the posts has none of its own: look up to 50 m around for the water it belongs to
        if (h - level > 0.3) for (int j = 0; j < 36; j++) level = min(level, hTexel(i + ivec2(j % 6 - 2, j / 6 - 2), l));
        h = mix(h, min(h, level), smoothstep(0.3, 1.5, h - level));
      }
      else if (c == 15) h = max(h, 2.2);
      else if (c == 13) h = max(h, min(1.5, level + 1.5));
    }
  }
  // Far away one cell spans several posts, and a crest that runs between two vertices would be cut off. Points in the upper
  // part of their surroundings take the height of the highest post nearby. The reach depends on distance only, so patches of
  // different levels agree along their seams.
  float far = length(vec3(xz.x, uCam.y, xz.y)), ridge = smoothstep(4000.0, 7000.0, far);
  if (ridge > 0.0 && h > 1.0) {
    float r = far * 0.0056 / iNode.z * iHgt.z, lo = h, hi = h;
    for (int j = 0; j < 8; j++) {
      vec2 o = j < 4 ? vec2(float(j & 1) - 0.5, float(j >> 1) - 0.5) * 1.5 : vec2(float((j & 1) * 2 - 1) * float(1 - (j >> 1 & 1)), float((j & 1) * 2 - 1) * float(j >> 1 & 1));
      float s = heightLinear(uv + o * r, iHgt.w); lo = min(lo, s); hi = max(hi, s);
    }
    h = mix(h, hi, ridge * smoothstep(0.45, 0.8, (h - lo) / (hi - lo + 1.0)));
  }
  float drop = dot(xz, xz) * uCurv;
  vRel = vec3(xz.x, h - uCam.y - drop, xz.y);
  vAir = airAt(vRel, h); vGround = vec2(air(xz, 2.0).w, air(xz, 3.0).w);
  vWorld = vec3(uCamMod.x + xz.x, h, uCamMod.y + xz.y);
  vUvH = uv; vUvC = iCol.xy + q * iCol.z; vUvD = iDet.xy + q * iDet.z;
  vLayer = vec4(iHgt.w, iCol.w, iDet.w, iNode.w); vTexel = iAux.w; vUvPerM = iCol.z / iNode.z;
  vec3 p = vRel; p.y -= position.z * (4.0 + iNode.z * 0.035) * uSkirt;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const TERRAIN_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel; in vec3 vWorld; in vec2 vUvH, vUvC, vUvD;
flat in vec4 vLayer; flat in float vTexel, vUvPerM; in vec4 vAir; in vec2 vGround;
uniform sampler2DArray uSlope, uColor;
uniform sampler2DArray uDetail;
uniform float uColorScale, uTreeFar, uDebug;
uniform sampler2D uNoise;
//ATMO
//SHADOW
//WATER
//GROUND

// Sentinel-2 bands (B4, B3, B2) to linear sRGB as the eye would see it; derived in pipeline/bands.py
vec3 satColor(vec3 b) {
  return max(vec3(dot(b, vec3(0.8883, 0.3373, -0.2256)), dot(b, vec3(-0.0420, 0.8010, 0.2410)), dot(b, vec3(-0.0055, -0.4084, 1.4138))), vec3(0.0015));
}
// B-spline magnification: smooth where one satellite pixel covers many screen pixels.
vec3 colorCubic(vec2 uv, float layer) {
  vec2 p = uv * 512.0 - 0.5, f = fract(p); p -= f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (p - 0.5 + w1 / g0) / 512.0, h1 = (p + 1.5 + w3 / g1) / 512.0;
  return (textureLod(uColor, vec3(h0.x, h0.y, layer), 0.0).rgb * g0.x + textureLod(uColor, vec3(h1.x, h0.y, layer), 0.0).rgb * g1.x) * g0.y
       + (textureLod(uColor, vec3(h0.x, h1.y, layer), 0.0).rgb * g0.x + textureLod(uColor, vec3(h1.x, h1.y, layer), 0.0).rgb * g1.x) * g1.y;
}

void main() {
  gAir = vAir;
  float dist = length(vRel);
  vec3 V = -vRel / dist;
  vec3 slope = texture(uSlope, vec3((vUvH * 256.0 + 1.5) / 259.0, vLayer.x)).xyz;
  float svf = slope.z;
  vec4 mc = vLayer.y >= 0.0 ? texture(uColor, vec3(vUvC, vLayer.y)) : vec4(0.02, 0.05, 0.07, 1.0);
  vec3 macro = mc.rgb; float water = mc.a;
  vec2 gc = fwidth(vUvC) * 512.0;
  float mag = max(gc.x, gc.y);
  if (mag < 0.36 && vLayer.y >= 0.0) {
    // One satellite pixel now covers many screen pixels. Bend the lookup by a few metres of noise so that
    // magnified pixels turn into irregular patches instead of soft blobs; the mean position is unchanged.
    vec2 w = (texture(uNoise, vWorld.xz * (131.0 / 8192.0)).xy - 0.5) * 11.0 + (texture(uNoise, vWorld.zx * (520.0 / 8192.0)).yz - 0.5) * 5.0;
    macro = mix(colorCubic(vUvC + w * vUvPerM, vLayer.y), macro, smoothstep(0.18, 0.36, mag));
  }
  macro = satColor(macro * uColorScale);

  vec4 det = vec4(0.0); int cls = 0, wcls = 0, road = 0; float canopy = 0.0, shore = -32.0, sdRoad = -32.0;
  bool hasDet = vLayer.z >= 0.0;
  if (hasDet) {
    det = texture(uDetail, vec3(vUvD, vLayer.z));
    canopy = det.r * 51.0;
    float us = det.g * 255.0 - 128.0; shore = sign(us) * (min(abs(us), 100.0) + max(abs(us) - 100.0, 0.0) * 10.0) * 0.04 * vTexel;
    sdRoad = (det.b * 255.0 - 128.0) * 0.04 * vTexel;
    vec2 j = (textureLod(uNoise, vWorld.xz * (221.0 / 8192.0), 0.0).xy - 0.5) * 5.0;
    ivec2 t = clamp(ivec2(vUvD * 512.0 + j), ivec2(0), ivec2(511));
    int c = int(texelFetch(uDetail, ivec3(t, int(vLayer.z + 0.5)), 0).a * 255.0 + 0.5);
    float aa = max(fwidth(shore), 0.05);
    water = mix(clamp(shore / aa * 0.5 + 0.5, 0.0, 1.0), water, smoothstep(8.0, 20.0, vTexel));
    wcls = c & 15;
    if (water < 0.999 && shore > -9.0 && (wcls == 0 || wcls == 8 || wcls == 10 || wcls == 11)) {
      // the ragged lookup reached across the shoreline: ground takes the class a few metres inland
      vec3 e = vec3(1.5 / 512.0, 0.0, vLayer.z); vec2 up = vec2(textureLod(uDetail, vec3(vUvD - e.xy, e.z), 0.0).g - textureLod(uDetail, vec3(vUvD + e.xy, e.z), 0.0).g, textureLod(uDetail, vec3(vUvD - e.yx, e.z), 0.0).g - textureLod(uDetail, vec3(vUvD + e.yx, e.z), 0.0).g);
      c = int(texelFetch(uDetail, ivec3(clamp(ivec2(vUvD * 512.0 + up / max(length(up), 1e-4) * 2.2), ivec2(0), ivec2(511)), int(vLayer.z + 0.5)), 0).a * 255.0 + 0.5);
    }
    cls = c & 15; road = c >> 4;
  }

  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  float shadow = terrainShadow(vRel, vWorld.y) * cloudShadow(vRel);
  if (shadow > 0.0) {
    float cover, ob = objectShadowW(vRel, N, cover);
    if (cover < 1.0 && hasDet && vTexel < 11.0) {
      float j = textureLod(uNoise, gl_FragCoord.xy / 512.0, 0.0).a;
      ob = mix(canopyShadow(vUvD, vLayer.z, vTexel, 0.2, slope.xy, j, 9), ob, cover);
    } else ob = mix(1.0, ob, cover);
    shadow *= ob;
  }
  vec3 color;
  vec3 land = vec3(0.0), sea = vec3(0.0);
  if (water < 0.999) land = shadeGround(macro, N, V, dist, svf, shadow, canopy, cls, road, sdRoad, shore, hasDet);
  if (water > 0.001) {
    bool isSea = hasDet && vTexel < 6.0 ? wcls == 11 || (wcls != 8 && wcls != 10 && wcls != 9 && vWorld.y < 0.35) : vWorld.y < 0.35;   // lagoons lie at sea level too
    // What stands at the water's edge? Rollers break on a beach; along rubble mounds and walls the sea only laps, but its waves run right up to them.
    bool hard = hasDet && (wcls == 0 || wcls == 15);
    if (isSea && !hard && hasDet && vTexel < 6.0 && dist < 5000.0 && shore < 30.0) {
      vec3 e = vec3(2.5 / 512.0, 0.0, vLayer.z);
      vec2 up = vec2(textureLod(uDetail, vec3(vUvD - e.xy, e.z), 0.0).g - textureLod(uDetail, vec3(vUvD + e.xy, e.z), 0.0).g, textureLod(uDetail, vec3(vUvD - e.yx, e.z), 0.0).g - textureLod(uDetail, vec3(vUvD + e.yx, e.z), 0.0).g);
      vec2 at = vUvD * 512.0 + up / max(length(up), 1e-4) * (max(shore, 0.0) / vTexel + 1.8);
      int bank = int(texelFetch(uDetail, ivec3(clamp(ivec2(at), ivec2(0), ivec2(511)), int(vLayer.z + 0.5)), 0).a * 255.0 + 0.5) & 15;
      hard = bank == 13 || bank == 15;
    }
    // sheltered water: lakes stay calmer than the sea, and waves die out along the shore
    float energy = (isSea ? 1.0 : 0.5) * (hasDet && !hard ? smoothstep(-2.0, isSea ? 26.0 : 34.0, shore) * 0.7 + 0.3 : 1.0);
    float foam = 0.0;
    if (isSea && !hard && hasDet && vTexel < 6.0 && dist < 3500.0) {
      // surf: a few soft, broken lines that run ashore; the Black Sea is calm on a July morning
      vec2 q = vWorld.xz; float n = texture(uNoise, q * (47.0 / 8192.0) + uTime * 0.0015).g, n2 = texture(uNoise, q * (640.0 / 8192.0) - uTime * 0.006).b, n3 = texture(uNoise, q * (170.0 / 8192.0) + uTime * 0.003).r, surf = 0.0;
      for (float k = 0.0; k < 2.0; k += 1.0) {
        float phase = fract(uTime * 0.05 + k * 0.5 + n * 0.8), line = mix(15.0, -0.4, phase);
        float w = mix(0.25, 1.0, phase), a = smoothstep(0.1, 0.55, phase) * (1.0 - smoothstep(0.9, 1.0, phase));
        surf += a * smoothstep(w + 0.7, 0.0, abs(shore - line - (n3 - 0.5) * 6.0)) * smoothstep(0.44, 0.66, n3 * 0.45 + n2 * 0.55 + phase * 0.08);
      }
      surf += smoothstep(1.1, 0.0, shore) * 0.45 * smoothstep(0.38, 0.62, n2);
      foam = clamp(surf, 0.0, 0.7) * (1.0 - smoothstep(1200.0, 3200.0, dist));
    }
    sea = shadeWater(vRel, vWorld, macro, energy, vec2(0.0), shadow, foam);
  }
  color = mix(land, sea, water);
  color = applyAir(color, vRel, vWorld.y);
  if (uDebug > 0.5) {
    if (uDebug < 1.5) color = N * 0.5 + 0.5;
    else if (uDebug < 2.5) color = vec3(canopy / 30.0, water, sdRoad > 0.0 ? 1.0 : 0.0);
    else if (uDebug < 3.5) color = fract(vec3(vLayer.w * 0.37, vLayer.w * 0.61, vLayer.w * 0.17));
    else if (uDebug < 4.5) color = macro * 4.0;
    else if (uDebug < 5.5) color = vec3(0.0);                              // silhouette against the sky (tools/skyline.mjs)
    else color = vec3(shadow, svf, 0.0);
  }
  fragColor = vec4(color, 1.0);
}
`;
