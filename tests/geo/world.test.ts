import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPOTS } from '../../src/app/spots.ts';
import { Autopilot } from '../../src/cinematic/Autopilot.ts';
import { tourRoute } from '../../src/cinematic/tour.ts';
import { lonLatToWorld, ROOT_X, ROOT_Z } from '../../src/core/geo.ts';
import { inside } from '../../src/app/Places.ts';
import { Flight, STEP } from '../../src/flight/Flight.ts';
import { at, bearing, DATA, env, field, hasData, heightsOf, manifest, median, places, quantile, sections, summit, turn, water } from '../world.ts';

const P = places!;
const inProvince = (x: number, z: number) => P.data.province.some((r) => inside(r, x, z));

describe.skipIf(!hasData)('packed tiles', () => {
  it('exist for every entry of the manifest and decode', () => {
    let n = 0;
    for (const [l, v] of Object.entries(manifest!.levels)) {
      const files = readdirSync(join(DATA, 't', l));
      n += files.length;
      const pick = files.filter((_, i) => i % Math.ceil(files.length / 12) === 0);
      for (const f of pick) {
        const [x, y] = f.replace('.skt', '').split('_').map(Number);
        const t = sections(+l, x, y)!;
        for (const s of Object.values(t.s)) expect(s.offset + s.length).toBeLessThanOrEqual(t.buf.byteLength);
        if (t.s.HGT) for (const h of heightsOf(+l, x, y)!) if (!(h > -60 && h < 5300)) // the coarsest levels reach the high Pontic peaks
          throw new Error(`${l}/${f}: height ${h}`);
      }
      expect(files.length).toBe((v as unknown as { count: number }).count);
    }
    expect(n).toBeGreaterThan(10000);
  });
  it('meet without a step at their edges', () => {
    let worst = 0;
    for (const [lon, lat] of [[36.0, 41.5], [35.2, 41.1], [36.3, 41.2], [36.7, 41.1], [35.9, 40.95]]) {
      const q = lonLatToWorld(lon, lat);
      const x = Math.floor((q.x - ROOT_X) / 5120);
      const y = Math.floor((q.z - ROOT_Z) / 5120);
      const a = heightsOf(7, x, y)!;
      const b = heightsOf(7, x + 1, y)!;
      const c = heightsOf(7, x, y + 1)!;
      for (let i = 1; i < 258; i++) worst = Math.max(worst, Math.abs(a[i * 259 + 257] - b[i * 259 + 1]), Math.abs(a[257 * 259 + i] - c[259 + i]));
    }
    expect(worst).toBeLessThan(0.02);
  });
});

describe.skipIf(!hasData)('mountains', () => {
  it('stand where the map puts them, at their mapped height', () => {
    const d = P.data.places.filter((p) => p.k === 'peak' && p.ele && inProvince(p.x, p.z)).map((p) => summit(p.x, p.z) - p.ele!);
    expect(d.length).toBeGreaterThan(60);
    expect(Math.abs(median(d))).toBeLessThan(5);
    expect(quantile(d.map(Math.abs), 0.9)).toBeLessThan(16);
  });
  it.each([['Kocadağ', 1270], ['Kunduz Dağı', 1791], ['Nebiyan Dağı', 1245], ['Dip Dağı', 1469], ['Elmalı Tepe', 1648]])('%s reaches about %i m', (n, ele) => {
    const p = P.find(n, 'peak')!;
    expect(Math.abs(summit(p.x, p.z, 200) - ele)).toBeLessThan(25);
  });
});

