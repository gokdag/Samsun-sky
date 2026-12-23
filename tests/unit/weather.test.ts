import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lonLatToWorld } from '../../src/core/geo.ts';
import { AIRPORTS, parseAirports, parseMetar } from '../../src/weather/airport.ts';
import { collect, stamp, type Net } from '../../src/weather/collect.ts';
import { centre, Field, GRID, LAPSE, type Air } from '../../src/weather/field.ts';
import { parseMeteo, report } from '../../src/weather/meteo.ts';
import { STATIONS } from '../../src/weather/places.ts';
import { BOX, cloudy, EYES, look, newest, slant, topHeight, type Picture } from '../../src/weather/satellite.ts';
import { spell } from '../../src/weather/words.ts';
import { decodePng } from '../png.ts';

const file = (name: string) => readFileSync(new URL(`../fixtures/weather/${name}`, import.meta.url));
const NOON = Date.parse('2026-12-16T12:00:00Z');
const HOUR = 36e5;

describe('airport reports', () => {
  const at = (line: string, now = '2026-12-17T02:00:00Z') => parseMetar(line, Date.parse(now));

  it('are read completely', () => {
    const o = at('LTFH 170150Z 16003KT 6000 -SHRASN SCT010 BKN028 02/M01 Q1028 NOSIG=')!;
    expect([o.id, new Date(o.time).toISOString()]).toEqual(['LTFH', '2026-12-17T01:50:00.000Z']);
    expect([o.low, o.sight, o.temp, o.dew, o.thunder]).toEqual([0.75, 6, 2, -1, false]);
    expect(o.base).toBeCloseTo(304.8, 1); // the lowest layer at 1000 feet
    expect(o.rain).toBeGreaterThan(0);
    expect(o.snow).toBeGreaterThan(0);
    // 3 knots out of the south-south-east blow towards the north-north-west
    expect(o.wind![0]).toBeCloseTo(-0.53, 2);
    expect(o.wind![1]).toBeCloseTo(1.45, 2);
  });

  it('know clear skies, fog and thunderstorms', () => {
    expect(at('LTAP 162350Z 11003KT 060V140 CAVOK 09/02 Q1020 NOSIG=')).toMatchObject({ low: 0, base: null, rain: 0, snow: 0, sight: 10, thunder: false });
    expect(at('LTFH 170020Z 00000KT 0200 FG VV001 03/03 Q1025 NOSIG=')).toMatchObject({ low: 1, sight: 0.2, rain: 0 });
    const storm = at('SPECI LTFH 170120Z 27012G25KT 3000 +TSRA SCT020CB BKN030 14/12 Q1009=')!;
    expect(storm.thunder).toBe(true);
    expect(storm.rain).toBeGreaterThan(5);
    expect(storm.wind![0]).toBeCloseTo(6.17, 1);
    expect(at('LTFH 170120Z VRB02KT 9999 FEW030 BKN100 14/12 Q1009=')).toMatchObject({ wind: null, sight: 10, low: 0.19 }); // BKN100 is not a low cloud
  });

  it('do not take a forecast for an observation', () => {
    expect(at('LTCB 161050Z 21012KT 180V350 7000 -SHRA SCT015 BKN033 05/04 Q1027 TEMPO FM1200 2000 +SHSN OVC005=')).toMatchObject({ rain: 0.8, snow: 0, low: 0.75, sight: 7 });
  });

  it('belong to last month if the day has not come yet', () => {
    expect(new Date(at('LTFH 312350Z 16003KT 9999 FEW030 02/M01 Q1028=', '2027-01-01T00:30:00Z')!.time).toISOString()).toBe('2026-12-31T23:50:00.000Z');
  });

  it('without an observation count as none', () => {
    for (const line of ['LTCM 161150Z NIL=', '', 'No METAR found', '<html><body>503</body></html>', 'LTFH 170150Z AUTO=']) expect(at(line), line).toBeNull();
  });

  it('of every airport: only the newest, and none that is too old or from elsewhere', () => {
    const list = parseAirports(`${file('airports.txt')}\nLTAC 161150Z 16003KT 9999 FEW030 02/M01 Q1028=\nLTCM 160850Z 16003KT 9999 FEW030 02/M01 Q1028=\n`, NOON, 2 * HOUR);
    expect(list.map((o) => o.id).sort()).toEqual(['LTAP', 'LTAW', 'LTCB', 'LTFH']);
    expect(list.every((o) => new Date(o.time).toISOString() === '2026-12-16T11:50:00.000Z')).toBe(true);
  });
});

