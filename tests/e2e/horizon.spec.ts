import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';

/**
 * The strongest check of the whole chain: horizons drawn by the app against horizons computed independently in
 * pipeline/skyline.py from another elevation model (Copernicus GLO-30) with geodesics on the WGS84 ellipsoid.
 */
test('mountain skylines stand where they do in reality', async () => {
  await promisify(execFile)('node', ['tools/skyline.mjs'], { timeout: 55_000 });
  const views = JSON.parse(readFileSync('docs/skyline.json', 'utf8')) as { name: string; relief_deg: number; rms_error_deg: number; worst_error_deg: number; best_azimuth_shift_deg: number }[];
  expect(views.length).toBe(4);
  for (const v of views) {
    expect(v.rms_error_deg, `${v.name}: height of the skyline in degrees`).toBeLessThan(0.1);
    expect(v.worst_error_deg, v.name).toBeLessThan(0.3);
    expect(Math.abs(v.best_azimuth_shift_deg), `${v.name}: direction in degrees`).toBeLessThan(0.08);
  }
});
