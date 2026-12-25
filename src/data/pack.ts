/** Kind, numbers a row, place in the file, how many. */
export type Entry = ['i16' | 'u16' | 'i8' | 'u8', number, number, number];

/** The arrays of an unpacked file written by Pack in pipeline/arrays.py: columns after one another, 16-bit ones as differences with their low bytes before the high ones. */
export function unpack<M extends { arrays: Record<string, Entry> }>(buf: ArrayBuffer) {
  const size = new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size))) as M;
  const base = 4 + size;
  const wide = (name: string): Int16Array => {
    const [, width, at, n] = meta.arrays[name];
    const b = new Uint8Array(buf, base + at, n * 2);
    const out = new Int16Array(n);
    const rows = n / width;
    let v = 0;
    for (let c = 0, k = 0; c < width; c++) for (let r = 0; r < rows; r++, k++) out[r * width + c] = v = (v + (b[k] | (b[n + k] << 8))) << 16 >> 16;
    return out;
  };
  const bytes = (name: string): Uint8Array => {
    const [, width, at, n] = meta.arrays[name];
    const b = new Uint8Array(buf, base + at, n);
    const out = new Uint8Array(n);
    const rows = n / width;
    for (let c = 0, k = 0; c < width; c++) for (let r = 0; r < rows; r++, k++) out[r * width + c] = b[k];
    return out;
  };
  return { meta, wide, bytes, small: (name: string) => new Int8Array(bytes(name).buffer), index: (name: string) => new Uint16Array(wide(name).buffer) };
}