describe('calculated weather', () => {
  const answer = () => JSON.parse(file('model.json').toString()) as { current: Record<string, unknown> }[];

  it('is read for every place', () => {
    const m = parseMeteo(answer(), STATIONS.length);
    expect(new Date(m.time).toISOString()).toBe('2026-12-16T12:00:00.000Z');
    const at = (n: string) => m.reports[STATIONS.findIndex((s) => s.district === n)]!;
    expect(at('Ladik')).toMatchObject({ ground: 915, temp: -1.7, rain: 0, depth: 0.04 });
    expect(at('Ladik').snow).toBeCloseTo(0.1, 5); // 0.07 cm of fresh snow are 0.1 mm of water
    expect(at('Terme').rain).toBeCloseTo(0.8, 5); // rain and showers together
  });

  it('turns amounts into rates and leaves out nonsense', () => {
    const v = { temperature_2m: 4, dew_point_2m: 9, rain: 0.5, cloud_cover_low: 120, visibility: null, wind_speed_10m: 5, wind_direction_10m: 270 };
    const r = report(v, 100, 0.25)!;
    expect(r.rain).toBe(2);
    expect([r.low, r.dew]).toEqual([1, 4]);
    expect(r.wind[0]).toBeCloseTo(5, 6); // a west wind blows towards the east
    expect(r.wind[1]).toBeCloseTo(0, 6);
    expect(r.sight).toBeGreaterThan(20);
    expect(report({ ...v, temperature_2m: null }, 100, 0.25)).toBeNull();
    expect(report({ ...v, cloud_cover_low: null }, 100, 0.25)).toBeNull();
  });

  it('refuses answers that are something else', () => {
    expect(() => parseMeteo({ error: true, reason: 'Minutely API request limit exceeded.' }, STATIONS.length)).toThrow();
    expect(() => parseMeteo(answer().slice(1), STATIONS.length)).toThrow();
    expect(() => parseMeteo(answer().map((l) => ({ ...l, current: { time: '2026-12-16T12:00' } })), STATIONS.length)).toThrow();
  });
});

describe('satellite pictures', () => {
  it('tell the time of the newest one', () => {
    expect(newest(file('layer.xml').toString())).toBe('2026-12-23T08:45:00Z');
    expect(newest('<html>Service unavailable</html>')).toBeNull();
  });

  it('show the height of the clouds in the colours of their legend', () => {
    expect(topHeight(105, 45, 5, 255)).toBeCloseTo(1370, 0);
    expect(topHeight(4, 1, 253, 255)).toBeCloseTo(3860, 0);
    expect(topHeight(254, 128, 0, 255)).toBeGreaterThan(10250);
    expect(topHeight(254, 128, 0, 255)).toBeLessThan(12720);
    expect(topHeight(254, 251, 0, 0)).toBeNaN();
    expect(topHeight(90, 200, 220, 255)).toBeNaN(); // not in the legend
  });

  it('see Samsun at a slant: clouds appear north of their place, away from the satellite', () => {
    const [near, far] = EYES.map((e) => slant(e, 36.33, 41.29));
    expect(near.z).toBeLessThan(0);
    expect(near.x).toBeLessThan(0); // 45.5° E: seen from the east
    expect(far.x).toBeGreaterThan(0); // 0°: seen from the west
    const zenith = (s: { x: number; z: number }) => (Math.atan(Math.hypot(s.x, s.z)) * 180) / Math.PI;
    expect(zenith(near)).toBeCloseTo(48.6, 0);
    expect(zenith(far)).toBeCloseTo(60.3, 0);
  });

  it('are put back upright', () => {
    // one cloud, 10 km wide with its top at 10250 m, drawn where the satellite would show it
    const eye = EYES[0];
    const p = lonLatToWorld(36.2, 41.2);
    const lean = slant(eye, 36.2, 41.2);
    const shown = { x: p.x + lean.x * 10250, z: p.z + lean.z * 10250 };
    const draw = (inside: number[], outside: number[]): Picture => {
      const data = new Uint8ClampedArray(336 * 200 * 4);
      for (let y = 0; y < 200; y++) for (let x = 0; x < 336; x++) {
        const q = lonLatToWorld(BOX[1] + ((x + 0.5) / 336) * (BOX[3] - BOX[1]), BOX[2] - ((y + 0.5) / 200) * (BOX[2] - BOX[0]));
        data.set(Math.hypot(q.x - shown.x, q.z - shown.z) < 5000 ? inside : outside, (y * 336 + x) * 4);
      }
      return { width: 336, height: 200, data, box: BOX };
    };
    const mask = draw([255, 255, 255, 255], [0, 170, 0, 255]);
    const tops = draw([254, 251, 0, 255], [0, 0, 0, 0]);
    const over = look(eye, mask, tops, p.x, p.z);
    expect(over.cloud).toBeGreaterThan(0.95);
    expect(over.top).toBeCloseTo(10250, -2);
    // where it only appears to be, it hides the view: no word about the height there
    expect(look(eye, mask, tops, shown.x, shown.z).top).toBeNaN();
    expect(look(eye, mask, tops, p.x + 40000, p.z)).toEqual({ cloud: 0, top: NaN });
  });

  it('are readable as they come from the service', () => {
    const mask = decodePng(file('clm.png'));
    let [cloud, clear, unknown] = [0, 0, 0];
    for (let i = 0; i < mask.data.length; i += 4) {
      const c = cloudy(mask.data[i], mask.data[i + 1], mask.data[i + 2], mask.data[i + 3]);
      if (Number.isNaN(c)) unknown++;
      else if (c > 0.9) cloud++;
      else if (c < 0.1) clear++;
    }
    const all = mask.data.length / 4;
    expect([mask.width, mask.height]).toEqual([336, 200]);
    expect(unknown / all).toBeLessThan(0.02);
    expect((cloud + clear) / all).toBeGreaterThan(0.7);
    expect(cloud).toBeGreaterThan(clear);
  });
});

