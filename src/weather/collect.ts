import { AIRPORTS, airportUrl, parseAirports, standIn, type Observation } from './airport.ts';
import { centre, fuse, GRID } from './field.ts';
import { meteoUrl, parseMeteo } from './meteo.ts';
import { STATIONS } from './places.ts';
import { cloudy, EYES, look, mapUrl, newest, timeUrl, BOX, type Eye, type Picture } from './satellite.ts';

/** Nothing older than this counts as the weather of the moment, milliseconds. */
export const OLD = 2 * 36e5;
/** Clouds move on: pictures get old sooner. */
const OLD_PICTURE = 1.5 * 36e5;

/** The weather over the region at one time, and what it was made of. */
export interface Weather {
  /** Data of a Field. */
  data: Float32Array;
  /** Moments the sources stand for, milliseconds since 1970; null for a source without a usable answer. */
  model: number | null;
  satellite: number | null;
  airports: { id: string; time: number }[];
}
/** The newest moment something in it was calculated or observed for near the ground. */
export const stamp = (w: Weather): number => Math.max(w.model ?? 0, ...w.airports.map((a) => a.time));

/** The way to the services; tests put recorded answers here. */
export interface Net {
  text(url: string): Promise<string>;
  picture(url: string): Promise<Omit<Picture, 'box'>>;
}

interface View {
  eye: Eye;
  mask: Picture;
  tops: Picture | null;
  time: number;
}
/** The newest usable picture of the clouds from the first satellite that has one. */
async function clouds(net: Net, now: number): Promise<View | null> {
  for (const eye of EYES) {
    try {
      const at = (await Promise.all(['clm', 'cth'].map((l) => net.text(timeUrl(eye.space, l)).then(newest)))).map((t) => (t ? Date.parse(t) : NaN));
      if (!(now - at[0] <= OLD_PICTURE)) continue;
      const get = async (layer: string): Promise<Picture> => ({ ...(await net.picture(mapUrl(eye.space, layer, `${new Date(at[0]).toISOString().slice(0, 19)}Z`))), box: BOX });
      const [mask, tops] = await Promise.all([get('clm'), at[1] >= at[0] ? get('cth').catch(() => null) : null]);
      let known = 0;
      for (let i = 0; i < mask.data.length; i += 4) if (!Number.isNaN(cloudy(mask.data[i], mask.data[i + 1], mask.data[i + 2], mask.data[i + 3]))) known++;
      if (known * 4 > mask.data.length * 0.6) return { eye, mask, tops, time: at[0] };
    } catch {
      /* the other satellite may answer */
    }
  }
  return null;
}

/** Ask all sources and make one weather of what they say. Throws if nothing usable came back. */
export async function collect(net: Net, clock: () => number = Date.now): Promise<Weather> {
  const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const [model, seenBy, airports] = await Promise.all([
    orNull(net.text(meteoUrl(STATIONS)).then((t) => parseMeteo(JSON.parse(t), STATIONS.length))),
    clouds(net, clock()),
    orNull(net.text(airportUrl).then((t) => parseAirports(t, clock(), OLD))).then((a): Observation[] => a ?? []),
  ]);
  const now = clock();
  const calculated = model && Math.abs(now - model.time) < OLD ? model : null;
  if (!calculated && !airports.length) throw new Error('no source of weather answers');
  const cells = Array.from({ length: GRID.w * GRID.h }, (_, c) => centre(c % GRID.w, Math.floor(c / GRID.w)));
  const field = fuse({
    ...(calculated ? { stations: STATIONS, reports: calculated.reports } : { stations: airports.map((o) => AIRPORTS.find((a) => a.id === o.id)!), reports: airports.map(standIn) }),
    airports,
    seen: seenBy && cells.map((p) => look(seenBy.eye, seenBy.mask, seenBy.tops, p.x, p.z)),
    now,
  });
  return { data: field.data, model: calculated?.time ?? null, satellite: seenBy?.time ?? null, airports: airports.map(({ id, time }) => ({ id, time })) };
}
