import { ExternalTexture, type WebGLRenderer } from 'three';

export interface TileArraySpec {
  size: number;
  layers: number;
  internalFormat: number;
  format: number;
  type: number;
  mips: number;
  linear: boolean;
  anisotropy?: number;
}

/**
 * Immutable-storage 2D array texture addressed by layer.
 * One layer per resident tile lets the whole terrain draw in a single instanced call.
 */
export class TileArray {
  readonly texture: ExternalTexture;
  readonly bytes: number;
  private readonly handle: WebGLTexture;
  private readonly free: number[] = [];

  constructor(private readonly renderer: WebGLRenderer, readonly spec: TileArraySpec) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const T = gl.TEXTURE_2D_ARRAY;
    this.handle = gl.createTexture()!;
    renderer.state.activeTexture(gl.TEXTURE0);
    renderer.state.bindTexture(T, this.handle);
    gl.texStorage3D(T, spec.mips, spec.internalFormat, spec.size, spec.size, spec.layers);
    gl.texParameteri(T, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(T, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, spec.linear ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, spec.mips > 1 ? gl.LINEAR_MIPMAP_LINEAR : spec.linear ? gl.LINEAR : gl.NEAREST);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext && spec.anisotropy && spec.mips > 1) gl.texParameterf(T, ext.TEXTURE_MAX_ANISOTROPY_EXT, spec.anisotropy);
    const err = gl.getError();
    if (err !== gl.NO_ERROR) throw new Error(`tile array ${spec.size}px x ${spec.layers} failed: 0x${err.toString(16)}`);
    this.texture = new ExternalTexture(this.handle);
    for (let i = spec.layers - 1; i >= 0; i--) this.free.push(i);
    const bpp = spec.internalFormat === gl.RGBA16F ? 8 : 4;
    this.bytes = Math.round(spec.size * spec.size * spec.layers * bpp * (spec.mips > 1 ? 4 / 3 : 1));
  }

  alloc(): number {
    return this.free.length ? this.free.pop()! : -1;
  }
  release(layer: number): void {
    this.free.push(layer);
  }
  get available(): number {
    return this.free.length;
  }

  /** levels[i] holds mip i, tightly packed. */
  upload(layer: number, levels: ArrayBufferView[]): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const s = this.spec;
    this.renderer.state.activeTexture(gl.TEXTURE0);
    this.renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, this.handle);
    // three r188 mirrors unpack state; going through its setter keeps that mirror truthful.
    const store = (this.renderer.state as unknown as { pixelStorei(name: number, value: number | boolean): void }).pixelStorei;
    store(gl.UNPACK_FLIP_Y_WEBGL, false);
    store(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    store(gl.UNPACK_ALIGNMENT, 4);
    store(gl.UNPACK_ROW_LENGTH, 0);
    for (let i = 0; i < Math.min(levels.length, s.mips); i++) {
      const n = Math.max(1, s.size >> i);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, i, 0, 0, layer, n, n, 1, s.format, s.type, levels[i]);
    }
  }

  /** Copy the currently bound render target into one layer. */
  copyFromFramebuffer(layer: number): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.renderer.state.activeTexture(gl.TEXTURE0);
    this.renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, this.handle);
    gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, 0, 0, this.spec.size, this.spec.size);
  }
  generateMipmaps(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.renderer.state.activeTexture(gl.TEXTURE0);
    this.renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, this.handle);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  dispose(): void {
    (this.renderer.getContext() as WebGL2RenderingContext).deleteTexture(this.handle);
  }
}
