import type { Places, Place } from '../app/Places.ts';
import type { Spell } from '../weather/words.ts';
import { degrees, drawSky } from './skies.ts';

/** Draws the overview map: satellite relief, province and district borders, names. Shared by the mini-map and the map panel. */
export class MapView {
  private image: ImageBitmap | null = null;
  private readonly province = new Path2D();
  private readonly districts = new Path2D();
  private readonly rivers = new Path2D();
  private readonly centres: { n: string; x: number; z: number }[] = [];
  /** The districts and the province itself. */
  private readonly capitals: Set<string>;
  /** Live weather at a place, shown beside the district centres; null without. */
  weather: ((x: number, z: number) => Spell) | null = null;

  constructor(readonly places: Places, base: string) {
    const ring = (p: Path2D, r: number[]) => {
      for (let i = 0; i < r.length; i += 2) (i ? p.lineTo : p.moveTo).call(p, r[i], r[i + 1]);
      p.closePath();
    };
    this.capitals = new Set([...places.data.districts.map((d) => d.n), 'Samsun']);
    for (const r of places.data.province) ring(this.province, r);
    for (const d of places.data.districts) {
      for (const r of d.r) ring(this.districts, r);
      const r = d.r.reduce((a, b) => (b.length > a.length ? b : a));
      let x = 0;
      let z = 0;
      for (let i = 0; i < r.length; i += 2) {
        x += r[i];
        z += r[i + 1];
      }
      if (!places.data.places.some((p) => p.k === 'place' && p.r <= 1 && p.n === d.n)) this.centres.push({ n: d.n, x: (x * 2) / r.length, z: (z * 2) / r.length });
    }
    for (const r of places.data.rivers) if (r.km > 30) for (let i = 0; i < r.l.length; i += 2) (i ? this.rivers.lineTo : this.rivers.moveTo).call(this.rivers, r.l[i], r.l[i + 1]);
    void fetch(base + places.data.map.file)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b))
      .then((i) => (this.image = i))
      .catch(() => {});
  }

  /** World point under a pixel is centre + (px - size / 2) * scale. */
  draw(c: CanvasRenderingContext2D, w: number, h: number, cx: number, cz: number, scale: number, dpr: number, detail: boolean): void {
    const m = this.places.data.map;
    const k = dpr / scale;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0d2836';
    c.fillRect(0, 0, w * dpr, h * dpr);
    c.setTransform(k, 0, 0, k, (w * dpr) / 2 - cx * k, (h * dpr) / 2 - cz * k);
    if (this.image) {
      c.imageSmoothingQuality = 'high';
      c.drawImage(this.image, m.x, m.z, m.w, m.h);
    }
    // everything outside the province steps back
    const veil = new Path2D();
    veil.rect(m.x - 4e5, m.z - 4e5, m.w + 8e5, m.h + 8e5);
    veil.addPath(this.province);
    c.fillStyle = 'rgba(8, 22, 31, .5)';
    c.fill(veil, 'evenodd');
    c.lineJoin = 'round';
    c.strokeStyle = 'rgba(160, 214, 236, .75)';
    c.lineWidth = (detail ? 1.3 : 1) * scale;
    c.stroke(this.rivers);
    if (detail) {
      c.strokeStyle = 'rgba(255, 255, 255, .38)';
      c.lineWidth = scale;
      c.setLineDash([5 * scale, 4 * scale]);
      c.stroke(this.districts);
      c.setLineDash([]);
    }
    c.strokeStyle = 'rgba(255, 255, 255, .85)';
    c.lineWidth = (detail ? 1.8 : 1.2) * scale;
    c.stroke(this.province);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (detail) this.names(c, w, h, cx, cz, scale);
  }

  private names(c: CanvasRenderingContext2D, w: number, h: number, cx: number, cz: number, scale: number): void {
    const used: [number, number, number, number][] = [];
    const put = (n: string, x: number, z: number, font: string, fill: string, dot: Place | null, sky: Spell | null = null) => {
      const px = (x - cx) / scale + w / 2;
      const py = (z - cz) / scale + h / 2;
      if (px < -20 || py < -10 || px > w + 20 || py > h + 10) return;
      c.font = font;
      const deg = sky ? degrees(sky) : '';
      const nw = c.measureText(n).width;
      const tw = nw + (sky ? 30 + c.measureText(deg).width : 0);
      const left = dot && px + 7 + tw > w && px - 7 - tw > 0; // no room to the right of the dot
      const x0 = left ? px - 7 - tw : dot ? px + 7 : px - tw / 2;
      const box: [number, number, number, number] = [dot && !left ? px - 7 : x0 - 3, py - 10, left ? px + 7 : x0 + tw + 3, py + 9];
      if (used.some((u) => u[0] < box[2] && u[2] > box[0] && u[1] < box[3] && u[3] > box[1])) return;
      used.push(box);
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(8, 22, 31, .72)';
      c.fillStyle = fill;
      if (dot) {
        c.beginPath();
        if (dot.k === 'peak') {
          c.moveTo(px, py - 4.5);
          c.lineTo(px + 4.5, py + 3.5);
          c.lineTo(px - 4.5, py + 3.5);
          c.closePath();
        } else c.arc(px, py, dot.r <= 1 ? 3.6 : 2.6, 0, 7);
        c.stroke();
        c.fill();
      }
      c.strokeText(n, x0, py);
      c.fillText(n, x0, py);
      if (!sky) return;
      drawSky(c, sky.kind, x0 + nw + 15, py - 1, 21);
      c.fillStyle = '#ffd27a';
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(8, 22, 31, .72)';
      c.strokeText(deg, x0 + nw + 28, py);
      c.fillText(deg, x0 + nw + 28, py);
    };
    const sky = (p: { n: string; x: number; z: number }) => (this.weather && this.capitals.has(p.n) ? this.weather(p.x, p.z) : null);
    c.textBaseline = 'middle';
    const sans = '"Sofia Sans Semi Condensed Variable", sans-serif';
    const serif = '"Source Serif 4 Variable", serif';
    const mpp = scale;
    for (const p of this.places.data.places) {
      if (p.k === 'place' ? p.r > (mpp > 170 ? 2 : mpp > 60 ? 2 : mpp > 25 ? 4 : 7) : p.k === 'peak' ? p.r > (mpp > 90 ? 2 : 4) || mpp > 200 : p.r > (mpp > 120 ? 1 : mpp > 45 ? 3 : 5)) continue;
      const water = p.k === 'water' || p.k === 'dam';
      const font = water ? `italic 500 ${p.r <= 1 ? 14 : 12.5}px ${serif}` : p.k === 'peak' ? `500 12px ${sans}` : p.k === 'place' ? `${p.r <= 2 ? 700 : 500} ${p.r === 0 ? 19 : p.r <= 2 ? 15 : 13}px ${sans}` : `500 12px ${sans}`;
      const label = p.k === 'peak' ? `${p.n} ${Math.round(p.ele ?? p.y)}` : p.n;
      put(label, p.x, p.z, font, water ? '#b9e4f4' : p.k === 'peak' ? '#f3d9a4' : p.k === 'landmark' ? '#ffe3a8' : '#ffffff', water ? null : p, p.k === 'place' ? sky(p) : null);
    }
    for (const d of this.centres) put(d.n, d.x, d.z, `700 15px ${sans}`, 'rgba(255,255,255,.9)', null, sky(d));
  }

  /** Arrow that marks the rider. */
  static rider(c: CanvasRenderingContext2D, x: number, y: number, heading: number, size: number): void {
    c.save();
    c.translate(x, y);
    c.rotate(heading);
    c.beginPath();
    c.moveTo(0, -size);
    c.lineTo(size * 0.62, size * 0.8);
    c.lineTo(0, size * 0.42);
    c.lineTo(-size * 0.62, size * 0.8);
    c.closePath();
    c.fillStyle = '#ffd27a';
    c.strokeStyle = 'rgba(8, 22, 31, .9)';
    c.lineWidth = 3;
    c.stroke();
    c.fill();
    c.restore();
  }
}
