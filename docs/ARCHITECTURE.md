# Architecture

SAMSUN SKY has two halves. A Python pipeline turns open geodata into a compact tiled world once. A TypeScript app streams that world into the browser and lets you fly through it. There is no server logic and no API key: the app reads static files.

```
open data ──► pipeline/ ──► public/data ──► src/data (workers) ──► GPU arrays ──► src/world, src/sky ──► screen
                                   │                                    │
                                   └──► tests/geo, pipeline/validate    └──► src/flight (same heights) ──► camera
```

The picture and the physics read the same elevation tiles with the same interpolation. What you see is what you can hit.

## World and coordinates

| | |
|---|---|
| Projection | EPSG:5256 (TUREF / TM36). Its central meridian, 36° E, runs through the province; scale error inside Samsun stays below 0.02 %, so one world unit is one metre |
| Heights | metres above the EGM2008 geoid |
| World axes | `x = E − 500000` (east), `y` up, `z = 4567680 − N` (south) |
| Tiles | quadtree over a 655.36 km square, north-west corner E 172320, N 4895360; `ix` grows east, `iy` south |
| Headings | grid north inside the engine; the instruments add the meridian convergence (below 1°) to show true north |

The earth is not flat in the app. Vertices drop by `d² / 2R` with a radius enlarged for standard refraction, so distant mountains sink behind the horizon as they do in reality. `tests/e2e/horizon.spec.ts` checks this against skylines computed separately on the WGS84 ellipsoid.

The camera sits at the origin of render space and the world moves around it. Positions stay in double precision on the CPU, so nothing jitters 200 km from the origin. Depth is reversed floating point, which covers 8 cm to 600 km without flicker.

## Pipeline (`pipeline/`)

`npm run data` runs `build.sh`, which calls the stages in order. Each stage can also run alone.

| Stage | Module | Result |
|---|---|---|
| fetch | `fetch.py` | raw data in `data-cache/`, resumable |
| osm | `osm.py` | coastlines, lakes, rivers, roads, peaks, harbours, places |
| dem build | `dem.py` | GEDTM30 bare-earth heights on 20 m posts |
| imagery mosaic | `imagery.py` | one Sentinel-2 day at 10 m |
| hydro | `hydro.py` | where the water is, what kind it is, how high it stands; heights levelled accordingly |
| dem finish | `dem.py` | height pyramid and sky view |
| imagery finish, pyramid | `imagery.py` | check for leftover slope shading, sharpening, water colour, colour pyramid |
| buildings | `buildings.py` | footprints, estimated heights, roof colours |
| detail | `detail.py` | 2.5 m canopy, shoreline, roads, land cover |
| places | `places.py` | names, district borders, overview map |
| pack | `pack.py` | tiles and `manifest.json` |

`validate.py` and `skyline.py` compare the result with references. The pipeline never reads JRC, SRTM or the reported reservoir levels. It does read Copernicus DEM, so [GEO_ACCURACY.md](GEO_ACCURACY.md) treats that comparison separately.

These steps decide how real the result looks:

- **Water comes from the image.** Shorelines follow the near-infrared edge of the same satellite picture that colours the land, so colour and geometry cannot disagree. OpenStreetMap supplies names, reed-covered lakes, streams narrower than a pixel, and exact quays.
- **The satellite image must not bring its own light.** ESA's processing already removes the shading of slopes. The pipeline checks each colour band and stops if any is left, because every slope would otherwise be lit twice.
- **Water levels are measured.** For lakes that existed in 2011–2015, Copernicus DEM holds the level of those years. Reservoirs that rose or were filled later take the most frequent radar height along their shoreline in the 2026 image. On 32 lakes whose level is known and whose extent has not changed, that reading is good to about a metre. It puts Hasan Uğurlu at 183 m, where the radar had seen it at 165 m.
- **Dams younger than the radar flights are put back.** Three reservoirs in the province (19 Mayıs, Fındıcak and an unnamed one just west of Ladik) were filled after the radar flights of 2011–2015, so neither elevation model contains their dams. An embankment stands at the mapped place, 2 m above the water with an outer slope of 1 : 2. The place is real, the cross-section is a typical one.
- **Lake shores use the lower of the two elevation models.** GEDTM30 stands 2–3 m too high on some flat, reedy shores. Within 200 m of standing water the terrain is drawn down towards the radar surface, which bare ground cannot exceed.
- **Rivers** take a smoothed lower envelope of both elevation models. Some noise remains: along the two great rivers the surface rises by up to 2.3 m where it should only fall.

### Tile format

One `.skt` file per tile holds all layers of that place (`src/data/tileformat.ts`, `pipeline/tiles.py`). The header is a list of sections; the payload is zlib or WebP, both decoded by the browser itself.

