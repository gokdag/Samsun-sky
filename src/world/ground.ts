import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';

const COUNT = 10;
const N = 1024;

/** CC0 ground materials (see docs/DATA_SOURCES.md), order defined by pipeline/textures.py. */
export async function loadGround(base: string, anisotropy: number): Promise<{ color: DataArrayTexture; normal: DataArrayTexture }> {
  const load = async (kind: 'c' | 'n') => {
    const data = new Uint8Array(N * N * 4 * COUNT);
    await Promise.all(
      Array.from({ length: COUNT }, async (_, i) => {
        const res = await fetch(`${base}tex/${i}_${kind}.webp`);
        if (!res.ok) throw new Error(`ground texture ${i}_${kind}: HTTP ${res.status}`);
        const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        const c = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true })!;
        c.drawImage(bmp, 0, 0);
        bmp.close();
        data.set(c.getImageData(0, 0, N, N).data, i * N * N * 4);
      }),
    );
    const t = new DataArrayTexture(data, N, N, COUNT);
    t.format = RGBAFormat;
    t.type = UnsignedByteType;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, Math.max(1, anisotropy / 2));
    t.needsUpdate = true;
    return t;
  };
  const [color, normal] = await Promise.all([load('c'), load('n')]);
  return { color, normal };
}
