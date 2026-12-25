# Samsun Sky

Fly a broom over the real province of Samsun, Türkiye, in the browser. The terrain, coastline, rivers, lakes, forests, roads and buildings come from open geodata. Bridges, tunnels, the airport and the landmarks of the province are modelled on top of it. There is no fixed route: you can go anywhere in the province. In the stadium of Samsun a match on brooms is always on, and you can fly along.

[Demo video](artifacts/samsun-sky-demo.mp4) (27 s, 1080p, 60 fps), rendered with the app itself, before the live weather, the bridges and the landmarks were added.

## Run it

You need Node 22.12 or newer and a browser with WebGL 2. The project was developed and tested with Google Chrome on an Apple M4 Pro, and checked there in the engine of Safari.

The landscape comes with the repository: 14,359 files, about 643 MB, in `public/data`. The download therefore takes a while.

```bash
git clone --depth 1 https://github.com/gokdag/Samsun-sky.git && cd Samsun-sky && npm install
```

```bash
npm run dev
```

Then open http://localhost:5188. For a production build:

```bash
npm run build && npm run preview
```

The build ends up in `dist/` as plain files (about 650 MB), which any web server can host.

To host it on Vercel, import the GitHub repository there; `vercel.json` holds all the settings. Do not upload it with the `vercel` command on the free plan: that way takes no more than 100 MB.

The app needs no API key. Only the live weather comes from other servers. Without a connection everything else works as usual.

## Controls

| Action | Keyboard and mouse | Gamepad |
|---|---|---|
| Faster, slower | `W`, `S` | right and left trigger |
| Steer | mouse, or `A` `D` / `←` `→` | left stick |
| Climb, dive | mouse, or `Space` `C` / `↑` `↓` | left stick |
| Boost | hold `Shift` | button A |
| Brake and hover | hold `X` | button B |
| Look around | hold the right mouse button | right stick |
| Wave | `E` | button Y |
| Fly beside a player, in the stadium | `R` | button X |
| Match camera, in the stadium | `T` | button View |
| Speed 14, 42, 90, 170, 320 m/s | `1` to `5` | |
| Time of day ± 30 min | `[` `]` | |
| Tour of the province | `K` | |
| Cinematic camera | `G` | |
| Map | `M` | |
| Labels, instruments, broom | `L`, `H`, `V` | |
| Photo, fullscreen, sound | `P`, `F`, `N` | |
| Menu, help | `Esc`, `F1` | Start |

Click the view to steer with the mouse. Keys are read by position, so Turkish Q and F layouts work too. On touch screens, drag to steer and use the buttons on the screen. On a gamepad, button A also starts the flight. The menu holds take-off places in two lists, time, live weather or clouds of your choice, graphics quality and language (Turkish or English).

## Bridges, tunnels and landmarks

The start page has a second list, "Ünlü yerler / Landmarks": the Bandırma, the Great Mosque, the flag pole of Kavak, the bird sanctuary of the Kızılırmak Delta, Amisos Hill, the stadium, the airport and more. You take off a little way before each of them.