| Section | Content | Finest level |
|---|---|---|
| `HGT` | 259 × 259 heights, 5 cm steps, planar prediction | 7 (20 m) |
| `SVF` | share of visible sky, for ambient light in valleys | 7 |
| `COL` | 512 × 512 surface colour | 7 (10 m) |
| `MSK` | water coverage | 7 |
| `CAN` | canopy height | 9 (2.5 m) |
| `WAT` | signed distance to the shoreline | 9 |
| `ROD` | signed distance to the road edge | 9 |
| `CLS` | land cover and road type | 9 |

Distances instead of masks keep shorelines and roads sharp when magnified: a 2.5 m raster of distances still draws a clean edge from a few metres above it.

## Streaming (`src/data/`)

`Quadtree.ts` walks the tile tree every frame and asks `TileStore.ts` for what the view needs. Priority is distance in units of tile size. Tiles behind the rider load too, but last.

Up to six workers fetch and decode. The main thread only uploads, within a time budget per frame. Each layer lives in one GPU texture array of fixed size; the least recently used tile makes room. When the view wants more than fits, an admission limit rejects the least important requests instead of thrashing.

Missing tiles never leave holes: a patch shows the best ancestor that is present and refines when its own data arrives.

## Landscape (`src/world/`)

- **Terrain** is one instanced draw call. Patches of 16 × 16 cells are chosen by continuous distance-dependent level of detail (CDLOD, Strugar 2010) and morph between levels, so nothing pops. Heights are interpolated bicubically on the GPU and, with the same weights, on the CPU.
- **Ground** close to the rider mixes ten photographic materials (Poly Haven) by land cover. Their mean colour is divided out, so the hue always comes from the satellite.
- **Water** reflects sky and sun over wind waves whose size depends on the kind of water and the distance to the shore. Its body colour comes from the image. Surf breaks on natural shores only, not along quays and breakwaters.
- **Trees** stand where the canopy height map has a crown top, at the measured height. Dense stands between resolved crowns are filled at the measured height of the canopy. Where a level canopy shows no crown tops at all, positions are drawn by lot, because any fixed order would plant visible rows. Near trees are leaf-card meshes, far trees are view-dependent billboards baked from the same meshes.
- **Buildings** are extruded from footprints in a worker, with roofs, floors and windows drawn by the shader. Minarets and domes mark buildings tagged as mosques. After sunset some windows light up; which ones is invented.
- **Undergrowth** (reeds, grass, herbs) grows within 210 m of the rider (default quality) according to land cover.

## Light (`src/sky/`)

- **Atmosphere** follows Hillaire 2020, with look-up tables for transmittance, multiple scattering, sky and haze. The sun is placed with the NOAA equations for the date of the satellite image and the chosen hour.
- **Mountain shadows** come from a sweep over the height field: ten passes find the highest line of sight towards the sun for a thousand steps. A near window (20 km) and a far one (164 km) are nested.
- **Tree and building shadows** use two sun-aligned depth maps around the rider.
- **Clouds** are ray-marched at reduced resolution and accumulated over time. They are plausible July cumulus, not measured weather, and form more readily over real relief. The broom, the hands and Yelkovan mark their pixels with an alpha of 2. The clouds are carried on a little way behind their edges, so that nothing moving close by leaves a hole in them.
- **Exposure** follows the light, then adapts slowly to what the rider actually sees.

## Flight (`src/flight/`)

`Flight.ts` is pure state and maths, with no rendering or DOM. Tests fly it in Node. It runs at a fixed 120 Hz and the display interpolates, so behaviour does not depend on the frame rate.

| Behaviour | Model |
|---|---|
| Speed | the rider sets a target; thrust and braking are limited; climbing costs speed and diving gives it |
| Banking | steering commands a bank like a damped pendulum; the bank bends the path (`yaw rate = g·tan(bank)/v`, with extra agility at high speed) |
| Momentum | the velocity vector follows the nose with a lag of 0.2–0.45 s, so the broom slides a little in turns |
| Terrain awareness | the path is sampled up to 5.2 s ahead over ground, crowns and roofs; the nose lifts in time. It can be switched off |
| Contact | ground, water, roofs and walls cannot be crossed at any speed, with or without the assist |

`Rig.ts` is the rider's head: critically damped springs, a lean into turns, slight sway, and no shake. The cinematic camera is the same rig with a longer lens and a heavier head. `Controls.ts` merges keyboard, mouse, gamepad and touch into one input.

## Yelkovan (`src/yelkovan/`)

Another rider who drops by on rare occasions. The figure is an original design, and its shapes are computed, not downloaded.

| File | Task |
|---|---|
| `Yelkovan.ts` | the mind, without rendering or DOM: sweeps past, flies ahead, dodges, grows trusting, greets, leaves |
| `model.ts`, `model.worker.ts` | body, cape, broom and the rider's open hand, meshed from distance functions in a worker, behind the loading screen |
| `Figure.ts`, `Threads.ts` | joints, wing beat, cloth and face in the shader; the two threads of vapour behind the cape |
| `Companion.ts` | places both in the scene and has the GPU prepare them before the first visit |

