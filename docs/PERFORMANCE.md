# Performance

Measured on one computer on 23 December 2026, with the live weather, the bridges, the airport and the landmarks built in; the statues, the landmarks and the start on 25 December 2026. Older figures say so. The tools are in `tools/`, so every figure can be measured again. All but one of them switch the live weather off, so that the sky is the same every time.

## In short

| | Result |
|---|---|
| 60 Hz, 1920 × 1080, all four quality levels | 60 pictures per second over all six landscapes of the tour, no picture missed |
| All fourteen places in the tab "Landmarks" at High | 60 pictures per second, no picture missed |
| Around the Statue of Honour, the Bandırma and the pier, from 4 to 14 m, day and night, High | 60 pictures per second, longest gap 20.6 ms |
| Flying beside a player and with the match camera, day and night, High | 60 pictures per second, longest gap 16.8 ms |
| The tour at High in rain, snow or broken clouds, before the landmarks | 60 pictures per second, one single gap of 30 ms in rain |
| Built-in 120 Hz display, High (the default), before the live weather | 120 pictures per second, evenly spaced |
| Built-in 120 Hz display, Very high, before the live weather | an even 60 pictures per second at reduced resolution |
| Safari's engine, High | 60 pictures per second over all six landscapes and 59 to 60 at the landmarks, landscape complete after 3.5 s, or 5.8 s the first time |
| Start with an empty cache, files on the same computer | menu after 0.9 s, landscape complete after 2.4 to 2.7 s |
| Download for the start | about 55 MB at High, 33 MB at Low |
| Memory after 7,342 loaded tiles | no growth |

## The computer

Apple M4 Pro (12 CPU cores, 16 GPU cores, 24 GB), built-in display with 3024 × 1964 pixels at 120 Hz, macOS 26.3, Google Chrome 159, and the WebKit that comes with the system.

This is a fast laptop. Slower computers, Windows, Linux, phones and Firefox were not tested, so nothing is known about their speed. The app adapts to them in two ways: it lowers the drawing resolution when the GPU is too slow, and it chooses an even rhythm when pictures arrive late ([Architecture](ARCHITECTURE.md)).

## Flying the tour at 60 Hz

`flybench.mjs` flies the six legs of the tour (Samsun waterfront, Kızılırmak Delta, Mount Nebiyan, Altınkaya and Şahinkaya, Yeşilırmak valley, Lake Ladik and Akdağ) for 1.5 seconds each in a browser without a window. At 60 Hz a picture is due every 16.7 ms. A missed one would show as 33 ms.

| Quality, window 1920 × 1080 | Pictures per second | 99 % within | Longest gap | GPU | CPU | Drawn resolution | New place ready after |
|---|---|---|---|---|---|---|---|
| Low | 60 | 19.8 ms | 19.8 ms | 5.0–5.8 ms | 0.9–1.6 ms | 1536 × 864 | 0.5–1.0 s |
| Medium | 60 | 19.5 ms | 19.5 ms | 8.6–10.5 ms | 1.1–1.4 ms | 1920 × 1080 | 0.6–1.5 s |
| High | 60 | 19.0 ms | 19.0 ms | 10.2–13.5 ms | 1.2–1.8 ms | 1920 × 1080 | 0.6–2.5 s |
| Very high | 60 | 20.6 ms | 20.6 ms | 10.8–17.0 ms | 1.4–2.0 ms | 1920 × 1080 down to 1432 × 806 | 0.8–4.4 s |
| High on a Retina window of 1600 × 900 | 60 | 19.3 ms | 19.3 ms | 11.5–14.4 ms | 1.5–1.8 ms | 2400 × 1350 down to 2046 × 1151 | 0.6–2.4 s |

GPU and CPU are times per picture; the ranges cover the six legs.

On this computer **High is the better choice than Very high**. Very high draws up to 640,000 trees, but has to lower the resolution so far that forests look less sharp.

## At bridges, the airport and the landmarks

With `famous` as its last argument, `flybench.mjs` takes off from the places in the tab "Landmarks" and flies straight on for 1.5 seconds each.