- Every bridge on the map has a deck, railings and piers. You can fly under them, land on them, and follow the roads through the tunnels. The broom finds the way into a tunnel by itself if you follow the road at up to 30 m/s, and at twice that speed into the two long tubes at Havza.
- Bridges and tunnels stand where the map has them. How high a deck lies is calculated from what it has to cross, not measured.
- Fly close to the Statue of Honour, or hover in front of it. Horse, rider and the four bronze plates were modelled after photographs of 1931 to 2023. After dark its floodlights go on.
- Atatürk also stands on the foredeck of the Bandırma, in the uniform of May 1919, and with his 18 companions on the Tütün İskelesi. These figures are our own work after photographs and accounts of the time.
- The landmarks follow published dimensions and photographs. What no source says is assumed: [Geographic accuracy](docs/GEO_ACCURACY.md#bridges-tunnels-and-landmarks) lists it for each of them.

## A match in the stadium

Two teams of five play Gök Çevganı in the 19 Mayıs Stadium, day and night, one match after the other. The game was made for this app, with its own rules, players, names, kits and sounds. It takes up *çevgan*, the old game of riders with long curved sticks. Nothing of the kind is played in Samsun.

- Poyraz (teal) and Lodos (orange) are named after two winds, the players after birds. They strike a wicker ball with a glowing core through the kite that hangs over the other end of the pitch. A match has two halves of four minutes.
- Choose "Match in the stadium" on the start page, or fly there. The match goes on around you. The players avoid you, and the ball bounces off you.
- Look at a player and press `R` to fly beside them. The mouse then turns your head. A flight key takes you back on your own way, and `R` with your eyes on somebody else takes you to them.
- `T` shows the match camera: from the stands, behind a player or on the ball, with slow motion for hard shots.
- After sunset four banks of floodlights go on one after another. Their glow is visible from afar.

The settings have a switch that empties the stadium. What the app invents there is listed in [Geographic accuracy](docs/GEO_ACCURACY.md#what-is-not-real).

## Live weather

Clouds, rain, snow, fog, wind and light follow the weather over Samsun at this moment, district by district. It can rain in Çarşamba and snow in Ladik while the sun comes out over Havza. The instruments name the weather below you, the start page that of the take-off places, and the map that of all 17 districts.

- Three open sources are combined: values calculated for 35 places ([Open-Meteo](https://open-meteo.com/)), cloud pictures of the Meteosat satellites ([EUMETSAT](https://view.eumetsat.int/)) and the reports of five airports in and around the province (through [MET Norway](https://api.met.no/)). The pictures are about half an hour old, the reports up to an hour. Nothing older than two hours is used.
- The app asks again every quarter of an hour, as long as its page is visible. If nobody answers, you fly under clouds of your own choice, and the app keeps trying.
- To choose the clouds yourself, switch off "Live weather" in the settings. To fly without it just once, open http://localhost:5188/?live=0. Either way the app then contacts no other server.
- The time of day remains your choice, and the land keeps the summer of the satellite image. Snow therefore lies on trees in full leaf. The wind drives clouds, rain and waves, but does not push the broom.

How close this comes to what the airports report is in [Data sources](docs/DATA_SOURCES.md#live-weather). Open-Meteo is free for non-commercial use only.

## Yelkovan

On rare occasions somebody else is in the air. Yelkovan wears a cape cut like the wings of the yelkouan shearwater (*yelkovan* in Turkish) and rides a broom of delta reed. The character was made for this app.

- The first visit comes after 20 to 40 minutes of flight, and after a visit it takes another one to two hours. The time runs on from one session to the next.
- Yelkovan dodges as soon as you come near, and flying faster alone hardly ever helps. Slow down for the turns, cut inside, and speed up on the straights. Two white threads in the air and a marker below the compass show the way.
- Yelkovan tires while you keep up. Stay close for a while and Yelkovan slows down to wait for you. Within 45 m, wave with `E`. On a touch screen a button appears.

To meet Yelkovan right away, open http://localhost:5188/?yelkovan. That brings one visit, not more. The settings have a switch that keeps Yelkovan away.

## Tests

```bash
npm test
```

This runs the unit tests, the geography tests on the landscape tiles, and the browser tests. The browser tests need Google Chrome and start the app by themselves. They use recorded weather and ask none of the services. `npm run test:unit`, `npm run test:geo` and `npm run test:e2e` run one group each.

On a Mac with the Xcode command line tools, this tries the running app in Safari's engine, with real mouse and key events in an invisible window:

```bash
node tools/webkit.mjs
```

## Rebuild the landscape

You only need this to change the data. `pipeline/` turns the downloads into tiles. It needs Python 3.9 or newer and about 17 GB of disk space for downloads and intermediate files.

```bash
python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
```

```bash
for s in osm dem chm s2 landcover heights buildings validation people; do .venv/bin/python -I pipeline/fetch.py $s; done
```

```bash
.venv/bin/python -I pipeline/textures.py && npm run data
```

The OpenStreetMap extract is always the newest one, so a rebuilt landscape differs slightly from the one in this repository.

The statues stay as they are in the repository. Building them again needs their sculpted parts, which are too large to be kept here, and [Blender](https://www.blender.org) 5.2 (`BLENDER` names the program if it lies elsewhere than in `/Applications`). `pipeline/monument/build.py` says more.

## Documents

- [Architecture](docs/ARCHITECTURE.md): how the pipeline, the renderer and the flight model work
- [Geographic accuracy](docs/GEO_ACCURACY.md): what was checked, against what, and where it falls short
- [Data sources and licences](docs/DATA_SOURCES.md)
- [Performance](docs/PERFORMANCE.md)

## Licences

The map data has several licences that require attribution, and the parts derived from OpenStreetMap and Overture Maps are under the ODbL. The live weather needs attribution as well, and the free service of Open-Meteo is for non-commercial use. The app lists all sources in its menu. Before you publish the app or the video, read [Data sources and licences](docs/DATA_SOURCES.md).