describe.skipIf(!hasData)('water', () => {
  it('lies at sea level off the coast', () => {
    for (const [lon, lat] of [[36.42, 41.33], [36.2, 41.62], [35.7, 41.75], [36.9, 41.42], [37.1, 41.25]]) {
      const p = at(lon, lat);
      expect(p.water).toBe(1);
      expect(Math.abs(p.y)).toBeLessThan(0.3);
    }
  });
  // Around the levels DSİ reported in February 2018; Hasan Uğurlu was 57 % full then (166 m) and nearly full in the image of July 2026
  it.each([['Altınkaya', 35.62, 41.332, 174, 184], ['Hasan Uğurlu', 36.6385, 40.93, 180, 191], ['Suat Uğurlu', 36.64, 41.02, 57, 63], ['Derbent', 35.816, 41.413, 53, 59], ['Çakmak', 36.612, 41.107, 116, 121]])('%s reservoir is flat and stands at a plausible level', (_n, lon, lat, lo, hi) => {
    const c = lonLatToWorld(lon, lat);
    const wet: number[] = [];
    for (let i = -1500; i <= 1500; i += 40) for (let j = -1500; j <= 1500; j += 40) if (water(c.x + i, c.z + j) === 1 && water(c.x + i + 40, c.z + j) === 1 && water(c.x + i - 40, c.z + j) === 1 && water(c.x + i, c.z + j + 40) === 1 && water(c.x + i, c.z + j - 40) === 1) wet.push(field.height(c.x + i, c.z + j));
    expect(wet.length).toBeGreaterThan(100);
    expect(median(wet)).toBeGreaterThan(lo);
    expect(median(wet)).toBeLessThan(hi);
    expect(quantile(wet, 0.9) - quantile(wet, 0.1)).toBeLessThan(0.6);
  });
  it('has the 19 Mayıs dam, which is younger than both elevation models', () => {
    // the radar saw an empty valley here; without the dam the lake would end at a sheer step
    const lake = lonLatToWorld(36.0227, 41.4456);
    const dam = lonLatToWorld(36.03, 41.4598);
    const around = (r: number) => {
      const v: number[] = [];
      for (let i = -r; i <= r; i += 20) for (let j = -r; j <= r; j += 20) v.push(field.height(dam.x + i, dam.z + j));
      return v;
    };
    const level = field.height(lake.x, lake.z);
    expect(level).toBeGreaterThan(153);
    expect(level).toBeLessThan(161);
    expect(Math.max(...around(60))).toBeGreaterThan(level + 1);
    expect(Math.min(...around(300))).toBeLessThan(level - 50);
    for (let i = -300; i <= 300; i += 20) for (let j = -300; j <= 300; j += 20) {
      const h = (x: number, z: number) => field.height(dam.x + x, dam.z + z);
      expect(Math.abs(h(i, j) - h(i + 20, j)), 'no wall').toBeLessThan(26);
    }
  });
  it('drops by thirty metres at the Suat Uğurlu dam', () => {
    // The pond below the dam was once levelled with the sea, then with the reservoir above it. Radar saw it at 27 m.
    const level = (lon: number, lat: number) => {
      const c = lonLatToWorld(lon, lat);
      const wet: number[] = [];
      for (let i = -200; i <= 200; i += 20) for (let j = -200; j <= 200; j += 20) if (water(c.x + i, c.z + j) === 1) wet.push(field.height(c.x + i, c.z + j));
      expect(wet.length).toBeGreaterThan(100);
      return median(wet);
    };
    expect(level(36.6807, 41.0891)).toBeGreaterThan(25);
    expect(level(36.6807, 41.0891)).toBeLessThan(30);
    expect(level(36.6658, 41.0514)).toBeGreaterThan(57);
  });
  it.each(['Kızılırmak', 'Yeşilırmak'])('%s runs downhill to the sea and lies in its satellite bed', (n) => {
    const pts: [number, number][] = [];
    for (const r of P.data.rivers.filter((q) => q.n === n)) for (let i = 0; i < r.l.length; i += 2) if (inProvince(r.l[i], r.l[i + 1])) pts.push([r.l[i], r.l[i + 1]]);
    expect(pts.length).toBeGreaterThan(100);
    const wet = pts.filter(([x, z]) => [0, 20, -20, 40, -40, 60, -60].some((d) => water(x + d, z) > 0.4 || water(x, z + d) > 0.4));
    expect(wet.length / pts.length).toBeGreaterThan(0.88);
    // the northern end is the mouth
    const north = [...pts].sort((a, b) => a[1] - b[1]);
    expect(field.height(...north[0])).toBeLessThan(1);
    expect(field.height(...north[north.length - 1])).toBeGreaterThan(100);
  });
});

