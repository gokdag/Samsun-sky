import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { curvatureDrop, formatLatLon, gridConvergence, lonLatToTM, lonLatToWorld, tmToLonLat, worldToLonLat } from '../../src/core/geo.ts';

// computed with PROJ 9 for EPSG:4326 -> EPSG:5256
const PROJ = JSON.parse(readFileSync(new URL('../fixtures/proj5256.json', import.meta.url), 'utf8')) as Record<string, { lon: number; lat: number; e: number; n: number }>;

describe('map projection (EPSG:5256)', () => {
  it.each(Object.entries(PROJ))('agrees with PROJ at %s', (_n, p) => {
    const [e, n] = lonLatToTM(p.lon, p.lat);
    const far = Math.abs(p.lon - 36) > 2.2; // beyond the zone the series loses precision, far outside the province
    expect(Math.hypot(e - p.e, n - p.n)).toBeLessThan(far ? 0.5 : 0.01);
  });
  it('survives a round trip to better than a centimetre', () => {
    for (let lon = 34.9; lon < 37.2; lon += 0.23) for (let lat = 40.8; lat < 41.8; lat += 0.17) {
      const [e, n] = lonLatToTM(lon, lat);
      const b = tmToLonLat(e, n);
      expect(Math.abs(b.lon - lon) * 84000).toBeLessThan(0.01);
      expect(Math.abs(b.lat - lat) * 111000).toBeLessThan(0.01);
    }
  });
  it('puts east on +x and north on -z', () => {
    const a = lonLatToWorld(36, 41.2);
    expect(lonLatToWorld(36.1, 41.2).x).toBeGreaterThan(a.x + 8000);
    expect(lonLatToWorld(36, 41.3).z).toBeLessThan(a.z - 11000);
    const b = worldToLonLat(a.x, a.z);
    expect(b.lon).toBeCloseTo(36, 6);
  });
  it('has the grid convergence of a transverse Mercator projection, below one degree here', () => {
    const rad = Math.PI / 180;
    for (const [lon, lat] of [[34.9, 41.1], [36, 41.3], [37.18, 41.1]]) {
      const c = gridConvergence(lon, lat);
      expect(c).toBeCloseTo(Math.atan(Math.tan((lon - 36) * rad) * Math.sin(lat * rad)), 4);
      expect(Math.abs(c)).toBeLessThan(1 * rad);
    }
  });
});

describe('curved Earth', () => {
  it('hides about 0.68 m at 10 km squared, refraction included', () => {
    expect(curvatureDrop(10000)).toBeCloseTo(((1 - 0.13) * 10000 ** 2) / (2 * 6371000), 2);
    expect(curvatureDrop(100000)).toBeCloseTo(682.8, 0);
  });
  it('writes coordinates the usual way', () => {
    expect(formatLatLon({ lon: 36.336, lat: 41.287 })).toMatch(/41[.,°].*36[.,°]/);
  });
});
