# Performance

Measured on one computer. The tour, Safari's engine, the start and the weather were measured on 23 December 2026 with the live weather built in, everything else on 22 December, before it was added. The tools are in `tools/`, so every figure can be measured again. All but one of them switch the live weather off, so that the sky is the same every time.

## In short

| | Result |
|---|---|
| 60 Hz, 1920 × 1080, all four quality levels | 60 pictures per second over all six landscapes of the tour, no picture missed |
| The same at High in rain, snow or broken clouds | 60 pictures per second, one single gap of 30 ms in rain |
| Built-in 120 Hz display, High (the default), before the live weather | 120 pictures per second, evenly spaced |
| Built-in 120 Hz display, Very high, before the live weather | an even 60 pictures per second at reduced resolution |
| Safari's engine, High | 60 pictures per second over all six landscapes, landscape complete after 3.4–4.2 s |
| Start with an empty cache, files on the same computer | menu after 0.8 s, landscape complete after 2.9 s, or 3.4 s in the production build |
| Download for the start | about 45 MB at High, 27 MB at Low |
| Memory after 8,554 loaded tiles | no growth |

## The computer

Apple M4 Pro (12 CPU cores, 16 GPU cores, 24 GB), built-in display with 3024 × 1964 pixels at 120 Hz, macOS 26.3, Google Chrome 159, and the WebKit that comes with the system.

This is a fast laptop. Slower computers, Windows, Linux, phones and Firefox were not tested, so nothing is known about their speed. The app adapts to them in two ways: it lowers the drawing resolution when the GPU is too slow, and it chooses an even rhythm when pictures arrive late ([Architecture](ARCHITECTURE.md)).

## Flying the tour at 60 Hz

`flybench.mjs` flies the six legs of the tour (Samsun waterfront, Kızılırmak Delta, Mount Nebiyan, Altınkaya and Şahinkaya, Yeşilırmak valley, Lake Ladik and Akdağ) for 1.5 to 3 seconds each in a browser without a window. At 60 Hz a picture is due every 16.7 ms. A missed one would show as 33 ms.

| Quality, window 1920 × 1080 | Pictures per second | 99 % within | Longest gap | GPU | CPU | Drawn resolution | New place ready after |
|---|---|---|---|---|---|---|---|
| Low | 60 | 21.1 ms | 21.1 ms | 4.3–7.5 ms | 1.8–2.4 ms | 1536 × 864 | 0.6–1.0 s |
| Medium | 60 | 20.7 ms | 20.7 ms | 8.7–10.4 ms | 0.8–2.6 ms | 1920 × 1080 | 0.6–1.4 s |
| High | 60 | 20.4 ms | 20.5 ms | 9.8–13.4 ms | 1.1–2.4 ms | 1920 × 1080 | 0.6–2.5 s |
| Very high | 60 | 18.9 ms | 19.1 ms | 10.4–16.2 ms | 1.1–1.5 ms | 1920 × 1080 down to 1399 × 787 | 0.8–4.5 s |
| High on a Retina window of 1600 × 900 | 60 | 19.1 ms | 19.6 ms | 11.6–14.4 ms | 1.0–1.2 ms | 2400 × 1350 down to 2074 × 1167 | 0.6–2.4 s |

GPU and CPU are times per picture; the ranges cover the six legs.

On this computer **High is the better choice than Very high**. Very high draws up to 640,000 trees, but has to lower the resolution so far that forests look less sharp.

## With live weather

The same tour at High, 1920 × 1080, 2 to 3 seconds for each leg, under invented weather that covers the whole region:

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
| Top speed, 320 m/s and up to 736 m/s with boost | 58 to 60 pictures per second, longest gap 35 and 40 ms in two runs and 100 ms in a third, finest ground below the rider in every picture |
| Dense forest, window 2560 × 1440 on a Retina display | 42 pictures per second at 3840 × 2160, then 59 at 2840 × 1598 within six seconds |

WebKit has no GPU timer. Before the rework, the app took a steadily overloaded GPU for a slow display and never lowered the resolution. At Very high and 5120 × 2880 it stayed at 22 to 25 pictures per second. Now it reaches 42 to 46 there, at the lowest resolution it allows.

