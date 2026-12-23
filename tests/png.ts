import { inflateSync } from 'node:zlib';

/** Decodes the kinds of PNG the satellite service sends: 8 bits, not interlaced, grey, RGB, palette or RGBA. */
export function decodePng(file: Uint8Array): { width: number; height: number; data: Uint8ClampedArray } {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let width = 0;
  let height = 0;
  let type = 0;
  let depth = 8;
  let palette = new Uint8Array();
  let alpha = new Uint8Array();
  const parts: Uint8Array[] = [];
  for (let p = 8; p < file.length; ) {
    const n = v.getUint32(p);
    const name = String.fromCharCode(...file.subarray(p + 4, p + 8));
    const body = file.subarray(p + 8, p + 8 + n);
    if (name === 'IHDR') {
      width = v.getUint32(p + 8);
      height = v.getUint32(p + 12);
      [depth, type] = body.subarray(8, 10);
      if (body[12]) throw new Error('interlaced');
    } else if (name === 'PLTE') palette = body.slice();
    else if (name === 'tRNS') alpha = body.slice();
    else if (name === 'IDAT') parts.push(body);
    p += n + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]!;
  if (depth !== 8 && type !== 3) throw new Error(`${depth} bits`);
  const row = Math.ceil((width * channels * depth) / 8);
  const data = new Uint8ClampedArray(width * height * 4);
  let last = new Uint8Array(row);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (row + 1)];
    const line = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    for (let i = 0; i < row; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = last[i];
      const c = i >= channels ? last[i - channels] : 0;
      const q = a + b - c;
      const [pa, pb, pc] = [Math.abs(q - a), Math.abs(q - b), Math.abs(q - c)];
      line[i] += f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
    }
    last = Uint8Array.from(line);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (type === 3) {
        const k = depth === 8 ? line[x] : (line[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        data.set([palette[k * 3], palette[k * 3 + 1], palette[k * 3 + 2], alpha[k] ?? 255], o);
      } else {
        const s = line.subarray(x * channels, (x + 1) * channels);
        data.set(type === 6 ? s : type === 2 ? [s[0], s[1], s[2], 255] : [s[0], s[0], s[0], type === 4 ? s[1] : 255], o);
      }
    }
  }
  return { width, height, data };
}
