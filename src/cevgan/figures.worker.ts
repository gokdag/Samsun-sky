import { readFigures } from './figures.ts';

/** Fetches and unpacks the players away from the main thread, so that the flight does not stutter. */
self.onmessage = async (e: MessageEvent<string>) => {
  try {
    const res = await fetch(e.data);
    if (!res.ok) throw new Error(`${e.data}: ${res.status}`);
    const f = readFigures(await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const all = new Set<ArrayBuffer>();
    const find = (o: unknown): void => {
      if (ArrayBuffer.isView(o)) all.add(o.buffer as ArrayBuffer);
      else if (o && typeof o === 'object') Object.values(o).forEach(find);
    };
    find(f);
    postMessage(f, { transfer: [...all] });
  } catch (err) {
    postMessage({ error: String(err) });
  }
};