| High, window 1920 × 1080 | |
|---|---|
| Pictures per second | 60 at every place |
| Longest gap | 23.7 ms at the stadium, at most 20 ms elsewhere |
| GPU | 6.6 ms (beside a player in the stadium) to 13.0 ms (above the stadium) |
| CPU | 1.8–2.8 ms |
| Drawn resolution | full, 1920 × 1080 |
| Place ready after | 0.5–2.5 s |

What the structures cost was measured in turns with the same view without them, as still pictures of 1600 × 900: 0.5 to 0.6 ms of GPU time over the city, at a viaduct, the airport and the ship, 0.4 ms at the stadium, and nothing measurable over forest, delta and sea.

## With live weather

The tour at High, 1920 × 1080, 2 to 3 seconds for each leg, under invented weather that covers the whole region. Measured before the bridges and landmarks were added:

| Weather | Pictures per second | 99 % within | Longest gap | GPU | Drawn resolution |
|---|---|---|---|---|---|
| Fair weather of the app | 60 | 20.4 ms | 20.5 ms | 9.8–13.4 ms | 1920 × 1080 |
| Broken clouds in three storeys | 60 | 18.1 ms | 19.5 ms | 12.3–14.0 ms | 1920 × 1080 down to 1741 × 979 |
| Rain, 4 mm per hour | 60 | 20.7 ms | 29.9 ms | 9.2–12.3 ms | 1920 × 1080 |
| Snow, 2 mm per hour, white ground | 60 | 19.2 ms | 19.8 ms | 9.3–12.6 ms | 1920 × 1080 |

Closed clouds are cheaper than broken ones, because the rays end sooner.

In Safari's engine, on a Retina window of 1512 × 860, `node tools/webkit.mjs weather` holds seven kinds of weather over the city and over dense forest: 60 pictures per second in all of them, except 56 to 58 for broken clouds over the forest. When a new weather begins, no picture took longer than 43 ms.

The price of the feature, whatever the weather: 1 to 2 ms of GPU time per picture. Still views took 17.6 ms instead of 16.6 ms over the city, 21.9 instead of 20.4 over the forest, 18.1 instead of 16.1 over the delta, and 17.2 instead of 15.8 over the sea (1920 × 1080, High, measured twice in turns with the version before).

Asking the services and merging their answers takes place in a worker and does not hold up the picture. Reading the satellite pictures and merging takes about 60 ms, the download is about 80 kB, and 187 kB are kept for the next visit. With an empty cache and the real services, the weather was in the sky 2 to 6 s after the start in Chrome and after 5 s in Safari's engine.

## On the real 120 Hz display

`display.mjs` measures the same flight in a normal Chrome window. Here a picture is due every 8.3 ms.

| Quality | Pictures per second | Longest gap | Unevenly spaced |
|---|---|---|---|
| High | 120 | 10.4 ms | none |
| Very high, before the frame pacer | 75 to 120 | 52 ms | up to 44 % |
| Very high, with the frame pacer | 60 (63 on the first leg) | 18.5 ms | up to 0.4 % |

These figures are from before the live weather. The GPU time has grown by 1 to 2 ms since, so the resolution will drop a little further than it did then. To hold 120 pictures per second, High lowered it to 76 % over dense forest. Anyone who prefers a sharper picture can switch this off in the settings.

## In Safari's engine

`webkit.mjs` flies the app at High in a test window with the WebKit of macOS, the engine of Safari. It draws at most 60 pictures per second there, even on the 120 Hz display. Safari itself was not measured.

| Flight | Result |
|---|---|
| Tour, window 1512 × 860 on a Retina display, drawn at 2268 × 1290 | 60 pictures per second on all six legs, longest gap 25 ms, never a lower resolution |
| The twelve landmarks, same window | 59 to 60 pictures per second, one single longer gap in each of two runs (36 and 51 ms), otherwise at most 29 ms, ready after 0.6 to 2.5 s |
| Top speed, 320 m/s and up to 736 m/s with boost | 58 to 60 pictures per second, longest gap 22 and 39 ms in two runs, finest ground below the rider in every picture |
| Dense forest, window 2560 × 1440 on a Retina display | 42 pictures per second at 3840 × 2160, then 59 at 2840 × 1598 within six seconds |

