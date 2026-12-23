import type { Callout, Shot } from './film.ts';

const SANS = '"Sofia Sans Semi Condensed Variable", "Avenir Next Condensed", sans-serif';
const SERIF = '"Source Serif 4 Variable", Georgia, serif';
const CREDIT = [
  'Contains modified Copernicus Sentinel data 2026  ·  GEDTM30 © OpenGeoHub  ·  ESA WorldCover 2021  ·  DLR WSF 3D  ·  EEA Dominant Leaf Type 2018',
  'Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
  '© OpenStreetMap contributors  ·  Overture Maps Foundation  ·  Canopy height © Meta, World Resources Institute; source imagery © 2016 Vantor',
];
const ease = (v: number) => {
  const x = Math.min(1, Math.max(0, v));
  return 1 - (1 - x) ** 3;
};
/** 0..1..0 over a time window. */
const window_ = (t: number, from: number, to: number, a: number, b: number) => Math.min(ease((t - from) / a), 1 - ease((t - (to - b)) / b));

type Project = (lon: number, lat: number, alt: number) => { x: number; y: number } | null;

/** Canvas text needs the web fonts in memory first. */
export async function loadTitleFonts(): Promise<void> {
  await Promise.all([`800 100px ${SANS}`, `700 50px ${SANS}`, `500 24px ${SANS}`, `italic 400 34px ${SERIF}`].map((f) => document.fonts.load(f, 'SAMSUN Sky ığüşöçİĞÜŞÖÇ ’·©0123456789')));
}

/** Lettering of the film, in the manner of a topographic sheet: water in serif italics, heights beside the name. */
export function drawTitles(c: CanvasRenderingContext2D, w: number, h: number, shot: Shot, t: number, project: Project): void {
  const u = h / 1080;
  c.save();
  c.textBaseline = 'alphabetic';
  const shade = (blur: number, a: number) => {
    c.shadowColor = `rgba(6, 18, 26, ${a})`;
    c.shadowBlur = blur * u;
  };
  if (shot.caption) {
    const { from, to, name, note } = shot.caption;
    const k = window_(t, from, to, 0.7, 0.45);
    if (k > 0) {
      const x = 104 * u;
      const y = h - 128 * u + (1 - ease((t - from) / 0.7)) * 14 * u;
      c.globalAlpha = k;
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      shade(18, 0.6);
      c.font = `700 ${66 * u}px ${SANS}`;
      c.letterSpacing = `${-0.6 * u}px`;
      c.fillText(name, x, y);
      c.letterSpacing = '0px';
      c.font = /\d/.test(note) ? `500 ${31 * u}px ${SANS}` : `italic 400 ${31 * u}px ${SERIF}`;
      c.fillText(note, x + 2 * u, y + 43 * u);
    }
  }
  if (shot.intro) {
    const { from, to, note } = shot.intro;
    const k = window_(t, from, to, 1.0, 0.6);
    if (k > 0) {
      c.globalAlpha = k;
      const x = 104 * u;
      const y = h - 134 * u;
      c.textAlign = 'left';
      c.fillStyle = '#fff';
      shade(22, 0.55);
      c.font = `800 ${118 * u}px ${SANS}`;
      c.letterSpacing = `${(0.005 + 0.05 * (1 - ease((t - from) / 2.6))) * 118 * u}px`;
      c.fillText('SAMSUN SKY', x - 5 * u, y);
      c.letterSpacing = '0px';
      c.globalAlpha = k * ease((t - from - 0.45) / 0.8);
      c.font = `italic 400 ${35 * u}px ${SERIF}`;
      c.fillText(note, x + 2 * u, y + 52 * u);
    }
  }
  for (const o of shot.callouts ?? []) callout(c, u, o, t, project, shade);
  if (shot.title !== undefined && t > shot.title) closing(c, w, h, u, t - shot.title, shade);
  c.restore();
}

function callout(c: CanvasRenderingContext2D, u: number, o: Callout, t: number, project: Project, shade: (b: number, a: number) => void): void {
  const k = window_(t, o.from, o.to, 0.6, 0.35);
  if (k <= 0) return;
  const p = project(o.lon, o.lat, o.alt);
  if (!p) return;
  const up = 78 * u * ease((t - o.from) / 0.55);
  c.globalAlpha = k;
  shade(6, 0.7);
  c.strokeStyle = '#fff';
  c.lineWidth = 1.6 * u;
  c.beginPath();
  c.moveTo(p.x, p.y);
  c.lineTo(p.x, p.y - up);
  c.stroke();
  c.beginPath();
  c.arc(p.x, p.y, 3.2 * u, 0, 7);
  c.fillStyle = '#fff';
  c.fill();
  c.globalAlpha = k * ease((t - o.from - 0.25) / 0.5);
  shade(12, 0.75);
  c.textAlign = 'center';
  c.fillStyle = o.water ? '#dff5fd' : '#fff';
  c.font = o.water ? `italic 500 ${35 * u}px ${SERIF}` : `650 ${35 * u}px ${SANS}`;
  for (let i = 0; i < 3; i++) c.fillText(o.name, p.x, p.y - up - 14 * u); // a denser halo holds against glittering water
  if (o.note) {
    const n = c.measureText(o.name).width;
    c.textAlign = 'left';
    c.fillStyle = '#ffd27a';
    c.font = `500 ${29 * u}px ${SANS}`;
    c.fillText(o.note, p.x + n / 2 + 11 * u, p.y - up - 14 * u);
  }
}

function closing(c: CanvasRenderingContext2D, w: number, h: number, u: number, t: number, shade: (b: number, a: number) => void): void {
  const k = ease(t / 1.1);
  // a breath of ink behind the letters keeps them readable against bright cloud
  c.shadowColor = 'transparent';
  const g = c.createRadialGradient(w / 2, h * 0.44, 0, w / 2, h * 0.44, w * 0.5);
  g.addColorStop(0, `rgba(11, 29, 40, ${0.34 * k})`);
  g.addColorStop(1, 'rgba(11, 29, 40, 0)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.textAlign = 'center';
  c.fillStyle = '#fff';
  c.globalAlpha = k;
  shade(40, 0.45);
  c.font = `800 ${214 * u}px ${SANS}`;
  c.letterSpacing = `${(-0.012 + 0.05 * (1 - ease(t / 2.2))) * 214 * u}px`;
  c.fillText('SAMSUN SKY', w / 2, h * 0.485);
  c.letterSpacing = '0px';
  c.globalAlpha = ease((t - 0.7) / 0.9);
  shade(16, 0.6);
  c.font = `italic 400 ${37 * u}px ${SERIF}`;
  c.fillText('Samsun’un gerçek coğrafyası üzerinde, süpürgeyle serbest uçuş', w / 2, h * 0.485 + 74 * u);
  c.globalAlpha = 0.92 * ease((t - 1.2) / 0.8);
  shade(10, 0.8);
  c.font = `500 ${19.5 * u}px ${SANS}`;
  CREDIT.forEach((l, i) => c.fillText(l, w / 2, h - (84 - i * 26) * u));
}
