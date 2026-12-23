# Geographic accuracy

Checked on 22 December 2026 against the tiles the app actually loads, not against the source files. `pipeline/validate.py` writes the figures to [validation.json](validation.json), `tools/skyline.mjs` writes [skyline.json](skyline.json), and `npm run test:geo` fails if they leave their limits.

## In short

| | Result | Checked against |
|---|---|---|
| Open, flat ground | 1.8 m mean error | SRTM (independent) |
| Open slopes | 5.6 m mean error | SRTM (independent) |
| 469 mapped peaks | 4.7 m mean error, no systematic offset (+0.05 m) | heights in OpenStreetMap |
| Coastline, 266 km | half of it within 10 m, 90 % within 71 m | OpenStreetMap |
| Permanent water | 99.2 % is water in the app; 99.95 % of land that was never wet is dry | JRC satellite record 1984–2021 |
| Position of the satellite image | about 11 m off, one pixel | JRC record |
| Mountain skylines | 0.03–0.07° typical error, about one or two pixels | Copernicus DEM |
| Coverage | all 9,632 km² of the province, terrain and colour | official area about 9,725 km² |

The shape of the land, the coast, the water and the position of roads, trees and buildings are real. What stands on the land is partly typical rather than measured. The section [What is not real](#what-is-not-real) lists it.

## Terrain

Coordinates are in EPSG:5256 (TUREF / TM36), one unit is one metre, and heights refer to EGM2008. The finest height grid has one post every 20 m, made from data with a resolution of about 30 m.

60,000 random points in the province, app minus reference, in metres:

| Reference | Ground | Mean | Median | Mean error | 90 % within |
|---|---|---|---|---|---|
| SRTM (radar, 2000) | open, flat | −0.5 | −0.5 | 1.8 | 3.9 |
| | open slopes | −0.6 | −0.4 | 5.6 | 12.1 |
| | forest | −3.0 | −2.0 | 7.7 | 17.4 |
| Copernicus GLO-30 | open, flat | +0.2 | +0.2 | 0.7 | 1.7 |
| | open slopes | +0.6 | +0.7 | 1.5 | 3.0 |
| | forest | −3.9 | −2.9 | 4.2 | 9.8 |

**Only the SRTM rows are independent.** GEDTM30, the terrain model used here, was itself made from Copernicus DEM. Agreement with Copernicus shows that nothing was shifted or distorted on the way into the app. It does not show that the terrain is right. The makers of GEDTM30 publish a global error of 10.7 m against surveyed points ([Ho et al. 2025](https://peerj.com/articles/19673)). SRTM has errors of its own, so the figures above include both.

In forest the app is lower than both references, as it should be: they measured partly the treetops, the app shows the ground with trees on top.

**Peaks** (highest ground within 160 m of the mapped point):

| Peak | Map | App | | Peak | Map | App |
|---|---|---|---|---|---|---|
| Karaömer Dağı | 1927 | 1926 | | Dip Dağı | 1469 | 1474 |
| Kunduz Dağı | 1791 | 1778 | | Kocadağ | 1270 | 1272 |
| Dütmen Dağı | 1667 | 1669 | | Nebiyan Dağı | 1245 | 1266 |
| Elmalı Tepe | 1648 | 1649 | | Balcı Sırtı | 1330 | 1407 |

- Balcı Sırtı: SRTM and Copernicus also give about 1,430 m, so the mapped height is probably a typing error.
- Kunduz Dağı: all three elevation models give 1,773–1,778 m, 13–18 m below the map.
- Nebiyan Dağı: the forested summit is uncertain. SRTM gives 1,237 m, Copernicus 1,274 m.

**Şahinkaya Canyon.** Within 400 m of the water the walls rise 340 m (median) and up to 517 m, near the mapped canyon. Published descriptions give a height of 340 m ([Küre Ansiklopedi](https://kureansiklopedi.com/tr/detay/sahinkaya-kanyonu-749406)). Height data of 30 m rounds off cliffs, so the faces are less sheer than in reality.

**Skylines.** Four views (Samsun Bay, delta to Nebiyan, Ladik to Akdağ, Vezirköprü to Kunduz) were rendered in the app and compared with a skyline computed separately from Copernicus DEM, including the curvature of the Earth and refraction. Typical error 0.03–0.07°, worst 0.24°, sideways shift at most 0.05°. One pixel is about 0.035°.

## Coast, rivers and lakes

Shorelines come from the satellite image of 28 July 2026.

- **Coastline**: median distance to OpenStreetMap 10 m, to the JRC record 21 m. The larger distances are mostly beaches and river mouths that have moved, and new harbour ground.
- **Kızılırmak**: 119 km in the province, 95.8 % of the mapped centreline lies within 50 m of water in the image. The surface falls from 178.5 m to sea level.
- **Yeşilırmak**: 87 km, 98.9 %. The surface falls from 183 m to 1.6 m at the last measured point.
- Along the flow the surface sometimes rises where it should only fall: by 2.3 m at worst on the Kızılırmak and 1.3 m on the Yeşilırmak. This is noise in the elevation data.

| Delta lake | Mapped | Water in the app |
|---|---|---|
| Balık Gölü | 826 ha | 817 ha |
| Cernek Gölü | 412 ha | 409 ha |
| Karaboğaz Gölü | 302 ha | 142 ha, the rest is reed |
| Uzungöl | 110 ha | 106 ha |
| unnamed lagoon in the north-east | 208 ha | 199 ha |
| Simenit Gölü | 91 ha | 66 ha, the rest is reed |

### Lake and reservoir levels

The radar model shows the level of 2011–2015. For reservoirs that rose later, the level is read from the shoreline in the 2026 image (see [ARCHITECTURE.md](ARCHITECTURE.md)).

| Reservoir | App | Reported on 24 February 2018 (fill) |
|---|---|---|
| Altınkaya | 178.5 m | 176.55 m (75 %) |
| Derbent | 55.5 m | 56.49 m (92 %) |
| Hasan Uğurlu | 183.2 m | 166.37 m (57 %) |
| Suat Uğurlu | 59.5 m | 59.55 m (90 %) |
| Çakmak | 118.0 m | 118.00 m (87 %) |
| Vezirköprü | 574.0 m | 569.50 m (70 %) |

The reported levels are from the state water authority DSİ, quoted by [Türkiye Gazetesi](https://www.turkiyegazetesi.com.tr/yasam/samsundaki-barajlarda-doluluk-orani-yuzde-78-seviyesinde-546026). The two dates are eight years apart, so agreement is expected only for reservoirs that are kept nearly full. Hasan Uğurlu was little more than half full in 2018. In the image it covers 19.0 km², against [22.7 km² at its normal level](https://en.wikipedia.org/wiki/Hasan_U%C4%9Furlu_Dam), so it was much better filled.

- None of the 121 lakes above 1 ha stands more than 2 m above its banks.
- **19 Mayıs reservoir**: 156.8 m is an estimate. The valley holds 48 million m³ up to that level, while the published storage is [43.4 million m³](https://www.sondakika.com/guncel/haber-dev-projede-sona-gelindi-11915715/). If that is the total, the true level is about 3 m lower.

## Areas looked at one by one

Each was flown through or photographed in the app and looked over for mistakes: Samsun city and harbour, Kızılırmak Delta, Bafra Plain, Nebiyan Dağı, Altınkaya reservoir with Şahinkaya Canyon, Kunduz Dağı and Vezirköprü, Lake Ladik and Akdağ, the Suat Uğurlu and Hasan Uğurlu reservoirs in the Canik Mountains, Yeşilırmak Delta with Cape Civa, and the Terme coast with Lake Simenit. The automated tests check at each take-off place that the named landmark is in view.

There was no visit on the ground and no comparison with surveyed points.

## Known errors

- **Balık Gölü and Cernek Gölü** are spelled “Balıklı Göl” and “Gernek Gölü” in OpenStreetMap. The app uses the spelling of the [Ramsar information sheet](https://rsisd10.unepgrid.ch/RISapp/files/RISrep/TR942RIS.pdf) and the [UNESCO tentative list](https://whc.unesco.org/en/tentativelists/6125).
- **Karaboğaz Gölü** has no name in OpenStreetMap. The name was assigned from descriptions of its position.
- The lagoon at 41.705° N 36.02° E is left without a name. It is probably Liman Gölü, but no source confirmed it.
- Water in the satellite image lies about 10 m east and 5 m north of the JRC record. That is about one pixel. It is unknown which of the two is off, so nothing was corrected.
- Streams narrower than 10 m come from the map alone. Their position was not checked.
- Rocks, cliffs and dams smaller than the 20 m grid are rounded or missing.
- Fish farms on the Derbent reservoir appear as open water.

## What is not real

These things look plausible but are not measurements of the real place:

- **Buildings**: footprints are real, heights are estimates (typical error 5 m against 564 tagged buildings, and only weakly related to the true height). Façades, roof shapes and the design of mosques are generic. Which windows are lit after sunset is invented, and there are no street lights.
- **Trees**: positions, heights and the split into broadleaf and conifer come from data. Species and shapes are generic. In closed forest, trees are filled in between the crowns that could be told apart. Where the canopy map shows no single crowns, the positions are drawn by lot.
- **Ground near the rider**: grass, soil, rock texture, reeds and paving are typical for the mapped land cover. The satellite picture has 10 m pixels.
- **Three dams** younger than the elevation data (19 Mayıs, Fındıcak, and one west of Ladik) have a typical cross-section at the mapped place. Quays are 2.2 m high and breakwaters 1.5 m.
- **Harbours** have no cranes, containers or ships.
- **Weather**: clouds, wind, waves and surf are typical for July. The position of the sun is exact for the date and time.
- **Colours** are those of one morning in July 2026. The red, green and blue bands of the satellite are only an approximation of what the eye sees.
