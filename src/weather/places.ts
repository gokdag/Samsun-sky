import { lonLatToWorld } from '../core/geo.ts';

/** A place whose weather is asked for. District centres carry the name used on the map. */
export interface Station {
  district: string | null;
  lon: number;
  lat: number;
  x: number;
  z: number;
}

/** District centres after OpenStreetMap, rounded to about a kilometre. */
const DISTRICTS: [string, number, number][] = [
  ['Alaçam', 35.6, 41.61], ['Asarcık', 36.23, 41.04], ['Atakum', 36.27, 41.33], ['Ayvacık', 36.63, 40.99], ['Bafra', 35.9, 41.57],
  ['Canik', 36.36, 41.27], ['Çarşamba', 36.73, 41.2], ['Havza', 35.67, 40.97], ['İlkadım', 36.33, 41.29], ['Kavak', 36.04, 41.08],
  ['Ladik', 35.9, 40.91], ['19 Mayıs', 36.08, 41.5], ['Salıpazarı', 36.82, 41.08], ['Tekkeköy', 36.46, 41.22], ['Terme', 36.97, 41.21],
  ['Vezirköprü', 35.46, 41.14], ['Yakakent', 35.53, 41.63],
];

/** Sea, mountains and the neighbourhood, so that no point of the province is far from an answer. */
const BETWEEN: [number, number][] = [
  [35.05, 41.17], [36.02, 41.37], [35.9, 40.76], // Kunduz, Nebiyan and Akdağ: weather at height
  [35.2, 41.9], [35.75, 41.85], [36.25, 41.8], [36.75, 41.65], [37.25, 41.5], [36.65, 41.42], // Black Sea
  [35.1, 41.45], [35.62, 41.36], [35.15, 40.88], [35.5, 40.72], [36.35, 40.78], [36.8, 40.72], [37.2, 40.9], [37.3, 41.18], [36.0, 41.23],
];

export const STATIONS: Station[] = [
  ...DISTRICTS.map(([district, lon, lat]) => ({ district, lon, lat, ...lonLatToWorld(lon, lat) })),
  ...BETWEEN.map(([lon, lat]) => ({ district: null, lon, lat, ...lonLatToWorld(lon, lat) })),
];
