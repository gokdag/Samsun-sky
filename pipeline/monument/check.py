"""
How far the outline of the finished bronze lies from the outline in the photographs: python pipeline/monument/check.py [folder with the built files]
Reads the files the app gets (first level of onur-horse and onur-rider), the solved cameras and the silhouettes in data-cache/monument/ref/photos,
which are not part of the repository. For every picture: distances from the drawn outline to the photographed one and back, in centimetres on the statue.
"""
import json
import os
import struct
import sys
import zlib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parents[2]
SEEN = Path(os.environ.get('MONUMENT_PHOTOS', ROOT / 'data-cache/monument/ref/photos'))
MIDDLE = np.array([.3, 0, 6.5])          # of the horse, in the frame of the monument: x where it looks, y its left, z up


def first(path):
    """Points, triangles and materials of the finest level, in the frame of the monument."""
    raw = zlib.decompress(Path(path).read_bytes())
    n, = struct.unpack('<I', raw[:4])
    head, body = json.loads(raw[4:4 + n]), raw[4 + n:]

    def get(name):
        kind, width, at, size = head['arrays'][name]
        q = np.frombuffer(body[at:at + 2 * size], np.uint8).reshape(2, -1).T.copy().view('<u2').ravel()
        x = np.cumsum(q.astype(np.int64)) & 65535
        return (np.where(x > 32767, x - 65536, x) if kind == 'i16' else x).reshape(width, -1).T

    v, t, look, o = [], [], [], 0
    for i in range(head['parts'][0]):
        p = get(f'pos.0.{i}')
        look.append(p[:, 3] & 15)
        p = p[:, :3] * head['unit'] + head['middle']
        v.append(np.stack([-p[:, 2], -p[:, 0], p[:, 1]], 1))
        t.append(get(f'index.0.{i}') + o)
        o += len(p)
    return np.concatenate(v), np.concatenate(t), np.concatenate(look)


def outline(a, free):
    """Cells of shape `a` that touch the outside, where the picture can be judged."""
    return a & ~nd.binary_erosion(a, border_value=1) & free


def compare(name, camera, v, t, stone):
    mask = Image.open(SEEN / 'masks' / f'{name}.png').convert('L')
    k = mask.width / camera['size_px'][0]
    c = (v - np.array(camera['position_m'])) @ np.array(camera['R_right_down_forward']).T
    uv = np.stack([camera['cx_px'] + camera['f_px'] * c[:, 0] / c[:, 2], camera['cy_px'] + camera['f_px'] * c[:, 1] / c[:, 2]], 1) * k
    im = Image.new('1', mask.size)
    draw = ImageDraw.Draw(im)
    order = [(uv[t], 1), (uv[stone], 0)]                          # from below, the stone hides what stands behind its edge; from above, the bronze hides the stone
    for q, colour in order if camera['position_m'][2] < 4.1 else order[::-1]:
        for x in q.reshape(-1, 6).tolist():
            draw.polygon(x, fill=colour, outline=colour)
    m, a = np.asarray(mask), np.asarray(im)
    free = ~nd.binary_dilation((m > 60) & (m < 200), iterations=3)
    seen = m >= 200
    A, B = outline(a, free), outline(seen, free)
    near = nd.binary_dilation(seen, iterations=int(.4 * k * camera['f_px'] / np.linalg.norm(MIDDLE - camera['position_m'])) + 2)
    A &= near                                                     # what stands outside the marked area is not bronze of this monument
    cm = 100 * np.linalg.norm(MIDDLE - camera['position_m']) / (camera['f_px'] * k)
    d = np.concatenate([nd.distance_transform_edt(~B)[A], nd.distance_transform_edt(~A)[B]]) * cm
    both = (a & seen & free).sum() / max(1, ((a | seen) & free & near).sum())
    return d, both, cm


if __name__ == '__main__':
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'public/data/monuments'
    v, t, look = zip(*[first(folder / f'onur-{n}.bin') for n in ('horse', 'rider', 'stone')])
    at = np.cumsum([0] + [len(x) for x in v])
    v, t, look = np.concatenate(v), np.concatenate([x + o for x, o in zip(t, at)]), np.concatenate(look)
    base = (look[t] == 2).any(1)
    t, stone = t[~base], t[base]
    cameras = json.loads((SEEN / 'cameras.json').read_text())['cameras']
    every = []
    print(f'{len(t)} triangles\n{"picture":44s} cell  median   mean    95 %  overlap')
    for name, camera in cameras.items():
        if not (SEEN / 'masks' / f'{name}.png').exists():
            continue
        d, both, cm = compare(name, camera, v, t, stone)
        if 'numbers_only' not in name:                            # two outlines were drawn after videos, by hand: shown, not counted
            every.append(d)
        print(f'{name:44s} {cm:4.1f}  {np.median(d):5.1f}  {d.mean():5.1f}  {np.percentile(d, 95):6.1f}  {both:7.3f}')
    d = np.concatenate([np.random.default_rng(1).choice(x, 4000) for x in every])                                              # every picture counts the same
    print(f'{len(every)} photographs: median {np.median(d):.1f} cm, mean {d.mean():.1f} cm, 95 % within {np.percentile(d, 95):.1f} cm')
