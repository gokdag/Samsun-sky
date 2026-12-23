import { BufferAttribute, BufferGeometry, GLSL3, LessEqualDepth, Mesh, RawShaderMaterial, type IUniform } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from './atmosphere.glsl.ts';

/** Sky and solar disc behind everything, drawn at the far plane after the landscape. */
export function createSky(shared: Record<string, IUniform>, reversed: boolean): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const m = new RawShaderMaterial({
    glslVersion: GLSL3,
    depthWrite: false,
    depthFunc: LessEqualDepth,
    uniforms: shared,
    defines: { FAR_Z: reversed ? '0.0' : '1.0' },
    vertexShader: PRECISION + /* glsl */ `
in vec3 position; uniform mat4 uInvViewProj; out vec3 vDir;
void main() { vec4 q = uInvViewProj * vec4(position.xy, 0.5, 1.0); vDir = q.xyz / q.w; gl_Position = vec4(position.xy, FAR_Z, 1.0); }`,
    fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + /* glsl */ `
in vec3 vDir; layout(location = 0) out vec4 fragColor;
uniform sampler2D uNoise; uniform vec3 uCam; uniform float uCirrus, uTime;
uniform sampler2D uCirrusTex;
// thin ice cloud at 8.6 km, combed by the upper wind
float cirrus(vec2 p) { p = mat2(0.83, -0.56, 0.56, 0.83) * p + vec2(uTime * 14.0, 0.0); return texture(uCirrusTex, p / 140000.0).r; }
void main() {
  vec3 d = normalize(vDir), c = skyRadiance(d);
  if (uCirrus > 0.0 && d.y > 0.02 && uCamAlt < 8000.0) {
    float a = max((1.0 - d.y * d.y) * 6.8e-8, 1e-12), t = (-d.y + sqrt(d.y * d.y + 4.0 * a * (8600.0 - uCamAlt))) / (2.0 * a);
    float k = cirrus(uCam.xz + d.xz * t) * uCirrus * smoothstep(0.02, 0.16, d.y) * 0.55, m = dot(d, uSunDir);
    vec3 lit = (sunAt(8600.0) * (0.045 + 0.30 * pow(max(m, 0.0), 14.0) + 0.05 * m * m) + skyIrradiance(vec3(0.0, 1.0, 0.0)) * 0.13);
    c = mix(c, lit * pathTransmittance(uCamAlt, 8600.0, t) + c * 0.35, k);
  }
  float r = Rg + uCamAlt * 1e-3, g = raySphere(r, d.y, Rg);
  if (g < 0.0) {
    float a = acos(clamp(dot(d, uSunDir), -1.0, 1.0)), x = a / 0.00465;
    float disc = smoothstep(1.06, 0.94, x) * (0.35 + 0.65 * sqrt(max(0.0, 1.0 - x * x)));
    c += uSunE * texture(uTransmittance, transUv(r, d.y)).rgb * disc * 900.0;
  }
  fragColor = vec4(c, 1.0);
}`,
  });
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
}