## With Yelkovan in the air

Measured on 23 December at High.

| | Result |
|---|---|
| Shapes and shaders | prepared out of sight while the app starts; the start took no longer with them (2.9 s either way, median of six starts each, in turns, before the live weather) |
| Sweeping past the rider, Chrome, window 1600 × 900 | 780 pictures, longest gap 16.8 ms |
| Flying side by side, greeting, farewell, Chrome | 1,148 pictures, longest gap 16.8 ms |
| Sweeping past and greeting in Safari's engine, window 1512 × 860 on a Retina display | 60 pictures per second, longest gap 19 ms in two runs, 38 ms in a third |
| GPU time with Yelkovan close by, 1920 × 1080 | 0.2 to 0.3 ms more, measured in turns with the same view without Yelkovan |
| Clouds carried on behind the edges of the broom and the hands | no difference over the city, 0.2 ms above the clouds |

The first click on "Start flying" costs one pause of 130 to 280 ms, because the browser opens the sound device. That was the same before Yelkovan.

## Where the GPU time goes

`profile.mjs` draws still views at High and 1920 × 1080 and switches off one feature at a time. The pictures are drawn back to back without a frame limit, which gives longer times than in flight. The figures compare features; they do not predict frame rates. Differences of about 1 ms are noise.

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

`startup.mjs` with an empty cache, seven runs on the development server and three of the production build:

| | Menu appears | Landscape complete |
|---|---|---|
| Development server | 0.8–0.9 s | 2.6–3.3 s, on average 2.9 s |
| Production build | 0.8 s | 3.2–3.7 s, on average 3.4 s |

The version before the live weather took 2.4 to 3.0 s in the same hour, on average 2.7 s: there are more shaders to prepare now.

The files came from the same computer. Over the internet the download is added, for example 7 s at 50 Mbit/s.

| Download for the start | High | Low |
|---|---|---|
| Landscape tiles | 32.6 MB (312 files) | 15.5 MB (148 files) |
| Ground textures | 9.7 MB | 9.7 MB |
| Buildings, names, map | 2.5 MB | 1.5 MB |
| Program and fonts, compressed | about 0.4 MB | about 0.4 MB |

The ground keeps up at any speed. In two flights of 12 seconds across the Canik Mountains, at 320 m/s and with boost at 768 m/s, the finest terrain and ground detail were present below the rider in every picture, and no picture was missed. `tests/e2e/streaming.spec.ts` repeats this at 320 m/s.

## Memory

`soak.mjs` jumps through all six tour legs seven times and reads the memory after each round, after a garbage collection in all threads.

| | After round 1 | After round 7 |
|---|---|---|
| Tiles loaded so far | 1,390 | 8,554 |
| Tiles kept | 447 | 447 |
| Page (macOS footprint) | 442 MB | 428 MB |
| JavaScript heaps of all threads | 12 MB | 13 MB |
| Data buffers | 226 MB | 226 MB |
| GPU process | 619 MB | 616 MB |

The live weather adds nothing that piles up: after 60 refreshes in a row the heap of the page had grown from 198 to 199 MB, and the number of workers, textures and shaders was the same.

Without the forced collection the page takes 0.85 to 1.05 GB, because the browser clears away the workers' garbage late.

Safari's engine counts graphics memory towards the page. There the page takes 2.4 to 2.8 GB at High, about 1.8 GB of it graphics memory, 2.2 GB at Medium and 1.8 GB at Low. It stays level: after five rounds of the tour and 6,171 tiles it was no higher than after the first.

The landscape reserves a fixed amount of graphics memory: 443 MB at Low, 631 MB at Medium, 897 MB at High and 1,308 MB at Very high. If the system takes the graphics context away, for example when memory runs out, the app starts again at the same place and asks for less if it happens repeatedly.

## Measure again

Start the app with `npm run dev`, close other heavy programs, then run one tool at a time.

```bash
node tools/flybench.mjs 1920x1080 high 5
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
node tools/soak.mjs 7 high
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
node tools/webkit.mjs greeting
```

```bash
node tools/webkit.mjs weather
```

This one asks the real services once:

```bash
node tools/webkit.mjs live
```

```bash
node tools/webkit.mjs memory
```
