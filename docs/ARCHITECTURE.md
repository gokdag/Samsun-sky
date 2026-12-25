# Architecture

SAMSUN SKY has two halves. A Python pipeline turns open geodata into a compact tiled world once. A TypeScript app streams that world into the browser and lets you fly through it. There is no server logic and no API key: the app reads static files, and the weather of the moment from three public services if it can reach them.

```
open data ──► pipeline/ ──► public/data ──► src/data (workers) ──► GPU arrays ──► src/world, src/sky ──► screen
                                   │                                    │
                                   └──► tests/geo, pipeline/validate    └──► src/flight (same heights) ──► camera

weather services ──► src/weather (worker) ──► weather map ──► src/sky ──► light, clouds, rain, wind, sound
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
| structures | `structures.py` | level of every bridge, ramp and tunnel, solved from the network of roads and railways |
| buildings | `buildings.py` | footprints, estimated heights, roof colours |
| mesh | `mesh.py` | self-check of the shapes that the next four stages are made of |
| decks | `decks.py` | decks, piers, embankments, walls, cuttings and tunnel tubes |
| airport | `airport.py`, `airfields.py`, `craft.py` | Samsun-Çarşamba airport and the airfield of Samsun |
| landmarks | `landmarks.py`, `sites.py`, `parts.py` | the landmarks, modelled one by one; `own.py` lists the outlines they stand on |
| monument | `monument/build.py` | the statues, from sculpted parts to levels of detail and pictures, in `public/data/monuments` ([how](#statues)) |
| models | `models.py`, `movers.py` | all of these cut into tiles, the lights, and the models of what moves |
| detail | `detail.py` | 2.5 m canopy, shoreline, roads, land cover |
| places | `places.py` | names, district borders, overview map |
| pack | `pack.py` | tiles and `manifest.json` |
| match | `match/bowl.py`, `match/crowd.py`, `match/build.py` | seats, spectators and players for the match in the stadium, in `public/data/match` |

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

### Structures

What people built in a shape of its own is not in the landscape tiles. Bridges, tunnels, the airport and the landmarks are triangle meshes in tiles of 2.56 km (`public/data/s`, `mesh.py`, `structure.worker.ts`). A tile also holds the solids that the flight model touches, the ways that lead under or through something, and the pieces of ground that are cut open. In all there are 1.4 million triangles in 21.5 MB.

- **Levels of roads are solved, not measured.** The map says where a road is a bridge and what crosses what, but not how high. `structures.py` cuts all roads within reach of a bridge or tunnel into 67,000 stations and finds all their levels at once: each road follows the ground as smoothly as it can, no road is steeper than its class allows, and where two cross there is room for the traffic below (5.1 m above main roads, 6.2 m above railways) plus the depth of the deck. Of these conditions 17 cannot be met without breaking others, the worst by 3 m.
- **Ramps** stand on embankments where there is room for a slope of grass, and between walls where houses or other roads are in the way. Carriageways that the map draws closer than they are wide share the space.
- **The ground opens without holes in the terrain.** The inside of a tunnel or a cutting is drawn first. Then invisible triangles at the height of the terrain claim the depth of the opening, so that the terrain drawn after them does not cover it. That way the terrain itself stays one draw call without exceptions. Above a tunnel mouth they end where the ground rises over the roof of the tube, and the road painted on the ground ends there as well.
- **The airport** is laid out in the frame of its runway from the published dimensions. Its plane is worked into the height pyramid, because the terrain model waves by 0.3 m there.
- **Landmarks** are functions in a local frame. Each says where its measures come from and what is assumed. Windows, cornices, arches and leaded domes are geometry; stone, tiles and planks are drawn by the shader.

### Statues

The Statue of Honour, Atatürk on the Bandırma and the group on the Tütün İskelesi are looked at from a metre away. They are files of their own in `public/data/monuments`, made by `pipeline/monument/` and drawn by `src/world/Monuments.ts`.

- **The sculpted parts** have some fifty million triangles together: skin, single locks of the mane, straps, seams, letters. They are not in the repository. The Statue of Honour was fitted to photographs whose cameras had been solved ([how close it comes](GEO_ACCURACY.md#statue-of-honour)).
- **From part to file** (`build.py`, `asset.py`): cloth is pressed down a little under flaps, cords and belts, so that it does not come through them later. What other parts cover is dropped; the rest is simplified to four levels within a given error, eyes and lips finer than a coat. The surface is cut into charts and unfolded onto one picture for each set (`atlas.py`). A chart that comes to lie on itself is taken apart, or two places would share their texels and a coat would look torn. That picture holds the fine shape as a direction for every texel, together with the share of the sky that it sees. A second one holds colour, or how far the lamps reach.
- **Four sets make the monument** (horse, rider, plates, stone). Each is lit with the others standing around it, so the saddle darkens the back of the horse.
- **Levels** follow the size of a triangle on the screen, about 7 square pixels. The coarsest level of everything is loaded at the start. The fine ones come within 1.6 km and are given up again beyond 6 km, with their pictures and shadow maps. If a file cannot be had, it is asked for three more times; after that the place stays coarse.
- **Every statue has a shadow map of its own**, 2 to 3 thousand texels wide and fitted to what the sun sees of it. Statues do not move, so it is drawn again only when the sun has moved. It is drawn from the finest level. A coarser level lies partly behind that one, so each asks the map from further off than it strays, or it would be covered with false shade. The map does not know the fine shape in the pictures, so where the sun only grazes a surface its light fades out before single triangles fall in and out of the shade. The deck, the planks or the paving around the nearest statue take its shade from the same map: the wide maps have texels of 15 cm, too coarse for boots.
- **Materials** (`monuments.glsl.ts`): bronze with its patina in the hollows and bare metal on the edges, stone, skin with light under its surface, wool with its twill, leather, gold thread, lambskin, eyes. Brows, moustaches and lashes are tufts of single hairs on the finest level.
- **The group on the pier**: Mustafa Kemal Pasha has a file of his own and the head from the ship. His 18 companions are put together from six bodies and nine heads (`pier.py`). Each is stored once and drawn as often as it stands there, every figure with the level that its own distance asks for.
- **At night** the masts and ground lights around the Statue of Honour light it, its pedestal and the beds. On the left they stand where photographs of 2021 to 2023 show them; the right side is the mirror image (`lamps.py`). What each lamp cannot reach was worked out beforehand.

## Streaming (`src/data/`)

`Quadtree.ts` walks the tile tree every frame and asks `TileStore.ts` for what the view needs. Priority is distance in units of tile size. Tiles behind the rider load too, but last.

Up to six workers fetch and decode. The main thread only uploads, within a time budget per frame. Each layer lives in one GPU texture array of fixed size; the least recently used tile makes room. When the view wants more than fits, an admission limit rejects the least important requests instead of thrashing. The limit leaves room for tiles that the view does not ask for but that must not be given up, such as coarse ones from places visited earlier.

Missing tiles never leave holes: a patch shows the best ancestor that is present and refines when its own data arrives.

## Landscape (`src/world/`)

- **Terrain** is one instanced draw call. Patches of 16 × 16 cells are chosen by continuous distance-dependent level of detail (CDLOD, Strugar 2010) and morph between levels, so nothing pops. Heights are interpolated bicubically on the GPU and, with the same weights, on the CPU.
- **Ground** close to the rider mixes ten photographic materials (Poly Haven) by land cover. Their mean colour is divided out, so the hue always comes from the satellite. In towns, where a pixel of 10 m shows mostly roofs, its share of blue decides between paving and yards: tiles and concrete reflect far more blue than soil and dry grass.
- **Water** reflects sky and sun over wind waves whose size depends on the kind of water and the distance to the shore. Its body colour comes from the image. Surf breaks on natural shores only, not along quays and breakwaters.
- **Trees** stand where the canopy height map has a crown top, at the measured height. Dense stands between resolved crowns are filled at the measured height of the canopy. Where a level canopy shows no crown tops at all, positions are drawn by lot, because any fixed order would plant visible rows. Near trees are leaf-card meshes, far trees are view-dependent billboards baked from the same meshes.
- **Buildings** are extruded from footprints in a worker, with roofs, floors and windows drawn by the shader. Minarets and domes mark buildings tagged as mosques. After sunset some windows light up; which ones is invented.
- **Undergrowth** (reeds, grass, herbs) grows within 210 m of the rider (default quality) according to land cover.
- **Structures** (`Structures.ts`) share one shader with 25 materials, from asphalt with lane markings to thatch. Railings and fences are thinner than a pixel most of the time, so they are blended over the finished picture instead of flickering. Inside a tunnel the light of the sky fades with the distance from the mouth, the lamps take over, and the eye takes a moment to adapt.
- **Statues** (`Monuments.ts`, `monument.worker.ts`, `monuments.glsl.ts`): see [Statues](#statues).
- **Lights** (`Lamps.ts`): runway and approach lights with their real colours and directions, obstacle lights, and lighthouses that flash in their real rhythm.
- **What moves** (`Movers.ts`): flags and windsocks hang or fly according to the wind at their height, wind turbines turn with it, the cable car runs. The birds, water buffaloes and horses of the delta are copies of a few models whose movement is calculated in the shader.

## Light (`src/sky/`)

- **Atmosphere** follows Hillaire 2020, with look-up tables for transmittance, multiple scattering, sky and haze. The sun is placed with the NOAA equations for the date of the satellite image and the chosen hour.
- **Mountain shadows** come from a sweep over the height field: ten passes find the highest line of sight towards the sun for a thousand steps. A near window (20 km) and a far one (164 km) are nested.
- **Tree and building shadows** use two sun-aligned depth maps around the rider.
- **Clouds** are ray-marched at reduced resolution and accumulated over time. Their cover, base and top come from the weather map, their shapes are invented. Without live weather they are plausible July cumulus that form more readily over real relief. `tools/cover.mjs` checks that a wanted cover is also drawn: counted in the shadows on the ground it is met exactly by low clouds, and to within 0.04 by middle ones. The broom, the hands and Yelkovan mark their pixels with an alpha of 2. The clouds are carried on a little way behind their edges, so that nothing moving close by leaves a hole in them.
- **Light under clouds** comes from their thickness (two-stream solution for droplets): below, between and above the storeys it differs. Every surface receives the share of direct sun and the glow of the cloud base that belong to its own place, so a sunlit valley can lie behind a dark one.
- **Exposure** follows the light, then adapts slowly to what the rider actually sees. It makes up for only part of what clouds take away: a rainy day stays a dark day.

## Weather (`src/weather/`)

One map describes the air over the region: 76 × 54 cells of 4 km with 17 values each, among them the cover of three storeys of clouds, base and top of the low ones, rain, melting level, haze, wind, temperature and snow line. Everything that depends on the weather reads this map: shaders, instruments, sound. The fair weather without live data is such a map, too.

| File | Task |
|---|---|
| `places.ts` | the 35 places asked for: 17 district centres and 18 points between them, on the mountains and over the sea |
| `meteo.ts`, `satellite.ts`, `airport.ts` | each asks one service and reads its answer |
| `collect.ts`, `weather.worker.ts` | ask all of them at the same time, in a worker of their own, and make do with what answers |
| `field.ts` | one map from the three sources |
| `Live.ts` | when to ask, how long an answer counts, and what is kept for the next visit |
| `words.ts` | "light rain", "partly cloudy" for the instruments and the map |
| `Precipitation.ts`, `Lightning.ts` | drops and flakes around the rider, flashes inside the clouds |
| `../sky/Air.ts` | the map on its way from one weather to the next, painted into a texture for the shaders |

The three sources complement each other:

- **The model** (Open-Meteo) knows all values everywhere, but calculated ones. Between the places they are interpolated. Cloud bases are taken above the ground, because the ground lies at different heights.
- **The satellite** sees where there are clouds and how high they reach. Where it sees closed clouds with low tops, the low storey is closed. Where it sees none, the model keeps its clouds: in all ten such cases of the test period the airports reported them as well. Its slanted view is undone with the height of the clouds.
- **The airports** report what really was in the sky. What they report beyond the model also counts around them, less with distance (25 to 60 km) and with age (one to six hours). How far and how long was derived from three months of reports.

The sources do not say how thick the clouds are, unless the satellite sees low tops; rain and thunder make them deep. Shape and place of the single cloud are invented, and so are time and place of a flash. The flashes are kept gentle, with at least four seconds between them, and stay away for people who have asked their system for less motion.

The app asks when it starts and then every 15 to 18 minutes while the page is visible. After a failure it tries again in 2, 5 and then every 15 minutes. A new weather takes a minute and a half to replace the old one in flight. The last one is kept in the browser, so that a reload shows it at once. After two hours without news the rider's own clouds return.

## Flight (`src/flight/`)

`Flight.ts` is pure state and maths, with no rendering or DOM. Tests fly it in Node. It runs at a fixed 120 Hz and the display interpolates, so behaviour does not depend on the frame rate.

| Behaviour | Model |
|---|---|
| Speed | the rider sets a target; thrust and braking are limited; climbing costs speed and diving gives it |
| Banking | steering commands a bank like a damped pendulum; the bank bends the path (`yaw rate = g·tan(bank)/v`, with extra agility at high speed) |
| Momentum | the velocity vector follows the nose with a lag of 0.2–0.45 s, so the broom slides a little in turns |
| Terrain awareness | the path is sampled up to 5.2 s ahead over ground, crowns and roofs; the nose lifts in time. It can be switched off |
| Contact | ground, water, roofs, decks, piers and walls cannot be crossed at any speed, with or without the assist |
| Openings | a bridge or tunnel mouth ahead counts as a way through if the rider can still reach it: the assist then keeps the path below its upper edge instead of lifting the rider over it |

`Rig.ts` is the rider's head: critically damped springs, a lean into turns, slight sway, and no shake. The cinematic camera is the same rig with a longer lens and a heavier head. `Controls.ts` merges keyboard, mouse, gamepad and touch into one input.

## Yelkovan (`src/yelkovan/`)

Another rider who drops by on rare occasions. The figure is an original design, and its shapes are computed, not downloaded.

| File | Task |
|---|---|
| `Yelkovan.ts` | the mind, without rendering or DOM: sweeps past, flies ahead, dodges, grows trusting, greets, leaves |
| `model.ts`, `model.worker.ts` | body, cape, broom and the rider's open hand, meshed from distance functions in a worker while the app starts, and never drawn before they are complete |
| `Figure.ts`, `Threads.ts` | joints, wing beat, cloth and face in the shader; the two threads of vapour behind the cape |
| `Companion.ts` | places both in the scene and has the GPU prepare them before the first visit |

Yelkovan flies with the same `Flight.ts` as the rider, with other limits: a bank of up to 73° and 5 g instead of 62° and 3.2 g, but no more than 95 m/s in a chase, and only half of that once tired. The rider has more speed, Yelkovan has the tighter turns. A dodge usually goes towards the pursuer, so whoever comes in fast overshoots. Staying within 85 m without racing past builds trust in about four seconds, within 175 m in twenty. After that Yelkovan flies straight and waits.

During the greeting Yelkovan leaves the flight model and moves in the rider's own frame, turned to face them. The distance therefore holds even if the rider turns, climbs or dives meanwhile.

`src/app/Meeting.ts` decides when Yelkovan comes and what is said. Only time spent flying counts, not pauses or the tour, and it is kept in the browser's storage, so that a new session brings nobody back sooner. `src/audio/Bells.ts` synthesises the bells.

## The match (`src/cevgan/`)

Gök Çevganı is a game of our own: five riders a side strike a wicker ball with long curved sticks through a kite over the other end of the pitch.

| File | Task |
|---|---|
| `rules.ts`, `Game.ts` | the whole match without rendering or DOM: flying, passing, shooting, keepers, tackles, bumps, score, tension in the stands |
| `figures.ts`, `rig.ts` | reads the players and bends their bodies: seat, strike, reach, balance, eyes, face, hair |
| `Athletes.ts`, `kit.glsl.ts` | draws them in three levels of detail, each with a shadow map of their own for folds and faces |
| `Crowd.ts`, `stands.ts` | 20,167 spectators on 33,919 seats, instanced, who sit, rise, wave flags and take pictures |
| `Kites.ts`, `Board.ts`, `Effects.ts` | the kites that serve as goals, scoreboards and the band of lights, wakes, sparks and paper |
| `Floodlights.ts`, `pitch.ts` | four banks of lamps, their light on everything inside the stadium, and their glow as seen from outside |
| `hall.ts` | the room between the stands, the roof and the kites, for riders and players |
| `Escort.ts`, `Director.ts` | flying beside a player; the match camera |
| `Arena.ts`, `src/app/Matchday.ts` | puts it together, fetches it when the stadium is near, and connects it with keys, sound and score |

The match runs at a fixed 60 Hz from a seed, so tests play whole matches in Node. Pictures show it one step late. Both ends of every step are then known, and also the moment within a step at which a stick meets the ball. Slow motion therefore stays smooth, and the crook is where the ball is struck.

A strike is planned a quarter to half a second ahead, as a person would. The simulation says where the ball will be, `rig.ts` turns the trunk and leads arm and stick there. The other hand slides along the broom and stays on it.

The ten players are people who do not exist: MakeHuman's free base mesh with its own shapes, mixed anew. `pipeline/match` cuts their clothes from the same mesh, drapes them with a small cloth simulation, and paints the faces. Brooms, sticks, ball, kites and emblems are computed.

Nothing of it is loaded before the rider comes within reach, apart from the lamps, which show at night from 45 km. Everything goes to the graphics card a little with each picture, so the flight does not stutter meanwhile. `src/audio/Stadium.ts` synthesises crowd, drums, horn, brooms and strikes.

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
| `npm run test:unit` | flight model, coordinates, camera, route, place search, tree placement, tile store, frame pacing, resolution control, weather, light under clouds, structure tiles and their materials, Yelkovan, whole matches, the players' grip and strikes, flying beside them, the match camera |
| `npm run test:geo` | the shipped tiles: peaks, reservoirs, rivers, deltas, coast, districts, tour clearance; flights through ten tunnel tubes, below, above and onto big bridges; every structure tile |
| `npm run test:e2e` | the app in Chrome: start at any hour, keyboard, mouse, gamepad and touch, terrain and wall contact, menus, streaming, light, skylines, landmarks, the way into a tunnel, recovery from a lost graphics context, live weather, the greeting, the match with keyboard, gamepad and touch |
| `node tools/webkit.mjs` | the running app in Safari's engine, on a Mac: controls with real mouse and key events, sound, tour, top speed, all take-off places at bridges and landmarks, overload, the greeting, seven kinds of weather, the match. With `live` it asks the real services once |

`tests/world.ts` reads the packed tiles with the app's own decoder. No test of the landscape uses mock geography. The weather tests replay a recorded moment, 16 December 2026 at 12:00 UTC, with rain on the coast, snow in the mountains and an open sky behind them. The tests for tree placement, the tile store, frame pacing, resolution control and Yelkovan use small synthetic inputs. For Yelkovan, simulated riders with a slow, unsteady hand fly the whole chase: those who only push harder must lose, those who cut the corners must win in about half a minute, and a beginner who keeps at it must win as well. In the browser tests, any error in the console fails the test, including draw calls that the graphics driver refuses.

The measuring tools in `tools/` are described in [PERFORMANCE.md](PERFORMANCE.md).

## Why not a ready-made globe

Cesium, Mapbox and Google's 3D tiles would have been quicker to start with, but they need keys or accounts, forbid local caching, or arrive with baked-in light. A province is small enough to ship as 643 MB of static files. Owning the whole chain gives one height source for picture and physics, relightable colour, trees at measured positions, and a build that keeps working offline, apart from the live weather.

## Known limits

- Elevation posts are 20 m apart and the source model is about 30 m. Cliffs such as the Şahinkaya Canyon are softer than in reality, and rock structure below that size is generic.
- Satellite colour is 10 m. Below that, texture comes from generic materials.
- Building heights are estimates for all but a few hundred buildings.
- Heights of bridges and tunnels are calculated, widths mostly typical for the class of road ([details](GEO_ACCURACY.md#bridges-tunnels-and-landmarks)). Nobody drives on the roads, and no aeroplane or ship moves.
- Away from the airports the live weather is mostly calculated, and a shower can be missed or invented ([figures](DATA_SOURCES.md#live-weather)). Shapes of clouds, their thickness and flashes of lightning are never measured.
- Season and sun stay those of 28 July, whatever the weather. The wind does not push the broom.
- Beyond a margin of a few kilometres around the province the land continues at coarser resolution, without trees, roads or houses.
- The app needs WebGL 2 with float render targets. It was tested on one Mac, in Chrome and in Safari's engine. The second test runs in a window of its own, not in Safari itself, and leaves out full screen. Firefox, Windows and Linux were not tested. Touch control and phone layouts were tested with Chrome's device emulation, gamepad control with a simulated gamepad, neither on a real device.
