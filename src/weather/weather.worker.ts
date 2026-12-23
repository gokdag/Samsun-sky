import { collect, type Net } from './collect.ts';

const get = async (url: string): Promise<Response> => {
  const r = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};
const net: Net = {
  text: async (url) => (await get(url)).text(),
  picture: async (url) => {
    const blob = await (await get(url)).blob();
    if (!blob.type.startsWith('image/')) throw new Error(`${blob.type} instead of a picture`); // the service sends its complaints as text
    // the colours are measurements here: nothing may correct them
    const b = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(b.width, b.height).getContext('2d', { willReadFrequently: true })!;
    c.drawImage(b, 0, 0);
    return { width: b.width, height: b.height, data: c.getImageData(0, 0, b.width, b.height).data };
  },
};

onmessage = async () => {
  try {
    const weather = await collect(net);
    postMessage({ weather }, { transfer: [weather.data.buffer] });
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
