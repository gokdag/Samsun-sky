import { lonLatToWorld } from '../core/geo.ts';
import type { Lang } from '../app/strings.ts';
import { Route } from './Autopilot.ts';

interface Leg {
  name: Record<Lang, string>;
  /** Height kept above ground or water, in metres. */
  agl: number;
  speed: number;
  way: [lon: number, lat: number][];
}

/** Legs follow real features: coastlines, river courses, valleys and ridges. */
const LEGS: Leg[] = [
  { name: { tr: 'Samsun kıyısı', en: 'Samsun waterfront' }, agl: 170, speed: 62, way: [[36.386, 41.302], [36.352, 41.305], [36.326, 41.322], [36.29, 41.345], [36.24, 41.36], [36.19, 41.385]] },
  { name: { tr: 'Kızılırmak Deltası', en: 'Kızılırmak Delta' }, agl: 75, speed: 58, way: [[36.112, 41.548], [36.095, 41.575], [36.088, 41.6], [36.08, 41.63], [36.062, 41.655], [36.03, 41.685], [35.99, 41.71], [35.958, 41.735]] },
  { name: { tr: 'Nebiyan Dağı', en: 'Mount Nebiyan' }, agl: 130, speed: 62, way: [[36.06, 41.4], [36.02, 41.375], [35.985, 41.35], [35.955, 41.325], [35.92, 41.31]] },
  { name: { tr: 'Altınkaya Barajı ve Şahinkaya', en: 'Altınkaya reservoir and Şahinkaya' }, agl: 110, speed: 50, way: [[35.3601, 41.2535], [35.3723, 41.2533], [35.382, 41.2582], [35.3886, 41.2615], [35.3924, 41.2631], [35.397, 41.263], [35.401, 41.2642], [35.4038, 41.2668], [35.4047, 41.27], [35.4075, 41.2727], [35.4113, 41.2741], [35.4152, 41.2753], [35.4187, 41.2774], [35.4264, 41.2826], [35.4388, 41.2826], [35.4512, 41.2827], [35.4613, 41.2785]] },
  { name: { tr: 'Yeşilırmak Vadisi', en: 'Yeşilırmak valley' }, agl: 170, speed: 66, way: [[36.632, 41.085], [36.64, 41.05], [36.645, 41.015], [36.64, 40.985], [36.638, 40.95]] },
  { name: { tr: 'Ladik Gölü ve Akdağ', en: 'Lake Ladik and Akdağ' }, agl: 160, speed: 64, way: [[36.075, 40.935], [36.03, 40.915], [35.99, 40.9], [35.95, 40.88], [35.91, 40.865]] },
];

export function tourRoute(i: number): { route: Route; agl: number; speed: number; name: Record<Lang, string> } {
  const leg = LEGS[i % LEGS.length];
  return { route: new Route(leg.way.map(([lon, lat]) => ({ ...lonLatToWorld(lon, lat), y: 0 })), 20), agl: leg.agl, speed: leg.speed, name: leg.name };
}