The first start after an update takes about two seconds longer, because WebKit compiles the shaders then: 5.8 s until the landscape is complete, 3.5 s afterwards.

WebKit has no GPU timer. Before the rework, the app took a steadily overloaded GPU for a slow display and never lowered the resolution. At Very high and 5120 × 2880 it stayed at 22 to 25 pictures per second. Now it reaches 42 to 46 there, at the lowest resolution it allows.

## With Yelkovan in the air

Measured at High, before the bridges and landmarks were added.

| | Result |
|---|---|
| Shapes and shaders | prepared out of sight while the app starts; the start took no longer with them (2.9 s either way, median of six starts each, in turns, before the live weather) |
| Sweeping past the rider, Chrome, window 1600 × 900 | 780 pictures, longest gap 16.8 ms |
| Flying side by side, greeting, farewell, Chrome | 1,148 pictures, longest gap 16.8 ms |
| Sweeping past and greeting in Safari's engine, window 1512 × 860 on a Retina display | 60 pictures per second, longest gap 19 ms in two runs, 38 ms in a third |
| GPU time with Yelkovan close by, 1920 × 1080 | 0.2 to 0.3 ms more, measured in turns with the same view without Yelkovan |
| Clouds carried on behind the edges of the broom and the hands | no difference over the city, 0.2 ms above the clouds |

The first click on "Start flying" costs one pause of 130 to 280 ms, because the browser opens the sound device. That was the same before Yelkovan.

## With the match in the stadium

Measured in the running app at High, window 1920 × 1080, for six seconds each:

| | Pictures per second | Longest gap | CPU, median and highest | GPU |
|---|---|---|---|---|
| Beside a player, afternoon | 60 | 16.8 ms | 2.7 and 5.7 ms | 11.1 ms |
| Match camera, afternoon | 60 | 16.8 ms | 2.7 and 6.8 ms | 11.4 ms |
| Beside a player, night | 60 | 16.8 ms | 2.5 and 5.7 ms | 6.5 ms |
| Match camera, night | 60 | 16.8 ms | 2.5 and 6.6 ms | 6.5 ms |

In Safari's engine, on a Retina window of 1512 × 860 drawn at 2268 × 1290, `node tools/webkit.mjs match` found 59.8 to 60 pictures per second. The longest gap was 36 ms, when the match camera went on just after nightfall, and at most 29 ms otherwise. Everything was there 3.8 s after the start.

GPU time of still pictures, each measured once with the match and once with the empty stadium:

| 1920 × 1080, High | With the match | Empty |
|---|---|---|
| Above the pitch, afternoon | 9.5 ms | 14.2 ms |
| Above the pitch, night | 6.8 ms | 12.9 ms |
| In front of the stand, afternoon | 9.0 ms | 14.5 ms |
| In front of the stand, night | 6.4 ms | 13.2 ms |
| From 130 m above, morning | 18.3 ms | 17.1 ms |

The match is cheaper than the empty stadium because the app then knows what the stands hide, and leaves out the land and the clouds behind them. That does not help from above, where the match costs about 1 ms.

The match itself takes 16 µs of processor time per step, 60 steps a second. Its files are 8.2 MB and are fetched only when the rider comes near. During a match the memory of the page stayed at 320 MB over 40 seconds. Longer matches in the browser were not watched.

The tour was flown again with the match built in, in turns with the version before: 60 pictures per second on all six legs with both. The computer was busier than for the table above, so both lowered the resolution, down to 73 % with the match and 69 % without.

On battery at 20 % Chrome drew 30 pictures per second on the tour. On mains power it was 60 again.

## With the statues

`statues.mjs` circles slowly around each group for six seconds, close enough to look into the faces. High, window 1920 × 1080, drawn at full resolution:

