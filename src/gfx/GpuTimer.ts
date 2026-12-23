/** GPU time of whole frames through EXT_disjoint_timer_query_webgl2, read back a few frames later. */
export class GpuTimer {
  /** Milliseconds, smoothed; 0 until the first result or when unsupported. */
  ms = 0;
  readonly supported: boolean;
  /** It has delivered at least once. */
  works = false;
  readonly samples: number[] = [];
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.supported = !!this.ext;
  }

  begin(): void {
    if (!this.ext || this.active || this.pending.length > 6) return;
    this.active = this.gl.createQuery();
    if (this.active) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
  }

  end(): void {
    const { gl, ext } = this;
    if (!ext) return;
    if (this.active) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      this.pending.push(this.active);
      this.active = null;
    }
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift()!;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(q);
      if (gl.getParameter(ext.GPU_DISJOINT_EXT) || !(ns > 0)) continue;
      const ms = ns / 1e6;
      this.works = true;
      this.ms = this.ms ? this.ms + (ms - this.ms) * 0.08 : ms;
      this.samples.push(ms);
      if (this.samples.length > 4000) this.samples.splice(0, 2000);
    }
  }
}
