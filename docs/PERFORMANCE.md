# Performance

Measured on 22 December 2026 on one computer, the figures for Safari's engine on 23 December. The resolution control was reworked that day. The tour at High in Chrome was then measured again, with the same result: 60 pictures per second, longest gap 20.6 ms. The tools are in `tools/`, so every figure can be measured again.

## In short

| | Result |
|---|---|
| 60 Hz, 1920 × 1080, all four quality levels | 60 pictures per second over all six landscapes of the tour, no picture missed |
| Built-in 120 Hz display, High (the default) | 120 pictures per second, evenly spaced |
| Built-in 120 Hz display, Very high | an even 60 pictures per second at reduced resolution |
| Safari's engine, High | 60 pictures per second over all six landscapes, landscape complete after 3.2–3.5 s |
| Start with an empty cache, files on the same computer | menu after 0.9 s, landscape complete after 2.6 s, or 3.1 s in the production build |
| Download for the start | about 45 MB at High, 27 MB at Low |
| Memory after 8,554 loaded tiles | no growth |

## The computer

Apple M4 Pro (12 CPU cores, 16 GPU cores, 24 GB), built-in display with 3024 × 1964 pixels at 120 Hz, macOS 26.3, Google Chrome 159, and the WebKit that comes with the system.

This is a fast laptop. Slower computers, Windows, Linux, phones and Firefox were not tested, so nothing is known about their speed. The app adapts to them in two ways: it lowers the drawing resolution when the GPU is too slow, and it chooses an even rhythm when pictures arrive late ([Architecture](ARCHITECTURE.md)).

## Flying the tour at 60 Hz

`flybench.mjs` flies the six legs of the tour (Samsun waterfront, Kızılırmak Delta, Mount Nebiyan, Altınkaya and Şahinkaya, Yeşilırmak valley, Lake Ladik and Akdağ) for 3 to 5 seconds each in a browser without a window. At 60 Hz a picture is due every 16.7 ms. A missed one would show as 33 ms.

| Quality, window 1920 × 1080 | Pictures per second | 99 % within | Longest gap | GPU | CPU | Drawn resolution | New place ready after |
|---|---|---|---|---|---|---|---|
| Low | 60 | 19.4 ms | 19.6 ms | 3.7–4.9 ms | 1.5–1.7 ms | 1536 × 864 | 0.5–1.0 s |
| Medium | 60 | 19.6 ms | 20.4 ms | 8.1–9.7 ms | 1.9–2.3 ms | 1920 × 1080 | 0.6–1.5 s |
| High | 60 | 19.6 ms | 20.3 ms | 9.4–12.6 ms | 2.2–2.4 ms | 1920 × 1080 | 0.6–2.5 s |
| Very high | 60 | 20.4 ms | 25.2 ms | 10.4–16.1 ms | 1.3–2.7 ms | 1920 × 1080 down to 1289 × 725 | 0.8–4.5 s |
| High on a Retina window of 1600 × 900 | 60 | 20.2 ms | 20.5 ms | 11.9–14.1 ms | 2.2–2.5 ms | 2400 × 1350 down to 2176 × 1224 | 0.6–2.5 s |

GPU and CPU are times per picture; the ranges cover the six legs.

On this computer **High is the better choice than Very high**. Very high draws up to 590,000 trees, but has to lower the resolution so far that forests look less sharp.

## On the real 120 Hz display

`display.mjs` measures the same flight in a normal Chrome window. Here a picture is due every 8.3 ms.

| Quality | Pictures per second | Longest gap | Unevenly spaced |
|---|---|---|---|
| High | 120 | 10.4 ms | none |
| Very high, before the frame pacer | 75 to 120 | 52 ms | up to 44 % |
| Very high, with the frame pacer | 60 (63 on the first leg) | 18.5 ms | up to 0.4 % |

To hold 120 pictures per second, High lowers the resolution to 76 % over dense forest. Anyone who prefers a sharper picture can switch this off in the settings.

## In Safari's engine

`webkit.mjs` flies the app at High in a test window with the WebKit of macOS, the engine of Safari. It draws at most 60 pictures per second there, even on the 120 Hz display. Safari itself was not measured.

| Flight | Result |
|---|---|
| Tour, window 1512 × 860 on a Retina display, drawn at 2268 × 1290 | 60 pictures per second on all six legs, longest gap 19 ms, never a lower resolution |
| Top speed, 320 m/s and up to 757 m/s with boost | 59 to 60 pictures per second, longest gap 55 ms, finest ground below the rider in every picture |
| Dense forest, window 2560 × 1440 on a Retina display | 42 to 44 pictures per second at 3840 × 2160, then 60 at 2840 × 1598 within six seconds |

WebKit has no GPU timer. Before the rework, the app took a steadily overloaded GPU for a slow display and never lowered the resolution. At Very high and 5120 × 2880 it stayed at 22 to 25 pictures per second. Now it reaches 42 to 46 there, at the lowest resolution it allows.

## With Yelkovan in the air

Measured on 23 December at High.

| | Result |
|---|---|
| Shapes and shaders | prepared behind the loading screen; the start takes no longer (2.9 s either way, median of six starts each, in turns) |
| Sweeping past the rider, Chrome, window 1600 × 900 | 780 pictures, longest gap 16.8 ms |
| Flying side by side, greeting, farewell, Chrome | 1,148 pictures, longest gap 16.8 ms |
| Sweeping past and greeting in Safari's engine, window 1512 × 860 on a Retina display | 60 pictures per second, longest gap 18 ms |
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

`startup.mjs`, three runs with an empty cache:

| | Menu appears | Landscape complete |
|---|---|---|
| Development server | 0.9 s | 2.6–2.7 s |
| Production build | 0.9 s | 3.0–3.2 s |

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

Without the forced collection the page takes 0.85 to 1.05 GB, because the browser clears away the workers' garbage late.

Safari's engine counts graphics memory towards the page. There the page takes 2.4 to 2.8 GB at High, about 1.8 GB of it graphics memory, 2.2 GB at Medium and 1.8 GB at Low. It stays level: after five rounds of the tour and 6,171 tiles it was no higher than after the first.

The landscape reserves a fixed amount of graphics memory: 443 MB at Low, 631 MB at Medium, 897 MB at High and 1,308 MB at Very high. If the system takes the graphics context away, for example when memory runs out, the app starts again at the same place and asks for less if it happens repeatedly.

## Measure again

Start the app with `npm run dev`, close other heavy programs, then run one tool at a time.

```bash
node tools/flybench.mjs 1920x1080 high 5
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

The next three are for Safari's engine and need a Mac with the Xcode command line tools. For another quality, set `SKY_URL` to `http://localhost:5188/?quality=low`.

```bash
node tools/webkit.mjs
```

```bash
node tools/webkit.mjs greeting
```

```bash
node tools/webkit.mjs memory
```
