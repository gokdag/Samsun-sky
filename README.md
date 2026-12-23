# Samsun Sky

Fly a broom over the real province of Samsun, Türkiye, in the browser. The terrain, coastline, rivers, lakes, forests, roads and buildings come from open geodata. There is no fixed route: you can go anywhere in the province.

[Demo video](artifacts/samsun-sky-demo.mp4) (27 s, 1080p, 60 fps), rendered with the app itself.

## Run it

You need Node 22.12 or newer and a browser with WebGL 2. The project was developed and tested with Google Chrome on an Apple M4 Pro, and checked there in the engine of Safari.

The landscape itself is not in this repository: its 12,034 tiles (about 600 MB) are too large for plain Git. A fresh clone therefore needs three steps.

1. Get the code and its packages:

   ```bash
   git clone https://github.com/gokdag/Samsun-sky.git && cd Samsun-sky && npm install
   ```

2. Put the landscape into `public/data/t` and `public/data/b`. Either copy these two folders from a machine that has them, or [build them from the open data](#build-the-landscape). Without them the app has no terrain and no buildings to show.

3. Start the app:

   ```bash
   npm run dev
   ```

Then open http://localhost:5188. For a production build:

```bash
npm run build && npm run preview
```

The build ends up in `dist/` as plain files (about 620 MB), which any web server can host.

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
| Speed 14, 42, 90, 170, 320 m/s | `1` to `5` | |
| Time of day ± 30 min | `[` `]` | |
| Tour of the province | `K` | |
| Cinematic camera | `G` | |
| Map | `M` | |
| Labels, instruments, broom | `L`, `H`, `V` | |
| Photo, fullscreen, sound | `P`, `F`, `N` | |
| Menu, help | `Esc`, `F1` | Start |

Click the view to steer with the mouse. Keys are read by position, so Turkish Q and F layouts work too. On touch screens, drag to steer and use the buttons on the screen. On a gamepad, button A also starts the flight. The menu holds take-off places, time, live weather or clouds of your choice, graphics quality and language (Turkish or English).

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

This runs the unit tests, the geography tests on the landscape tiles, and the browser tests. Only the unit tests work without the landscape. The browser tests need Google Chrome and start the app by themselves. They use recorded weather and ask none of the services. `npm run test:unit`, `npm run test:geo` and `npm run test:e2e` run one group each.

On a Mac with the Xcode command line tools, this tries the running app in Safari's engine, with real mouse and key events in an invisible window:

```bash
node tools/webkit.mjs
```

## Build the landscape

You need this once after cloning, unless you copy the tiles, and again to change the data. `pipeline/` turns the downloads into tiles. It needs Python 3.9 or newer and about 17 GB of disk space for downloads and intermediate files.

```bash
python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
```

```bash
for s in osm dem chm s2 landcover heights buildings validation; do .venv/bin/python -I pipeline/fetch.py $s; done
```

```bash
.venv/bin/python -I pipeline/textures.py && npm run data
```

The OpenStreetMap extract is always the newest one, so a landscape built later differs slightly from the one described in the documents.

## Documents

- [Architecture](docs/ARCHITECTURE.md): how the pipeline, the renderer and the flight model work
- [Geographic accuracy](docs/GEO_ACCURACY.md): what was checked, against what, and where it falls short
- [Data sources and licences](docs/DATA_SOURCES.md)
- [Performance](docs/PERFORMANCE.md)

## Licences

The map data has several licences that require attribution, and the parts derived from OpenStreetMap and Overture Maps are under the ODbL. The live weather needs attribution as well, and the free service of Open-Meteo is for non-commercial use. The app lists all sources in its menu. Before you publish the app or the video, read [Data sources and licences](docs/DATA_SOURCES.md).
