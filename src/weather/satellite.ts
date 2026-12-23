import { worldToLonLat } from '../core/geo.ts';

/**
 * What Meteosat sees: cloud mask and height of the cloud tops, as pictures from EUMETView.
 *
 * The pictures are coloured maps, not raw values, so the colours are read back with the service's own legends.
 * Its rain picture is left out: compared with the airports around Samsun, 44 of its 53 warnings were false.
 */
const WMS = 'https://view.eumetsat.int/geoserver/';
/** South, west, north, east in degrees; wide enough for the grid and for clouds seen at a slant. */
export const BOX = [40.1, 33.9, 42.6, 38.1] as const;
const SIZE = [336, 200] as const;

/** The same product from two satellites. The one over the Indian Ocean sees Samsun less slanted. */
export interface Eye {
  /** Workspace of the service and the longitude below the satellite. */
  space: string;
  lon: number;
}
export const EYES: Eye[] = [{ space: 'msg_iodc', lon: 45.5 }, { space: 'msg_fes', lon: 0 }];

export const mapUrl = (space: string, layer: string, time: string): string =>
  `${WMS}wms?service=WMS&version=1.3.0&request=GetMap&crs=EPSG:4326&bbox=${BOX.join()}&width=${SIZE[0]}&height=${SIZE[1]}&styles=&layers=${space}:${layer}&format=image/png&transparent=true&time=${time}`;
export const timeUrl = (space: string, layer: string): string => `${WMS}${space}/${layer}/wms?service=WMS&version=1.3.0&request=GetCapabilities`;

/** Time of the newest picture in a layer's description, or null. */
export function newest(xml: string): string | null {
  const m = /<Dimension[^>]*\bname="time"[^>]*\bdefault="(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)"/.exec(xml) ?? /<Dimension[^>]*\bdefault="(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)"/.exec(xml);
  return m && Number.isFinite(Date.parse(m[1])) ? m[1] : null;
}

export interface Picture {
  width: number;
  height: number;
  /** RGBA, row by row from the north. */
  data: Uint8ClampedArray | Uint8Array;
  /** South, west, north, east. */
  box: readonly [number, number, number, number];
}

/** Cloudy share of a pixel. Clear water is blue, clear land green, cloud white: red alone tells them apart. NaN = not processed. */
export function cloudy(r: number, g: number, b: number, a: number): number {
  return a < 128 || r + g + b < 60 ? NaN : r / 255;
}

// colours along the legend of the cloud top height, with the height in metres where each one stands
const TOPS: [number, number, number, number][] = [
  [0, 0, 0, 320], [105, 45, 5, 1370], [192, 0, 192, 2610], [4, 1, 253, 3860], [0, 244, 255, 6290], [0, 211, 77, 7310],
  [10, 194, 0, 7780], [254, 251, 0, 10250], [254, 3, 0, 12720], [166, 150, 150, 13950], [255, 255, 255, 16000],
];
/** Height of the cloud top in metres, NaN where none is given. */
export function topHeight(r: number, g: number, b: number, a: number): number {
  if (a < 128) return NaN;
  let best = 45 * 45; // farther from every colour of the legend than this means it is something else
  let h = NaN;
  for (let i = 0; i + 1 < TOPS.length; i++) {
    const [r0, g0, b0, h0] = TOPS[i];
    const [r1, g1, b1, h1] = TOPS[i + 1];
    const x = r1 - r0;
    const y = g1 - g0;
    const z = b1 - b0;
    const t = Math.min(1, Math.max(0, ((r - r0) * x + (g - g0) * y + (b - b0) * z) / (x * x + y * y + z * z)));
    const d = (r - r0 - t * x) ** 2 + (g - g0 - t * y) ** 2 + (b - b0 - t * z) ** 2;
    if (d < best) {
      best = d;
      h = h0 + t * (h1 - h0);
    }
  }
  return h;
}

const RAD = Math.PI / 180;
/** How far a cloud top appears from the place it stands above: metres of world x and z per metre of height. */
export function slant(eye: Eye, lon: number, lat: number): { x: number; z: number } {
  const R = 6371;
  const D = 42164;
  const dl = (lon - eye.lon) * RAD;
  const c = Math.cos(lat * RAD) * Math.cos(dl); // cosine of the arc to the point below the satellite
  const s = Math.sqrt(1 - c * c);
  const tan = s / (c - R / D); // of the angle between the zenith and the satellite
  // away from the point below the satellite: north, and west or east
  const east = Math.sin(dl) / s;
  const north = (Math.sin(lat * RAD) * Math.cos(dl)) / s;
  return { x: east * tan, z: -north * tan };
}

/** Value of a picture at a place, averaged over the pixels within `half` pixels. NaN if none is usable. */
export function read(p: Picture, lon: number, lat: number, half: number, f: (r: number, g: number, b: number, a: number) => number): number {
  const [s, w, n, e] = p.box;
  const px = ((lon - w) / (e - w)) * p.width - 0.5;
  const py = ((n - lat) / (n - s)) * p.height - 0.5;
  let sum = 0;
  let k = 0;
  for (let y = Math.max(0, Math.round(py - half)); y <= Math.min(p.height - 1, Math.round(py + half)); y++) {
    for (let x = Math.max(0, Math.round(px - half)); x <= Math.min(p.width - 1, Math.round(px + half)); x++) {
      const i = (y * p.width + x) * 4;
      const v = f(p.data[i], p.data[i + 1], p.data[i + 2], p.data[i + 3]);
      if (!Number.isNaN(v)) {
        sum += v;
        k++;
      }
    }
  }
  return k ? sum / k : NaN;
}

export interface Seen {
  /** Cloudy share of the sky, 0..1. */
  cloud: number;
  /** Height of the cloud tops above the sea in metres; NaN if unknown. */
  top: number;
}

/** What the satellite has seen above a place. The slanted view is undone with the height of the cloud itself. */
export function look(eye: Eye, mask: Picture, tops: Picture | null, x: number, z: number): Seen {
  const here = worldToLonLat(x, z);
  const lean = slant(eye, here.lon, here.lat);
  let top = NaN;
  let at = here;
  if (tops) {
    // From high to low: the first height at which the picture shows a top of about that height stands above this place.
    for (let h = 13000; h > 0; h -= 1000) {
      const p = worldToLonLat(x + lean.x * h, z + lean.z * h);
      const t = read(tops, p.lon, p.lat, 1, topHeight);
      if (Math.abs(t - h) <= 750) {
        top = t;
        at = worldToLonLat(x + lean.x * t, z + lean.z * t);
        break;
      }
    }
  }
  const px = mask.width / (mask.box[3] - mask.box[1]) / 83.5; // pixels per kilometre
  return { cloud: read(mask, at.lon, at.lat, 2.2 * px, cloudy), top };
}