/** The recorded services. `broken` ones do not answer. */
const recorded = (broken: string[] = [], asked: string[] = []): Net => {
  const check = (url: string) => {
    asked.push(url);
    if (broken.some((b) => url.includes(b))) throw new Error(`no answer from ${url}`);
  };
  return {
    text: async (url) => {
      check(url);
      if (url.includes('open-meteo')) return file('model.json').toString();
      if (url.includes('met.no')) return file('airports.txt').toString();
      return file('layer.xml').toString().replaceAll('2026-12-23T08:45:00', '2026-12-16T12:00:00');
    },
    picture: async (url) => {
      check(url);
      return decodePng(file(url.includes(':clm') ? 'clm.png' : 'cth.png'));
    },
  };
};
const district = (n: string) => STATIONS.find((s) => s.district === n)!;
const airport = (id: string) => AIRPORTS.find((a) => a.id === id)!;

describe('one weather from three sources', () => {
  const whole = collect(recorded(), () => NOON);

  it('names what it is made of', async () => {
    const w = await whole;
    expect([w.model, w.satellite]).toEqual([NOON, NOON]);
    expect(w.airports.map((a) => a.id)).toEqual(['LTFH', 'LTAP', 'LTAW', 'LTCB']);
    expect(stamp(w)).toBe(NOON);
    expect(w.data.every(Number.isFinite)).toBe(true);
  });

  it('differs from district to district, as it did that day', async () => {
    const f = new Field((await whole).data);
    const at = (n: string, ground: number) => spell(f.at(district(n).x, district(n).z), ground).kind;
    expect([at('Ladik', 915), at('Asarcık', 776)]).toEqual(['snow', 'snow']);
    expect([at('Çarşamba', 15), at('Terme', 11), at('Tekkeköy', 8)]).toEqual(['rain', 'rain', 'rain']);
    expect(at('Havza', 644)).toBe('partly');
  });

  it('keeps close to what the airports observe', async () => {
    const f = new Field((await whole).data);
    for (const o of parseAirports(file('airports.txt').toString(), NOON, 2 * HOUR)) {
      const a = airport(o.id);
      const v = f.at(a.x, a.z);
      expect(Math.abs(v.low - o.low), `${o.id} clouds`).toBeLessThan(0.2); // reports know only eighths
      expect(Math.abs(v.temp - LAPSE * a.ground - o.temp!), `${o.id} temperature`).toBeLessThan(1);
      expect(v.rain > 0.1, `${o.id} rain`).toBe(o.rain + o.snow > 0);
      if (o.sight < 10) expect(Math.abs(Math.log(3.912 / v.haze / o.sight)), `${o.id} sight`).toBeLessThan(Math.log(1.6));
      else expect(3.912 / v.haze, `${o.id} sight`).toBeGreaterThan(9);
    }
  });

  it('holds only what can be', async () => {
    new Field((await whole).data).each((a) => {
      for (const k of ['low', 'mid', 'high', 'thunder'] as const) expect(a[k] >= 0 && a[k] <= 1).toBe(true);
      expect(a.top).toBeGreaterThan(a.base);
      expect(a.rain >= 0 && a.haze > 0 && a.deep > 0).toBe(true);
      if (a.rain > 0.5) expect(a.low).toBeGreaterThan(0.8); // no rain out of a clear sky
    });
  });

  it('goes on without the satellite, without the airports and without the model', async () => {
    const [blind, lonely, simple] = await Promise.all([['eumetsat'], ['met.no'], ['open-meteo']].map((b) => collect(recorded(b), () => NOON)));
    expect([blind.model, blind.satellite, blind.airports.length]).toEqual([NOON, null, 4]);
    expect([lonely.model, lonely.satellite, lonely.airports.length]).toEqual([NOON, NOON, 0]);
    expect([simple.model, simple.satellite, simple.airports.length]).toEqual([null, NOON, 4]);
    const a = airport('LTFH');
    const v = new Field(simple.data).at(a.x, a.z);
    expect(v.rain).toBeGreaterThan(0.5);
    expect(v.low).toBeGreaterThan(0.7);
  });

  it('gives up if neither the model nor an airport answers, or if all of it is too old', async () => {
    await expect(collect(recorded(['open-meteo', 'met.no']), () => NOON)).rejects.toThrow();
    await expect(collect(recorded(), () => NOON + 2.5 * HOUR)).rejects.toThrow();
  });

  it('asks the second satellite when the first one is silent, and does not trust an old picture', async () => {
    const asked: string[] = [];
    expect((await collect(recorded(['msg_iodc'], asked), () => NOON)).satellite).toBe(NOON);
    expect(asked.some((u) => u.includes('msg_fes'))).toBe(true);
    expect((await collect(recorded(), () => NOON + 1.75 * HOUR)).satellite).toBeNull();
  });
});

