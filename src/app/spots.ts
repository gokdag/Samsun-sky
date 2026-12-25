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
  /** Something people built, listed under "Ünlü yerler". */
  famous?: true;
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
  { famous: true, id: 'bandirma', name: { tr: 'Bandırma Vapuru', en: 'SS Bandırma' }, text: { tr: 'Güvertede Mustafa Kemal Paşa, Samsun’a bakıyor', en: 'Mustafa Kemal Pasha on deck, looking at Samsun' }, lon: 36.338979, lat: 41.292503, agl: 8.2, heading: 17, speed: 4 },
  { famous: true, id: 'iskele', name: { tr: 'Tütün İskelesi', en: 'Tobacco Pier' }, text: { tr: 'Paşa ve yol arkadaşları, 19 Mayıs 1919', en: 'The Pasha and his companions, 19 May 1919' }, lon: 36.340098, lat: 41.292838, agl: 4.4, heading: 68, speed: 3 },
  { famous: true, id: 'buyukcami', name: { tr: 'Büyük Cami', en: 'Great Mosque' }, text: { tr: 'Eski çarşının 1884 tarihli camisi ve saat kulesi', en: 'The mosque of 1884 near the old clock tower' }, lon: 36.33361, lat: 41.29531, agl: 20, heading: 218, speed: 11 },
  { famous: true, id: 'onur', name: { tr: 'Onur Anıtı', en: 'Statue of Honour' }, text: { tr: 'Atatürk’ün 1932’de açılan atlı heykeli', en: 'Atatürk on horseback, unveiled in 1932' }, lon: 36.33619, lat: 41.28892, agl: 5, heading: 50, speed: 6 },
  { famous: true, id: 'bayrak', name: { tr: 'Dev Türk Bayrağı', en: 'Giant Turkish flag' }, text: { tr: 'Kavak’ta 116 metrelik direk', en: 'The 116 m pole at Kavak' }, lon: 36.07930, lat: 41.08466, agl: 96, heading: 240, speed: 22 },
  { famous: true, id: 'kuscenneti', name: { tr: 'Kuş Cenneti', en: 'Bird sanctuary' }, text: { tr: 'Cernek Gölü’nde ördekler ve gözlemevi', en: 'Ducks and the bird hide on Lake Cernek' }, lon: 36.06531, lat: 41.65221, agl: 7, heading: 25, speed: 11 },
  { famous: true, id: 'amisos', name: { tr: 'Amisos Tepesi', en: 'Amisos Hill' }, text: { tr: 'Amazon Heykeli ve teleferik', en: 'Amazon statue and cable car' }, lon: 36.32884, lat: 41.32564, agl: 38, heading: 234, speed: 16 },
  { famous: true, id: 'stadyum', name: { tr: '19 Mayıs Stadyumu', en: '19 May Stadium' }, text: { tr: 'Samsun–Ordu yolu viyadüğünün yanında', en: 'Beside the viaduct of the Samsun–Ordu road' }, lon: 36.46516, lat: 41.23036, agl: 62, heading: 242, speed: 26 },
  { famous: true, id: 'mac', name: { tr: 'Stadyumda maç', en: 'Match in the stadium' }, text: { tr: 'Gök Çevganı: Poyraz – Lodos, tribünlerin arasında', en: 'Gök Çevganı: Poyraz – Lodos, between the stands' }, lon: 36.457545, lat: 41.227497, agl: 13, heading: 12, speed: 6 },
  { famous: true, id: 'viyaduk', name: { tr: 'İlkadım viyadüğü', en: 'İlkadım viaduct' }, text: { tr: 'Sahil yolunun 2,6 kilometrelik köprüsü', en: 'The coast road’s bridge of 2.6 km' }, lon: 36.35713, lat: 41.26811, agl: 22, heading: 240, speed: 24 },
  { famous: true, id: 'havalimani', name: { tr: 'Çarşamba Havalimanı', en: 'Çarşamba Airport' }, text: { tr: '13 numaralı piste son yaklaşma', en: 'On final approach to runway 13' }, lon: 36.54114, lat: 41.27308, agl: 92, heading: 133, speed: 60 },
  { famous: true, id: 'tunel', name: { tr: 'Havza Tüneli', en: 'Havza Tunnel' }, text: { tr: 'Samsun–Ankara yolunda 900 metre yer altı', en: '900 metres underground on the road to Ankara' }, lon: 35.6499, lat: 40.92792, agl: 4, heading: 27, speed: 20 },
  { famous: true, id: 'cetinkaya', name: { tr: 'Çetinkaya Köprüsü', en: 'Çetinkaya Bridge' }, text: { tr: 'Bafra’da Kızılırmak üstünde yedi kemer', en: 'Seven arches over the Kızılırmak at Bafra' }, lon: 35.88382, lat: 41.57024, agl: 20, heading: 212, speed: 18 },
  { famous: true, id: 'carsamba', name: { tr: 'Çarşamba Köprüsü', en: 'Çarşamba Bridge' }, text: { tr: 'Yeşilırmak’ın eski köprüsü', en: 'The old bridge over the Yeşilırmak' }, lon: 36.72553, lat: 41.19578, agl: 14, heading: 343, speed: 16 },
];
