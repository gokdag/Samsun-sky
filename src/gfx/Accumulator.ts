import { FloatType, NearestFilter, RGBAFormat, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';
import { Pass } from './fullscreen.ts';

/** Averages several moments of one exposure in linear light: motion blur and edge smoothing for offline rendering. */
export class Accumulator {
  private readonly rt: WebGLRenderTarget[];
  private readonly pass = new Pass('uniform sampler2D uCur, uOld; uniform float uK; void main() { fragColor = vec4(mix(texture(uOld, vUv).rgb, min(texture(uCur, vUv).rgb, vec3(400.0)), uK), 1.0); }', { uCur: { value: null }, uOld: { value: null }, uK: { value: 1 } });
  private flip = 0;
  count = 0;

  constructor(private readonly renderer: WebGLRenderer, w: number, h: number) {
    this.rt = [0, 1].map(() => new WebGLRenderTarget(w, h, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false }));
  }

  begin(): void {
    this.count = 0;
  }

  add(image: Texture): Texture {
    const u = this.pass.uniforms;
    u.uCur.value = image;
    u.uOld.value = this.rt[this.flip].texture;
    u.uK.value = 1 / ++this.count;
    this.flip ^= 1;
    this.pass.render(this.renderer, this.rt[this.flip]);
    return this.rt[this.flip].texture;
  }

  dispose(): void {
    for (const t of this.rt) t.dispose();
    this.pass.dispose();
  }
}
