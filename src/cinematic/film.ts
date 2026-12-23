import { lonLatToWorld } from '../core/geo.ts';

/**
 * The short film: one July day over the province, from sunrise at the harbour to sunset above the clouds.
 * Every camera position is a real coordinate and the light is computed for the stated time. "ride" shots are flown by the
 * same flight model and camera the player uses; "air" shots move a free camera along a curve.
 */
export interface Pose {
  /** Seconds from the start of the shot. */
  t: number;
  lon: number;
  lat: number;
  /** Metres above sea level. */
  alt: number;
  heading: number;
  pitch: number;
  roll?: number;
  fov: number;
}

export interface Ride {
  way: [lon: number, lat: number][];
  /** Height kept above ground or water in metres. */
  agl: number;
  speed: number;
  lead?: number;
  fov?: number;
  tilt?: number;
  sway?: number;
  /** Where the rider looks relative to the flight direction: seconds, degrees right, degrees up. */
  gaze?: [t: number, yaw: number, pitch: number][];
  /** Seconds flown before the shot begins. */
  pre?: number;
}

export interface Callout {
  from: number;
  to: number;
  lon: number;
  lat: number;
  /** Metres above sea level of the point that is marked. */
  alt: number;
  name: string;
  note?: string;
  water?: boolean;
}

export interface Grade {
  exposureBias: number;
  contrast: number;
  saturation: number;
  warmth: number;
  vignette: number;
  bloom: number;
}
export const NEUTRAL: Grade = { exposureBias: 1, contrast: 1, saturation: 1.18, warmth: 0, vignette: 0.16, bloom: 0.055 };

export interface Shot {
  id: string;
  seconds: number;
  utc: string;
  clouds: number;
  /** Seconds the clouds have drifted when the shot begins. */
  sky: number;
  grade?: Partial<Grade>;
  air?: Pose[];
  ride?: Ride;
  caption?: { from: number; to: number; name: string; note: string };
  /** The film's name, small, over the opening picture. */
  intro?: { from: number; to: number; note: string };
  callouts?: Callout[];
  /** Second at which the closing title appears. */
  title?: number;
}

/** Length of the dissolves between shots; every shot runs this much longer than its place in the cut. */
export const DISSOLVE = 0.5;

export const SHOTS: Shot[] = [
  {
    id: 'sahil', seconds: 4.2, utc: '2026-07-28T03:20Z', clouds: 0.29, sky: 40,
    grade: { exposureBias: 0.95, contrast: 1.05, warmth: 0.15 },
    air: [
      { t: 0, lon: 36.3655, lat: 41.3115, alt: 20, heading: 254, pitch: 2.8, fov: 43 },
      { t: 2.2, lon: 36.3612, lat: 41.3103, alt: 105, heading: 251, pitch: -0.8, fov: 45 },
      { t: 4.9, lon: 36.3553, lat: 41.3086, alt: 235, heading: 247, pitch: -5, fov: 47 },
    ],
    intro: { from: 0.55, to: 3.9, note: 'Karadeniz kıyısı, Türkiye' },
  },
  {
    id: 'liman', seconds: 4.4, utc: '2026-07-28T04:25Z', clouds: 0.31, sky: 700,
    grade: { contrast: 1.03 },
    ride: { way: [[36.3492, 41.3002], [36.3450, 41.3020], [36.3408, 41.3040], [36.3368, 41.3060], [36.3325, 41.3088]], agl: 64, speed: 104, fov: 60, tilt: 0.75, sway: 0.7 },
    caption: { from: 0.6, to: 4.2, name: 'Samsun Limanı', note: '07.25' },
  },
  {
    id: 'balik', seconds: 3.0, utc: '2026-07-28T04:35Z', clouds: 0.36, sky: 1200,
    grade: { exposureBias: 0.86, contrast: 1.04 },
    ride: { way: [[36.070, 41.5700], [36.0785, 41.5745], [36.0850, 41.5800], [36.0890, 41.5880], [36.0905, 41.5980]], agl: 14, speed: 66, fov: 60, tilt: 0.8, sway: 0.8 },
    caption: { from: 0.4, to: 2.85, name: 'Balık Gölü', note: 'Kızılırmak Deltası' },
  },
  {
    id: 'delta', seconds: 3.2, utc: '2026-07-28T06:30Z', clouds: 0.24, sky: 900,
    grade: { contrast: 1.05, warmth: 0.1 },
    air: [
      { t: 0, lon: 36.0290, lat: 41.5880, alt: 720, heading: 46, pitch: -13.5, fov: 49 },
      { t: 3.7, lon: 36.0365, lat: 41.5927, alt: 640, heading: 52, pitch: -12.5, fov: 49 },
    ],
    callouts: [
      { from: 0.3, to: 3.05, lon: 36.0693, lat: 41.6438, alt: 0, name: 'Cernek Gölü', water: true },
      { from: 0.5, to: 3.05, lon: 36.0885, lat: 41.6000, alt: 0, name: 'Balık Gölü', water: true },
    ],
  },
  {
    id: 'nebiyan', seconds: 3.5, utc: '2026-07-28T14:30Z', clouds: 0.24, sky: 0,
    grade: { contrast: 1.02 },
    ride: { way: [[36.0010, 41.3556], [35.9960, 41.3536], [35.9910, 41.3516], [35.9860, 41.3500], [35.9800, 41.3488]], agl: 56, speed: 72, fov: 61, tilt: 0.8, sway: 0.8 },
    caption: { from: 0.5, to: 3.3, name: 'Nebiyan Dağı', note: '17.30' },
  },
  {
    id: 'canik', seconds: 3.0, utc: '2026-07-28T15:00Z', clouds: 0.31, sky: 0,
    grade: { contrast: 1.03 },
    air: [
      { t: 0, lon: 36.6556, lat: 41.0580, alt: 1190, heading: 190, pitch: -13.5, fov: 50 },
      { t: 3.5, lon: 36.6545, lat: 41.0530, alt: 1120, heading: 187, pitch: -12.5, fov: 50 },
    ],
    caption: { from: 0.4, to: 2.85, name: 'Canik Dağları', note: 'Yeşilırmak, Suat Uğurlu Barajı' },
  },
  {
    id: 'gunbatimi', seconds: 5.0, utc: '2026-07-28T16:00Z', clouds: 0.42, sky: 3300,
    grade: { exposureBias: 0.72, contrast: 1.04, warmth: 0.2, vignette: 0.24 },
    air: [
      { t: 0, lon: 36.4000, lat: 41.4000, alt: 3150, heading: 226, pitch: -7, fov: 50 },
      { t: 5.6, lon: 36.3870, lat: 41.3920, alt: 3700, heading: 234, pitch: -4.5, fov: 50 },
    ],
    title: 0.9,
  },
];

