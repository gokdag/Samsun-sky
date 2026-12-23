import type { Lang } from './strings.ts';

export interface Spot {
  id: string;
  name: Record<Lang, string>;
  text: Record<Lang, string>;
  lon: number;
  lat: number;
  /** Metres above ground or water. */
  agl: number;
  heading: number;
  speed?: number;
}

/** Take-off places. Positions are real; every one is checked against the map data in tests/geo. */
export const SPOTS: Spot[] = [
  { id: 'samsun', name: { tr: 'Samsun kıyısı', en: 'Samsun waterfront' }, text: { tr: 'Limandan şehre ve Canik Dağları’na', en: 'From the harbour towards the city and the Canik Mountains' }, lon: 36.372, lat: 41.318, agl: 190, heading: 228 },
  { id: 'delta', name: { tr: 'Kızılırmak Deltası', en: 'Kızılırmak Delta' }, text: { tr: 'Balık Gölü, Cernek Gölü ve sazlıklar', en: 'Balık Gölü, Cernek Gölü and the reed beds' }, lon: 36.1, lat: 41.545, agl: 95, heading: 348 },
  { id: 'bafra', name: { tr: 'Bafra Burnu', en: 'Cape Bafra' }, text: { tr: 'Kızılırmak’ın denize ulaştığı yer', en: 'Where the Kızılırmak meets the sea' }, lon: 35.99, lat: 41.752, agl: 260, heading: 212 },
  { id: 'nebiyan', name: { tr: 'Nebiyan Dağı', en: 'Mount Nebiyan' }, text: { tr: 'Kayın ormanları ve yayla açıklıkları', en: 'Beech forest and highland clearings' }, lon: 36.03, lat: 41.38, agl: 220, heading: 236 },
  { id: 'sahinkaya', name: { tr: 'Şahinkaya Kanyonu', en: 'Şahinkaya Canyon' }, text: { tr: 'Altınkaya Barajı’nın sarp kayalıklar arasındaki boğazı', en: 'The cliff-lined narrows of the Altınkaya reservoir' }, lon: 35.3795, lat: 41.2568, agl: 105, heading: 62 },
  { id: 'kunduz', name: { tr: 'Kunduz Dağı', en: 'Mount Kunduz' }, text: { tr: 'Vezirköprü’nün iğne yapraklı ormanları', en: 'The conifer forests of Vezirköprü' }, lon: 35.06, lat: 41.16, agl: 240, heading: 205 },
  { id: 'ladik', name: { tr: 'Ladik Gölü ve Akdağ', en: 'Lake Ladik and Akdağ' }, text: { tr: 'Yüksek ova, göl ve 2000 metrelik sırt', en: 'High plain, lake and a 2000 m ridge' }, lon: 36.03, lat: 40.925, agl: 210, heading: 215 },
  { id: 'ugurlu', name: { tr: 'Yeşilırmak baraj gölleri', en: 'Yeşilırmak reservoirs' }, text: { tr: 'Suat Uğurlu ve Hasan Uğurlu', en: 'Suat Uğurlu and Hasan Uğurlu' }, lon: 36.642, lat: 41.045, agl: 230, heading: 185 },
  { id: 'civa', name: { tr: 'Yeşilırmak Deltası', en: 'Yeşilırmak Delta' }, text: { tr: 'Civa Burnu ve Çarşamba Ovası', en: 'Cape Civa and the Çarşamba Plain' }, lon: 36.655, lat: 41.392, agl: 280, heading: 180 },
  { id: 'terme', name: { tr: 'Terme kıyısı', en: 'Terme coast' }, text: { tr: 'Simenit Gölü ve kıyı sazlıkları', en: 'Lake Simenit and the coastal reeds' }, lon: 36.97, lat: 41.305, agl: 130, heading: 262 },
];
