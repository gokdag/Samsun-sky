# Geographic accuracy

Checked on 23 December 2026 against the tiles the app actually loads, not against the source files. `pipeline/validate.py` writes the figures to [validation.json](validation.json), `tools/skyline.mjs` writes [skyline.json](skyline.json), and `npm run test:geo` fails if they leave their limits.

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
| Three road tunnels at Havza | mapped tubes 2 to 7 % shorter than published | Wikipedia |
| Heights of bridges | calculated, nothing found to check them against | |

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

## Bridges, tunnels and landmarks

### Roads and railways

All 1,290 pieces of bridge (63 km) and 87 pieces of tunnel (12 km) that OpenStreetMap has in and around the province stand where it has them.

| Tunnel on the D.795, both tubes | Published | App |
|---|---|---|
| [Havza](https://en.wikipedia.org/wiki/Havza_Tunnel) | 923 and 845 m | 892 and 827 m |
| [Şehzadeler](https://en.wikipedia.org/wiki/%C5%9Eehzadeler_Tunnel) | 392 and 392 m | 377 and 377 m |
| [19 Mayıs](https://en.wikipedia.org/wiki/19_May%C4%B1s_Tunnel) | 280 and 260 m | 269 and 243 m |

- **Heights are calculated** from what a road has to clear and how steep it may be ([method](ARCHITECTURE.md#structures)). No published height of a viaduct in the province was found, so the result could not be checked. A real bridge may be higher than it has to be.
- **Widths** come from the map where it gives a width or the number of lanes, otherwise they are typical for the class of road.
- **Form**: girder bridges of concrete, tunnels with a round lining and a plain portal. Spans, piers and details are typical, not those of the single bridge. The two historic bridges in the table below are the exception.
- Where a modelled road ends and the one drawn on the ground goes on, their levels differ by more than 0.4 m at 206 places, at most by 1.9 m. On 40 of 8,296 pieces of road, a wall or the edge of another road still reaches into the carriageway.

### Airport

Samsun-Çarşamba Airport follows the [Turkish AIP](https://www.dhmi.gov.tr/AIPDocuments/LT_AD_2_LTFH_en.pdf) of 2026: runway 3,000 × 45 m of concrete, thresholds with their heights, taxiways, ten stands, lights and windsocks. The outlines of apron and buildings are from OpenStreetMap. Which slabs are new and where tyres have darkened the runway is read from the satellite image, and the runway markings were compared with it. Terminal and tower are modelled after photographs of 2013. Their land side, later changes, the three parked aeroplanes and the cars are assumed.

### Landmarks

| | Published or mapped | Measured in photographs | Assumed |
|---|---|---|---|
| Flag pole of Kavak | height 116 m, flag 57 × 35 m, place | | thickness, base |
| Bandırma (replica) | 47.7 × 6.8 m; at İstiklal Meydanı since 12 July 2026 | all above the hull (2008, 2012) | the square around it looks as in the satellite image; the gear on the foredeck and two small floodlights there; Atatürk on the foredeck is [our own figure](#the-figures-of-1919) |
| Büyük Cami | plan, dome of 15.90 m, two minarets of about 35 m | heights of the walls, ± 1 m | |
| Onur Anıtı | rider 4.75 m, pedestal 4.10 m | everything else, [see below](#statue-of-honour) | flowers in the beds, strength of the floodlights; the right half of the island with its masts and lamps is the mirror image of the left |
| Amazon monument | outlines, lions 10 m high | figure and pedestal, 12.5 m in all | pose and colour of the lions |
| 19 Mayıs Stadium | outlines of wall, roof and pitch; 33,919 seats | heights, from one picture of 2019 | tiers, aisles and rows inside; colours of the seats; scoreboards and floodlights; height and walls of the hall next door |
| Sheraton | 115 m, 28 floors, outline | front | |
| Clock towers | Samsun 16.5 m | their parts; Vezirköprü about 21 m | |
| Göğceli mosque | 17.4 × 21.6 m, log walls on stones | roof, porch | |
| Çetinkaya Bridge, Bafra | seven arches of 35 m, 6.80 m apart, nine hangers each | | rise of the arches (7 m); which of the two mapped bridges is the old one |
| Old bridge of Çarşamba | ten spans, roadway 4.80 m, pavements 1.15 m | | depth of the beams, railing, lamps |
| Bird sanctuary | outlines of tower, hide, houses and boardwalks | | heights (13 and 8 m) and looks of the towers |
| Tütün İskelesi | outline; Atatürk and 18 companions as painted figures | | height of the deck, railing; [the figures themselves](#the-figures-of-1919) |
| Amisos cable car | 320 m long, 62 m of rise, six cabins | | stations, height of the ropes, colours |
| Lighthouses and harbour lights | place, colour, height, rhythm | | shape of the towers |
| 58 wind turbines | place | | hub 80 m and rotor 117 m for all of them |

- The light of Cape Civa stands 50 m from its listed position, which lies in the water today.
- A third observation tower, 12 m high, opened in the bird sanctuary in October 2026. Its place has not been published, so it is missing.
- The sources disagree on the type and number of the wind turbines at Kayadüzü.
- Storks, herons, purple swamphens, ducks, Dalmatian pelicans, water buffaloes and horses live in the delta. Their numbers and places in the app are invented. For the pelicans no recent source could be read, so it is not certain that they still come every year.

The sources are listed in [DATA_SOURCES.md](DATA_SOURCES.md#sources-for-the-models).

### Statue of Honour

The statue was modelled after 30 photographs of 1931 to 2023. For 25 of them the place and the lens of the camera were solved, so that a point of the bronze can be measured from several sides.

- **Outline.** In 14 photographs in which it could be traced, the outline of the finished model lies 1.4 cm from the photographed one (median; 0.7 to 2.0 cm in the single pictures), and 95 % of it within 5.0 cm. The bronze is 4.75 m high. `pipeline/monument/check.py` measures this on the files that the app loads. The model was formed after the same pictures, so this says how closely it follows them; a 3-D scan of 2019 exists but is not public, so there was nothing independent to compare it with.
- **Direction.** The horse looks to 320°, north-west, give or take 4°. This was read from aerial pictures and shadows.
- **Not seen in any free photograph:** the front right between 5° and 70°, the rear left between 115° and 180°, and the statue from above. Public videos show the front right and the view from above; the title of the second calls it a Blender edit, so it served only as a guide. No picture of the rear left was found. The right half of the face, the lap of the rider and the top of the cap are therefore the least certain parts.
- **Depth of folds and muscles** comes from light and shade in the photographs, not from a measurement. The niches of the four plates are 0.22 m deep; that is an estimate.
- **Colour** follows the state after the restoration of October 2026, of which only press pictures were found: dark, warm brown bronze, plates of a golden brown, light stone.
- **The square** follows photographs of 2006 to 2023: steps, kerb, beds, lamps and paving. The ground around it was levelled by the eye heights of 19 photographers (they lie on a plane within 0.26 m), because the terrain model is too steep there. Most evergreen trees of the park are magnolias, which the map of leaf types takes for conifers; the few real conifers and palms are drawn as broad-leaved trees too.

### The figures of 1919

**On the Bandırma** Atatürk stands on the foredeck and looks at Samsun, in the service dress of a brigadier of 1919. The foredeck is our choice. His aide Muzaffer Kılıç remembered him on deck on the morning of 19 May, in uniform, his hands behind his back, looking at Samsun; the second captain says that he watched the town from the upper deck. The aide's words are known to us only from a later retelling, and one man in Samsun remembered him in civilian dress that afternoon. No photograph of the day is known, so the dress follows pictures of April and July 1919. That he wore cords and medal that morning is likely, but not proven. The shade of the cloth and the back of the tunic are assumptions. His height, 1.74 m, is that of his personnel record of 1925. The museum ship has figures of its own, which look different.

**On the Tütün İskelesi** stand Atatürk and 18 companions. The real pier has 24 figures, among them people who receive them; those are not shown here. The figures, their clothes, their faces and their places are our own. The real ones are the work of the sculptor Adil Çelik and were not copied. The faces of the companions are invented and are not meant to be portraits.

## Areas looked at one by one

Each was flown through or photographed in the app and looked over for mistakes: Samsun city and harbour, Kızılırmak Delta, Bafra Plain, Nebiyan Dağı, Altınkaya reservoir with Şahinkaya Canyon, Kunduz Dağı and Vezirköprü, Lake Ladik and Akdağ, the Suat Uğurlu and Hasan Uğurlu reservoirs in the Canik Mountains, Yeşilırmak Delta with Cape Civa, the Terme coast with Lake Simenit, and each of the landmarks above from several sides. The automated tests check at each take-off place that the named landmark is in view.

There was no visit on the ground and no comparison with surveyed points.

## Known errors

- **Houses are missing in the old market of Samsun**, west and south of Büyük Cami. The satellite image shows roofs on almost every block there, but the open footprints cover only 10 % of the ground within 300 m of the mosque. In the centres of Çarşamba and Vezirköprü it is 19 and 22 %. The app invents no houses and shows paved ground instead. The [GlobalBuildingAtlas](https://github.com/zhu-xlab/GlobalBuildingAtlas) may know more of them, but what it adds to OpenStreetMap and Microsoft is licensed for non-commercial use only (CC BY-NC 4.0), which cannot be merged with OpenStreetMap data (ODbL).
- **Balık Gölü and Cernek Gölü** are spelled “Balıklı Göl” and “Gernek Gölü” in OpenStreetMap. The app uses the spelling of the [Ramsar information sheet](https://rsisd10.unepgrid.ch/RISapp/files/RISrep/TR942RIS.pdf) and the [UNESCO tentative list](https://whc.unesco.org/en/tentativelists/6125).
- **Karaboğaz Gölü** has no name in OpenStreetMap. The name was assigned from descriptions of its position.
- The lagoon at 41.705° N 36.02° E is left without a name. It is probably Liman Gölü, but no source confirmed it.
- Water in the satellite image lies about 10 m east and 5 m north of the JRC record. That is about one pixel. It is unknown which of the two is off, so nothing was corrected.
- Streams narrower than 10 m come from the map alone. Their position was not checked.
- Rocks, cliffs and dams smaller than the 20 m grid are rounded or missing.
- Fish farms on the Derbent reservoir appear as open water.

## What is not real

These things look plausible but are not measurements of the real place:

- **Buildings**: footprints are real, heights are estimates (typical error 5 m against 563 tagged buildings, and only weakly related to the true height). Façades, roof shapes and the design of mosques are generic, apart from the landmarks above. Which windows are lit after sunset is invented. Street lights stand only on modelled bridges and their ramps.
- **The match in the stadium** is invented from beginning to end: the game Gök Çevganı, both teams, the players, the kites, the spectators, the banners and the sounds. The floodlights hang where they light the pitch well; no source says where the real ones are.
- **Trees**: positions, heights and the split into broadleaf and conifer come from data. Species and shapes are generic. In closed forest, trees are filled in between the crowns that could be told apart. Where the canopy map shows no single crowns, the positions are drawn by lot.
- **Ground near the rider**: grass, soil, rock texture, reeds and paving are typical for the mapped land cover. In towns the colour of the satellite image decides whether the ground between the houses is paved or a yard. The satellite picture has 10 m pixels.
- **Three dams** younger than the elevation data (19 Mayıs, Fındıcak, and one west of Ladik) have a typical cross-section at the mapped place. Quays are 2.2 m high and breakwaters 1.5 m.
- **Harbours** have no cranes, containers or ships, and the roads have no traffic.
- **Weather**: clouds, wind, waves and surf are typical for July. The position of the sun is exact for the date and time.
- **Colours** are those of one morning in July 2026. The red, green and blue bands of the satellite are only an approximation of what the eye sees.
