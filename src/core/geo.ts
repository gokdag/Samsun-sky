/**
 * Geodesy for the Samsun world grid.
 *
 * The whole world lives in EPSG:5256 (TUREF / TM36): transverse Mercator on GRS80,
 * central meridian 36°E, scale 1.0, false easting 500 km. World axes are
 *   x = easting - ORIGIN_E   (metres east)
 *   y = elevation            (metres, EGM2008)
 *   z = ORIGIN_N - northing  (metres south)
 */
export const ORIGIN_E = 500000;
export const ORIGIN_N = 4567680;

export const ROOT_SIZE = 655360;
export const ROOT_X = 172320 - ORIGIN_E; // west edge of the root tile in world x
export const ROOT_Z = ORIGIN_N - 4895360; // north edge of the root tile in world z

const A = 6378137;
const F = 1 / 298.257222101;
const N1 = F / (2 - F);
const N2 = N1 * N1;
const N3 = N2 * N1;
const RECT = (A / (1 + N1)) * (1 + N2 / 4 + (N2 * N2) / 64);
const ALPHA = [N1 / 2 - (2 / 3) * N2 + (5 / 16) * N3, (13 / 48) * N2 - (3 / 5) * N3, (61 / 240) * N3];
const BETA = [N1 / 2 - (2 / 3) * N2 + (37 / 96) * N3, (1 / 48) * N2 + (1 / 15) * N3, (17 / 480) * N3];
const DELTA = [2 * N1 - (2 / 3) * N2 - 2 * N3, (7 / 3) * N2 - (8 / 5) * N3, (56 / 15) * N3];
const E2N = (2 * Math.sqrt(N1)) / (1 + N1);
const CM = (36 * Math.PI) / 180;
const RAD = Math.PI / 180;

/** Mean Earth radius and the effective radius that includes standard refraction (k = 0.13). */
export const EARTH_RADIUS = 6371000;
export const REFRACTED_RADIUS = EARTH_RADIUS / (1 - 0.13);

export interface LonLat {
  lon: number;
  lat: number;
}

/** Geographic degrees -> EPSG:5256 easting/northing (Krüger series, sub-millimetre here). */
export function lonLatToTM(lon: number, lat: number): [number, number] {
  const s = Math.sin(lat * RAD);
  const t = Math.sinh(Math.atanh(s) - E2N * Math.atanh(E2N * s));
  const dl = lon * RAD - CM;
  const xi = Math.atan2(t, Math.cos(dl));
  const eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let e = eta;
  let n = xi;
  for (let j = 1; j <= 3; j++) {
    e += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    n += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return [500000 + RECT * e, RECT * n];
}

export function tmToLonLat(easting: number, northing: number): LonLat {
  const xi = northing / RECT;
  const eta = (easting - 500000) / RECT;
  let x = xi;
  let e = eta;
  for (let j = 1; j <= 3; j++) {
    x -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    e -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(x) / Math.cosh(e));
  let lat = chi;
  for (let j = 1; j <= 3; j++) lat += DELTA[j - 1] * Math.sin(2 * j * chi);
  const lon = CM + Math.atan2(Math.sinh(e), Math.cos(x));
  return { lon: lon / RAD, lat: lat / RAD };
}

export function lonLatToWorld(lon: number, lat: number): { x: number; z: number } {
  const [e, n] = lonLatToTM(lon, lat);
  return { x: e - ORIGIN_E, z: ORIGIN_N - n };
}

export function worldToLonLat(x: number, z: number): LonLat {
  return tmToLonLat(x + ORIGIN_E, ORIGIN_N - z);
}

/** Meridian convergence: angle from true north to grid north (radians, east positive). */
export function gridConvergence(lon: number, lat: number): number {
  return Math.atan(Math.tan(lon * RAD - CM) * Math.sin(lat * RAD));
}

/** Apparent drop of a point at horizontal distance d below the local tangent plane. */
export function curvatureDrop(d: number): number {
  return (d * d) / (2 * REFRACTED_RADIUS);
}

export function formatLatLon(p: LonLat): string {
  const f = (v: number, pos: string, neg: string) => {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = (a - d) * 60;
    return `${d}° ${m.toFixed(2).padStart(5, '0')}′ ${v >= 0 ? pos : neg}`;
  };
  return `${f(p.lat, 'N', 'S')}  ${f(p.lon, 'E', 'W')}`;
}
