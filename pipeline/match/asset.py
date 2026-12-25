"""Hair, brows, lashes, eyes and teeth of MakeHuman's own asset pack (CC0), fitted to a body."""
from functools import lru_cache

import numpy as np
from PIL import Image

import body


@lru_cache(None)
def load(path):
    """Mesh of an asset and how each of its vertices hangs on three of the body. path: like 'hair/short02/short02'."""
    base = body.MH / 'assets' / path
    vt, f, ft = [], [], []
    for line in open(base.with_suffix('.obj')):
        a = line.split()
        if not a:
            continue
        if a[0] == 'vt':
            vt.append([float(x) for x in a[1:3]])
        elif a[0] == 'f':
            q = [x.split('/') for x in a[1:]]
            for i in range(1, len(q) - 1):
                f.append([int(q[j][0]) - 1 for j in (0, i, i + 1)])
                ft.append([int(q[j][1]) - 1 for j in (0, i, i + 1)])
    scale, rows, on = {}, [], False
    for line in open(base.with_suffix('.mhclo')):
        a = line.split()
        if not a or a[0].startswith('#'):
            continue
        if a[0] in ('x_scale', 'y_scale', 'z_scale'):
            scale['xyz'.index(a[0][0])] = (int(a[1]), int(a[2]), float(a[3]))
        elif a[0] == 'verts':
            on = True
        elif on:
            try:
                r = [float(x) for x in a]
            except ValueError:
                on = not rows  # a line about the material may come first
                continue
            rows.append(r if len(r) == 9 else [r[0], r[0], r[0], 1, 0, 0, 0, 0, 0])
    r = np.array(rows)
    return dict(vt=np.array(vt), f=np.array(f), ft=np.array(ft), i=r[:, :3].astype(int), w=r[:, 3:6], o=r[:, 6:9], scale=scale)


def fit(path, v):
    """Vertices of the asset on a body v (MakeHuman's axes), in the same axes."""
    a = load(path)
    s = np.array([abs(v[a['scale'][k][0], k] - v[a['scale'][k][1], k]) / a['scale'][k][2] if k in a['scale'] else 1.0 for k in range(3)])
    return (v[a['i']] * a['w'][:, :, None]).sum(1) + a['o'] * s


def split_uv(a, x):
    """One vertex for every pair of place and picture point: vertices, uv, triangles."""
    key, inv = np.unique(np.c_[a['f'].ravel(), a['ft'].ravel()], axis=0, return_inverse=True)
    return x[key[:, 0]], a['vt'][key[:, 1]], inv.reshape(-1, 3), key[:, 0]


def picture(path, name=None):
    d = body.MH / 'assets' / path
    return np.asarray(Image.open(d.parent / name if name else d.with_suffix('.png')).convert('RGBA'))
