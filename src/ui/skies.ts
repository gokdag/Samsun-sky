import { num, t } from '../app/strings.ts';
import type { Kind, Spell } from '../weather/words.ts';

export const degrees = (w: Spell): string => `${num(Math.round(w.temp) + 0)}°`;
/** "17°, az bulutlu, rüzgâr KD 8 km/sa" */
export const wording = (w: Spell): string => degrees(w) + detail(w);
/** What follows the temperature. */
export const detail = (w: Spell): string => `, ${t('skies')[w.kind]}, ${w.wind < 2 ? t('still') : `${t('wind')} ${t('compass')[w.from]} ${num(Math.round(w.wind))} ${t('kmh')}`}`;

/** Symbols for the weather in a box of 24 x 24, drawn on the map as well as in the page. */
type Stroke = [path: string, colour: string, width?: number];
const SUN = '#ffd27a';
const CLOUD = '#ffffff';
const GREY = '#c3d2d9';
const WATER = '#9ad3ea';
const disc = (x: number, y: number, r: number): Stroke => [`M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`, SUN];
const rays = (x: number, y: number, r: number): Stroke => [
  Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    return `M${(x + Math.sin(a) * r).toFixed(1)} ${(y - Math.cos(a) * r).toFixed(1)}L${(x + Math.sin(a) * (r + 2.6)).toFixed(1)} ${(y - Math.cos(a) * (r + 2.6)).toFixed(1)}`;
  }).join(''), SUN, 1.8];
const cloud = (dy = 0, colour = CLOUD): Stroke => [`M7 ${18 + dy}h10.2a3.9 3.9 0 0 0 .5-7.8a5.9 5.9 0 0 0-11.3 1a3.5 3.5 0 0 0 .6 6.8z`, colour];
const small: Stroke = ['M4.6 20h7.2a2.9 2.9 0 0 0 .4-5.8a4.3 4.3 0 0 0-8.2.8a2.6 2.6 0 0 0 .6 5z', CLOUD];
const falls = (xs: number[], length: number): Stroke => [xs.map((x) => `M${x} 17.6l${-length * 0.3} ${length}`).join(''), WATER, 1.9];

const SIGNS: Record<Kind, Stroke[]> = {
  clear: [disc(12, 12, 4.8), rays(12, 12, 7)],
  veiled: [disc(12, 10, 4.6), rays(12, 10, 6.6), ['M3 18.4h18M6 21.4h12', GREY, 1.7]],
  few: [disc(14, 10, 4.6), rays(14, 10, 6.6), small],
  partly: [disc(15.5, 8.5, 4), rays(15.5, 8.5, 5.9), cloud(2)],
  mostly: [disc(17.5, 7.5, 3.4), ['M14 11.6a4.6 4.6 0 0 1 8 2.7', GREY, 1.8], cloud(1)],
  overcast: [['M11 10.5a4.5 4.5 0 0 1 8.8.4a3 3 0 0 1 1.6 5.2', GREY, 2], cloud(1)],
  mist: [['M4 9h16M6.5 13h13M4 17h14', GREY, 2]],
  fog: [['M4 6h16M3 10h15M6 14h15M4 18h14', CLOUD, 2.2]],
  drizzle: [cloud(-3.4), falls([9.6, 14.6], 3)],
  rain: [cloud(-3.4), falls([8, 12.4, 16.8], 4.4)],
  downpour: [cloud(-3.4), falls([6.8, 10.2, 13.6, 17], 5.6)],
  snow: [cloud(-3.4), ['M7.5 18.6h.01M12 18.6h.01M16.5 18.6h.01M9.8 21.6h.01M14.3 21.6h.01', CLOUD, 2.6]],
  thunder: [cloud(-3.4, GREY), ['M13.2 14.4l-4 5h3.4l-1.4 4l4.8-5.6h-3.4l1.6-3.4z', SUN]],
};

const paths = new Map<string, Path2D>();
/** x and y: the middle of the symbol. */
export function drawSky(c: CanvasRenderingContext2D, kind: Kind, x: number, y: number, size: number): void {
  c.save();
  c.translate(x - size / 2, y - size / 2);
  c.scale(size / 24, size / 24);
  c.lineCap = c.lineJoin = 'round';
  // a dark rim first: the map below is as bright as the symbol in places
  for (const rim of [true, false]) for (const [d, colour, width] of SIGNS[kind]) {
    let p = paths.get(d);
    if (!p) paths.set(d, (p = new Path2D(d)));
    c.strokeStyle = rim ? 'rgba(8, 22, 31, .72)' : colour;
    c.fillStyle = colour;
    c.lineWidth = rim ? (width ?? 0) + 3.4 : (width ?? 0);
    if (rim || width) c.stroke(p);
    else c.fill(p);
  }
  c.restore();
}

/** The same symbol as an element. */
export function skySign(kind: Kind): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const e = document.createElementNS(NS, 'svg');
  e.setAttribute('viewBox', '0 0 24 24');
  e.setAttribute('aria-hidden', 'true');
  for (const [d, colour, width] of SIGNS[kind]) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute(width ? 'stroke' : 'fill', colour);
    if (width) {
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke-width', String(width));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    }
    e.append(p);
  }
  return e;
}
