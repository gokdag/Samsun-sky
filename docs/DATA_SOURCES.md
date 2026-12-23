# Data sources and licences

Everything in the world comes from open data that can be downloaded without an account or key. This page lists what was actually integrated, what was only used for checking, and what was considered and left out.

Downloaded on 22 December 2026 by `pipeline/fetch.py`. Raw files stay in `data-cache/`, which is not needed to run the app.

## In the world

| Data | Used for | Resolution | Licence |
|---|---|---|---|
| [GEDTM30 v1.2](https://doi.org/10.7717/peerj.19673), OpenGeoHub | bare-earth terrain | 1″ (about 30 m) | CC BY 4.0 |
| [Copernicus DEM GLO-30](https://doi.org/10.5270/ESA-c5d3d65) | water levels of lakes, reservoirs and rivers; terrain within 200 m of lakes where it is the lower model; gaps in GEDTM30 | 1″ | Copernicus DEM licence |
| [Sentinel-2 L2A](https://sentinels.copernicus.eu), 28 July 2026, through [Earth Search](https://earth-search.aws.element84.com/v1) | colour of land and water, shorelines | 10 m | Copernicus Sentinel data terms |
| [ESA WorldCover 2021 v200](https://doi.org/10.5281/zenodo.7254221) | land cover; its Sentinel-2 composite colours the land beyond the main image | 10 m | CC BY 4.0 |
| [Canopy Height Maps v2](https://registry.opendata.aws/dataforgood-fb-forests/), Meta and World Resources Institute | position and height of trees | about 1 m | CC BY 4.0 |
| [Dominant Leaf Type 2018](https://land.copernicus.eu), Copernicus Land Monitoring Service | broadleaf or conifer | 10 m | Copernicus open access |
| [OpenStreetMap](https://www.openstreetmap.org/copyright), Geofabrik extract for Türkiye | names, peaks, rivers, lakes, coastline, quays, roads, districts | vector | ODbL 1.0 |
| [Overture Maps buildings](https://docs.overturemaps.org/attribution/) 2026-12-16.0 | 432,917 footprints, of which 49,820 are from OpenStreetMap and the rest mostly Microsoft footprints | vector | ODbL 1.0 |
| [WSF 3D v02](https://doi.org/10.1016/j.rse.2021.112877), DLR | estimate of building heights | 90 m | CC BY 4.0 |
| [Poly Haven](https://polyhaven.com) textures | ground close to the rider: grass, soil, rock, sand, asphalt | 1.3–50 m tiles | CC0 |

The satellite image was taken on one almost cloudless morning. Sentinel-2A recorded granules 36TXL, 36TYL, 36TXM and 36TYM at 11:39 local time. Sentinel-2B had passed ten minutes earlier and supplies the eastern edge (37TCF, 37TCG); its colours were matched to the first image by regression over the pixels both share.

### Required notices

- Contains modified Copernicus Sentinel data 2026.
- Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.
- © OpenStreetMap contributors, available under the Open Database License.
- Overture Maps Foundation; building data from OpenStreetMap contributors and Microsoft.
- GEDTM30: Ho et al. 2025, PeerJ 13:e19673, OpenGeoHub.
- © ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.
- Canopy Height Maps v2: Meta and World Resources Institute. Source imagery for CHM © 2016 Vantor.
- © European Union, Copernicus Land Monitoring Service 2018, European Environment Agency (EEA).
- World Settlement Footprint 3D: DLR, Esch et al. 2022, Remote Sensing of Environment 270, 112877.

All datasets were changed: reprojected to EPSG:5256, resampled, cleaned and combined. The app shows these notices under "Veri kaynakları / Data sources", a short credit in flight, and the film shows them on its last picture.

### What the ODbL means here

The shipped tiles contain material derived from OpenStreetMap and Overture (roads, streams, quays, names, buildings). If you publish the tiles, you must offer them, or the pipeline that makes them, under the ODbL. Pictures and films made with the app are produced works: they need the credit but not the share-alike licence.

## Only for checking

| Data | Checked against it |
|---|---|
| [JRC Global Surface Water](https://global-surface-water.appspot.com) 1984–2021 (Pekel et al. 2016) | shorelines, lakes, position of the satellite image |
| SRTM, from the [AWS terrain tiles](https://registry.opendata.aws/terrain-tiles/) | heights |
| Copernicus DEM GLO-30 | heights and mountain skylines |
| Published reservoir levels, peak heights, province area | levels, summits, coverage |

GEDTM30 was itself made from Copernicus DEM and ALOS World 3D with satellite lidar as training data ([Ho et al. 2025](https://peerj.com/articles/19673)). Agreement with Copernicus therefore shows that nothing went wrong on the way into the app, but it is not independent proof of accuracy. [GEO_ACCURACY.md](GEO_ACCURACY.md) keeps the two apart.

## Considered and left out

| Source | Reason |
|---|---|
| Google 3D Tiles, Mapbox, Bing Maps, Cesium ion | need a key or an account |
| Esri World Imagery | terms do not allow a local cache for this use |
| GlobalBuildingAtlas heights | CC BY-NC |
| FABDEM | non-commercial licence |
| JRC GHSL building height | the download service was not available |
| OpenAerialMap | no images of the province |
| EMODnet Bathymetry 2022 | downloaded, but depth is not visible from the air here, so it is not used |

A sub-metre aerial image with a licence for local storage was not found. It would be the single largest improvement: colour below 10 m is currently generic.

## Software

| Package | Licence |
|---|---|
| three.js 0.188 | MIT |
| Vite 8, Vitest 5 | MIT |
| TypeScript 7, Playwright 1.66 | Apache 2.0 |
| Sofia Sans Semi Condensed, Source Serif 4 (Fontsource) | OFL 1.1 |
| Python: NumPy, SciPy, Shapely, Rasterio, pyproj, Pillow, DuckDB | BSD, MIT or MIT-CMU style licences |

## Sound

The wind in the app is filtered noise. The music of the film is original: `tools/score.py` composes and synthesises it from scratch. No samples or recordings are used.