describe.skipIf(!hasData)('deltas and coast', () => {
  // the western lake is mostly reeds in July, so less of it is open
  it.each([['Balık Gölü', 60], ['Cernek Gölü', 60], ['Karaboğaz Gölü', 30]] as const)('%s is open water almost at sea level', (n, least) => {
    const p = P.find(n)!;
    let wet = 0;
    for (let i = -200; i <= 200; i += 40) for (let j = -200; j <= 200; j += 40) if (water(p.x + i, p.z + j) > 0.5) wet++;
    expect(wet).toBeGreaterThan(least);
    expect(field.height(p.x, p.z)).toBeLessThan(2.5);
  });
  it('keeps the sand bar in front of the north-eastern lagoon', () => {
    // walk out to sea across the bar: lagoon, sand, sea
    const a = lonLatToWorld(36.0101, 41.7035);
    const w = Array.from({ length: 80 }, (_, i) => water(a.x + i * 10 * 0.707, a.z - i * 10 * 0.707) < 0.5);
    const first = w.indexOf(true);
    expect(w[0]).toBe(false);
    expect(first).toBeGreaterThan(5);
    const sand = w.filter(Boolean).length * 10;
    expect(sand).toBeGreaterThan(30);
    expect(sand).toBeLessThan(200);
    expect(w.slice(first + 20).some(Boolean)).toBe(false);
  });
  it('leads the canyon tour between cliffs over the water', () => {
    const leg = tourRoute(3).route;
    let walls = 0;
    for (const p of leg.points.filter((q) => q.x > lonLatToWorld(35.392, 41.26).x && q.x < lonLatToWorld(35.416, 41.26).x)) {
      const y = field.height(p.x, p.z);
      let l = 0;
      let r = 0;
      for (let d = 20; d <= 450; d += 20) {
        l = Math.max(l, field.height(p.x - d, p.z - d) - y);
        r = Math.max(r, field.height(p.x + d, p.z + d) - y);
      }
      walls = Math.max(walls, Math.min(l, r));
      expect(water(p.x, p.z), 'over water').toBeGreaterThan(0.4);
    }
    expect(walls).toBeGreaterThan(150);
  });
  it('is flat: the lower deltas stay below 12 m', () => {
    for (const [lon, lat] of [[36.0, 41.65], [35.95, 41.68], [36.08, 41.56], [36.7, 41.32], [36.85, 41.28]]) {
      const p = at(lon, lat);
      expect(p.y).toBeGreaterThanOrEqual(-0.5);
      expect(p.y).toBeLessThan(12);
    }
  });
  it('places both capes at the coast', () => {
    for (const [lon, lat] of [[35.957, 41.735], [36.655, 41.385]]) {
      const c = lonLatToWorld(lon, lat);
      let land = 0;
      let sea = 0;
      for (let i = -1500; i <= 1500; i += 100) for (let j = -1500; j <= 1500; j += 100) water(c.x + i, c.z + j) > 0.5 ? sea++ : land++;
      expect(sea).toBeGreaterThan(150);
      expect(land).toBeGreaterThan(150);
    }
  });
});

describe.skipIf(!hasData)('places', () => {
  it('has all seventeen districts with their centres inside', () => {
    expect(P.data.districts.length).toBe(17);
    for (const n of ['Bafra', 'Çarşamba', 'Terme', 'Vezirköprü', 'Havza', 'Ladik', 'Kavak', 'Alaçam', 'Yakakent', 'Ayvacık', 'Salıpazarı', 'Asarcık', 'Tekkeköy']) {
      const p = P.data.places.find((q) => q.k === 'place' && q.n === n && q.r <= 3)!;
      expect(p, n).toBeDefined();
      expect(P.district(p.x, p.z), n).toBe(n);
    }
  });
  it('sit on dry land', () => {
    const all = P.data.places.filter((p) => p.k === 'place' && inProvince(p.x, p.z));
    const wet = all.filter((p) => water(p.x, p.z) > 0.9);
    expect(all.length).toBeGreaterThan(1500);
    expect(wet.length / all.length).toBeLessThan(0.004);
  });
});

