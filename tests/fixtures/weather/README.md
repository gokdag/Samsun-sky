Recorded weather over Samsun of 16 December 2026, 12:00 UTC: rain on the coast, snow in the mountains, half clear behind them.

| File | What it is | Origin |
| --- | --- | --- |
| `model.json` | Hourly values for the 35 places of `src/weather/places.ts`, put into the form of the answer the app asks for | [Open-Meteo](https://open-meteo.com), CC BY 4.0 |
| `airports.txt` | Reports of the airports (METAR), two hours of them | [Aviation Weather Center](https://aviationweather.gov) of the US National Weather Service, public domain; written like the answer of MET Norway |
| `clm.png`, `cth.png` | Cloud mask and height of the cloud tops, exactly as the app asks for them | [EUMETView](https://view.eumetsat.int), contains modified EUMETSAT Meteosat products 2026, CC BY 4.0 |
| `layer.xml` | Part of the description of a layer, from which the app reads the time of the newest picture (23 December 2026) | EUMETView |