| | Pictures per second | Longest gap | CPU, median and highest | GPU |
|---|---|---|---|---|
| Statue of Honour from 14 m, afternoon | 60 | 18.3 ms | 1.6 and 3.0 ms | 11.8 ms |
| Statue of Honour from 6 m, afternoon | 60 | 18.1 ms | 1.9 and 2.7 ms | 12.2 ms |
| Statue of Honour from 14 m, night | 60 | 19.2 ms | 1.8 and 3.5 ms | 8.6 ms |
| Atatürk on the Bandırma from 5 m, afternoon | 60 | 20.1 ms | 2.0 and 5.0 ms | 10.1 ms |
| Group on the pier from 9 m, afternoon | 60 | 20.6 ms | 1.9 and 5.1 ms | 8.9 ms |
| Group on the pier from 4 m, afternoon | 60 | 20.0 ms | 2.0 and 4.5 ms | 10.0 ms |
| Group on the pier from 9 m, night | 60 | 20.2 ms | 1.8 and 4.4 ms | 6.2 ms |

In Safari's engine, on a Retina window of 1512 × 860, `node tools/webkit.mjs statues` found 60 pictures per second at all seven, longest gap 18 ms. The fine levels were there 2.2 s after the jump to the first place.

At the start only the coarsest levels are loaded, 0.2 MB. The fine ones come within 1.6 km: 33 MB for the Statue of Honour, and 52 MB for the ship and the pier together, which share a head. The tour was flown again with the statues built in: 60 pictures per second on all six legs, longest gap 19.4 ms.

## Where the GPU time goes

This section is from 22 December, before the live weather and the landmarks. `profile.mjs` draws still views at High and 1920 × 1080 and switches off one feature at a time. The pictures are drawn back to back without a frame limit, which gives longer times than in flight. The figures compare features; they do not predict frame rates. Differences of about 1 ms are noise.

| View | Whole picture | Ground and water | Edge smoothing (4 × MSAA) | Clouds | Trees | Tree and building shadows |
|---|---|---|---|---|---|---|
| City | 15.6 ms | 6.7 | 4.0 | 2.9 | 0.2 | 0.1 |
| Forest, 380,000 trees | 20.3 ms | 2.7 | 3.7 | 4.7 | 3.2 | 1.8 |
| Delta | 15.7 ms | 4.9 | 3.9 | 2.7 | 1.6 | 0.8 |
| Open sea | 15.3 ms | 7.2 | 5.0 | 3.5 | | |

Buildings and undergrowth stay below the noise.

### What made it faster

| Change | City | Forest | Delta |
|---|---|---|---|
| First complete version | 29.0 ms | 32.2 ms | 26.4 ms |
| Coarser terrain patches where nobody can tell | 26.1 ms | 31.6 ms | |
| Cheaper filtering of noise textures, distance limits for ground detail, clouds at 40 % resolution | 16.3 ms | 25.3 ms | 17.4 ms |
| Distant forest thinned before drawing instead of in the shader | 14.8 ms | 19.0 ms | 14.2 ms |
| Delivered version | 15.6 ms | 20.3 ms | 15.7 ms |

The last row is slower again because finer foliage, better clouds and light were added afterwards. The filtering alone brought the city view from 24.1 to 18.4 ms.

## Start and streaming

`startup.mjs` with an empty cache, five runs each:

| | Menu appears | Landscape complete |
|---|---|---|
| Development server | 0.8 s | 2.5–2.7 s, on average 2.7 s |
| Production build | 0.8 s | 2.4–3.2 s, on average 2.7 s |

The files came from the same computer. Over the internet the download is added, for example 9 s at 50 Mbit/s.

| Download for the start | High | Low |
|---|---|---|
| Landscape tiles | 32.6 MB (312 files) | 15.5 MB (148 files) |
| Ground textures | 9.7 MB | 9.7 MB |
| Bridges, landmarks and other structures | 8.8 MB (44 files) | 5.6 MB (14 files) |
| Buildings, names, map | 2.5 MB | 1.5 MB |
| Program and fonts, compressed | about 0.4 MB | about 0.4 MB |