describe.skipIf(!hasData)('take-off places and tour', () => {
  const ahead: Record<string, string[]> = { samsun: ['Samsun'], delta: ['Balık Gölü', 'Cernek Gölü'], bafra: ['Bafra'], nebiyan: ['Nebiyan Dağı'], sahinkaya: ['Şahinkaya Kanyonu'], kunduz: ['Kunduz Dağı'], ladik: ['Ladik Gölü'], ugurlu: ['Suat Uğurlu Baraj Gölü'], civa: ['Çarşamba'], terme: ['Simenit Gölü'],
    bandirma: ['Bandırma Vapuru'], iskele: ['Tütün İskelesi'], buyukcami: ['Büyük Cami'], onur: ['Onur Anıtı'], bayrak: ['Dev Türk Bayrağı'], kuscenneti: ['Cernek Gölü'], amisos: ['Amisos Teleferiği'], stadyum: ['Samsun 19 Mayıs Stadyumu'], mac: ['Samsun 19 Mayıs Stadyumu'], havalimani: ['Samsun Çarşamba Havalimanı'], cetinkaya: ['Çetinkaya Köprüsü'], carsamba: ['Tarihi Çarşamba Köprüsü'],
    viyaduk: [], tunel: [] }; // roads: tests/geo/structures.test.ts
  it.each(SPOTS.map((s) => [s.id, s] as const))('%s looks at what its text promises', (id, s) => {
    const p = at(s.lon, s.lat);
    expect(inProvince(p.x, p.z) || p.water === 1).toBe(true);
    for (const n of ahead[id]) {
      const q = P.find(n)!;
      expect(q, n).toBeDefined();
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      expect(d, `${n} distance`).toBeLessThan(24000);
      if (d > 1500) expect(turn(bearing(p, q), s.heading), `${n} bearing`).toBeLessThan(42);
    }
  });
  it.each([0, 1, 2, 3, 4, 5])('tour leg %i is flown clear of the real ground', (i) => {
    const leg = tourRoute(i);
    const e = env();
    const a = leg.route.at(0);
    const f = new Flight(e);
    f.place(a.x, e.ground(a.x, a.z) + leg.agl, a.z, leg.route.heading(0), leg.speed);
    f.state.target = leg.speed;
    const pilot = new Autopilot(leg.route, 2.4, { env: e, agl: leg.agl });
    let low = Infinity;
    let n = 0;
    for (; n < 700 / STEP && !pilot.done; n++) {
      f.update(STEP, pilot.input(f.state, STEP));
      low = Math.min(low, f.state.y - e.ground(f.state.x, f.state.z));
    }
    expect(pilot.done).toBe(true);
    expect(low).toBeGreaterThan(leg.agl * 0.3);
  });
  it('cannot be flown into the ground anywhere on a dash across the province', () => {
    const e = env();
    for (const [lon, lat, hd] of [[34.95, 41.05, 78], [36.05, 41.7, 178], [37.0, 40.95, 285], [35.9, 40.88, 12]]) {
      const p = at(lon, lat);
      const f = new Flight(e);
      f.place(p.x, e.ground(p.x, p.z) + 30, p.z, (hd * Math.PI) / 180, 170);
      f.state.target = 170;
      let low = Infinity;
      for (let i = 0; i < 200 / STEP; i++) {
        f.update(STEP, { steer: 0, climb: -0.35, throttle: 0, boost: false, brake: false, aim: null }); // the rider keeps pushing down
        low = Math.min(low, f.state.y - e.ground(f.state.x, f.state.z));
      }
      expect(low, `${lon},${lat}`).toBeGreaterThan(0.8);
    }
  });
});

describe.skipIf(!hasData)('accuracy report', () => {
  const v = JSON.parse(readFileSync(new URL('../../docs/validation.json', import.meta.url), 'utf8'));
  it('meets its targets against independent references', () => {
    expect(Math.abs(v.peaks.highest_within_160m.median)).toBeLessThan(4);
    expect(v.srtm.open_flat.mae).toBeLessThan(3);
    expect(v.copernicus_glo30.open_flat.mae).toBeLessThan(1.5);
    expect(v.water.permanent_water_reproduced).toBeGreaterThan(0.97);
    expect(v.water.never_water_kept_dry).toBeGreaterThan(0.99);
    expect(Math.hypot(v.registration.east_m, v.registration.south_m)).toBeLessThan(15);
    expect(v.coastline.to_openstreetmap.median_m).toBeLessThan(20);
    expect(v.province.detailed_terrain_coverage).toBe(1);
    expect(v.province.satellite_colour_coverage).toBe(1);
    for (const [n, r] of Object.entries(v.rivers) as [string, { centreline_within_50m_of_satellite_water: number; largest_rise_along_flow_m: number }][]) {
      expect(r.centreline_within_50m_of_satellite_water, n).toBeGreaterThan(0.93);
      expect(r.largest_rise_along_flow_m, `${n} may not flow uphill`).toBeLessThan(3);
    }
    // the lakes that had hardly moved between the reported day and the image
    for (const r of v.reservoirs.filter((q: { name: string }) => q.name !== 'Hasan Uğurlu')) expect(Math.abs(r.world - r.reported_2018_02_24.level), r.name).toBeLessThan(5);
    expect(v.lake_banks.lakes).toBeGreaterThan(60);
    expect(v.lake_banks.median_m, 'lakes lie just below their banks').toBeGreaterThan(0);
    expect(v.lake_banks.median_m).toBeLessThan(5);
    expect(v.lake_banks.water_above_banks_by_more_than_2m, 'no lake hangs above its banks').toBeLessThan(3);
  });
});
