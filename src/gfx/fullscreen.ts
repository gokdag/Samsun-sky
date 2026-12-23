import { BufferAttribute, BufferGeometry, Mesh, OrthographicCamera, RawShaderMaterial, Scene, type IUniform, type WebGLRenderer, type WebGLRenderTarget, GLSL3, NoBlending, type Blending } from 'three';

const geometry = new BufferGeometry();
geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

export const FULLSCREEN_VS = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.5, 1.0); }
`;

export const PRECISION = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler3D;
precision highp sampler2DShadow;
`;

/** A shader drawn over a whole render target. */
export class Pass {
  readonly material: RawShaderMaterial;
  private readonly scene = new Scene();

  constructor(fragment: string, readonly uniforms: Record<string, IUniform>, opts: { blending?: Blending; defines?: Record<string, string | number>; transparent?: boolean; outputs?: string } = {}) {
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: PRECISION + FULLSCREEN_VS,
      fragmentShader: PRECISION + (opts.outputs ?? 'layout(location = 0) out vec4 fragColor;\n') + 'in vec2 vUv;\n' + fragment,
      uniforms,
      defines: opts.defines ?? {},
      depthTest: false,
      depthWrite: false,
      blending: opts.blending ?? NoBlending,
      transparent: opts.transparent ?? false,
    });
    const mesh = new Mesh(geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  render(renderer: WebGLRenderer, target: WebGLRenderTarget | null, layer?: number): void {
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target, layer);
    renderer.render(this.scene, camera);
    renderer.autoClear = auto;
  }

  dispose(): void {
    this.material.dispose();
  }
}