A jump to any of the 22 take-off places takes at most 1.2 s at Low, 1.5 s at Medium, 3.2 s at High and 4.4 s at Very high (`arrivals.mjs`). Over the Yeşilırmak valley at Medium it once took 20 s: the tile store had set aside room for six tiles that stay although the view does not ask for them. There were fifteen, so two tiles found no room and were fetched over and over. It counts them now (`tests/unit/tiles.test.ts`).

The ground keeps up at any speed. In two flights of 12 seconds across the Canik Mountains, at 320 m/s and with boost at 768 m/s, the finest terrain and ground detail were present below the rider in every picture, and no picture was missed. `tests/e2e/streaming.spec.ts` repeats this at 320 m/s.

## Memory

`soak.mjs` jumps through all six tour legs six times and reads the memory after each round, after a garbage collection in all threads.

| | After round 1 | After round 6 |
|---|---|---|
| Tiles loaded so far | 1,387 | 7,342 |
| Tiles kept | 445 | 445 |
| Page (macOS footprint) | 461 MB | 448 MB |
| JavaScript heaps of all threads | 14 MB | 14 MB |
| Data buffers | 236 MB | 236 MB |
| GPU process | 635 MB | 552 MB |

The live weather adds nothing that piles up: after 60 refreshes in a row the heap of the page had grown from 198 to 199 MB, and the number of workers, textures and shaders was the same.

Without the forced collection the page takes 0.85 to 1.05 GB, because the browser clears away the workers' garbage late.

Safari's engine counts graphics memory towards the page. There the page takes 2.4 to 2.8 GB at High, about 1.8 GB of it graphics memory, 2.2 GB at Medium and 1.8 GB at Low. It stays level: after five rounds of the tour and 6,171 tiles it was no higher than after the first.

The landscape reserves a fixed amount of graphics memory: 443 MB at Low, 631 MB at Medium, 897 MB at High and 1,308 MB at Very high. The statues come on top while the rider is near them. Worked out from their files, not measured: 146 MB for the Statue of Honour and about 260 MB for the ship and the pier at High. Beyond 6 km they are given up again. If the system takes the graphics context away, for example when memory runs out, the app starts again at the same place and asks for less if it happens repeatedly.

## Measure again

Start the app with `npm run dev`, close other heavy programs, then run one tool at a time.

```bash
node tools/flybench.mjs 1920x1080 high 5
```

The same at the landmarks:

```bash
node tools/flybench.mjs 1920x1080 high 1.5 1 '' famous
```

Around the statues, in Chrome and in Safari's engine:

```bash
node tools/statues.mjs 1920x1080 high 6
```

```bash
node tools/webkit.mjs statues
```

How long a jump to each take-off place takes:

```bash
node tools/arrivals.mjs medium
```

The same in rain. The values are those of `src/weather/field.ts`:

```bash
node tools/flybench.mjs 1920x1080 high 3 1 '{"low":1,"base":650,"top":3200,"rain":4,"haze":0.7,"deep":650}'
```

```bash
node tools/display.mjs high 4
```

```bash
node tools/profile.mjs "$(cat tools/views.json)" 1920x1080 high
```

```bash
node tools/startup.mjs 3
```

```bash
node tools/soak.mjs 6 high
```

How much of the sky the clouds really cover, compared with what was asked for:

```bash
node tools/cover.mjs
```

The next ones are for Safari's engine and need a Mac with the Xcode command line tools. For another quality, set `SKY_URL` to `http://localhost:5188/?quality=low`.

```bash
node tools/webkit.mjs
```

```bash
node tools/webkit.mjs places
```

```bash
node tools/webkit.mjs greeting
```

```bash
node tools/webkit.mjs weather
```

```bash
node tools/webkit.mjs match
```

This one asks the real services once:

```bash
node tools/webkit.mjs live
```

```bash
node tools/webkit.mjs memory
```