Yelkovan flies with the same `Flight.ts` as the rider, with other limits: a bank of up to 73° and 5 g instead of 62° and 3.2 g, but no more than 95 m/s in a chase, and only half of that once tired. The rider has more speed, Yelkovan has the tighter turns. A dodge usually goes towards the pursuer, so whoever comes in fast overshoots. Staying within 85 m without racing past builds trust in about four seconds, within 175 m in twenty. After that Yelkovan flies straight and waits.

During the greeting Yelkovan leaves the flight model and moves in the rider's own frame, turned to face them. The distance therefore holds even if the rider turns, climbs or dives meanwhile.

`src/app/Meeting.ts` decides when Yelkovan comes and what is said. Only time spent flying counts, not pauses or the tour, and it is kept in the browser's storage, so that a new session brings nobody back sooner. `src/audio/Bells.ts` synthesises the bells.

## App shell (`src/app/`, `src/ui/`)

`App.ts` joins input, flight, engine and instruments. It has three modes: menu, flight and tour.

Two controls keep the motion smooth:

- **Resolution** (`src/core/Sharpness.ts`). When the GPU cannot hold 60 pictures per second, the drawing resolution drops in steps and rises again when there is room. Chrome reports how long the GPU needs for a picture. Safari does not, so there the app judges by the rhythm of the pictures. A slow rhythm can also come from another program or from the display itself, for example in Low Power Mode. The app therefore lowers the resolution on trial for a few seconds, and restores it if the pictures do not come faster.
- **Rhythm** (`src/core/Pacer.ts`). Pictures that arrive at uneven intervals look jerky even at a high average rate. The pacer measures the refresh interval of the display and watches how evenly the pictures arrive. If too many come late, it draws on every second refresh (or third, on very fast displays) and later tries the faster rhythm again. It never slows down below 60 pictures per second by itself. The flight advances by whole refreshes, so the motion matches the moment each picture is shown.

If the system takes the graphics context away (after sleep, a driver restart or when memory runs out), `recover.ts` loads the page again and puts the rider back in the same place. If that happens repeatedly within two minutes, each new start uses a lower quality, and at the fourth loss the app waits for the rider instead of trying again.

The interface is plain DOM and canvas in Turkish and English. Its lettering follows Turkish topographic sheets: upright names for places, blue italics for water.

## Film (`src/cinematic/`, `tools/film.mjs`)

The demo film is rendered by the running app, picture by picture, with a fixed time step. `Director.ts` plays seven shots. The rides are flown by the autopilot through the same flight model that the player uses; the aerial shots are camera moves over the same world. Every picture is averaged from eight moments, which gives natural motion blur. Pictures go from the browser to ffmpeg over a local socket.

`tools/score.py` composes the music from scratch with synthesised instruments. The wind follows the recorded flying speeds.

## Tests

| Command | What it covers |
|---|---|
| `npm run test:unit` | flight model, coordinates, camera, route, place search, tree placement, frame pacing, resolution control, Yelkovan |
| `npm run test:geo` | the shipped tiles: peaks, reservoirs, rivers, deltas, coast, districts, tour clearance |
| `npm run test:e2e` | the app in Chrome: start at any hour, keyboard, mouse, gamepad and touch, terrain and wall contact, menus, streaming, light, skylines, recovery from a lost graphics context, the greeting |
| `node tools/webkit.mjs` | the running app in Safari's engine, on a Mac: controls with real mouse and key events, sound, tour, top speed, overload, the greeting |

`tests/world.ts` reads the packed tiles with the app's own decoder. No test of the landscape uses mock geography. The tests for tree placement, frame pacing, resolution control and Yelkovan use small synthetic inputs. For Yelkovan, simulated riders with a slow, unsteady hand fly the whole chase: those who only push harder must lose, those who cut the corners must win in about half a minute, and a beginner who keeps at it must win as well. In the browser tests, any error in the console fails the test, including draw calls that the graphics driver refuses.

The measuring tools in `tools/` are described in [PERFORMANCE.md](PERFORMANCE.md).

## Why not a ready-made globe

Cesium, Mapbox and Google's 3D tiles would have been quicker to start with, but they need keys or accounts, forbid local caching, or arrive with baked-in light. A province is small enough to ship as 600 MB of static files. Owning the whole chain gives one height source for picture and physics, relightable colour, trees at measured positions, and a build that keeps working offline.

## Known limits

- Elevation posts are 20 m apart and the source model is about 30 m. Cliffs such as the Şahinkaya Canyon are softer than in reality, and rock structure below that size is generic.
- Satellite colour is 10 m. Below that, texture comes from generic materials.
- Building heights are estimates for all but a few hundred buildings.
- Beyond a margin of a few kilometres around the province the land continues at coarser resolution, without trees, roads or houses.
- The app needs WebGL 2 with float render targets. It was tested on one Mac, in Chrome and in Safari's engine. The second test runs in a window of its own, not in Safari itself, and leaves out full screen. Firefox, Windows and Linux were not tested. Touch control and phone layouts were tested with Chrome's device emulation, gamepad control with a simulated gamepad, neither on a real device.
