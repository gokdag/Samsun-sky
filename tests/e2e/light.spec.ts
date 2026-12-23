import type { Engine } from '../../src/engine.ts';
import { expect, test } from './sky.ts';

interface Studio {
  engine: Engine;
  shot(v: Record<string, unknown>): Promise<{ jpeg: string }>;
}
const open = async (page: import('@playwright/test').Page) => {
  await page.goto('./?manual=1&size=960x540&quality=medium');
  await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 45_000 });
};

test('a low sun lights distant districts as well', async ({ sky }) => {
  await open(sky.page);
  // the city from the harbour at 06.45, sun 8 degrees high behind the viewer over the open sea
  const ratio = await sky.page.evaluate(async () => {
    const s = globalThis.__sky as unknown as Studio;
    const city = async () => {
      const { jpeg } = await s.shot({ lon: 36.3602, lat: 41.31, alt: 130, heading: 252, pitch: -1, fov: 22, date: '2026-07-28T03:45Z' });
      const b = await createImageBitmap(await (await fetch(jpeg)).blob());
      const c = new OffscreenCanvas(b.width, b.height).getContext('2d')!;
      c.drawImage(b, 0, 0);
      const d = c.getImageData(0, Math.round(b.height * 0.38), b.width, Math.round(b.height * 0.12)).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
      return sum / (d.length * 0.75);
    };
    s.engine.objects.enabled = true;
    const withShadows = await city();
    s.engine.objects.enabled = false;
    return withShadows / (await city());
  });
  expect(ratio, 'brightness of the far city with the shadows of trees and houses, against none').toBeGreaterThan(0.96);
  expect(ratio).toBeLessThan(1.02);
});

test('harbour water belongs to the sea, so nothing grows along the quays', async ({ sky }) => {
  await open(sky.page);
  const seen = await sky.page.evaluate(async () => {
    const src = '/src/data/tileformat.ts';
    const { readSections, tileUrl } = (await import(/* @vite-ignore */ src)) as typeof import('../../src/data/tileformat.ts');
    const buf = await (await fetch(tileUrl('/data/', 9, 278, 250))).arrayBuffer(); // the main mole of Samsun
    const { CLS } = readSections(buf);
    const b = await createImageBitmap(new Blob([new Uint8Array(buf, CLS.offset, CLS.length)], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(b.width, b.height).getContext('2d')!;
    c.drawImage(b, 0, 0);
    const d = c.getImageData(0, 0, b.width, b.height).data;
    const n: number[] = Array(16).fill(0);
    for (let i = 0; i < d.length; i += 4) n[d[i] & 15]++;
    return n;
  });
  expect(seen[15], 'paved quay').toBeGreaterThan(5000);
  expect(seen[0] + seen[11], 'sea and harbour basin').toBeGreaterThan(50000);
  expect(seen[10], 'river').toBe(0);
});