const wrapDeg = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

export interface AirPose { x: number; y: number; z: number; heading: number; pitch: number; roll: number; fov: number }

/** Smooth curve through the poses: cubic Hermite with central differences, so speed never jumps. */
export function airPose(poses: Pose[], t: number): AirPose {
  const n = poses.length;
  const v = poses.map((p) => {
    const w = lonLatToWorld(p.lon, p.lat);
    return [w.x, p.alt, w.z, p.heading, p.pitch, p.roll ?? 0, Math.log(p.fov)];
  });
  for (let i = 1; i < n; i++) v[i][3] = v[i - 1][3] + wrapDeg(v[i][3] - v[i - 1][3]);
  const T = poses.map((p) => p.t);
  const slope = (i: number, k: number) => (i === 0 ? (v[1][k] - v[0][k]) / (T[1] - T[0]) : i === n - 1 ? (v[n - 1][k] - v[n - 2][k]) / (T[n - 1] - T[n - 2]) : (v[i + 1][k] - v[i - 1][k]) / (T[i + 1] - T[i - 1]));
  let i = 0;
  while (i < n - 2 && t > T[i + 1]) i++;
  const h = T[i + 1] - T[i];
  const u = (t - T[i]) / h;
  const [u2, u3] = [u * u, u * u * u];
  const o = v[0].map((_, k) => v[i][k] * (2 * u3 - 3 * u2 + 1) + slope(i, k) * h * (u3 - 2 * u2 + u) + v[i + 1][k] * (3 * u2 - 2 * u3) + slope(i + 1, k) * h * (u3 - u2));
  return { x: o[0], y: o[1], z: o[2], heading: o[3], pitch: o[4], roll: o[5], fov: Math.exp(o[6]) };
}

/** Rider's glance at a moment, eased between the given directions. */
export function gazeAt(g: NonNullable<Ride['gaze']>, t: number): { yaw: number; pitch: number } {
  if (t <= g[0][0]) return { yaw: g[0][1], pitch: g[0][2] };
  for (let i = 1; i < g.length; i++) {
    if (t > g[i][0]) continue;
    const u = (t - g[i - 1][0]) / (g[i][0] - g[i - 1][0]);
    const k = u * u * (3 - 2 * u);
    return { yaw: g[i - 1][1] + (g[i][1] - g[i - 1][1]) * k, pitch: g[i - 1][2] + (g[i][2] - g[i - 1][2]) * k };
  }
  const l = g[g.length - 1];
  return { yaw: l[1], pitch: l[2] };
}

export const FILM_SECONDS = SHOTS.reduce((s, x) => s + x.seconds, 0) + DISSOLVE;
