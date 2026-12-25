/** Data attributions shown in the app; docs/DATA_SOURCES.md has the full versions and licence texts. */
export const CREDITS: { what: { tr: string; en: string }; name: string; by: string; licence: string; url: string }[] = [
  { what: { tr: 'Yeryüzü şekli', en: 'Terrain' }, name: 'GEDTM30 v1.2', by: 'OpenGeoHub', licence: 'CC BY 4.0', url: 'https://doi.org/10.7717/peerj.19673' },
  { what: { tr: 'Su seviyeleri', en: 'Water levels' }, name: 'Copernicus DEM GLO-30', by: 'Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved', licence: 'Copernicus DEM licence', url: 'https://doi.org/10.5270/ESA-c5d3d65' },
  { what: { tr: 'Renkler ve kıyı çizgisi', en: 'Colour and shorelines' }, name: 'Sentinel-2 L2A, 28.07.2026', by: 'Contains modified Copernicus Sentinel data 2026', licence: 'Copernicus open access', url: 'https://sentinels.copernicus.eu' },
  { what: { tr: 'Arazi örtüsü', en: 'Land cover' }, name: 'ESA WorldCover 2021 v200', by: '© ESA WorldCover project / contains modified Copernicus Sentinel data (2021)', licence: 'CC BY 4.0', url: 'https://doi.org/10.5281/zenodo.7254221' },
  { what: { tr: 'Ağaçlar', en: 'Trees' }, name: 'Canopy Height Maps v2', by: 'Meta, World Resources Institute. Source imagery for CHM © 2016 Vantor', licence: 'CC BY 4.0', url: 'https://registry.opendata.aws/dataforgood-fb-forests/' },
  { what: { tr: 'Orman türü', en: 'Forest type' }, name: 'Dominant Leaf Type 2018', by: '© European Union, Copernicus Land Monitoring Service 2018, European Environment Agency (EEA)', licence: 'Copernicus open access', url: 'https://land.copernicus.eu' },
  { what: { tr: 'Akarsular, yollar, köprüler, yer adları', en: 'Rivers, roads, bridges, place names' }, name: 'OpenStreetMap', by: '© OpenStreetMap contributors', licence: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright' },
  { what: { tr: 'Bina tabanları', en: 'Building footprints' }, name: 'Overture Maps 2026-12-16', by: 'Overture Maps Foundation, OpenStreetMap contributors, Microsoft', licence: 'ODbL 1.0', url: 'https://docs.overturemaps.org/attribution/' },
  { what: { tr: 'Bina yükseklikleri (tahmini)', en: 'Building heights (estimated)' }, name: 'World Settlement Footprint 3D', by: 'DLR, Esch et al. 2022', licence: 'CC BY 4.0', url: 'https://doi.org/10.1016/j.rse.2021.112877' },
  { what: { tr: 'Canlı hava (hesaplanmış)', en: 'Live weather (calculated)' }, name: 'Weather data by Open-Meteo.com', by: 'Open-Meteo, from the models of the national weather services', licence: 'CC BY 4.0, non-commercial service', url: 'https://open-meteo.com/' },
  { what: { tr: 'Canlı hava (havalimanı gözlemleri)', en: 'Live weather (airport observations)' }, name: 'MET Norway, METAR', by: 'Data from MET Norway', licence: 'NLOD 2.0 / CC BY 4.0', url: 'https://api.met.no/' },
  { what: { tr: 'Canlı bulutlar (uydu)', en: 'Live clouds (satellite)' }, name: 'EUMETView, Meteosat cloud mask and cloud top height', by: `Contains modified EUMETSAT Meteosat products ${new Date().getUTCFullYear()}`, licence: 'CC BY 4.0', url: 'https://view.eumetsat.int/' },
  { what: { tr: 'Havalimanının ölçüleri', en: 'Dimensions of the airport' }, name: 'AIP Türkiye 2026, LTFH', by: 'DHMİ', licence: 'facts only', url: 'https://www.dhmi.gov.tr/AIPDocuments/LT_AD_2_LTFH_en.pdf' },
  { what: { tr: 'Zemin dokuları', en: 'Ground textures' }, name: 'Poly Haven', by: 'Poly Haven contributors', licence: 'CC0', url: 'https://polyhaven.com' },
  { what: { tr: 'Oyuncuların ve seyircilerin bedenleri', en: 'Bodies of players and spectators' }, name: 'MakeHuman base mesh and system assets', by: 'MakeHuman Community', licence: 'CC0', url: 'https://github.com/makehumancommunity/mpfb2' },
  { what: { tr: 'Onur Anıtı (kendi modelimiz)', en: 'Statue of Honour (our own model)' }, name: 'Heinrich Krippel, 1931', by: 'Measured in photographs from Wikimedia Commons', licence: 'public domain in Türkiye and the EU since 2016', url: 'https://www.biographien.ac.at/oebl/oebl_K/Krippel_Heinrich_1883_1945.xml' },
  { what: { tr: 'Anıttaki atın yapıldığı model (değiştirildi)', en: 'Model the horse of the monument is based on (changed)' }, name: 'Horse running', by: 'Verena Stabel (Verena Boeck)', licence: 'CC BY 4.0', url: 'https://sketchfab.com/3d-models/horse-running-cd75d662c61e47be9b7eed198bbc4653' },
  { what: { tr: 'Atatürk yüzlerinin yapıldığı model (değiştirildi)', en: 'Model the faces of Atatürk are based on (changed)' }, name: 'Atatürk Büstü', by: 'tansusayiner', licence: 'CC BY 4.0', url: 'https://sketchfab.com/3d-models/ataturk-bustu-c065f9e7d834429693f69a3d46471af5' },
  { what: { tr: '1919 figürlerinin bedenleri ve elleri', en: 'Bodies and hands of the figures of 1919' }, name: 'Human Base Meshes', by: 'Blender Studio', licence: 'CC0', url: 'https://www.blender.org/download/demo-files/' },
  { what: { tr: 'Yazı tipleri', en: 'Typefaces' }, name: 'Sofia Sans, Source Serif 4', by: 'The Sofia Sans Project Authors, Adobe', licence: 'OFL 1.1', url: 'https://openfontlicense.org' },
];
/** Where the licences can be read; a licence named above becomes a link to its text. */
export const LICENCES: Record<string, string> = {
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  CC0: 'https://creativecommons.org/publicdomain/zero/1.0/',
  'ODbL 1.0': 'https://opendatacommons.org/licenses/odbl/1-0/',
  'OFL 1.1': 'https://openfontlicense.org/open-font-license-official-text/',
};
/** Required by the licences: the data were changed, and the Copernicus programme is not liable. */
export const LEGAL: { tr: string; en: string } = {
  tr: 'Bütün veriler bu proje için yeniden izdüşürüldü, örneklendi ve birleştirildi. Copernicus programından kanunen veya yetki devriyle sorumlu kuruluşlar, Copernicus WorldDEM-30 verisinin kullanımından doğan hiçbir sorumluluğu üstlenmez.',
  en: 'All data were reprojected, resampled and combined for this project. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.',
};
/** Added while the sky shows live data. */
export const LIVE_CREDIT = 'Weather: Open-Meteo.com, MET Norway, EUMETSAT';
export const SHORT_CREDIT = '© OpenStreetMap contributors · Copernicus Sentinel data 2026 · OpenGeoHub · Meta/WRI · DLR · Overture';