describe('the map of the weather', () => {
  it('has its values in the middle of the cells and changes evenly between them', () => {
    const f = new Field();
    f.data.forEach((_, i, d) => (d[i] = i)); // every value once
    const c = centre(30, 20);
    const here = f.at(c.x, c.z).low;
    const east = f.at(c.x + GRID.cell, c.z).low;
    expect(here).toBe((20 * GRID.w + 30) * (f.data.length / (GRID.w * GRID.h)));
    expect(f.at(c.x + GRID.cell / 2, c.z).low).toBeCloseTo((here + east) / 2, 3);
    // outside, the edge goes on
    const edge = centre(0, 0);
    expect(f.at(edge.x - 90000, edge.z - 90000).low).toBe(0);
  });

  it('covers the province with room to spare', () => {
    for (const s of STATIONS.filter((p) => p.district)) {
      expect(s.x - GRID.x).toBeGreaterThan(40000);
      expect(GRID.x + GRID.w * GRID.cell - s.x).toBeGreaterThan(40000);
      expect(s.z - GRID.z).toBeGreaterThan(40000);
      expect(GRID.z + GRID.h * GRID.cell - s.z).toBeGreaterThan(40000);
    }
  });
});

describe('words for the weather', () => {
  const calm: Air = { low: 0, mid: 0, high: 0, base: 900, top: 1700, rain: 0, melt: 2500, haze: 0.05, floor: 0, deep: 900, windE: 0, windN: 0, aloftE: 0, aloftN: 0, temp: 12, snowline: 9000, thunder: 0 };
  const kind = (v: Partial<Air>, ground = 100) => spell({ ...calm, ...v }, ground).kind;

  it('follow cover, sight and what falls', () => {
    expect([kind({}), kind({ high: 0.9 }), kind({ low: 0.25 }), kind({ low: 0.5 }), kind({ low: 0.5, mid: 0.6 }), kind({ low: 1 })]).toEqual(['clear', 'veiled', 'few', 'partly', 'mostly', 'overcast']);
    expect([kind({ low: 1, haze: 2 }), kind({ low: 1, haze: 10 })]).toEqual(['mist', 'fog']);
    expect([kind({ low: 1, rain: 0.4 }), kind({ low: 1, rain: 3 }), kind({ low: 1, rain: 12 })]).toEqual(['drizzle', 'rain', 'downpour']);
    expect(kind({ low: 1, rain: 12, thunder: 1 })).toBe('thunder');
  });

  it('call it snow only above the melting level', () => {
    expect([kind({ low: 1, rain: 1, melt: 600 }, 599), kind({ low: 1, rain: 1, melt: 600 }, 601)]).toEqual(['rain', 'snow']);
  });

  it('name the wind after where it comes from, and the temperature of the place itself', () => {
    const w = spell({ ...calm, windE: 5, windN: 0 }, 1000);
    expect([w.from, Math.round(w.wind)]).toEqual([6, 18]); // out of the west
    expect(w.temp).toBeCloseTo(12 - 6.5, 6);
    expect(spell({ ...calm, windE: 0, windN: -5 }, 0).from).toBe(0); // out of the north
  });
});
