import { readModel } from './monument.ts';

/** Fetches and unpacks a statue away from the main thread, so that the flight does not stutter. */
self.onmessage = async ({ data: [url, priority] }: MessageEvent<[string, RequestPriority]>) => {
  try {
    const res = await fetch(url, { priority });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const m = readModel(await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    postMessage(m, { transfer: m.levels.flat().flatMap((p) => [p.pos.buffer, p.nor.buffer, p.uv.buffer, p.index.buffer, ...(p.tint ? [p.tint.buffer] : [])] as ArrayBuffer[]) });
  } catch (err) {
    postMessage({ error: String(err) });
  }
};
